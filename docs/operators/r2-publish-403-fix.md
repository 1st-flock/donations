# R2 publish 403 — operator fix

## Symptom

The `publish:r2:donations-embed` job fails with:

```
✘ [ERROR] Failed to fetch /accounts/8b2ff71cd5f3dc190533e77181756cd7/r2/buckets/donations-embed-cdn/objects/donations-embed/vX.Y.Z/donations-embed.js - 403: Forbidden
```

Authentication itself succeeds — `wrangler whoami` returns the
`1st Flock, LLC` account — but the upload is rejected. The
`CLOUDFLARE_API_TOKEN` CI variable lacks the R2 write scope for the
`donations-embed-cdn` bucket.

## Fix (one-time, ~3 minutes)

1. Open https://dash.cloudflare.com/profile/api-tokens
2. Find the token whose value matches the `CLOUDFLARE_API_TOKEN` CI
   variable (named e.g. `donations-r2-publish` or similar).
3. Edit it. In **Permissions** ensure these rows exist:
   - `Account` → `Workers R2 Storage` → `Edit`
   - `Account` → `Workers Scripts` → `Edit` *(only if the same
     token is also used for Worker deploys; otherwise skip)*
4. In **Account Resources** scope the token to
   `1st Flock, LLC (8b2ff71cd5f3dc190533e77181756cd7)`.
5. (Optional but recommended) In **Zone Resources** add
   `Specific zone → 1stflock.com` if zone-scoped operations are
   needed; otherwise leave at `All zones`.
6. Click **Continue to summary** → **Update token**.
7. The token VALUE does not change on a permission edit, so the
   GitLab CI variable does NOT need to be re-set.
8. Re-run the failed `publish:r2:donations-embed` job from the
   GitLab pipeline view (no need to re-tag).

## If the token value DID need to rotate

If you instead chose to issue a new token (for example because the
old one's expiry date is approaching), update the CI variable in
GitLab:

1. https://gitlab.com/1st-flock/donations/-/settings/ci_cd
2. **Variables** → find `CLOUDFLARE_API_TOKEN` → **Edit** → paste
   new token → **Save** (keep `Masked = on`, `Protected = on`).
3. Re-run the failed job.

## Verification

After the next `publish:r2:donations-embed` run, the job log should
end with:

```
[publish:r2]   stored — etag-XXXXXXXX
[publish:r2] PUBLISHED 4 objects under donations-embed-cdn/donations-embed/vX.Y.Z/
```

and the four objects should be visible at:

```
$ AWS_PROFILE=1stflock aws s3 ls s3://donations-embed-cdn/donations-embed/vX.Y.Z/ \
    --endpoint-url https://8b2ff71cd5f3dc190533e77181756cd7.r2.cloudflarestorage.com
```

## Why this happened

This was the FIRST live R2 publish — every prior tag (v1.0.0,
v1.0.1, v1.1.0, v1.1.1) only ran the `test:r2-publish:dry-run` job
which exercises the URL signing logic but never makes a real PUT.
The token was provisioned with `Read` scope only at the time it was
created, on the assumption that it would be used solely for the
dry-run path. Adding `Edit` is a one-line permission grant in the
dashboard.
