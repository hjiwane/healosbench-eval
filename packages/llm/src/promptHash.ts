import { createHash } from "crypto";

export function hashPrompt(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}

export function getPromptHash(systemPrompt: string, strategy: string): string {
  return hashPrompt(`${strategy}::${systemPrompt}`);
}
