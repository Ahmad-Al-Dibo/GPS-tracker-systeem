// Kleine in-memory rate-limiter (single-node deployment, geen dependency).
// Bewust module-scope-per-instance: elke limiter houdt eigen buckets bij.
// Reset bij herstart — nginx limit_req vormt de productie-laag eroverheen
// (ingest/geocode hebben daarnaast eigen limiters; zie CODE-REVIEW #4/#15).

type Bucket = { count: number; resetAt: number };

export type RateLimiter = {
  /** True als key het maximum in het huidige venster heeft bereikt. */
  isLimited: (key: string, max: number) => boolean;
  /** Poging tellen (mislukt of geslaagd — hangt af van de aanroeper). */
  record: (key: string) => void;
  /** Bij succesvolle actie: teller wissen. */
  clear: (key: string) => void;
};

// Harde geheugengrens: zonder cap kan een aanvaller met gespoofde keys
// onbeperkt live buckets laten aangroeien binnen één venster.
const MAX_BUCKETS = 20_000;

export function createRateLimiter(windowMs: number): RateLimiter {
  const buckets = new Map<string, Bucket>();

  function current(key: string): Bucket | undefined {
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= Date.now()) return undefined;
    return bucket;
  }

  function prune(now: number) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    // Nog steeds te vol? Verwijder de buckets die het eerst verlopen.
    if (buckets.size > MAX_BUCKETS) {
      const sorted = [...buckets.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt);
      for (const [k] of sorted.slice(0, buckets.size - MAX_BUCKETS)) buckets.delete(k);
    }
  }

  return {
    isLimited(key, max) {
      const bucket = current(key);
      return !!bucket && bucket.count >= max;
    },
    record(key) {
      const now = Date.now();
      const bucket = current(key);
      if (!bucket) {
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        if (buckets.size > MAX_BUCKETS) prune(now);
        return;
      }
      bucket.count += 1;
    },
    clear(key) {
      buckets.delete(key);
    },
  };
}
