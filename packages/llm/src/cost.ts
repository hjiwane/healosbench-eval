import type { Model } from "@test-evals/shared";

export const PRICING_PER_MILLION = {
  "claude-haiku-4-5-20251001": { input: 0.8, output: 4, cacheWrite: 1, cacheRead: 0.08 },
} as const;

export function estimateCost(inputCharacterCounts: number[], model: Model): number {
  const pricing = PRICING_PER_MILLION[model];
  const approxInputTokens = inputCharacterCounts.reduce((sum, n) => sum + Math.ceil(n / 4), 0);
  const approxOutputTokens = inputCharacterCounts.length * 700;
  return (approxInputTokens / 1_000_000) * pricing.input + (approxOutputTokens / 1_000_000) * pricing.output;
}

export function calculateCost(tokens: { input: number; output: number; cache_read: number; cache_write: number }, model: Model): number {
  const pricing = PRICING_PER_MILLION[model];
  return (
    (tokens.input / 1_000_000) * pricing.input +
    (tokens.output / 1_000_000) * pricing.output +
    (tokens.cache_read / 1_000_000) * pricing.cacheRead +
    (tokens.cache_write / 1_000_000) * pricing.cacheWrite
  );
}
