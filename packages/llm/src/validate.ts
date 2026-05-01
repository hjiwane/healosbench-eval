import Ajv from "ajv";
import { clinicalExtractionSchema } from "./schema.js";

const ajv = new Ajv({ allErrors: true, strict: false });
const validate = ajv.compile(clinicalExtractionSchema);

export function validateExtraction(data: unknown): { valid: boolean; errors: string[] } {
  const valid = validate(data);
  if (valid) return { valid: true, errors: [] };
  const errors = (validate.errors ?? []).map((e) => `${e.instancePath || "root"} ${e.message}`);
  return { valid: false, errors };
}
