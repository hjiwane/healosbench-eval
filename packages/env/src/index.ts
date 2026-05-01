import { z } from "zod";
import { config } from "dotenv";

config({ path: "apps/server/.env" });
config({ path: ".env" });

const EnvSchema = z.object({
  // Keep optional at import-time so tests that do not call Anthropic can run locally.
  ANTHROPIC_API_KEY: z.string().default(""),
  DATABASE_URL: z.string().default("postgres://postgres:postgres@localhost:5432/healosbench"),
  PORT: z.coerce.number().default(8787),
  COST_CAP_USD: z.coerce.number().default(5),
});

export const env = EnvSchema.parse(process.env);
export type Env = z.infer<typeof EnvSchema>;

export function getServerEnv(): Env {
  return env;
}
