# donations-embed CDN router

Worker that fronts the `donations-embed-cdn` object store and serves the
@1st-flock/donations-embed JS bundle at immutable, versioned URLs from
`embed.1stflock.com`.

The Worker is owned by Terraform (`infrastructure/src/donations_embed_cdn.tf`);
the source code is uploaded by `wrangler deploy` from the donations-embed
release pipeline (Plan 9A). Terraform manages the resource lifecycle and the
R2 binding; Wrangler manages the script bytes.

## URL contract

| URL pattern | What it returns | Cache |
|-------------|-----------------|-------|
| `GET /v1.2.3/donations-embed.js`     | Exact `1.2.3` bundle bytes  | `public, max-age=31536000, immutable` |
| `GET /v1.2.3/donations-embed.js.map` | Sourcemap for `1.2.3`       | `public, max-age=31536000, immutable` |
| `GET /sri/v1.2.3.json`               | SRI manifest for `1.2.3`    | `public, max-age=31536000, immutable` |
| `GET /sbom/v1.2.3.json`              | SBOM for `1.2.3`            | `public, max-age=31536000, immutable` |
| `GET /v1.js`                         | Latest GA in the `1.x` line | `public, max-age=300, s-maxage=300`   |
| `GET /v1/donations-embed.js`         | Same alias, long form       | `public, max-age=300, s-maxage=300`   |
| Anything else                        | `404 {"error":"not found"}` | `no-store` |

`HEAD` and `OPTIONS` are supported on every route (HEAD for SRI verification by
clients; OPTIONS for CORS preflight). All other methods return `405`.

CORS is open: `Access-Control-Allow-Origin: *`. The bundle is intended to be
loaded by any host page (`<script src="https://embed.1stflock.com/v1.js">`).

Error bodies never name the upstream storage / proxy / hosting vendor.
That detail belongs in internal logs, not in customer-visible responses.

## Object store layout

Bucket: `donations-embed-cdn`.

```
donations-embed/
  v1.0.0/donations-embed.js
  v1.0.0/donations-embed.js.map
  v1.0.1/donations-embed.js
  v1.0.1/donations-embed.js.map
  sri/
    v1.0.0.json
    v1.0.1.json
  sbom/
    v1.0.0.json
    v1.0.1.json
  latest/
    v1.txt   ← contents are a literal version string ("1.0.1\n"),
             ← rewritten atomically on every release-promote
    v2.txt   ← (added when v2 ships)
```

The `latest/v<MAJOR>.txt` files are the only mutable objects in the bucket.
Every other path is content-addressed by version and treated as write-once.

## Publishing a new version (manual; until Plan 9A automates this)

```sh
# Upload the bundle, sourcemap, SRI manifest, SBOM:
wrangler r2 object put donations-embed-cdn/donations-embed/v1.2.3/donations-embed.js \
  --file=./dist/donations-embed.js \
  --content-type='application/javascript'

wrangler r2 object put donations-embed-cdn/donations-embed/v1.2.3/donations-embed.js.map \
  --file=./dist/donations-embed.js.map \
  --content-type='application/json'

wrangler r2 object put donations-embed-cdn/donations-embed/sri/v1.2.3.json \
  --file=./dist/sri.json \
  --content-type='application/json'

wrangler r2 object put donations-embed-cdn/donations-embed/sbom/v1.2.3.json \
  --file=./dist/sbom.json \
  --content-type='application/json'
```

After the four objects are uploaded, smoke-test:

```sh
curl -fsSI https://embed.1stflock.com/v1.2.3/donations-embed.js
curl -fsSI https://embed.1stflock.com/sri/v1.2.3.json
```

## Promoting a version to the major-line alias

This is the only step that affects existing customers. Do it last, only after
the smoke test above passes, and only when the version has finished its
canary / rollout window.

```sh
echo -n '1.2.3' | wrangler r2 object put donations-embed-cdn/donations-embed/latest/v1.txt \
  --pipe \
  --content-type='text/plain'
```

Edge cache TTL on `/v1.js` is 300 seconds, so the new version is live globally
within 5 minutes. If you need to roll back, write the previous version string
back to the same key — there is no separate undo.

## Rollback

```sh
echo -n '1.2.2' | wrangler r2 object put donations-embed-cdn/donations-embed/latest/v1.txt \
  --pipe \
  --content-type='text/plain'
```

The exact-version URLs `/v1.2.2/donations-embed.js` and `/v1.2.3/donations-embed.js`
both keep working forever — only the alias points back. Customers who have
pinned to a specific version are unaffected.

## Local development

```sh
pnpm install
pnpm dev          # wrangler dev — local edge with the R2 binding mocked
pnpm test         # vitest
pnpm typecheck    # tsc --noEmit
```

`pnpm dev` requires logging in with `wrangler login` first. The local R2
binding is provided by Miniflare (the in-process emulator wrangler bundles).

## Deploying

```sh
pnpm deploy
```

This is what CI runs at the end of the donations-embed release pipeline (Plan
9A). Terraform must have already created the script resource (otherwise
wrangler will create one without the R2 binding and the next `terraform apply`
will reset its bindings).

## Related

- Terraform: [`../../donations_embed_cdn.tf`](../../donations_embed_cdn.tf)
- Design spec: `cms/docs/specs/2026-04-24-donations-embed-design.md` §6.6
- Future work: Plan 9A — automate publish + promote from CI
