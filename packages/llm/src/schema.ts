// JSON Schema used both as the Anthropic tool input schema and as local AJV validation.
export const clinicalExtractionSchema = {
  type: "object",
  required: ["chief_complaint", "vitals", "medications", "diagnoses", "plan", "follow_up"],
  additionalProperties: false,
  properties: {
    chief_complaint: { type: "string" },
    vitals: {
      type: "object",
      required: ["bp", "hr", "temp_f", "spo2"],
      additionalProperties: false,
      properties: {
        bp: { type: ["string", "null"] },
        hr: { type: ["number", "null"] },
        temp_f: { type: ["number", "null"] },
        spo2: { type: ["number", "null"] },
      },
    },
    medications: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "dose", "frequency", "route"],
        additionalProperties: false,
        properties: {
          name: { type: "string" },
          dose: { type: ["string", "null"] },
          frequency: { type: ["string", "null"] },
          route: { type: ["string", "null"] },
        },
      },
    },
    diagnoses: {
      type: "array",
      items: {
        type: "object",
        required: ["description"],
        additionalProperties: false,
        properties: {
          description: { type: "string" },
          icd10: { type: ["string", "null"] },
        },
      },
    },
    plan: { type: "array", items: { type: "string" } },
    follow_up: {
      type: "object",
      required: ["interval_days", "reason"],
      additionalProperties: false,
      properties: {
        interval_days: { type: ["integer", "null"] },
        reason: { type: ["string", "null"] },
      },
    },
  },
} as const;

export const EXTRACTION_TOOL_NAME = "extract_clinical_data";

export const extractionTool = {
  name: EXTRACTION_TOOL_NAME,
  description:
    "Extract structured clinical data from a synthetic doctor-patient transcript. Use null for missing scalar fields and empty arrays for missing lists.",
  input_schema: clinicalExtractionSchema,
} as const;
