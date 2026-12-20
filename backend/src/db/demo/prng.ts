import crypto from 'crypto';

/** Deterministic PRNG (Mulberry32) so every seeded demo environment is reproducible. */
export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Uniform float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(minInclusive: number, maxInclusive: number): number {
    return minInclusive + Math.floor(this.next() * (maxInclusive - minInclusive + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }

  weightedPick<T>(entries: readonly { item: T; weight: number }[]): T {
    const total = entries.reduce((sum, e) => sum + e.weight, 0);
    let r = this.next() * total;
    for (const entry of entries) {
      r -= entry.weight;
      if (r <= 0) return entry.item;
    }
    return entries[entries.length - 1].item;
  }

  shuffle<T>(items: readonly T[]): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  /**
   * Realistic bell-shaped CGPA centered around ~7.95, spread across [6.00, 9.80],
   * rounded to 2 decimal places (Bates distribution of 4 uniforms).
   */
  realisticCgpa(): number {
    const bates = (this.next() + this.next() + this.next() + this.next()) / 4; // mean 0.5, tight tails
    const raw = 6.0 + bates * 3.85;
    const clamped = Math.max(6.0, Math.min(9.8, raw));
    return Math.round(clamped * 100) / 100;
  }
}

/**
 * Generates a deterministic RFC 4122-formatted UUID (v5-like SHA-256 derived)
 * from a stable logical key so repeated seed runs never create duplicate records
 * or stray document keys.
 */
export function deterministicUuid(key: string): string {
  const hash = crypto.createHash('sha256').update(`opportunityhub-demo-v1:${key}`).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 4122
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
