# Lyria 3.5

Type a prompt, generate a full song with Google Lyria 3.5 on Comfy Router, play it in the browser, download the MP3, and see how many credits it used.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FComfy-Org%2Fcomfy-examples%2Ftree%2Fmain%2Flyria-35&env=COMFY_API_KEY,DEMO_PASSCODE&envDescription=Enter+your+Comfy+API+key+and+a+passcode+for+the+demo.)

## Environment

| Variable | Required | Description |
| --- | --- | --- |
| `COMFY_API_KEY` | Yes | Comfy API key. Read only on the server and sent to Router as `X-API-Key`; it is never sent to the browser. |
| `COMFY_API_BASE` | No | Router base URL. Defaults to `https://stagingapi.comfy.org`. Set `https://api.comfy.org` for production. |
| `DEMO_PASSCODE` | In production | Shared passcode checked on the server before each generation. When the app runs in production mode (`next start`, Vercel) without it, the generate route refuses every request. |

## Run locally

Requires Node.js 22.6 or newer and a Comfy API key. Use staging for local testing.

```bash
cp .env.example .env.local
# Set COMFY_API_KEY (and optionally DEMO_PASSCODE) in .env.local
npm install
npm run dev
```

Open the local URL printed by Next.js, enter a prompt, and select **Generate**. A song usually takes about 25 seconds.

Run the tests (a mocked Router response, no credits used) with `npm test`.

## Deploy

Set the environment variables before the first deployment. Vercel applies variables only to new deployments, so a deployment made before they exist keeps refusing generation until you redeploy.

```bash
vercel link
vercel env add COMFY_API_KEY production
vercel env add DEMO_PASSCODE production
# For production Router: vercel env add COMFY_API_BASE production
vercel deploy --prod
```

You can also add them in the Vercel project's environment variable settings; redeploy afterwards. Keep keys in the Vercel project env, never in git.

A deployment spends Comfy credits from the configured account: every successful song is billed as one song, whatever its length. Share the passcode only with people who should be able to spend those credits.

## How it works

- [components/song-generator.tsx](components/song-generator.tsx) is the prompt form, audio player, download link, and credits readout. It posts to `/api/generate`.
- [app/api/generate/route.ts](app/api/generate/route.ts) runs on the server with `maxDuration = 300`, because Router answers synchronously and a song takes longer than the default function limit.
- [lib/generate-handler.ts](lib/generate-handler.ts) checks the passcode and rate limit, validates the prompt, and returns the MP3 bytes with the `X-Comfy-Credits-Used` and `X-Comfy-Request-Id` headers from Router.
- [lib/lyria.ts](lib/lyria.ts) calls `POST {COMFY_API_BASE}/v2/models/gemini-interactions/lyria-3.5` with `{"input": "<prompt>", "response_modalities": ["audio"]}` and a 240 second timeout, then decodes the base64 MP3 from the first `type: "audio"` block in `steps[].content[]`. Any response that is not `status: "completed"` with an audio block is reported as an error.

The form only has a prompt. Router documents no first-class negative prompt, seed, or duration field for Lyria 3.5, so the app does not expose them.

## Abuse protection

- `DEMO_PASSCODE` is the real guard. It is compared on the server before Router is called.
- The generate route also allows 5 requests per IP address every 10 minutes. That counter lives in memory, so each serverless instance keeps its own count and it resets on cold starts. Treat it as a speed bump, not a limit you can rely on.
