import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getClientIp,
  handleAnalyzeRequest,
  MAX_REQUEST_BODY_BYTES,
  parseApiKeys,
} from "@/lib/server/analyze.server";

const ORIGIN = "https://promptlens.example.com";

function makeJsonRequest(
  body: unknown,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
) {
  return new Request(`${ORIGIN}/api/public/analyze`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
}

describe("public analyze API security and OpenRouter integration", () => {
  const originalEnv = { ...process.env };
  let ipCounter = 0;
  const nextIp = () => `203.0.113.${++ipCounter}`;

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env["TRUSTED_CLIENT_IP_HEADER"] = "cf-connecting-ip";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected external request"));
    delete process.env["PUBLIC_ORIGIN"];
    delete process.env["OPENROUTER_API_KEY"];
    delete process.env["OPENROUTER_API_KEYS"];
    delete process.env["GEMINI_API_KEY"];
    delete process.env["GEMINI_API_KEYS"];
    delete process.env["GROQ_API_KEY"];
    delete process.env["GROQ_API_KEYS"];
    delete process.env["LOVABLE_API_KEY"];
    delete process.env["OPENROUTER_VISION_MODEL"];
    delete process.env["OPENROUTER_AUDIO_MODEL"];
    delete process.env["GEMINI_MODEL"];
    delete process.env["GROQ_VISION_MODEL"];
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("trusts only the configured ingress header and rejects proxy chains", () => {
    const req = new Request(ORIGIN, {
      headers: {
        "cf-connecting-ip": "1.1.1.1",
        "x-real-ip": "2.2.2.2",
        "x-forwarded-for": "3.3.3.3, 10.0.0.1",
      },
    });
    expect(getClientIp(req)).toBe("1.1.1.1");
    process.env["TRUSTED_CLIENT_IP_HEADER"] = "x-real-ip";
    expect(getClientIp(req)).toBe("2.2.2.2");
    process.env["TRUSTED_CLIENT_IP_HEADER"] = "x-forwarded-for";
    expect(getClientIp(req)).toBe("unknown");
    delete process.env["TRUSTED_CLIENT_IP_HEADER"];
    delete process.env["VERCEL"];
    expect(getClientIp(req)).toBe("unknown");
  });

  it("checks the external HTTPS origin when TLS terminates at the proxy", async () => {
    process.env["PUBLIC_ORIGIN"] = "https://public.example";
    expect(
      (await handleAnalyzeRequest(makeJsonRequest({}, { Origin: "https://public.example" })))
        .status,
    ).toBe(503);
    expect((await handleAnalyzeRequest(makeJsonRequest({}))).status).toBe(403);
  });

  it("rejects lookalike JSON types", async () => {
    expect(
      (await handleAnalyzeRequest(makeJsonRequest({}, { "Content-Type": "text/application/json" })))
        .status,
    ).toBe(415);
  });

  it("keeps unexpected provider errors private", async () => {
    process.env["OPENROUTER_API_KEY"] = "test";
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response('{"message":"private detail"}', { status: 400 }),
    );
    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
      ),
    );
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("private detail");
  });

  it("rejects cross-origin and cross-site requests with 403", async () => {
    const crossOrigin = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { Origin: "https://evil.example" },
      ),
    );
    expect(crossOrigin.status).toBe(403);

    const crossSite = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "Sec-Fetch-Site": "cross-site" },
      ),
    );
    expect(crossSite.status).toBe(403);
  });

  it("rejects non-JSON content types with 415 to prevent simple form CSRF", async () => {
    const res = await handleAnalyzeRequest(
      new Request(`${ORIGIN}/api/public/analyze`, {
        method: "POST",
        headers: { "Content-Type": "text/plain", Origin: ORIGIN },
        body: "{}",
      }),
    );
    expect(res.status).toBe(415);
  });

  it("rejects negative or oversized Content-Length headers", async () => {
    const negative = await handleAnalyzeRequest(makeJsonRequest({}, { "Content-Length": "-5" }));
    expect(negative.status).toBe(400);

    const tooLarge = await handleAnalyzeRequest(
      makeJsonRequest({}, { "Content-Length": String(MAX_REQUEST_BODY_BYTES + 1) }),
    );
    expect(tooLarge.status).toBe(413);
  });

  it("aborts and returns 413 when streamed body exceeds the 29 MB limit without Content-Length", async () => {
    process.env["OPENROUTER_API_KEY"] = "sk-or-test";
    const chunk = new Uint8Array(5_000_000).fill(97);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 6) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(chunk);
      },
    });

    const req = new Request(`${ORIGIN}/api/public/analyze`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        "cf-connecting-ip": nextIp(),
      },
      body: stream,
      duplex: "half",
    } as RequestInit);

    const res = await handleAnalyzeRequest(req);
    expect(res.status).toBe(413);
  });

  it("returns 503 when neither OPENROUTER_API_KEY nor LOVABLE_API_KEY is configured", async () => {
    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
      ),
    );
    expect(res.status).toBe(503);
    const data = (await res.json()) as { error: string };
    expect(data.error).toContain("OPENROUTER_API_KEY");
  });

  it("enforces per-IP rate limiting and returns Retry-After on the 6th request", async () => {
    process.env["OPENROUTER_API_KEY"] = "sk-or-test";
    const ip = nextIp();
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response('data: {"choices":[{"delta":{"content":"PROMPT:\\nok"}}]}\n\n', {
          status: 200,
        }),
    );

    for (let i = 0; i < 5; i += 1) {
      const ok = await handleAnalyzeRequest(
        makeJsonRequest(
          { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
          { "cf-connecting-ip": ip },
        ),
      );
      expect(ok.status).toBe(200);
    }

    const blocked = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": ip },
      ),
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("rejects malformed JSON and invalid media payloads with 400", async () => {
    process.env["OPENROUTER_API_KEY"] = "sk-or-test";
    const badJson = await handleAnalyzeRequest(
      makeJsonRequest("{bad json", { "cf-connecting-ip": nextIp() }),
    );
    expect(badJson.status).toBe(400);

    const badPayload = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["https://evil.example/ssrf.jpg"] },
        { "cf-connecting-ip": nextIp() },
      ),
    );
    expect(badPayload.status).toBe(400);
  });

  it("routes image and video frames to OpenRouter chat completions when OPENROUTER_API_KEY is set", async () => {
    process.env["OPENROUTER_API_KEY"] = "sk-or-v1-secret";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response('data: {"choices":[{"delta":{"content":"PROMPT:\\nsunlit"}}]}\n\n', {
        status: 200,
      }),
    );

    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        {
          kind: "video",
          images: ["data:image/jpeg;base64,YWJjZA==", "data:image/jpeg;base64,ZWZnaA=="],
        },
        { "cf-connecting-ip": nextIp() },
      ),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/event-stream");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const headers = init?.headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer sk-or-v1-secret");
    expect(headers["HTTP-Referer"]).toBe(ORIGIN);
    const payload = JSON.parse(String(init?.body)) as {
      model: string;
      stream: boolean;
      messages: { role: string; content: unknown }[];
    };
    expect(payload.model).toBe("openrouter/free");
    expect(payload.stream).toBe(true);
    expect(payload.messages[1]?.content).toEqual([
      { type: "text", text: "Analyze these still frames from one video." },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,YWJjZA==" } },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,ZWZnaA==" } },
    ]);
  });

  it("retries the next model when OpenRouter returns an inline SSE error after HTTP 200", async () => {
    process.env["OPENROUTER_API_KEY"] = "sk-or-test";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          ': OPENROUTER PROCESSING\n\ndata: {"error":{"code":503,"message":"content safety screening is temporarily unavailable"}}\n\n',
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response('data: {"choices":[{"delta":{"content":"PROMPT:\\nsafe"}}]}\n\n', {
          status: 200,
        }),
      );

    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
      ),
    );
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(await res.text()).toContain("PROMPT:\\nsafe");
  });

  it("routes audio clips to OpenRouter with input_audio", async () => {
    process.env["OPENROUTER_API_KEY"] = "sk-or-v1-secret";
    process.env["OPENROUTER_AUDIO_MODEL"] = "google/gemini-2.5-pro";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response('data: {"choices":[{"delta":{"content":"PROMPT:\\nchime"}}]}\n\n', {
        status: 200,
      }),
    );

    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "audio", audio: "YWJjZA==", format: "mp3" },
        { "cf-connecting-ip": nextIp() },
      ),
    );

    expect(res.status).toBe(200);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const payload = JSON.parse(String(init?.body)) as {
      model: string;
      messages: { content: unknown }[];
    };
    expect(payload.model).toBe("google/gemini-2.5-pro");
    expect(payload.messages[1]?.content).toEqual([
      {
        type: "text",
        text: "Analyze this ringtone or music clip and write a recreation prompt.",
      },
      { type: "input_audio", input_audio: { data: "YWJjZA==", format: "mp3" } },
    ]);
  });

  it("falls back across free OpenRouter models on 429/503 and returns 503 when all fail", async () => {
    process.env["OPENROUTER_API_KEY"] = "sk-or-test";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response('data: {"choices":[{"delta":{"content":"PROMPT:\\nrecovered"}}]}\n\n', {
          status: 200,
        }),
      );

    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
      ),
    );
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body)) as { model: string };
    expect(secondBody.model).toBe("google/gemma-4-31b-it:free");
  });

  it("supports GEMINI_API_KEY and falls back across Gemini models and to OpenRouter on rate limits", async () => {
    process.env["GEMINI_API_KEY"] = "AIza-test-key";
    process.env["OPENROUTER_API_KEY"] = "sk-or-fallback";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      // 1-4: All four default Gemini models return 429 rate limit
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "quota" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "quota" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "quota" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "quota" } }), { status: 429 }),
      )
      // 5: Automatically falls back to OpenRouter and succeeds
      .mockResolvedValueOnce(
        new Response('data: {"choices":[{"delta":{"content":"PROMPT:\\nfrom-openrouter"}}]}\n\n', {
          status: 200,
        }),
      );

    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
      ),
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toContain("PROMPT:\\nfrom-openrouter");
    expect(fetchSpy).toHaveBeenCalledTimes(5);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    );
    expect(fetchSpy.mock.calls[4]?.[0]).toBe("https://openrouter.ai/api/v1/chat/completions");
  });

  it("parses comma-separated backup keys and deduplicates them", () => {
    expect(parseApiKeys(' "k1" ', "k2, k1 , k3")).toEqual(["k1", "k2", "k3"]);
  });

  it("rotates across backup keys and falls back through Gemini -> Groq -> OpenRouter on rate limits", async () => {
    process.env["GEMINI_API_KEY"] = "gem-key-1";
    process.env["GEMINI_API_KEYS"] = "gem-key-2";
    process.env["GROQ_API_KEY"] = "groq-key-1";
    process.env["OPENROUTER_API_KEY"] = "or-key-1";

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      // 8 Gemini calls (2 keys * 4 default models) all rate-limited
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      // Groq succeeds on first model
      .mockResolvedValueOnce(
        new Response('data: {"choices":[{"delta":{"content":"PROMPT:\\nfrom-groq"}}]}\n\n', {
          status: 200,
        }),
      );

    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
      ),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("PROMPT:\\nfrom-groq");
    expect(fetchSpy).toHaveBeenCalledTimes(9);
    expect(fetchSpy.mock.calls[8]?.[0]).toBe("https://api.groq.com/openai/v1/chat/completions");
  });

  it("skips Groq for audio uploads and falls back directly from Gemini to OpenRouter", async () => {
    process.env["GEMINI_API_KEY"] = "gem-key-1";
    process.env["GROQ_API_KEY"] = "groq-key-1";
    process.env["OPENROUTER_API_KEY"] = "or-key-1";

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "429" } }), { status: 429 }),
      )
      .mockResolvedValueOnce(
        new Response('data: {"choices":[{"delta":{"content":"PROMPT:\\naudio-or"}}]}\n\n', {
          status: 200,
        }),
      );

    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "audio", audio: "YWJjZA==", format: "mp3" },
        { "cf-connecting-ip": nextIp() },
      ),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("PROMPT:\\naudio-or");
    expect(
      fetchSpy.mock.calls.every(
        (call) => call[0] !== "https://api.groq.com/openai/v1/chat/completions",
      ),
    ).toBe(true);
    expect(fetchSpy.mock.calls[4]?.[0]).toBe("https://openrouter.ai/api/v1/chat/completions");
  });

  it("supports GEMINI_API_KEY via Google's OpenAI-compatible endpoint", async () => {
    process.env["GEMINI_API_KEY"] = "AIza-test-key";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response('data: {"choices":[{"delta":{"content":"PROMPT:\\ngemini"}}]}\n\n', {
        status: 200,
      }),
    );

    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
      ),
    );

    expect(res.status).toBe(200);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    const headers = init?.headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer AIza-test-key");
  });

  it("falls back to Lovable AI Gateway when only LOVABLE_API_KEY is set", async () => {
    process.env["LOVABLE_API_KEY"] = "lovable-secret";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response('data: {"type":"response.output_text.delta","delta":"ok"}\n\n', {
        status: 200,
      }),
    );

    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
      ),
    );

    expect(res.status).toBe(200);
    const [url] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("https://ai.gateway.lovable.dev/v1/responses");
  });

  it("sanitizes upstream 401/402/403 and network errors without leaking keys", async () => {
    process.env["OPENROUTER_API_KEY"] = "sk-or-super-secret";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: "Invalid key sk-or-super-secret" } }), {
        status: 401,
      }),
    );

    const authFail = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
      ),
    );
    expect(authFail.status).toBe(503);
    const authJson = (await authFail.json()) as { error: string };
    expect(authJson.error).not.toContain("sk-or-super-secret");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: "Insufficient credits" } }), {
        status: 402,
      }),
    );
    const creditFail = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
      ),
    );
    expect(creditFail.status).toBe(503);
    const creditJson = (await creditFail.json()) as { error: string };
    expect(creditJson.error).toContain("openrouter/free");

    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("ECONNRESET"));
    const netFail = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
      ),
    );
    expect(netFail.status).toBe(502);
  });

  it("returns 499 when the client aborts the request", async () => {
    process.env["OPENROUTER_API_KEY"] = "sk-or-test";
    const controller = new AbortController();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      controller.abort();
      throw new DOMException("Aborted", "AbortError");
    });

    const res = await handleAnalyzeRequest(
      makeJsonRequest(
        { kind: "image", images: ["data:image/jpeg;base64,YWJjZA=="] },
        { "cf-connecting-ip": nextIp() },
        controller.signal,
      ),
    );
    expect(res.status).toBe(499);
  });
});
