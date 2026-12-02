/**
 * Seeded pseudo-random number generation (mulberry32) so that every DES run,
 * Monte Carlo study and score is reproducible offline from a single seed.
 */
export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  normal(): number;
  /** Lognormal multiplier with mean 1 and the given coefficient of variation. */
  lognormalMeanOne(cv: number): number;
  exponential(mean: number): number;
  bernoulli(p: number): boolean;
  binomial(n: number, p: number): number;
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  let spareNormal: number | null = null;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const normal = (): number => {
    if (spareNormal !== null) {
      const v = spareNormal;
      spareNormal = null;
      return v;
    }
    let u = 0;
    while (u <= Number.EPSILON) u = next();
    const v = next();
    const r = Math.sqrt(-2 * Math.log(u));
    spareNormal = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };

  return {
    next,
    normal,
    lognormalMeanOne(cv: number): number {
      if (cv <= 0) return 1;
      const sigma = Math.sqrt(Math.log(1 + cv * cv));
      return Math.exp(sigma * normal() - (sigma * sigma) / 2);
    },
    exponential(mean: number): number {
      let u = 0;
      while (u <= Number.EPSILON) u = next();
      return -Math.log(u) * mean;
    },
    bernoulli(p: number): boolean {
      return next() < p;
    },
    binomial(n: number, p: number): number {
      let k = 0;
      for (let i = 0; i < n; i++) if (next() < p) k++;
      return k;
    },
  };
}

/** Linear-interpolated percentile of an unsorted sample (p in 0..100). */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const loV = sorted[lo] as number;
  const hiV = sorted[hi] as number;
  return loV + (hiV - loV) * (rank - lo);
}
