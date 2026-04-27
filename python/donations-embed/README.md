# onefirstflock-donations-embed

Server-side Python SDK for the 1st Flock Donations Embed API.
Authenticates with a secret key (`sk_live_…` / `sk_test_…`), exposes
typed Pydantic models for every Customer SDK endpoint, and provides a
constant-time HMAC-SHA256 webhook signature verifier.

## Install

```bash
pip install onefirstflock-donations-embed
```

Customer install path is PyPI. This directory is the
**source-availability mirror** — it is populated by CI on every release
tag (`python/donations-embed/v*`) from the internal monorepo. The full
source for the most recent release will appear here once the CI mirror
has fired for the first time.

## Documentation

- <https://docs.1stflock.com/donations-embed/python>

## Reporting issues

Open an issue on the parent
[`gitlab.com/1st-flock/donations`](https://gitlab.com/1st-flock/donations)
repository and label it `python:donations-embed`.

## License

MIT — see [LICENSE](../../LICENSE) at the repo root.
