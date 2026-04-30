# Codegen snapshots

This directory holds the **frozen baseline** of the generated typed
clients for each pinned API version. The drift detector
(`../check-drift.sh`) diffs freshly-generated output against these
snapshots on every CI run that touches the spec or the codegen
pipeline, and fails any change that would break a customer pinned to
this API version.

## Why snapshots exist

The `donations-embed/openapi.yaml` file is the single source of truth
for the API contract. The TypeScript / Python / Go SDKs we ship are
hand-authored, but **what those SDKs are allowed to expose** is
constrained by the spec: every model and endpoint in the SDK must
correspond to a schema and operation in the spec.

Without a baseline, an engineer could remove a field from
`openapi.yaml`, regenerate types, and break every customer who had
imported that field — and CI would have no way to know that anything
load-bearing changed.

The drift detector pins the API surface at a known-good shape (the
snapshot) and refuses to merge a spec edit that would silently
remove or rename a generated symbol. To make a breaking change you
must explicitly bump the API version, delete the old snapshot, and
commit a fresh one — which is reviewed alongside the spec edit.

## Directory layout

```
snapshots/
├── README.md       # this file
└── v<major>.<minor>.<patch>/
    ├── typescript-axios/
    │   ├── models/      # one .ts per schema (interfaces + enums)
    │   └── api/         # one .ts per tag (typed endpoint methods)
    ├── python/
    │   └── models/      # one .py per schema (Pydantic class)
    └── go/
        └── model_*.go   # one .go per schema (struct + helpers)
```

The version directory name is taken from `info.version` in
`donations-embed/openapi.yaml`. It is **not** the same as the
`@1st-flock/donations-embed` npm package version — the npm package
version tracks the embeddable web component build cadence; the spec
version tracks the API contract.

## What lives in the snapshot

Only files that encode **schema shape** are tracked:

- TypeScript: `models/*.ts` and `api/*.ts`
- Python:     `donations_embed_generated/models/*.py`
- Go:         `model_*.go` (flat at the package root)

The runtime client scaffolding (`base.ts` / `configuration.ts` /
`common.ts` / `client.go` / `__init__.py` request helpers / etc.) is
**not** tracked. Those files change when the openapi-generator
version bumps and would dominate every diff with noise that has
nothing to do with the API contract.

## How CI uses this

`.github/workflows/openapi-codegen-drift.yml` runs `check-drift.sh`
on every PR that touches `openapi.yaml`, the codegen pipeline, or
this snapshot directory. The job:

1. Regenerates types into `<repo-root>/codegen-output/`.
2. Diffs each language's tracked subset against the matching
   snapshot directory.
3. Classifies every difference as additive (new file, new field, new
   type, new enum value) or removing (deleted file, deleted field,
   removed type, removed enum value, retyped field).
4. Posts a structured PR comment summarising the drift.
5. Exits non-zero on any removing change, blocking the merge.

Additive changes pass cleanly — they only generate the comment so
reviewers can see what new surface the spec edit added.

## Lifecycle: bumping the API version

When you intentionally make a breaking change:

```bash
# 1. Bump the spec version (semver major).
$EDITOR donations-embed/openapi.yaml         # info.version: 1.0.0 → 2.0.0

# 2. Delete the old snapshot.
rm -r donations-embed/codegen/snapshots/v1.0.0

# 3. Regenerate the snapshot at the new version.
bash donations-embed/codegen/check-drift.sh  # bootstraps v2.0.0/

# 4. Commit the new snapshot alongside the spec edit.
git add donations-embed/openapi.yaml donations-embed/codegen/snapshots/
git commit -m "feat(donations-embed): API v2.0.0 — <breaking change summary>"
```

The first commit creates the new baseline and unblocks merge. From
that point forward the v2 surface is pinned and any further removal
fails CI until the next major bump.

## Lifecycle: backwards-compatible (additive) change

For a pure additive change — a new optional field, a new endpoint, a
new enum value, a new schema — the workflow is simpler:

```bash
# 1. Edit the spec.
$EDITOR donations-embed/openapi.yaml

# 2. Run the drift detector locally to confirm classification.
bash donations-embed/codegen/check-drift.sh
# Output: "drift detection: clean, N addition(s)"

# 3. Commit. The snapshot stays at the existing version.
git add donations-embed/openapi.yaml
git commit -m "feat(donations-embed): add <new field/endpoint>"
```

You do **not** regenerate the snapshot for additive changes. The
snapshot is the floor of the API surface, not a mirror of the
current spec — adding above the floor is fine.

## Manual snapshot regeneration

If for some reason the snapshot has drifted from the spec without a
version bump (e.g., an older PR landed during a long-running
breaking-change feature branch), you can force a regeneration:

```bash
rm -r donations-embed/codegen/snapshots/v<current-version>
bash donations-embed/codegen/check-drift.sh
git add donations-embed/codegen/snapshots/
git commit -m "chore(donations-embed): regenerate v<version> snapshot"
```

This should be rare — almost always the right answer is a version
bump rather than a snapshot rewrite.

## Troubleshooting

**"drift detection: BREAKING CHANGES detected" on a PR you believe
is additive:** open the diff for the flagged file. The classifier is
strict — any rename, retyping, or removal counts as breaking even if
the field is "obviously" a re-naming of an old one.

**False positives from openapi-generator metadata:** the classifier
strips known noise (header timestamps, comment reflows, generator
version stamps, openapi-generator's redundant manifest lines like
Python's `__properties: ClassVar[List[str]] = [...]`) before
classifying. If you find a metadata pattern that flips on every
regen and gets misclassified as a removal, file it and we'll add it
to the noise filter in `_classify_diff.py`.

**Bootstrap on first run:** if no snapshot exists for the current
spec version, the drift detector regenerates the baseline in place
and exits 0 with a "commit it" message. This is intentional and
covers both first-time setup and the post-version-bump case.
