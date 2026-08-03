import type { FastifyReply } from "fastify";
import { describe, expect, it } from "vitest";
import {
  applyLocalHtmlResponsePolicy,
  html,
  localHtmlSecurityHeaders,
  redactedText,
  renderHtmlDocument
} from "../../src/ui/html.js";

describe("Local HTML rendering helpers", () => {
  it("escapes dynamic text interpolated into HTML fragments", () => {
    const fragment = html`<p>${`<script>alert("xss" & 'quote')</script>`}</p>`;

    expect(fragment).toBe("<p>&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;quote&#39;)&lt;/script&gt;</p>");
    expect(fragment).not.toContain("<script>");
    expect(fragment).not.toContain('alert("xss"');
  });

  it("redacts secret-looking display values before escaping", () => {
    const token = "Bearer secret-token-123456789";
    const fragment = html`<pre>${redactedText({ authorization: token, label: "<safe label>" })}</pre>`;

    expect(fragment).toContain("[REDACTED]");
    expect(fragment).toContain("&lt;safe label&gt;");
    expect(fragment).not.toContain("secret-token");
    expect(fragment).not.toContain("<safe label>");
  });

  it("sets the local HTML response security policy headers", () => {
    const reply = new HeaderRecorder();

    applyLocalHtmlResponsePolicy(reply as unknown as FastifyReply);

    expect(reply.contentType).toBe("text/html; charset=utf-8");
    expect(reply.headers).toEqual({
      "cache-control": "no-store",
      "content-security-policy": localHtmlSecurityHeaders["Content-Security-Policy"],
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff"
    });
  });

  it("renders an offline document shell without external assets", () => {
    const document = renderHtmlDocument({
      title: `Approval <Review>`,
      body: html`<section><h1>${"Pending & safe"}</h1></section>`
    });

    expect(document).toContain("<title>Approval &lt;Review&gt;</title>");
    expect(document).toContain("<h1>Pending &amp; safe</h1>");
    expect(document).not.toMatch(/\s(?:src|href)=["']https?:\/\//iu);
    expect(document).not.toContain("<script");
  });
});

class HeaderRecorder {
  readonly headers: Record<string, string> = {};
  contentType?: string;

  header(name: string, value: string): this {
    this.headers[name.toLowerCase()] = value;
    return this;
  }

  type(value: string): this {
    this.contentType = value;
    return this;
  }
}
