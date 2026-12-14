export function parsePositiveInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function parseBool(value, fallback = true) {
  if (value === undefined || value === null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  return fallback;
}

export function parseTrustProxy(value) {
  if (value === undefined || value === null || value === '') return false;
  const normalized = String(value).trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  if (['true', 'yes', 'on'].includes(normalized)) return true;
  if (/^\d+$/.test(normalized)) return Number(normalized);
  return String(value).trim();
}

export function createRateLimiter({
  windowMs = 60_000,
  max = 20,
  globalMax = 120,
  maxKeys = 10_000,
  now = () => Date.now(),
  keyGenerator = (req) => req.ip || req.socket?.remoteAddress || 'unknown',
} = {}) {
  const hits = new Map();
  let globalBucket = { count: 0, resetAt: 0 };

  function prune(current) {
    for (const [key, entry] of hits) {
      if (entry.resetAt <= current) hits.delete(key);
    }
    while (hits.size >= maxKeys) hits.delete(hits.keys().next().value);
  }

  return function rateLimit(req, res, next) {
    const current = now();
    if (globalBucket.resetAt <= current) globalBucket = { count: 0, resetAt: current + windowMs };

    const key = keyGenerator(req);
    const existing = hits.get(key);
    let bucket = existing && existing.resetAt > current ? existing : null;

    const ipExceeded = bucket !== null && bucket.count >= max;
    const globalExceeded = globalMax > 0 && globalBucket.count >= globalMax;
    if (ipExceeded || globalExceeded) {
      const resetAt = ipExceeded && globalExceeded
        ? Math.max(bucket.resetAt, globalBucket.resetAt)
        : ipExceeded ? bucket.resetAt : globalBucket.resetAt;
      const retryAfter = Math.max(1, Math.ceil((resetAt - current) / 1000));
      res.set('Retry-After', String(retryAfter));
      res.set('RateLimit-Limit', String(max));
      res.set('RateLimit-Remaining', '0');
      res.set('RateLimit-Reset', String(retryAfter));
      return res.status(429).set('Cache-Control', 'no-store').json({
        error: 'Too many simulator requests. Please wait a moment and try again.',
      });
    }

    if (!bucket) {
      if (hits.size >= maxKeys) prune(current);
      bucket = { count: 0, resetAt: current + windowMs };
      hits.set(key, bucket);
    }

    bucket.count += 1;
    globalBucket.count += 1;
    const ipRemaining = max - bucket.count;
    const globalRemaining = globalMax > 0 ? globalMax - globalBucket.count : Infinity;
    const remaining = Math.max(0, Math.min(ipRemaining, globalRemaining));
    const resetAt = ipRemaining < globalRemaining
      ? bucket.resetAt
      : globalRemaining < ipRemaining
        ? globalBucket.resetAt
        : Math.max(bucket.resetAt, globalBucket.resetAt);
    const reset = Math.max(1, Math.ceil((resetAt - current) / 1000));
    res.set('RateLimit-Limit', String(max));
    res.set('RateLimit-Remaining', String(remaining));
    res.set('RateLimit-Reset', String(reset));
    next();
  };
}
