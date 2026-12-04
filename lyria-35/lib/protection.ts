import { createHash, timingSafeEqual } from "node:crypto";

export const RATE_LIMIT_MAX = 5;
export const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

export function passcodeMatches(expected: string, provided: unknown): boolean {
  if (typeof provided !== "string") return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(expected), digest(provided));
}

export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

// Fixed-window counter per key. State lives in this server instance only, so
// separate serverless instances each keep their own count.
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private readonly max: number;
  private readonly windowMs: number;

  constructor(max = RATE_LIMIT_MAX, windowMs = RATE_LIMIT_WINDOW_MS) {
    this.max = max;
    this.windowMs = windowMs;
  }

  take(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    for (const [entryKey, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(entryKey);
    }
    const entry = this.hits.get(key) ?? { count: 0, resetAt: now + this.windowMs };
    entry.count += 1;
    this.hits.set(key, entry);
    return {
      allowed: entry.count <= this.max,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
}
