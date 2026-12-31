# PromptLens

PromptLens turns uploaded images, short videos, and ringtones into detailed recreation prompts. The site includes a copy-ready prompt library and does not require signup.

## Run locally

Use Node.js 22.12 or newer and npm. From the repository root—the folder containing `package.json` and `src/routes/index.tsx`—run:

```sh
npm ci
npm run dev
```

Open the local address printed in the terminal. The home page should be titled **PromptLens** and show the image, video, and audio upload experience. If a different site opens, check that the terminal is in this repository's root folder and that the browser address matches the URL printed by this dev server.

## AI API keys & automatic backup failover

Prompt generation runs server-side in [`src/lib/server/analyze.server.ts`](src/lib/server/analyze.server.ts) so your keys are never exposed to browsers. When multiple providers or comma-separated backup keys are configured, the server automatically rotates past rate limits (`429`) and temporary outages (`502`/`503`/`504`):

1. **Google AI Studio (`GEMINI_API_KEY` — Recommended free tier):** Supports images, video frames, and audio with dedicated per-key quota (`https://aistudio.google.com/apikey`).
2. **Groq (`GROQ_API_KEY` — Free fast vision backup):** Supports images and video frames using `qwen/qwen3.8-27b` (`https://console.groq.com/keys`).
3. **OpenRouter (`OPENROUTER_API_KEY`):** Supports images, video frames, and audio (`https://openrouter.ai/keys`).
4. **Backup keys:** You can pass multiple comma-separated keys in `GEMINI_API_KEY` / `GEMINI_API_KEYS`, `GROQ_API_KEY` / `GROQ_API_KEYS`, or `OPENROUTER_API_KEY` / `OPENROUTER_API_KEYS`.
5. **Online deployment:** Add these keys in your hosting provider's **Environment Variables / Secrets** settings (never commit `.env`, and never prefix secret keys with `VITE_`). For high-concurrency production traffic, also put Cloudflare WAF / Turnstile and a distributed rate limiter in front of `/api/public/analyze`, and use paid/higher-tier provider quotas.
