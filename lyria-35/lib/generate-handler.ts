import { generateSong, LyriaError } from "./lyria.ts";
import { clientIp, passcodeMatches, RateLimiter } from "./protection.ts";

export const MAX_PROMPT_LENGTH = 2000;

export type GenerateEnv = {
  COMFY_API_KEY?: string;
  COMFY_API_BASE?: string;
  DEMO_PASSCODE?: string;
  NODE_ENV?: string;
};

function errorResponse(status: number, error: string, extra: Record<string, string> = {}, headers?: HeadersInit) {
  return Response.json({ error, ...extra }, { status, headers });
}

export async function handleGenerate(
  request: Request,
  { env, limiter, fetchImpl }: { env: GenerateEnv; limiter: RateLimiter; fetchImpl?: typeof fetch },
): Promise<Response> {
  const passcode = env.DEMO_PASSCODE?.trim();
  if (!passcode && env.NODE_ENV === "production") {
    return errorResponse(503, "DEMO_PASSCODE is not set. Set it in the server environment before using this deployment.");
  }

  const limit = limiter.take(clientIp(request.headers));
  if (!limit.allowed) {
    return errorResponse(
      429,
      `Too many generations from this address. Try again in ${limit.retryAfterSeconds} seconds.`,
      {},
      { "Retry-After": String(limit.retryAfterSeconds) },
    );
  }

  let body: { prompt?: unknown; passcode?: unknown };
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "Request body must be JSON.");
  }

  if (passcode && !passcodeMatches(passcode, body?.passcode)) {
    return errorResponse(401, "Incorrect passcode.");
  }

  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) return errorResponse(400, "Enter a prompt.");
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return errorResponse(400, `Prompts are limited to ${MAX_PROMPT_LENGTH} characters.`);
  }

  const apiKey = env.COMFY_API_KEY?.trim();
  if (!apiKey) return errorResponse(500, "COMFY_API_KEY is not set on the server.");

  try {
    const song = await generateSong({ prompt, apiKey, apiBase: env.COMFY_API_BASE, fetchImpl });
    const headers = new Headers({ "Content-Type": song.mimeType, "Cache-Control": "no-store" });
    if (song.creditsUsed) headers.set("X-Comfy-Credits-Used", song.creditsUsed);
    if (song.requestId) headers.set("X-Comfy-Request-Id", song.requestId);
    return new Response(song.audio, { status: 200, headers });
  } catch (error) {
    if (error instanceof LyriaError) {
      return errorResponse(error.status, error.message, error.requestId ? { requestId: error.requestId } : {});
    }
    console.error("Unexpected Lyria error", error);
    return errorResponse(500, "Unexpected server error.");
  }
}
