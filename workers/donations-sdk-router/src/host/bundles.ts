/**
 * The bundle bucket (donations-sdk-cdn), read over R2's S3 API.
 *
 * The router was written against the Workers R2 binding and uses a small part
 * of it: get() for an object's text or body, head() for its metadata, and on
 * each the etag, upload time and size. This provides exactly that.
 *
 * Every versioned object is immutable -- the release pipeline writes a version
 * once and never again -- so once read it is kept in memory and served from
 * there. The major-version pointer (latest/vN.txt) is the one object that
 * changes, on each release; it is re-read every POINTER_TTL_MS. A key that is
 * absent is never remembered as absent: a release uploads the bundle before it
 * moves the pointer, so a version that 404s now can exist a second later.
 */

import { GetObjectCommand, HeadObjectCommand, NoSuchKey, NotFound, S3Client } from "@aws-sdk/client-s3";

export interface BundleMetadata {
  size: number;
  httpEtag: string;
  uploaded: Date;
}

export interface BundleObject extends BundleMetadata {
  readonly body: ReadableStream<Uint8Array>;
  text(): Promise<string>;
}

export interface Bundles {
  get(key: string): Promise<BundleObject | null>;
  head(key: string): Promise<BundleMetadata | null>;
}

/** How long the major-version pointer is trusted before it is read again. */
export const POINTER_TTL_MS = 30_000;

/** Total bytes of immutable objects kept; a bundle is ~0.5MB, its map ~2MB. */
const CACHE_LIMIT_BYTES = 128 * 1024 * 1024;

interface Entry {
  bytes: Uint8Array;
  meta: BundleMetadata;
  expiresAt: number;
}

export interface R2BundlesOptions {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Tests pass a stand-in; otherwise a client for R2's S3 endpoint is built. */
  client?: Pick<S3Client, "send">;
  now?: () => number;
}

export function isPointer(key: string): boolean {
  return /\/latest\/v\d+\.txt$/.test(key);
}

export class R2Bundles implements Bundles {
  private readonly client: Pick<S3Client, "send">;
  private readonly now: () => number;
  private readonly cache = new Map<string, Entry>();
  private cachedBytes = 0;

  constructor(private readonly options: R2BundlesOptions) {
    this.now = options.now ?? Date.now;
    this.client =
      options.client ??
      new S3Client({
        region: "auto",
        endpoint: `https://${options.accountId}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
        // The chart turns dual-stack on for every AWS SDK client in the pod. It
        // does not apply to a custom endpoint, which is reachable over IPv6.
        useDualstackEndpoint: false,
      });
  }

  async get(key: string): Promise<BundleObject | null> {
    const entry = await this.load(key);
    return entry ? toObject(entry) : null;
  }

  async head(key: string): Promise<BundleMetadata | null> {
    const cached = this.fresh(key);
    if (cached) return cached.meta;
    try {
      const out = await this.client.send(new HeadObjectCommand({ Bucket: this.options.bucket, Key: key }));
      return metadataOf(out.ContentLength ?? 0, out.ETag, out.LastModified);
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  }

  private fresh(key: string): Entry | undefined {
    const entry = this.cache.get(key);
    if (entry && entry.expiresAt > this.now()) {
      // Map order is insertion order: re-inserting marks it most recently used.
      this.cache.delete(key);
      this.cache.set(key, entry);
      return entry;
    }
    if (entry) this.evict(key);
    return undefined;
  }

  private async load(key: string): Promise<Entry | null> {
    const cached = this.fresh(key);
    if (cached) return cached;
    let out;
    try {
      out = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: key }));
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
    const bytes = await out.Body!.transformToByteArray();
    const entry: Entry = {
      bytes,
      meta: metadataOf(bytes.byteLength, out.ETag, out.LastModified),
      expiresAt: isPointer(key) ? this.now() + POINTER_TTL_MS : Number.POSITIVE_INFINITY,
    };
    this.remember(key, entry);
    return entry;
  }

  private remember(key: string, entry: Entry): void {
    if (entry.bytes.byteLength > CACHE_LIMIT_BYTES) return;
    this.evict(key);
    this.cache.set(key, entry);
    this.cachedBytes += entry.bytes.byteLength;
    for (const oldest of this.cache.keys()) {
      if (this.cachedBytes <= CACHE_LIMIT_BYTES) break;
      this.evict(oldest);
    }
  }

  private evict(key: string): void {
    const entry = this.cache.get(key);
    if (!entry) return;
    this.cache.delete(key);
    this.cachedBytes -= entry.bytes.byteLength;
  }
}

function metadataOf(size: number, etag: string | undefined, uploaded: Date | undefined): BundleMetadata {
  // httpEtag is the quoted form, as the Workers binding gives it.
  const unquoted = (etag ?? "").replace(/^"|"$/g, "");
  return { size, httpEtag: `"${unquoted}"`, uploaded: uploaded ?? new Date(0) };
}

function toObject(entry: Entry): BundleObject {
  const { bytes, meta } = entry;
  return {
    ...meta,
    get body() {
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      });
    },
    text: async () => new TextDecoder().decode(bytes),
  };
}

function isMissing(err: unknown): boolean {
  if (err instanceof NoSuchKey || err instanceof NotFound) return true;
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === "NoSuchKey" || e.name === "NotFound" || e.$metadata?.httpStatusCode === 404;
}
