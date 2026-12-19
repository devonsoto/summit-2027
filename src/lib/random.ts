/** Small seeded generator (mulberry32) so everything generated is identical on every load. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
export const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/** Seeded 2D value noise, 0–1, smooth, and the same for the same seed. */
export function makeNoise(seed: number): (x: number, y: number) => number {
  const random = seeded(seed);
  const size = 256;
  const values = new Float32Array(size);
  const perm = new Uint8Array(size * 2);
  const order = Array.from({ length: size }, (_, i) => i);
  for (let i = 0; i < size; i++) values[i] = random();
  for (let i = size - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = order[i]!;
    order[i] = order[j]!;
    order[j] = tmp;
  }
  for (let i = 0; i < size * 2; i++) perm[i] = order[i % size]!;
  const at = (ix: number, iy: number): number => values[perm[(perm[ix & 255]! + iy) & 255]!]!;
  return (x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const top = lerp(at(x0, y0), at(x0 + 1, y0), u);
    const bottom = lerp(at(x0, y0 + 1), at(x0 + 1, y0 + 1), u);
    return lerp(top, bottom, v);
  };
}
