/**
 * Tiny HTTP wrapper around the embed API used by the smoke specs.
 *
 * Unlike the SDKs, this client is deliberately minimal — no retries, no
 * pagination helpers, no schemas — because the smoke is testing the API
 * surface itself; we don't want a smart client masking server bugs.
 */
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { URL } from "node:url";

export interface FetchOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  headers?: Record<string, string>;
  body?: unknown;
  /** Throw on non-2xx? Default true. */
  throwOnError?: boolean;
}

export interface FetchResult<T = unknown> {
  status: number;
  body: T;
  raw: string;
  headers: Record<string, string>;
}

/**
 * Execute one HTTP call and return parsed JSON. Uses node:http(s) directly
 * so the smoke has zero runtime dependencies beyond Playwright + Node.
 */
export async function call<T = unknown>(
  baseUrl: string,
  path: string,
  opts: FetchOptions = {},
): Promise<FetchResult<T>> {
  const fullUrl = new URL(path, baseUrl);
  const isHttps = fullUrl.protocol === "https:";
  const requestFn = isHttps ? httpsRequest : httpRequest;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(opts.headers ?? {}),
  };
  let bodyStr: string | undefined;
  if (opts.body !== undefined) {
    bodyStr = JSON.stringify(opts.body);
    headers["Content-Type"] = "application/json";
    headers["Content-Length"] = String(Buffer.byteLength(bodyStr, "utf8"));
  }
  return new Promise<FetchResult<T>>((resolve, reject) => {
    const req = requestFn(
      {
        method: opts.method ?? "GET",
        hostname: fullUrl.hostname,
        port: fullUrl.port || (isHttps ? 443 : 80),
        path: fullUrl.pathname + fullUrl.search,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let parsed: unknown = null;
          if (raw) {
            try {
              parsed = JSON.parse(raw);
            } catch {
              parsed = raw;
            }
          }
          const status = res.statusCode ?? 0;
          if (
            (opts.throwOnError ?? true) &&
            (status < 200 || status >= 300)
          ) {
            reject(
              new Error(
                `[smoke] ${opts.method ?? "GET"} ${fullUrl.toString()} ` +
                  `returned ${status}: ${raw.slice(0, 500)}`,
              ),
            );
            return;
          }
          // Normalise headers to a plain string-string record.
          const flatHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              flatHeaders[k] = v.join(", ");
            } else if (typeof v === "string") {
              flatHeaders[k] = v;
            }
          }
          resolve({
            status,
            body: parsed as T,
            raw,
            headers: flatHeaders,
          });
        });
      },
    );
    req.on("error", reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

/** Build the standard browser-cohort headers the SDK uses. */
export function pkHeaders(
  pk: string,
  origin: string,
): Record<string, string> {
  return {
    "X-Flock-Pk": pk,
    Origin: origin,
  };
}

/** Build the standard SDK-cohort (server-side) headers. */
export function skHeaders(sk: string): Record<string, string> {
  return {
    Authorization: `Bearer ${sk}`,
  };
}
