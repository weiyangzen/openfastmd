import { analyzeQuery, tokenize } from './tokenizer.ts';
import type {
  SearchDocumentInput,
  SearchHit,
  SearchIndex,
  SerializedSearchDoc,
  SerializedSearchIndex,
} from './types.ts';

const BM25_K1 = 1.2;
const BM25_B = 0.75;
const TIE_EPSILON = 1e-9;

export interface IndexedDocEntry {
  id: string;
  dl: number;
  tf: Map<string, number>;
}

interface TrieNode {
  children: Map<string, TrieNode>;
  term: string | null;
}

function createTrieNode(): TrieNode {
  return { children: new Map(), term: null };
}

class PrefixTrie {
  private readonly root: TrieNode = createTrieNode();
  private count = 0;

  insert(term: string): void {
    let node = this.root;
    for (const ch of term) {
      let child = node.children.get(ch);
      if (!child) {
        child = createTrieNode();
        node.children.set(ch, child);
      }
      node = child;
    }
    if (node.term === null) {
      node.term = term;
      this.count += 1;
    }
  }

  collectWithPrefix(prefix: string): string[] {
    if (!prefix) {
      return [];
    }
    let node: TrieNode | undefined = this.root;
    for (const ch of prefix) {
      node = node.children.get(ch);
      if (!node) {
        return [];
      }
    }
    const out: string[] = [];
    const stack: TrieNode[] = [node];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur.term !== null) {
        out.push(cur.term);
      }
      if (cur.children.size > 0) {
        const keys = Array.from(cur.children.keys()).sort();
        for (let i = keys.length - 1; i >= 0; i -= 1) {
          stack.push(cur.children.get(keys[i])!);
        }
      }
    }
    return out;
  }

  get size(): number {
    return this.count;
  }
}

function compareIdsAscending(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortHits(hits: SearchHit[]): SearchHit[] {
  hits.sort((a, b) => b.score - a.score || compareIdsAscending(a.id, b.id));
  const sorted: SearchHit[] = [];
  let i = 0;
  while (i < hits.length) {
    const anchorScore = hits[i].score;
    let j = i + 1;
    while (j < hits.length && anchorScore - hits[j].score <= TIE_EPSILON) {
      j += 1;
    }
    const group = hits.slice(i, j);
    group.sort((a, b) => compareIdsAscending(a.id, b.id));
    sorted.push(...group);
    i = j;
  }
  return sorted;
}

export function tokenizeDocumentInput(doc: SearchDocumentInput): IndexedDocEntry {
  const titleToks = tokenize(doc.title ?? '');
  const bodyToks = tokenize(doc.body ?? '');
  const tf = new Map<string, number>();
  let dl = 0;
  for (const tok of titleToks) {
    tf.set(tok, (tf.get(tok) ?? 0) + 1);
    dl += 1;
  }
  for (const tok of bodyToks) {
    tf.set(tok, (tf.get(tok) ?? 0) + 1);
    dl += 1;
  }
  return { id: String(doc.id), dl, tf };
}

export function buildSearchIndexFromDocs(
  indexedDocs: readonly IndexedDocEntry[],
  explicitAvgdl?: number,
): SearchIndex {
  const n = indexedDocs.length;
  const totalDl = indexedDocs.reduce((acc, doc) => acc + doc.dl, 0);
  const avgdl =
    n > 0
      ? typeof explicitAvgdl === 'number' && explicitAvgdl >= 0
        ? explicitAvgdl
        : totalDl / n
      : 0;
  const dfMap = new Map<string, number>();
  const trie = new PrefixTrie();

  for (const doc of indexedDocs) {
    for (const term of doc.tf.keys()) {
      const nextDf = (dfMap.get(term) ?? 0) + 1;
      dfMap.set(term, nextDf);
      if (nextDf === 1) {
        trie.insert(term);
      }
    }
  }

  const scoreTerm = (term: string, doc: IndexedDocEntry): number => {
    const tf = doc.tf.get(term) ?? 0;
    if (tf === 0 || n === 0 || avgdl <= 0) {
      return 0;
    }
    const df = dfMap.get(term) ?? 0;
    const idf = Math.log(1.0 + (n - df + 0.5) / (df + 0.5));
    const normDl = 1.0 - BM25_B + BM25_B * (doc.dl / avgdl);
    return (idf * (tf * (BM25_K1 + 1.0))) / (tf + BM25_K1 * normDl);
  };

  return {
    get size(): number {
      return indexedDocs.length;
    },
    termCount(): number {
      return trie.size;
    },
    query(text: string, k = 5): SearchHit[] {
      const limit = Math.max(0, Math.floor(k));
      if (limit === 0 || n === 0) {
        return [];
      }
      const { full, prefix } = analyzeQuery(text);
      if (full.length === 0 && prefix === null) {
        return [];
      }
      const expanded = prefix ? trie.collectWithPrefix(prefix) : [];
      if (full.length === 0 && expanded.length === 0) {
        return [];
      }

      const scored: SearchHit[] = [];
      for (const doc of indexedDocs) {
        let total = 0;
        for (const term of full) {
          total += scoreTerm(term, doc);
        }
        if (expanded.length > 0) {
          let bestPrefixScore = 0;
          for (const term of expanded) {
            const candidate = scoreTerm(term, doc);
            if (candidate > bestPrefixScore) {
              bestPrefixScore = candidate;
            }
          }
          total += bestPrefixScore;
        }
        if (total > 0) {
          scored.push({ id: doc.id, score: total });
        }
      }

      return sortHits(scored).slice(0, limit);
    },
    serialize(): SerializedSearchIndex {
      return {
        version: 1,
        avgdl,
        docs: indexedDocs.map((doc) => ({
          id: doc.id,
          dl: doc.dl,
          tf: Object.fromEntries(doc.tf.entries()),
        })),
      };
    },
  };
}

/**
 * Create an offline Trie prefix + BM25 search index matching the cross-language ranking spec.
 */
export function createSearchIndex(docs: readonly SearchDocumentInput[]): SearchIndex {
  const indexedDocs = docs.map((doc) => tokenizeDocumentInput(doc));
  return buildSearchIndexFromDocs(indexedDocs);
}

/**
 * Rehydrate a persisted serialized search index without re-reading document files from disk.
 */
export function deserializeSearchIndex(serialized: SerializedSearchIndex): SearchIndex {
  const indexedDocs: IndexedDocEntry[] = [];
  for (const item of serialized.docs ?? []) {
    const tf = new Map<string, number>();
    for (const [term, count] of Object.entries(item.tf ?? {})) {
      if (typeof count === 'number' && count > 0) {
        tf.set(term, count);
      }
    }
    const dl = typeof item.dl === 'number' && item.dl >= 0 ? item.dl : 0;
    indexedDocs.push({ id: String(item.id), dl, tf });
  }
  return buildSearchIndexFromDocs(indexedDocs, serialized.avgdl);
}
