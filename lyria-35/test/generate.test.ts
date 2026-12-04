import assert from "node:assert/strict";
import test from "node:test";
import { handleGenerate, type GenerateEnv } from "../lib/generate-handler.ts";
import { findAudioBlock, generateSong, LyriaError, lyriaUrl } from "../lib/lyria.ts";
import { clientIp, passcodeMatches, RateLimiter } from "../lib/protection.ts";

const MP3 = Buffer.from("ID3\u0004\u0000fake-mp3-frames");

// Mirrors the shape of a completed Router Lyria 3.5 interaction.
function completedInteraction() {
  return {
    object: "interaction",
    model: "lyria-3.5",
    status: "completed",
    steps: [
      { content: [{ type: "text", text: "[[A0]] Intro" }] },
      { content: [{ type: "audio", mime_type: "audio/mpeg", data: MP3.toString("base64") }] },
    ],
  };
}

type Call = { url: string; init: RequestInit };

function mockFetch(response: () => Response, calls: Call[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return response();
  }) as typeof fetch;
}

function request(body: unknown, ip = "203.0.113.7") {
  return new Request("http://localhost/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": `${ip}, 10.0.0.1` },
    body: JSON.stringify(body),
  });
}

const env: GenerateEnv = { COMFY_API_KEY: "test-key", NODE_ENV: "test" };

test("successful generation calls Router and returns the MP3 with credits", async () => {
  const calls: Call[] = [];
  const fetchImpl = mockFetch(
    () =>
      Response.json(completedInteraction(), {
        headers: { "X-Comfy-Credits-Used": "16.88", "x-comfy-request-id": "req-123" },
      }),
    calls,
  );

  const response = await handleGenerate(request({ prompt: "  guitar loop  " }), {
    env,
    limiter: new RateLimiter(),
    fetchImpl,
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "audio/mpeg");
  assert.equal(response.headers.get("x-comfy-credits-used"), "16.88");
  assert.equal(response.headers.get("x-comfy-request-id"), "req-123");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), MP3);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://stagingapi.comfy.org/v2/models/gemini-interactions/lyria-3.5");
  assert.equal(calls[0].init.method, "POST");
  const headers = new Headers(calls[0].init.headers);
  assert.equal(headers.get("x-api-key"), "test-key");
  assert.equal(headers.get("content-type"), "application/json");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    input: "guitar loop",
    response_modalities: ["audio"],
  });
});

test("COMFY_API_BASE overrides the staging default", () => {
  assert.equal(lyriaUrl("https://api.comfy.org/"), "https://api.comfy.org/v2/models/gemini-interactions/lyria-3.5");
  assert.equal(lyriaUrl(undefined), "https://stagingapi.comfy.org/v2/models/gemini-interactions/lyria-3.5");
});

test("Router HTTP errors surface status and message", async () => {
  const fetchImpl = mockFetch(() =>
    Response.json({ error: { message: "insufficient credits" } }, { status: 402, headers: { "x-comfy-request-id": "req-9" } }),
  );
  const response = await handleGenerate(request({ prompt: "song" }), { env, limiter: new RateLimiter(), fetchImpl });
  assert.equal(response.status, 502);
  const payload = await response.json();
  assert.match(payload.error, /HTTP 402: insufficient credits/);
  assert.equal(payload.requestId, "req-9");
});

test("a Router body that stalls past the timeout maps to 504 with the request ID", async () => {
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const signal = init?.signal as AbortSignal;
    const body = new ReadableStream({
      start(controller) {
        signal.addEventListener("abort", () => controller.error(signal.reason));
      },
    });
    return new Response(body, { headers: { "x-comfy-request-id": "req-slow" } });
  }) as typeof fetch;
  // AbortSignal.timeout() unrefs its timer; hold the event loop open so node:test does not cancel the test first.
  const keepAlive = setTimeout(() => {}, 10_000);
  try {
    await assert.rejects(
      generateSong({ prompt: "song", apiKey: "test-key", fetchImpl, timeoutMs: 20 }),
      (error: unknown) =>
        error instanceof LyriaError && error.status === 504 && error.requestId === "req-slow" && /did not respond/.test(error.message),
    );
  } finally {
    clearTimeout(keepAlive);
  }
});

