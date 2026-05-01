import { readdir, readFile, stat } from "fs/promises";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { ClinicalExtractionSchema } from "@test-evals/shared";
import type { ClinicalExtraction } from "@test-evals/shared";

export interface DatasetEntry {
  id: string;
  transcript: string;
  gold: ClinicalExtraction;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function findDataDir(): Promise<string> {
  const candidates = [
    join(process.cwd(), "data"),
    join(process.cwd(), "..", "data"),
    join(process.cwd(), "..", "..", "data"),
    join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "data"),
  ];

  for (const candidate of candidates) {
    if (await exists(join(candidate, "transcripts")) && await exists(join(candidate, "gold"))) {
      return candidate;
    }
  }

  throw new Error(`Could not find data directory. Tried: ${candidates.join(", ")}`);
}

let datasetCache: DatasetEntry[] | null = null;

export async function loadDataset(filter?: string[]): Promise<DatasetEntry[]> {
  if (datasetCache && !filter) return datasetCache;

  const dataDir = await findDataDir();
  const transcriptDir = join(dataDir, "transcripts");
  const goldDir = join(dataDir, "gold");

  const files = (await readdir(transcriptDir)).filter((f) => f.endsWith(".txt")).sort();
  const requested = filter ? new Set(filter) : null;
  const entries: DatasetEntry[] = [];

  for (const file of files) {
    const id = file.replace(/\.txt$/, "");
    if (requested && !requested.has(id)) continue;

    const transcript = (await readFile(join(transcriptDir, file), "utf8")).trim();
    const goldRaw = JSON.parse(await readFile(join(goldDir, `${id}.json`), "utf8"));
    const gold = ClinicalExtractionSchema.parse(goldRaw);
    entries.push({ id, transcript, gold });
  }

  if (!filter) datasetCache = entries;
  return entries;
}
