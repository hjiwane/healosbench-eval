import Anthropic from "@anthropic-ai/sdk";
import { getServerEnv } from "@test-evals/env";

export type AnthropicLike = {
  messages: {
    create: (request: unknown) => Promise<any>;
  };
};

let client: AnthropicLike | null = null;

export function getAnthropicClient(): AnthropicLike {
  if (client) return client;
  const env = getServerEnv();
  if (!env.ANTHROPIC_API_KEY) {
    throw new Error("ANTHROPIC_API_KEY is required to run extraction.");
  }
  client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }) as AnthropicLike;
  return client;
}

export function setAnthropicClientForTests(mockClient: AnthropicLike | null): void {
  client = mockClient;
}
