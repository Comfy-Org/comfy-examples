"use client";

import { type FormEvent, useEffect, useState } from "react";

type Song = { url: string; creditsUsed: string | null; requestId: string | null };

async function readError(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const payload = JSON.parse(text) as { error?: string; requestId?: string };
    if (payload.error) return payload.requestId ? `${payload.error} (request ${payload.requestId})` : payload.error;
  } catch {
    // Fall through to the raw text.
  }
  return `HTTP ${response.status}: ${text.slice(0, 300) || response.statusText}`;
}

export function SongGenerator({ passcodeRequired }: { passcodeRequired: boolean }) {
  const [prompt, setPrompt] = useState("");
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [song, setSong] = useState<Song | null>(null);

  useEffect(() => () => {
    if (song) URL.revokeObjectURL(song.url);
  }, [song]);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!prompt.trim()) {
      setError("Enter a prompt.");
      return;
    }
    if (passcodeRequired && !passcode) {
      setError("Enter the passcode.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, passcode }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const audio = await response.blob();
      setSong({
        url: URL.createObjectURL(audio),
        creditsUsed: response.headers.get("x-comfy-credits-used"),
        requestId: response.headers.get("x-comfy-request-id"),
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <header className="masthead">
        <h1>Lyria 3.5</h1>
        <p className="lede">Describe a song and Lyria 3.5 on Comfy Router writes and performs it. Each song uses Comfy credits.</p>
      </header>

      <form className="panel" onSubmit={generate}>
        <label className="section-label" htmlFor="prompt">PROMPT</label>
        <textarea
          id="prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="A short upbeat instrumental acoustic guitar loop, clean and simple."
          rows={5}
          maxLength={2000}
          disabled={busy}
        />
        {passcodeRequired && (
          <>
            <label className="section-label" htmlFor="passcode">PASSCODE</label>
            <input
              id="passcode"
              type="password"
              value={passcode}
              onChange={(event) => setPasscode(event.target.value)}
              autoComplete="current-password"
              disabled={busy}
            />
          </>
        )}
        <button type="submit" disabled={busy}>
          {busy ? "Generating…" : "Generate"} <span>→</span>
        </button>
        <p className={`status${error ? " is-error" : ""}`} role="status">
          {error ?? (busy ? "Composing your song. This usually takes about 25 seconds." : "")}
        </p>
      </form>

      {song && (
        <section className="result">
          <p className="section-label">YOUR SONG</p>
          <audio controls src={song.url} />
          <dl>
            <dt>Credits used</dt>
            <dd>{song.creditsUsed ?? "not reported"}</dd>
            {song.requestId && (
              <>
                <dt>Request id</dt>
                <dd>{song.requestId}</dd>
              </>
            )}
          </dl>
          <a href={song.url} download="lyria-35.mp3">Download MP3</a>
        </section>
      )}
    </main>
  );
}
