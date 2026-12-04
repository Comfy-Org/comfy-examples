import { handleGenerate } from "../../../lib/generate-handler.ts";
import { RateLimiter } from "../../../lib/protection.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Router returns a finished song in one synchronous call (about 25 seconds).
export const maxDuration = 300;

const limiter = new RateLimiter();

export function POST(request: Request) {
  return handleGenerate(request, { env: process.env, limiter });
}
