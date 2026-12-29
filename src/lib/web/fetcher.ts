/**
 * Polite HTTP client for the source library (CLAUDE.md rule 3):
 * - obeys robots.txt (Disallow + Crawl-delay) for our user agent; a disallowed URL is never fetched;
 * - at most 1 request per second per host (or the Crawl-delay if larger);
 * - 15 s timeout, 2 MB body cap, redirects followed only within the same site.
 */
import robotsParser from "robots-parser";

/** Used only when no workspace user agent is given (tests, tools). Workspaces set theirs in Cài đặt. */
export const DEFAULT_USER_AGENT = "ContentPlatformBot/0.1";

/** Product token of a User-Agent ("TenThuongHieuBot/0.1 (+url)" -> "TenThuongHieuBot"), matched against robots.txt groups. */
export function uaToken(userAgent: string): string {
  return userAgent.split(/[/\s]/)[0] || "ContentPlatformBot";
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;
type Robot = ReturnType<typeof robotsParser>;

export type FetchedPage = { url: string; status: number; contentType: string; body: Buffer };

export type WebErrorCode = "robots_disallowed" | "http_error" | "too_large" | "timeout" | "network" | "cross_site_redirect";

export class WebError extends Error {
  readonly code: WebErrorCode;
  readonly status?: number;
  constructor(code: WebErrorCode, message: string, status?: number) {
    super(message);
    this.name = "WebError";
    this.code = code;
    this.status = status;
  }
}

export type PoliteFetcherOptions = {
  fetch?: FetchFn;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  minIntervalMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  log?: (msg: string) => void;
  /** The workspace's crawler User-Agent (`crawlerUserAgent`). */
  userAgent?: string;
};

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Same site = same host ignoring a leading "www.". */
export function sameSite(a: string, b: string): boolean {
  const strip = (h: string) => h.replace(/^www\./, "");
  return strip(hostOf(a)) === strip(hostOf(b)) && hostOf(a) !== "";
}

export class PoliteFetcher {
  private readonly doFetch: FetchFn;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly minIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly maxRedirects: number;
  private readonly log: (msg: string) => void;
  readonly userAgent: string;
  private readonly token: string;
  private readonly robots = new Map<string, Promise<Robot | "disallow_all">>();
  /** Origins whose robots.txt could not be fetched (network error or 5xx). */
  private readonly unreachable = new Set<string>();
  private readonly nextSlot = new Map<string, number>();
  /** Every URL actually requested (for tests and logs). */
  readonly requested: string[] = [];

  constructor(opts: PoliteFetcherOptions = {}) {
    this.doFetch = opts.fetch ?? ((url, init) => fetch(url, init));
    this.now = opts.now ?? (() => Date.now());
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.minIntervalMs = opts.minIntervalMs ?? 1000;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;
    this.maxRedirects = opts.maxRedirects ?? 5;
    this.log = opts.log ?? ((m) => console.log(m));
    this.userAgent = opts.userAgent ?? DEFAULT_USER_AGENT;
    this.token = uaToken(this.userAgent);
  }

  /** robots.txt for the URL's origin, cached. 4xx = allow all; network/5xx = disallow all (safe side). */
  private robotsFor(url: string): Promise<Robot | "disallow_all"> {
    const origin = new URL(url).origin;
    let p = this.robots.get(origin);
    if (!p) {
      p = (async () => {
        const robotsUrl = `${origin}/robots.txt`;
        try {
          const res = await this.rawGet(robotsUrl);
          if (res.status >= 500) {
            this.unreachable.add(origin);
            return "disallow_all";
          }
          if (res.status >= 400) return robotsParser(robotsUrl, "");
          return robotsParser(robotsUrl, res.body.toString("utf8"));
        } catch {
          this.unreachable.add(origin);
          return "disallow_all";
        }
      })();
      this.robots.set(origin, p);
    }
    return p;
  }

  /**
   * True when robots.txt of the URL's origin could not be read at all (network error or 5xx), so
   * "disallowed" really means "site unreachable" (used by the source check to word its reason).
   */
  async robotsUnreachable(url: string): Promise<boolean> {
    await this.robotsFor(url);
    return this.unreachable.has(new URL(url).origin);
  }

  async isAllowed(url: string): Promise<boolean> {
    const r = await this.robotsFor(url);
    if (r === "disallow_all") return false;
    return r.isAllowed(url, this.token) !== false;
  }

  async sitemapsFromRobots(url: string): Promise<string[]> {
    const r = await this.robotsFor(url);
    return r === "disallow_all" ? [] : r.getSitemaps();
  }

  private async crawlDelayMs(url: string): Promise<number> {
    const r = await this.robotsFor(url);
    const d = r === "disallow_all" ? undefined : r.getCrawlDelay(this.token);
    return Math.max(this.minIntervalMs, d ? Math.min(d, 30) * 1000 : 0);
  }

  /** Waits for this host's next free slot, then reserves the following one. */
  private async throttle(url: string, intervalMs: number): Promise<void> {
    const host = hostOf(url);
    const now = this.now();
    const slot = Math.max(now, this.nextSlot.get(host) ?? 0);
    this.nextSlot.set(host, slot + intervalMs);
    if (slot > now) await this.sleep(slot - now);
  }

  /** One request, no robots check (used for robots.txt itself), throttled, size-capped, no redirects. */
  private async rawGet(url: string, intervalMs = this.minIntervalMs): Promise<FetchedPage & { location?: string }> {
    await this.throttle(url, intervalMs);
    this.requested.push(url);
    let res: Response;
    try {
      res = await this.doFetch(url, {
        method: "GET",
        redirect: "manual",
        headers: { "User-Agent": this.userAgent, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      throw new WebError(name === "TimeoutError" || name === "AbortError" ? "timeout" : "network", `Không tải được ${url}`);
    }
    const location = res.headers.get("location") ?? undefined;
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > this.maxBytes) throw new WebError("too_large", `Trang quá lớn (${declared} byte): ${url}`);
    const body = await this.readCapped(res, url);
    return { url, status: res.status, contentType: res.headers.get("content-type") ?? "", body, location };
  }

  private async readCapped(res: Response, url: string): Promise<Buffer> {
    if (!res.body) return Buffer.alloc(0);
    const reader = res.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > this.maxBytes) {
        await reader.cancel();
        throw new WebError("too_large", `Trang vượt quá ${this.maxBytes} byte: ${url}`);
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }

  /**
   * GET with robots.txt enforcement on the URL and every redirect target. Redirects to another site
   * are refused. Throws WebError for disallowed URLs, HTTP errors and caps.
   */
  async get(url: string): Promise<FetchedPage> {
    let current = url;
    for (let hop = 0; hop <= this.maxRedirects; hop++) {
      if (!(await this.isAllowed(current))) {
        this.log(`[robots] Bỏ qua URL bị robots.txt chặn: ${current}`);
        throw new WebError("robots_disallowed", `robots.txt không cho phép tải: ${current}`);
      }
      const res = await this.rawGet(current, await this.crawlDelayMs(current));
      if (res.status >= 300 && res.status < 400 && res.location) {
        const next = new URL(res.location, current).toString();
        if (!sameSite(next, url)) {
          throw new WebError("cross_site_redirect", `Trang chuyển hướng sang site khác: ${next}`);
        }
        current = next;
        continue;
      }
      if (res.status >= 400) throw new WebError("http_error", `HTTP ${res.status}: ${current}`, res.status);
      return { url: current, status: res.status, contentType: res.contentType, body: res.body };
    }
    throw new WebError("http_error", `Quá nhiều lần chuyển hướng: ${url}`);
  }
}
