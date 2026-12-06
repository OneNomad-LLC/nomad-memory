/**
 * `--extract`: run the product's LLM extractor (the one `memory-extract` uses) over each corpus
 * item that carries its messages. The model is NOMAD_MEMORY_LLM_MODEL, as in the product, and
 * gpt-4o-mini when that isn't set.
 *
 * What it returns is kept on disk, one JSONL file per model under benchmarks/data/extract-cache,
 * keyed by the messages: a session shared by several questions, or a rerun, costs nothing.
 */

import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { llmExtract } from '../../src/extractor.js';
import { getLlmModelName } from '../../src/llm.js';
import type { SmartMemoryConfig } from '../../src/types.js';

export const EXTRACT = process.argv.includes('--extract');
export const extractStats = { calls: 0, cached: 0, failed: 0, facts: 0 };

// The model memory-system papers build memories with (Mem0, Zep), unless one is named. On 40
// LongMemEval S questions it matched gemini-2.5-flash-lite: 31 and 32 with every needed session
// in the top 10, against 27 with no extraction.
if (EXTRACT && !process.env.NOMAD_MEMORY_LLM_MODEL && !process.env.ENGRAM_MODEL && !process.env.SMART_MEMORY_MODEL) {
  process.env.NOMAD_MEMORY_LLM_MODEL = 'openai/gpt-4o-mini';
}

const DIR = join('benchmarks', 'data', 'extract-cache');
// shortcut: the key doesn't hash the extraction prompt; change PROMPT_TAG when the prompt changes.
const PROMPT_TAG = 'v1';

type Message = { role: string; content: string };
let cache: Map<string, string[]> | null = null;

const file = (): string => join(DIR, `${getLlmModelName().replace(/[^a-zA-Z0-9]+/g, '_')}.jsonl`);

function load(): Map<string, string[]> {
  mkdirSync(DIR, { recursive: true });
  const map = new Map<string, string[]>();
  if (!existsSync(file())) return map;
  for (const line of readFileSync(file(), 'utf8').split('\n')) {
    if (!line) continue;
    try { const r = JSON.parse(line); map.set(r.k, r.facts); } catch { /* a line cut short by a killed run */ }
  }
  return map;
}

/** The memories the extractor takes from one conversation; [] when the call fails. */
export async function cachedExtract(config: SmartMemoryConfig, messages: Message[]): Promise<string[]> {
  cache ??= load();
  const k = createHash('sha1').update(`${PROMPT_TAG}\0${JSON.stringify(messages)}`).digest('hex');
  const hit = cache.get(k);
  if (hit) { extractStats.cached++; extractStats.facts += hit.length; return hit; }
  extractStats.calls++;
  try {
    const facts = (await llmExtract(config, messages)).map(r => String(r.content ?? '').trim()).filter(Boolean);
    cache.set(k, facts);
    appendFileSync(file(), JSON.stringify({ k, facts }) + '\n');
    extractStats.facts += facts.length;
    return facts;
  } catch (err) {
    // Not cached, so a rerun tries again.
    extractStats.failed++;
    console.error(`  [extract failed] ${err instanceof Error ? err.message : err}`);
    return [];
  }
}
