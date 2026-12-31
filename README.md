# PromptLens

PromptLens turns uploaded images, short videos, and ringtones into detailed recreation prompts. The site includes a copy-ready prompt library and does not require signup.

## Run locally

Use Node.js 24.15+ (24.x) and npm. From the repository root—the folder containing `package.json` and `src/routes/index.tsx`—run:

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

## Production deployment

Run `npm ci`, `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm audit` and `npm run build` before release. The default build targets Cloudflare. Supply server secrets at runtime. Missing keys return HTTP 503. Use a synthetic sample to verify each enabled media type with your provider before accepting traffic. Unit tests simulate providers.

Set `PUBLIC_ORIGIN` to the exact HTTPS origin without a trailing slash when a proxy terminates TLS. Set `TRUSTED_CLIENT_IP_HEADER` only if the edge replaces that header and users cannot reach the origin directly. Use `cf-connecting-ip` on a Cloudflare-only ingress or `x-real-ip` with the supplied Nginx configuration. Vercel defaults to x-real-ip. Otherwise clients share the unknown bucket (five attempts per minute per process). Each replica has its own memory. On serverless or multiple ingress nodes, enforce a shared API quota at the edge and set provider spending limits.

### Two Node processes behind one Nginx server

1. Build with `NITRO_PRESET=node-server npm run build`. Keep the entire .output directory.
2. Configure a process supervisor to restart each process on failure. Inject the same secrets, `PUBLIC_ORIGIN` and `TRUSTED_CLIENT_IP_HEADER=x-real-ip` into both. Run these as separate services.

   ```sh
   HOST=127.0.0.1 PORT=3101 node .output/server/index.mjs
   HOST=127.0.0.1 PORT=3102 node .output/server/index.mjs
   ```

3. In [deploy/promptlens.conf](deploy/promptlens.conf), replace the example hostname and TLS certificate paths. Include it in the Nginx http block, run `nginx -t` and reload. Keep ports 3101 and 3102 private. This template expects direct TLS connections without an additional proxy.
4. Check /, /library and /studio. Verify the sixth rapid API request returns 429 and Retry-After. Stop one process during a staging test and repeat the page checks. Restore it before release. The proxy uses passive failover and does not replay submitted POST requests after transmission.
5. Monitor 429 and 5xx rates, upstream latency, memory, disk space for temporary request bodies and provider quotas. Avoid logging uploads and keys. The eight concurrent API requests and five requests per minute per IP are starting limits. Tune against realistic media uploads and available memory. A single host or proxy remains a failure point.
