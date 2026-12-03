export const DEFAULT_API_BASE = "https://stagingapi.comfy.org";
export const LYRIA_PATH = "/v2/models/gemini-interactions/lyria-3.5";
export const ROUTER_TIMEOUT_MS = 240_000;

export type LyriaSong = {
  audio: Uint8Array<ArrayBuffer>;
  mimeType: string;
  creditsUsed: string | null;
  requestId: string | null;
};

export class LyriaError extends Error {
  readonly status: number;
  readonly requestId: string | null;

  constructor(message: string, status: number, requestId: string | null = null) {
    super(message);
    this.name = "LyriaError";
    this.status = status;
    this.requestId = requestId;
  }
}

type ContentBlock = { type?: unknown; mime_type?: unknown; data?: unknown };

export function lyriaUrl(base: string | undefined): string {
  return `${(base?.trim() || DEFAULT_API_BASE).replace(/\/+$/, "")}${LYRIA_PATH}`;
}

// Returns the first `type: "audio"` block found in `steps[].content[]`.
export function findAudioBlock(payload: unknown): { data: string; mimeType: string } | null {
  const steps = (payload as { steps?: unknown })?.steps;
  if (!Array.isArray(steps)) return null;
  for (const step of steps) {
    const content = (step as { content?: unknown })?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content as ContentBlock[]) {
      if (block?.type === "audio" && typeof block.data === "string" && block.data) {
        return {
          data: block.data,
          mimeType: typeof block.mime_type === "string" && block.mime_type ? block.mime_type : "audio/mpeg",
        };
      }
    }
  }
  return null;
}

// Pulls a readable message out of a Router or upstream error payload.
export function describeRouterError(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const { error, message } = payload as { error?: unknown; message?: unknown };
  if (typeof error === "string" && error) return error;
  if (error && typeof error === "object") {
    const nested = (error as { message?: unknown }).message;
    if (typeof nested === "string" && nested) return nested;
    return JSON.stringify(error);
  }
  if (typeof message === "string" && message) return message;
  return null;
}

function transportError(error: unknown, timeoutMs: number, requestId: string | null): LyriaError {
  const timedOut = error instanceof Error && error.name === "TimeoutError";
  return new LyriaError(
    timedOut
      ? `Router did not respond within ${Math.round(timeoutMs / 1000)} seconds.`
      : `Could not reach Router: ${error instanceof Error ? error.message : String(error)}`,
    timedOut ? 504 : 502,
    requestId,
  );
}

export async function generateSong({
  prompt,
  apiKey,
  apiBase,
  fetchImpl = fetch,
  timeoutMs = ROUTER_TIMEOUT_MS,
}: {
  prompt: string;
  apiKey: string;
  apiBase?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<LyriaSong> {
  let response: Response;
  try {
    response = await fetchImpl(lyriaUrl(apiBase), {
      method: "POST",
      headers: { "X-API-Key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ input: prompt, response_modalities: ["audio"] }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw transportError(error, timeoutMs, null);
  }

  const requestId = response.headers.get("x-comfy-request-id");
  const creditsUsed = response.headers.get("x-comfy-credits-used");
  let text: string;
  try {
    // The timeout signal also covers the body, which can stall after the headers arrive.
    text = await response.text();
  } catch (error) {
    throw transportError(error, timeoutMs, requestId);
  }
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    // Non-JSON bodies are reported as text below.
  }

  if (!response.ok) {
    const detail = describeRouterError(payload) ?? (text.slice(0, 500) || response.statusText);
    throw new LyriaError(`Router returned HTTP ${response.status}: ${detail}`, 502, requestId);
  }

  const status = (payload as { status?: unknown })?.status;
  if (status !== "completed") {
    const detail = describeRouterError(payload);
    throw new LyriaError(
      `Generation did not complete (status: ${typeof status === "string" ? status : "missing"})${detail ? `: ${detail}` : "."}`,
      502,
      requestId,
    );
  }

  const block = findAudioBlock(payload);
  if (!block) {
    throw new LyriaError("Router response completed but contained no audio block.", 502, requestId);
  }

  return {
    audio: Uint8Array.from(Buffer.from(block.data, "base64")),
    mimeType: block.mimeType,
    creditsUsed,
    requestId,
  };
}
