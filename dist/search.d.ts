import type { SmartMemoryConfig, SearchResult } from './types.js';
import { Storage } from './storage.js';
/**
 * Hybrid memory search: native ANN vector search (LanceDB) + keyword
 * (BM25) + temporal/entity/phrase boosting + spreading activation.
 */
export declare function search(config: SmartMemoryConfig, storage: Storage, query: string, maxResults?: number, filters?: {
    domain?: string;
    topic?: string;
    tag?: string;
    referenceDate?: number;
}): Promise<SearchResult[]>;
/**
 * Swap each matched piece of a long memory for the whole memory it came from.
 *
 * Search matches on pieces, because a piece embeds one topic and a whole conversation embeds
 * an average of many. A reader often needs the text around the match, though: the date, who
 * said it, the sentence before. On a 60-question sample of LongMemEval S, matching on pieces
 * put every needed session in the top 10 for 98.3% of questions, against 93.3% when whole
 * sessions were matched directly.
 *
 * The result keeps the piece's id and score; `matchedPiece` holds the text that matched.
 */
export declare function expandToWholeMemories(storage: Storage, results: SearchResult[]): Promise<SearchResult[]>;
export declare function selectRelevant(config: SmartMemoryConfig, query: string, candidates: SearchResult[]): Promise<SearchResult[]>;
/**
 * Format recalled memories for system prompt injection.
 */
export declare function formatRecalledMemories(results: SearchResult[]): string;
