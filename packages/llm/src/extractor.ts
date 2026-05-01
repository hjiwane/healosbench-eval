import type { ClinicalExtraction, PromptStrategy, LLMAttempt, Model, TokenUsage } from "@test-evals/shared";
import { extractionTool, EXTRACTION_TOOL_NAME } from "./schema.js";
import { validateExtraction } from "./validate.js";
import { ZERO_SHOT_SYSTEM, buildZeroShotMessages } from "./strategies/zero_shot.js";
import { FEW_SHOT_SYSTEM, buildFewShotMessages } from "./strategies/few_shot.js";
import { COT_SYSTEM, buildCotMessages } from "./strategies/cot.js";
import { getPromptHash } from "./promptHash.js";
import { calculateCost } from "./cost.js";
import { getAnthropicClient, setAnthropicClientForTests as setClient, type AnthropicLike } from "./client.js";

const MAX_ATTEMPTS = 3;

type MessageParam = { role: "user" | "assistant"; content: unknown };
type ToolUseBlock = { type: "tool_use"; id: string; name: string; input: unknown };
type AnthropicUsage = {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
};
type AnthropicMessage = {
  id?: string;
  type?: string;
  role?: string;
  stop_reason?: string | null;
  stop_sequence?: string | null;
  usage?: AnthropicUsage;
  content: Array<Record<string, any>>;
};

function getSystemPrompt(strategy: PromptStrategy): string {
  switch (strategy) {
    case "zero_shot": return ZERO_SHOT_SYSTEM;
    case "few_shot": return FEW_SHOT_SYSTEM;
    case "cot": return COT_SYSTEM;
  }
}

function buildMessages(strategy: PromptStrategy, transcript: string): MessageParam[] {
  switch (strategy) {
    case "zero_shot": return buildZeroShotMessages(transcript) as MessageParam[];
    case "few_shot": return buildFewShotMessages(transcript) as MessageParam[];
    case "cot": return buildCotMessages(transcript) as MessageParam[];
  }
}

function tokensFromUsage(usage: AnthropicUsage | undefined): TokenUsage {
  return {
    input: usage?.input_tokens ?? 0,
    output: usage?.output_tokens ?? 0,
    cache_read: usage?.cache_read_input_tokens ?? 0,
    cache_write: usage?.cache_creation_input_tokens ?? 0,
  };
}

function addTokens(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cache_read: a.cache_read + b.cache_read,
    cache_write: a.cache_write + b.cache_write,
  };
}

function serializableResponse(response: AnthropicMessage | null): unknown {
  if (!response) return null;
  return {
    id: response.id,
    type: response.type,
    role: response.role,
    stop_reason: response.stop_reason,
    stop_sequence: response.stop_sequence,
    usage: response.usage,
    content: response.content,
  };
}

export interface ExtractResult {
  extraction: ClinicalExtraction | null;
  attempts: LLMAttempt[];
  tokens: TokenUsage;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  schemaValid: boolean;
  promptHash: string;
}

export async function extractClinicalData(
  transcript: string,
  strategy: PromptStrategy,
  model: Model = "claude-haiku-4-5-20251001",
): Promise<ExtractResult> {
  const systemPrompt = getSystemPrompt(strategy);
  const promptHash = getPromptHash(systemPrompt, strategy);
  const client = getAnthropicClient();

  const attempts: LLMAttempt[] = [];
  let totalTokens: TokenUsage = { input: 0, output: 0, cache_read: 0, cache_write: 0 };
  let messages = buildMessages(strategy, transcript);
  let lastExtraction: ClinicalExtraction | null = null;
  let schemaValid = false;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const request = {
      model,
      max_tokens: 2048,
      system: [
        {
          type: "text",
          text: systemPrompt,
          cache_control: { type: "ephemeral" },
        },
      ],
      tools: [extractionTool],
      tool_choice: { type: "tool", name: EXTRACTION_TOOL_NAME },
      messages,
    };

    let response: AnthropicMessage | null = null;
    let attemptTokens: TokenUsage = { input: 0, output: 0, cache_read: 0, cache_write: 0 };

    try {
      response = await client.messages.create(request) as AnthropicMessage;
      attemptTokens = tokensFromUsage(response.usage);
      totalTokens = addTokens(totalTokens, attemptTokens);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      attempts.push({
        attempt,
        request_messages: messages,
        response: null,
        validation_errors: [message],
        success: false,
        tokens: attemptTokens,
      });
      throw err;
    }

    const toolUse = response.content.find((block) => block.type === "tool_use") as ToolUseBlock | undefined;
    const validationErrors: string[] = [];

    if (!toolUse) {
      validationErrors.push(`No ${EXTRACTION_TOOL_NAME} tool call found in response.`);
      attempts.push({
        attempt,
        request_messages: messages,
        response: serializableResponse(response),
        validation_errors: validationErrors,
        success: false,
        tokens: attemptTokens,
      });

      messages = [
        ...messages,
        { role: "assistant", content: response.content },
        { role: "user", content: `You must call the ${EXTRACTION_TOOL_NAME} tool. Try again and call the tool exactly once.` },
      ];
      continue;
    }

    const validation = validateExtraction(toolUse.input);
    if (validation.valid) {
      lastExtraction = toolUse.input as ClinicalExtraction;
      schemaValid = true;
      attempts.push({
        attempt,
        request_messages: messages,
        response: serializableResponse(response),
        validation_errors: [],
        success: true,
        tokens: attemptTokens,
      });
      break;
    }

    lastExtraction = toolUse.input as ClinicalExtraction;
    validationErrors.push(...validation.errors);
    attempts.push({
      attempt,
      request_messages: messages,
      response: serializableResponse(response),
      validation_errors: validationErrors,
      success: false,
      tokens: attemptTokens,
    });

    if (attempt < MAX_ATTEMPTS) {
      messages = [
        ...messages,
        { role: "assistant", content: response.content },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: toolUse.id,
              is_error: true,
              content: `Schema validation failed. Fix these errors and call ${EXTRACTION_TOOL_NAME} again:\n${validationErrors.join("\n")}`,
            },
          ],
        },
      ];
    }
  }

  const costUsd = calculateCost(totalTokens, model);

  return {
    extraction: schemaValid ? lastExtraction : null,
    attempts,
    tokens: totalTokens,
    inputTokens: totalTokens.input,
    outputTokens: totalTokens.output,
    cacheReadTokens: totalTokens.cache_read,
    cacheWriteTokens: totalTokens.cache_write,
    costUsd,
    schemaValid,
    promptHash,
  };
}

export function setAnthropicClientForTests(mockClient: AnthropicLike | null): void {
  setClient(mockClient);
}