test("non-completed status and missing audio are failures", async () => {
  const failed = mockFetch(() => Response.json({ status: "failed", error: "blocked by safety filter" }));
  let response = await handleGenerate(request({ prompt: "song" }), { env, limiter: new RateLimiter(), fetchImpl: failed });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /status: failed\): blocked by safety filter/);

  const noAudio = mockFetch(() =>
    Response.json({ status: "completed", steps: [{ content: [{ type: "text", text: "[[A0]]" }] }] }),
  );
  response = await handleGenerate(request({ prompt: "song" }), { env, limiter: new RateLimiter(), fetchImpl: noAudio });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /no audio block/);
});

test("validation and configuration errors never call Router", async () => {
  const calls: Call[] = [];
  const fetchImpl = mockFetch(() => Response.json(completedInteraction()), calls);
  const run = (body: unknown, overrides: GenerateEnv = {}) =>
    handleGenerate(request(body), { env: { ...env, ...overrides }, limiter: new RateLimiter(), fetchImpl });

  assert.equal((await run({ prompt: "   " })).status, 400);
  assert.equal((await run({ prompt: "x".repeat(2001) })).status, 400);
  assert.equal((await run({ prompt: "song" }, { COMFY_API_KEY: "" })).status, 500);
  assert.equal((await run({ prompt: "song", passcode: "nope" }, { DEMO_PASSCODE: "secret" })).status, 401);
  assert.equal((await run({ prompt: "song" }, { DEMO_PASSCODE: "secret" })).status, 401);
  assert.equal((await run({ prompt: "song" }, { NODE_ENV: "production" })).status, 503);
  assert.equal(calls.length, 0);

  assert.equal((await run({ prompt: "song", passcode: "secret" }, { DEMO_PASSCODE: "secret", NODE_ENV: "production" })).status, 200);
  assert.equal(calls.length, 1);
});

test("rate limit rejects requests past the per-IP budget", async () => {
  const calls: Call[] = [];
  const fetchImpl = mockFetch(() => Response.json(completedInteraction()), calls);
  const limiter = new RateLimiter(2, 60_000);
  const statuses = [];
  for (let i = 0; i < 3; i += 1) {
    statuses.push((await handleGenerate(request({ prompt: "song" }), { env, limiter, fetchImpl })).status);
  }
  assert.deepEqual(statuses, [200, 200, 429]);
  assert.equal(calls.length, 2);
  assert.equal((await handleGenerate(request({ prompt: "song" }, "198.51.100.1"), { env, limiter, fetchImpl })).status, 200);
});

test("rate limit window resets", () => {
  const limiter = new RateLimiter(1, 1000);
  assert.equal(limiter.take("a", 0).allowed, true);
  assert.equal(limiter.take("a", 500).allowed, false);
  assert.equal(limiter.take("a", 1000).allowed, true);
});

test("helpers", () => {
  assert.equal(findAudioBlock({ steps: "nope" }), null);
  assert.deepEqual(findAudioBlock({ steps: [{ content: [{ type: "audio", data: "QQ==" }] }] }), {
    data: "QQ==",
    mimeType: "audio/mpeg",
  });
  assert.equal(passcodeMatches("secret", "secret"), true);
  assert.equal(passcodeMatches("secret", "secret2"), false);
  assert.equal(passcodeMatches("secret", undefined), false);
  assert.equal(clientIp(new Headers({ "x-real-ip": "192.0.2.4" })), "192.0.2.4");
  assert.equal(clientIp(new Headers()), "unknown");
});
