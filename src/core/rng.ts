/**
 * Seeded random numbers (mulberry32) so every DES run, Monte Carlo study,
 * event-card schedule and score is reproducible offline from one seed.
 */
import type { PercentileBand } from './schema';
import { mean } from './util';

export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  normal(): number;
  /** Lognormal multiplier with mean 1 and the given coefficient of variation. */
  lognormalMeanOne(cv: number): number;
  exponential(meanValue: number): number;
  bernoulli(probability: number): boolean;
  binomial(trials: number, probability: number): number;
}

/** Mulberry32 uniform generator. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRng(seed: number): Rng {
  const next = mulberry32(seed);
  // Uniform strictly above zero so logarithms stay finite.
  const positive = (): number => {
    let u = 0;
    while (u <= Number.EPSILON) u = next();
    return u;
  };
  // Box–Muller transform for a standard normal deviate.
  const normal = (): number => Math.sqrt(-2 * Math.log(positive())) * Math.cos(2 * Math.PI * next());
  return {
    next,
    normal,
    // Lognormal with mean 1: sigma from the CV, shifted by -sigma²/2.
    lognormalMeanOne: (cv) => {
      if (cv <= 0) return 1;
      const sigma = Math.sqrt(Math.log(1 + cv * cv));
      return Math.exp(sigma * normal() - (sigma * sigma) / 2);
    },
    exponential: (meanValue) => -Math.log(positive()) * meanValue,
    bernoulli: (probability) => next() < probability,
    binomial: (trials, probability) => {
      let hits = 0;
      for (let i = 0; i < trials; i++) if (next() < probability) hits++;
      return hits;
    },
  };
}

/** Linear-interpolated percentile of an unsorted sample (p in 0..100). */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (sorted.length - 1);
  const lo = sorted[Math.floor(rank)] as number;
  const hi = sorted[Math.ceil(rank)] as number;
  return lo + (hi - lo) * (rank - Math.floor(rank));
}

/** P10 / P50 / P90 / mean summary of a Monte Carlo sample. */
export function band(values: readonly number[]): PercentileBand {
  return { p10: percentile(values, 10), p50: percentile(values, 50), p90: percentile(values, 90), mean: mean(values) };
}
