# donations-embed CDN router

Serves the @1st-flock/donations-embed JS bundle at immutable, versioned URLs,
and the give frame a live-stream player opens for giving, on three hostnames:

| Host | Serves |
|---|---|
| `payments.1stflock.com` | the bundle, and the live give frame (`pk_live_` keys) |
| `sandbox.payments.1stflock.com` | the bundle, and the sandbox give frame (`pk_test_` keys) |
| `embed.1stflock.com` | the bundle only (the legacy single host) |

It runs in Kubernetes as the `donations-sdk-router` Deployment in `flock-prod`:
CloudFront, then the internal load balancer (one host rule for all three
names), then three pods across zones. It reads the bundles from the
`donations-sdk-cdn` bucket over R2's S3 API, with a credential that can only
read that bucket, and keeps every immutable object it has served in memory.
The code is the same `fetch` handler it was as a Cloudflare Worker; `src/host`
runs it as an HTTP service.

## URL contract

| URL pattern | What it returns | Cache |
|-------------|-----------------|-------|
| `GET /v1.2.3/donations-embed.js`     | Exact `1.2.3` bundle bytes  | `public, max-age=31536000, immutable` |
| `GET /v1.2.3/donations-embed.js.map` | Sourcemap for `1.2.3`       | `public, max-age=31536000, immutable` |
| `GET /sri/v1.2.3.json`               | SRI manifest for `1.2.3`    | `public, max-age=31536000, immutable` |
| `GET /sbom/v1.2.3.json`              | SBOM for `1.2.3`            | `public, max-age=31536000, immutable` |
| `GET /v1.js`                         | Latest GA in the `1.x` line | `public, max-age=300, s-maxage=300`   |
| `GET /v1/donations-embed.js`         | Same alias, long form       | `public, max-age=300, s-maxage=300`   |
| `GET /v1/give`, `GET /v1.2.3/give`   | The give frame (payments hosts only) | `no-store` |
| `GET /health`                        | The process is up (the kubelet's probes) | `no-store` |
| `GET /healthz`                       | The v1 alias resolves to a bundle in the bucket (the external check) | `no-store` |
| Anything else                        | `404 {"error":"not found"}` | `no-store` |

`HEAD` and `OPTIONS` are supported on every route (HEAD for SRI verification by
clients; OPTIONS for CORS preflight). All other methods return `405`.

CORS is open: `Access-Control-Allow-Origin: *`. The bundle is intended to be
loaded by any host page (`<script src="https://embed.1stflock.com/v1.js">`).

Error bodies never name the upstream storage / proxy / hosting vendor.
That detail belongs in internal logs, not in customer-visible responses.

## Object store layout

Bucket: `donations-sdk-cdn`.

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

## Publishing a new version

A release tag does this: `publish:r2:donations-sdk` in `.gitlab-ci.yml` uploads
the four objects and then moves the alias. By hand, for an operator:

```sh
# Upload the bundle, sourcemap, SRI manifest, SBOM:
wrangler r2 object put donations-sdk-cdn/donations-embed/v1.2.3/donations-embed.js \
  --file=./dist/donations-embed.js \
  --content-type='application/javascript'

wrangler r2 object put donations-sdk-cdn/donations-embed/v1.2.3/donations-embed.js.map \
  --file=./dist/donations-embed.js.map \
  --content-type='application/json'

wrangler r2 object put donations-sdk-cdn/donations-embed/sri/v1.2.3.json \
  --file=./dist/sri.json \
  --content-type='application/json'

wrangler r2 object put donations-sdk-cdn/donations-embed/sbom/v1.2.3.json \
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
echo -n '1.2.3' | wrangler r2 object put donations-sdk-cdn/donations-embed/latest/v1.txt \
  --pipe \
  --content-type='text/plain'
```

The router re-reads the alias every 30 seconds and browsers keep `/v1.js` for
300, so the new version is live everywhere within about 5 minutes. If you need to roll back, write the previous version string
back to the same key — there is no separate undo.

## Rollback

```sh
echo -n '1.2.2' | wrangler r2 object put donations-sdk-cdn/donations-embed/latest/v1.txt \
  --pipe \
  --content-type='text/plain'
```

The exact-version URLs `/v1.2.2/donations-embed.js` and `/v1.2.3/donations-embed.js`
both keep working forever — only the alias points back. Customers who have
pinned to a specific version are unaffected.

## Local development

```sh
CI=true pnpm install --ignore-workspace
pnpm test         # vitest: the router, the give-frame policy, and the host
pnpm typecheck    # tsc --noEmit
pnpm build        # dist/server.mjs, what the image runs
```

To run it against the real bucket, with a read-only credential:

```sh
R2_ACCOUNT_ID=… R2_BUCKET=donations-sdk-cdn R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… \
  node dist/server.mjs
curl -H 'Host: payments.1stflock.com' localhost:8080/v1/give
```

## Deploying

A push to `main` builds the image (`flock/donations-sdk-router` in ECR), scans
it, and pins its digest on `deploy/prod`; Argo CD rolls it out from there
(`deploy/values*.yaml`, and the ApplicationSet in
`pipelines/argocd/clusters/1stflock`). There is no dev deployment. A release
tag does not redeploy the router: it publishes bundles, and the running router
serves whatever the alias names.

## Related

- Infrastructure: the edge (CloudFront, certificate, load balancer, DNS) in
  `infrastructure/platform`; the bucket and the read credential in
  `infrastructure/src`.
- Design spec: `cms/docs/specs/2026-04-24-donations-embed-design.md` §6.6
