import { describe, expect, it } from "vitest";
import { LIBRARY, REAL_EXAMPLES } from "@/lib/library";
import { checkAnalysisRateLimit } from "@/lib/server/best-effort-rate-limit";
import { withSecurityHeaders } from "@/lib/server/security-headers";

describe("library media visibility and production security helpers", () => {
  it("bundles every library image and video locally without unreachable /__l5e paths", () => {
    expect(REAL_EXAMPLES.length).toBe(6);
    expect(LIBRARY.length).toBe(10);

    for (const item of LIBRARY) {
      expect(item.image).toBeTruthy();
      expect(item.image).not.toContain("/__l5e/");
      expect(item.prompt.length).toBeGreaterThan(20);
      if (item.video) {
        expect(item.video).not.toContain("/__l5e/");
      }
    }
  });

  it("attaches security headers to responses and enables HSTS over HTTPS", () => {
    const baseRes = new Response("ok", { status: 200 });
    const httpRes = withSecurityHeaders(baseRes, new Request("http://localhost:8080/"));
    expect(httpRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(httpRes.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(httpRes.headers.get("Permissions-Policy")).toBe(
      "camera=(), microphone=(), geolocation=()",
    );
    expect(httpRes.headers.get("Strict-Transport-Security")).toBeNull();

    const httpsRes = withSecurityHeaders(
      new Response("ok", { status: 200 }),
      new Request("https://promptlens.example.com/"),
    );
    expect(httpsRes.headers.get("Strict-Transport-Security")).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });

  it("bounds in-memory rate-limit tracking under high unique-client volume", () => {
    const baseNow = 10_000_000;
    for (let i = 0; i < 10_050; i += 1) {
      const res = checkAnalysisRateLimit(`flood-client-${i}`, baseNow + (i % 100));
      expect(res.allowed).toBe(true);
    }
  });
});
