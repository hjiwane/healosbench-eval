export { extractClinicalData, setAnthropicClientForTests } from "./extractor.js";
export type { ExtractResult } from "./extractor.js";
export { validateExtraction } from "./validate.js";
export { hashPrompt, getPromptHash } from "./promptHash.js";
export { estimateCost, calculateCost } from "./cost.js";
export { extractionTool, clinicalExtractionSchema, EXTRACTION_TOOL_NAME } from "./schema.js";
export { ZERO_SHOT_SYSTEM } from "./strategies/zero_shot.js";
export { FEW_SHOT_SYSTEM } from "./strategies/few_shot.js";
export { COT_SYSTEM } from "./strategies/cot.js";
