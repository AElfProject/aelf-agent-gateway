import type { FastifyReply } from "fastify";
import { redactSecrets } from "../domain/secret-redaction.js";

declare const htmlFragmentBrand: unique symbol;

export type HtmlFragment = string & { readonly [htmlFragmentBrand]: true };

export const localHtmlContentType = "text/html; charset=utf-8";

export const localHtmlSecurityHeaders = {
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
} as const;

export interface HtmlDocumentInput {
  title: unknown;
  body: HtmlFragment;
  lang?: string;
}

export function html(parts: TemplateStringsArray, ...values: unknown[]): HtmlFragment {
  let result = "";

  parts.forEach((part, index) => {
    result += part;
    if (index < values.length) {
      result += escapeHtml(values[index]);
    }
  });

  return toHtmlFragment(result);
}

export function joinHtml(fragments: readonly HtmlFragment[], separator: HtmlFragment = toHtmlFragment("")): HtmlFragment {
  return toHtmlFragment(fragments.join(separator));
}

export function escapeHtml(value: unknown): string {
  const text = value === undefined || value === null ? "" : String(value);
  let escaped = "";

  for (const character of text) {
    escaped += escapeHtmlCharacter(character);
  }

  return escaped;
}

export function redactedText(value: unknown): string {
  const redacted = redactSecrets(value);
  if (typeof redacted === "string") {
    return redacted;
  }

  return JSON.stringify(redacted);
}

export function renderHtmlDocument(input: HtmlDocumentInput): string {
  const lang = normalizeLanguage(input.lang);

  return [
    "<!doctype html>",
    `<html lang="${escapeHtml(lang)}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(input.title)}</title>`,
    "<style>",
    "body{font-family:system-ui,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;margin:0;color:#151515;background:#fafafa;}",
    "main{max-width:960px;margin:0 auto;padding:24px;}",
    "table{width:100%;border-collapse:collapse;}",
    "th,td{border-bottom:1px solid #ddd;padding:8px;text-align:left;vertical-align:top;}",
    "button{font:inherit;padding:8px 12px;border:1px solid #555;background:#fff;color:#151515;}",
    "</style>",
    "</head>",
    "<body>",
    `<main>${input.body}</main>`,
    "</body>",
    "</html>"
  ].join("");
}

export function applyLocalHtmlResponsePolicy(reply: FastifyReply): FastifyReply {
  reply.type(localHtmlContentType);
  for (const [name, value] of Object.entries(localHtmlSecurityHeaders)) {
    reply.header(name, value);
  }

  return reply;
}

function toHtmlFragment(value: string): HtmlFragment {
  return value as HtmlFragment;
}

function normalizeLanguage(value: string | undefined): string {
  if (value === undefined || value.trim().length === 0) {
    return "en";
  }

  return value.trim();
}

function escapeHtmlCharacter(character: string): string {
  switch (character) {
    case "&":
      return "&amp;";
    case "<":
      return "&lt;";
    case ">":
      return "&gt;";
    case '"':
      return "&quot;";
    case "'":
      return "&#39;";
    default:
      return character;
  }
}
