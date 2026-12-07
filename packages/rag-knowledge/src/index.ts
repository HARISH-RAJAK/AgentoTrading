import { randomUUID } from 'node:crypto';
import type { RAGDocumentChunk } from '@trading-agent/shared-types';
import { BUILTIN_TRADING_KNOWLEDGE } from './corpus.js';

const EMBEDDING_DIM = 256;

export function computeDeterministicEmbedding(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9_\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % EMBEDDING_DIM;
    vec[idx]! += 1;

    // Character trigram hashing for morphological similarity
    for (let i = 0; i <= tok.length - 3; i++) {
      const tri = tok.slice(i, i + 3);
      let th = 5381;
      for (let j = 0; j < tri.length; j++) th = (th * 33) ^ tri.charCodeAt(j);
      vec[Math.abs(th) % EMBEDDING_DIM]! += 0.5;
    }
  }

  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  return vec.map((v) => v / norm);
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) dot += a[i]! * b[i]!;
  return dot;
}

export interface RetrievedChunk {
  chunk: RAGDocumentChunk;
  score: number;
}

export class TradingRAGStore {
  private readonly items: Array<{ chunk: RAGDocumentChunk; vector: number[] }> = [];

  constructor(initialChunks: RAGDocumentChunk[] = BUILTIN_TRADING_KNOWLEDGE) {
    for (const c of initialChunks) {
      this.addDocument(c);
    }
  }

  addDocument(input: Omit<RAGDocumentChunk, 'id'> & { id?: string }): RAGDocumentChunk {
    const chunk: RAGDocumentChunk = {
      id: input.id ?? randomUUID(),
      domain: input.domain,
      title: input.title,
      tags: input.tags,
      content: input.content,
      createdAt: input.createdAt ?? new Date().toISOString(),
    };
    const vector = computeDeterministicEmbedding(
      `${chunk.domain} ${chunk.title} ${chunk.tags.join(' ')} ${chunk.content}`,
    );
    const existingIdx = this.items.findIndex((x) => x.chunk.id === chunk.id);
    if (existingIdx >= 0) {
      this.items[existingIdx] = { chunk, vector };
    } else {
      this.items.push({ chunk, vector });
    }
    return chunk;
  }

  listDocuments(): RAGDocumentChunk[] {
    return this.items.map((x) => x.chunk);
  }

  retrieve(query: string, tags: string[] = [], topK = 3): RetrievedChunk[] {
    const qVec = computeDeterministicEmbedding(`${query} ${tags.join(' ')}`);
    const tagSet = new Set(tags.map((t) => t.toLowerCase()));

    return this.items
      .map((item) => {
        const sim = cosineSimilarity(qVec, item.vector);
        const tagMatches = item.chunk.tags.filter((t) => tagSet.has(t.toLowerCase())).length;
        const score = sim + tagMatches * 0.08;
        return { chunk: item.chunk, score: Math.round(score * 1000) / 1000 };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }
}
