/**
 * Page extractors. `readability` fetches pages ourselves (robots.txt, rate limit, 15 s, 2 MB via
 * PoliteFetcher) and keeps only the main text; Tavily extract is the fallback for pages we cannot read
 * (e.g. pages that need JavaScript: no headless browser in this phase).
 */
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import type { Db } from "../db/client";
import { aiUsage } from "../db/schema";
import { PoliteFetcher, WebError } from "../web/fetcher";
import type { TavilyClient } from "./tavily";

export type ExtractedPage = { url: string; rawContent: string; title?: string };
export type ExtractFailure = { url: string; error: string; code?: string };
export type ExtractOutcome = { results: ExtractedPage[]; failed: ExtractFailure[] };

export interface Extractor {
  readonly name: "readability" | "tavily";
  extract(urls: string[]): Promise<ExtractOutcome>;
}

/** Below this much main text a page is treated as unreadable (likely rendered by JavaScript). */
export const MIN_READABLE_CHARS = 400;

function charsetOf(contentType: string, head: string): string {
  const fromHeader = /charset=([\w-]+)/i.exec(contentType)?.[1];
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  return (fromHeader ?? fromMeta ?? "utf-8").toLowerCase();
}

export function decodeHtml(body: Buffer, contentType: string): string {
  const head = body.subarray(0, 2048).toString("latin1");
  try {
    return new TextDecoder(charsetOf(contentType, head)).decode(body);
  } catch {
    return body.toString("utf8");
  }
}

/** Main text of an HTML page via Readability on a linkedom DOM. Null when not readable. */
export function readableText(html: string, url: string): { title: string; text: string } | null {
  const { document } = parseHTML(html);
  try {
    // Readability resolves relative links against the document URL.
    Object.defineProperty(document, "baseURI", { value: url, configurable: true });
  } catch {
    /* ignore */
  }
  const article = new Readability(document as unknown as Document, { charThreshold: 300 }).parse();
  const text = (article?.textContent ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length < MIN_READABLE_CHARS) return null;
  return { title: (article?.title ?? "").trim(), text };
}

export function createReadabilityExtractor(fetcher: PoliteFetcher): Extractor {
  return {
    name: "readability",
    async extract(urls) {
      const out: ExtractOutcome = { results: [], failed: [] };
      for (const url of urls) {
        try {
          const page = await fetcher.get(url);
          if (page.contentType && !/html|xml/i.test(page.contentType)) {
            out.failed.push({ url, error: `không phải trang HTML (${page.contentType})` });
            continue;
          }
          const r = readableText(decodeHtml(page.body, page.contentType), page.url);
          if (!r) out.failed.push({ url, error: "không đọc được nội dung chính (có thể cần JavaScript)" });
          else out.results.push({ url, rawContent: r.text, title: r.title });
        } catch (err) {
          out.failed.push(
            err instanceof WebError
              ? { url, error: err.message, code: err.code }
              : { url, error: `lỗi: ${(err as Error).message}` },
          );
        }
      }
      return out;
    },
  };
}

export function createTavilyExtractor(tavily: TavilyClient): Extractor {
  return {
    name: "tavily",
    async extract(urls) {
      const r = await tavily.extract(urls);
      return { results: r.results, failed: r.failed };
    },
  };
}

/** Logs one ai_usage row per readability extraction (0 credits), so re-runs can be audited. */
export function withExtractorLogging(
  ex: Extractor,
  ctx: { db: Db; workspaceId: number; step: string; jobId?: number | null },
): Extractor {
  if (ex.name !== "readability") return ex;
  return {
    name: ex.name,
    async extract(urls) {
      const started = Date.now();
      const r = await ex.extract(urls);
      const ms = Math.round((Date.now() - started) / Math.max(1, urls.length));
      const rows = [
        ...r.results.map((p) => ({ url: p.url, ok: true, error: null as string | null, outputChars: p.rawContent.length })),
        ...r.failed.map((f) => ({ url: f.url, ok: false, error: f.error.slice(0, 500), outputChars: 0 })),
      ];
      if (rows.length) {
        ctx.db
          .insert(aiUsage)
          .values(
            rows.map((row) => ({
              workspaceId: ctx.workspaceId,
              step: ctx.step,
              provider: "readability",
              model: "extract",
              credits: 0,
              costUsd: 0,
              isPaid: false,
              ok: row.ok,
              error: row.error,
              inputChars: row.url.length,
              outputChars: row.outputChars,
              durationMs: ms,
              jobId: ctx.jobId ?? null,
            })),
          )
          .run();
      }
      return r;
    },
  };
}
