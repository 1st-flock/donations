# OpenAPI codegen pipeline

This directory holds the **Plan 5B** code-generation pipeline that
produces typed API clients from `donations-embed/openapi.yaml`.

## Status

- **Hand-authored SDKs are canonical.** The customer-facing clients in
  `@1st-flock/donations-embed-node`, `@1st-flock/donations-embed-react`
  (and the future Python + Go SDKs) are written by hand and ship to
  customers as the supported, documented interface.
- **Generated output is a parallel, advisory artifact.** It is not
  consumed by the hand-authored SDKs at runtime. It exists for two
  reasons:
  1. **Spec drift detection** — every PR that touches `openapi.yaml`
     re-runs the generator and re-typechecks the hand-authored SDKs
     against the generated types so a missed update fails CI.
  2. **Best-effort customer clients in non-first-class languages** —
     customers who want a Java, C#, Ruby, etc. client can fork the
     generated output as a starting point.

## Directory layout

```
codegen/
├── README.md            # this file
├── run.sh               # runs openapi-generator-cli for all 3 langs
├── check-drift.sh       # v1.2: full drift detector (additive vs removing)
├── check-drift.test.sh  # bash test harness for check-drift.sh
├── _classify_diff.py    # AST/regex helper: semantic per-file classifier
├── typescript-axios.json
├── python.json
├── go.json
└── snapshots/           # committed baseline for drift detection
    ├── README.md        # snapshot lifecycle docs
    └── v<version>/      # one directory per pinned API contract version
```

The runner writes generated output to **`<worktree-root>/codegen-output/<lang>/`**
— that path is `.gitignore`d (the directory is regenerated on every CI
run, so committing it would only cause merge conflicts). Only the
`snapshots/` baseline is committed.

## Running locally

```bash
# From anywhere — the script chdirs to donations-embed/ itself.
bash donations-embed/codegen/run.sh
```

Output:

```
codegen-output/
├── typescript-axios/   # @1st-flock/donations-embed-node-generated
├── python/             # donations_embed_generated (asyncio)
└── go/                 # generated (Go submodule)
```

### Prerequisites

- **Node 18+** (for `npx`)
- **JDK 11+** on `PATH` (the openapi-generator-cli npm package shells out
  to a bundled OpenAPI Generator JAR — Java is the runtime, not Node)

If you don't have a JDK installed locally, that's fine — the GitHub
Action `openapi-codegen-drift.yml` runs the generator in CI on every PR
touching `openapi.yaml` or this directory, so drift is caught at PR
review time even if you can't reproduce the run locally.

## Cross-checking against hand-authored SDKs

For the TypeScript surface, run:

```bash
bash donations-embed/codegen/run.sh
diff -ru codegen-output/typescript-axios/models/ donations-embed-node/src/models/
```

Mismatches are expected (the hand-authored SDK has DX affordances the
generator doesn't emit), but missing models or fields signal the
hand-authored SDK has drifted from the spec.

## Drift detection (v1.2)

`check-drift.sh` is the workhorse — it regenerates types and diffs them
against the committed snapshot at `snapshots/v<spec-version>/`,
classifying every change as additive (passes) or removing (fails).

```bash
# Run locally (or via pnpm script):
bash donations-embed/codegen/check-drift.sh
pnpm --filter @1st-flock/donations-embed check-drift

# Run the test harness (covers bootstrap, clean, additive, removing):
bash donations-embed/codegen/check-drift.test.sh
```

See `snapshots/README.md` for the lifecycle (additive change vs
breaking change vs version bump).

## Generator version pinning

The first run of `run.sh` writes `donations-embed/openapitools.json`
with the bundled OpenAPI Generator JAR version (currently 7.21.0).
That file is committed so subsequent CI runs use the same JAR — without
the pin, an upstream generator release could silently change the
output and trigger a false-positive drift alert.

To upgrade the JAR version:

```bash
# Edit donations-embed/openapitools.json -> "version": "<new>"
bash donations-embed/codegen/run.sh
# Inspect the diff in codegen-output/, then commit if it looks right.
```

## Future work

- Make hand-authored SDKs depend on `*-generated/types.{ts,py,go}` so
  the spec is the single source of truth at compile time, not just at
  PR-review time.
- Add a `--update-snapshots` flag to `check-drift.sh` that combines
  the "delete v<old>/ + bootstrap v<new>/" steps into one command (so
  the version-bump workflow is a single invocation).

## Related plans

- **Plan 5B** — codegen pipeline (this directory)
- **Plan 5C/5D/5E** — hand-authored SDK implementations
- **Plan 9D4** — SRI verification of published bundles (different
  artifact, same drift-prevention philosophy)
