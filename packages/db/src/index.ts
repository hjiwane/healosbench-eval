import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@test-evals/env";
import * as schema from "./schema.js";

export const sql = postgres(env.DATABASE_URL);
export const db = drizzle(sql, { schema });
export * from "./schema.js";
