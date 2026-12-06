/**
 * A query that names a time by a phrase ("10 days ago", "last Tuesday") is about the
 * memories from that day. Runs keyword-only (ENGRAM_SKIP_EMBED=1), so no model download.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.ENGRAM_NO_AUTO_CLOUD = '1';
process.env.ENGRAM_SKIP_EMBED = '1';

import { Storage, type StoredChunk } from '../src/storage.js';
import { search } from '../src/search.js';
import { loadConfig } from '../src/config.js';

/** Saturday 25 March 2023, 18:00 local: "now" for every query here. */
const NOW = new Date(2023, 2, 25, 18, 0).getTime();
const at = (month: number, day: number, hour = 12) => new Date(2023, month - 1, day, hour).toISOString();

function chunk(id: string, content: string, createdAt: string): StoredChunk {
  return {
    id, tier: 'long-term', content, type: 'context', cognitiveLayer: 'episodic',
    tags: [], domain: '', topic: '', source: id, importance: 0.5,
    sentiment: 'neutral', createdAt, lastRecalledAt: null,
    recallCount: 0, relatedMemories: [], recallOutcomes: [],
  };
}

async function top10(chunks: StoredChunk[], query: string): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'nomad-search-dates-'));
  try {
    const storage = new Storage(dir);
    await storage.ensureReady();
    await storage.saveChunks(chunks);
    return (await search(loadConfig(), storage, query, 10, { referenceDate: NOW })).map(r => r.chunk.id);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold the store */ }
  }
}

/** The same sentence said on five days: only the date can tell them apart. */
const said = (text: string, days: Array<[number, number]>) => days.map(([m, d]) => chunk(`${m}/${d}`, text, at(m, d, 23)));

describe('search with a relative date in the query', () => {
  it('prefers the matching memory from "10 days ago"', async () => {
    const ids = await top10(said('Bought a new appliance for the kitchen.', [[1, 5], [2, 9], [3, 15], [3, 2], [3, 24]]),
      'What kitchen appliance did I buy 10 days ago?');
    assert.equal(ids[0], '3/15');
  });

  it('does not favour a memory for containing the phrase itself', async () => {
    const ids = await top10([
      chunk('that-day', 'Bought a new appliance for the kitchen.', at(3, 15)),
      chunk('phrase', 'Bought a new appliance for the kitchen 10 days ago.', at(1, 5)),
    ], 'What kitchen appliance did I buy 10 days ago?');
    assert.equal(ids[0], 'that-day');
  });

  it('reads "last Tuesday" as the Tuesday before today, and "four weeks ago" as about that week', async () => {
    const lunches = said('Had lunch with someone from the design team.', [[3, 7], [3, 14], [3, 21], [3, 23], [3, 24]]);
    assert.equal((await top10(lunches, 'Who did I have lunch with last Tuesday?'))[0], '3/21');
    // 25 February is four weeks back; the memory two days off is the nearest.
    const clients = said('Signed a contract with a client.', [[1, 20], [2, 10], [2, 27], [3, 12], [3, 20]]);
    assert.equal((await top10(clients, 'Which client contract did I sign four weeks ago?'))[0], '2/27');
  });

  it('brings in a memory from that day that matches nothing, after the ones that match', async () => {
    const ids = await top10([
      chunk('match', 'Which kitchen appliance should I buy?', at(1, 5)),
      chunk('that-day', 'I just got a smoker today.', at(3, 15)),
      chunk('other-day', 'I just got a smoker today.', at(1, 20)),
    ], 'What kitchen appliance did I buy 10 days ago?');
    assert.deepEqual(ids, ['match', 'that-day']);
  });
});
