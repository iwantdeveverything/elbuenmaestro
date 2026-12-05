export interface RateLimitConfig {
  maxAttempts: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

interface BucketEntry {
  timestamps: number[];
  lastSeenMs: number;
}

const MAX_BUCKETS = 5000;
const buckets = new Map<string, BucketEntry>();

function evictIfNeeded(nowMs: number, maxWindowMs: number): void {
  if (buckets.size < MAX_BUCKETS) return;

  const staleCutoff = nowMs - maxWindowMs;
  for (const [key, entry] of buckets) {
    if (entry.lastSeenMs <= staleCutoff) {
      buckets.delete(key);
    }
  }

  while (buckets.size >= MAX_BUCKETS) {
    const oldestKey = buckets.keys().next().value;
    if (!oldestKey) break;
    buckets.delete(oldestKey);
  }
}

export function getClientIp(request: Request, clientAddress?: string): string {
  // Vercel sets x-vercel-forwarded-for authoritatively at the edge (cannot be spoofed by client)
  const vercelIp = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  if (vercelIp) return vercelIp;

  if (clientAddress && clientAddress.trim()) {
    return clientAddress.trim();
  }

  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;

  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const parts = forwarded.split(',').map((s) => s.trim()).filter(Boolean);
    // Prefer rightmost untrusted-resistant hop when behind standard reverse proxy
    const candidate = parts[parts.length - 1];
    if (candidate) return candidate;
  }

  return 'unknown';
}

export function checkRateLimit(
  key: string,
  config: RateLimitConfig,
  nowMs = Date.now()
): RateLimitResult {
  evictIfNeeded(nowMs, config.windowMs);

  const cutoff = nowMs - config.windowMs;
  const entry = buckets.get(key) ?? { timestamps: [], lastSeenMs: nowMs };
  entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);
  entry.lastSeenMs = nowMs;

  if (entry.timestamps.length >= config.maxAttempts) {
    const oldest = entry.timestamps[0] ?? nowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + config.windowMs - nowMs) / 1000));
    buckets.delete(key);
    buckets.set(key, entry);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  entry.timestamps.push(nowMs);
  buckets.delete(key);
  buckets.set(key, entry);

  return {
    allowed: true,
    remaining: Math.max(0, config.maxAttempts - entry.timestamps.length),
    retryAfterSeconds: 0,
  };
}

export function resetRateLimits(): void {
  buckets.clear();
}
