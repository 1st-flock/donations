/**
 * Generate a CycloneDX 1.5 SBOM for the *production* dependency graph.
 *
 * Plan 9A: produces `dist/sbom.json` listing only the runtime deps
 * (lit, lit-html, @lit/context, and their transitive runtime closure).
 * Dev/test/build deps are excluded because they don't ship to customers
 * and don't belong in the supply-chain inventory the security team
 * audits.
 *
 * Why the indirection through a tmp dir?
 *   `@cyclonedx/cyclonedx-npm` shells out to `npm ls` (or `pnpm ls` if
 *   invoked under pnpm). pnpm v10 dropped the `--all` and `--omit=dev`
 *   flags cyclonedx-npm relies on, so calling it directly fails with
 *   "Unknown options: 'all', 'omit'".
 *
 *   Workaround: we copy the package.json into a temp directory with all
 *   workspace deps stripped, run `npm install --package-lock-only
 *   --omit=dev` to materialize a `package-lock.json` describing only
 *   the prod closure, then point cyclonedx-npm at THAT lockfile in
 *   `--package-lock-only` mode (which is npm-version-agnostic).
 *
 *   This means the SBOM is built from the npm registry's view of the
 *   prod deps — which is exactly what customers get when they run
 *   `npm install @1st-flock/donations-embed`. So the SBOM faithfully
 *   represents the published package's supply chain.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.join(__dirname, "..");
const distDir = path.join(pkgRoot, "dist");
const pkgPath = path.join(pkgRoot, "package.json");

// 1. Read the real package.json + strip workspace + peer deps.
const pkg = JSON.parse(await fs.readFile(pkgPath, "utf8"));
const stripWorkspace = (deps) => {
	if (!deps) return;
	for (const [k, v] of Object.entries(deps)) {
		if (typeof v === "string" && v.startsWith("workspace:")) {
			delete deps[k];
		}
	}
};
const sbomPkg = {
	...pkg,
	// Drop the workspace peer/optional deps — `npm install` in a vacuum
	// can't resolve them and they're not part of the published package's
	// runtime closure anyway (the embed is self-contained at runtime).
	peerDependencies: undefined,
	peerDependenciesMeta: undefined,
};
stripWorkspace(sbomPkg.dependencies);
stripWorkspace(sbomPkg.devDependencies);

// The workspace's pnpm overrides pin what the CDN bundle actually contains
// (pnpm-workspace.yaml holds react and some @radix-ui packages below their
// latest for bundle size). Carry them into the npm resolve as npm
// `overrides`, or the SBOM would list versions the bundle does not ship.
// The block is flat `name: version` lines; no YAML library needed.
const workspaceYaml = await fs.readFile(
	path.join(pkgRoot, "..", "..", "pnpm-workspace.yaml"),
	"utf8",
);
const overridesBlock = workspaceYaml.match(/^overrides:\n((?:[ \t]+.*\n?)*)/m);
if (overridesBlock) {
	const overrides = {};
	for (const line of overridesBlock[1].split("\n")) {
		const m = line.match(/^\s+['"]?([^'":\s]+)['"]?:\s*['"]?([^'"\s#]+)['"]?/);
		if (m) overrides[m[1]] = m[2];
	}
	// npm refuses an override of a direct dependency that differs from its
	// range, so a direct dependency takes the pinned version itself; anything
	// else goes into npm `overrides`.
	for (const [name, version] of Object.entries(overrides)) {
		if (sbomPkg.dependencies?.[name]) {
			sbomPkg.dependencies[name] = version;
		} else {
			sbomPkg.overrides = { ...(sbomPkg.overrides ?? {}), [name]: version };
		}
	}
	if (Object.keys(overrides).length > 0) {
		console.log(
			`SBOM: workspace overrides applied: ${JSON.stringify(overrides)}`,
		);
	}
}
// Clean up undefined keys for tidy serialization.
for (const k of Object.keys(sbomPkg)) {
	if (sbomPkg[k] === undefined) delete sbomPkg[k];
}

// 2. Materialize a temp project + npm-lockfile-only install.
const tmpRoot = await fs.mkdtemp(
	path.join(os.tmpdir(), "donations-embed-sbom-"),
);
try {
	await fs.writeFile(
		path.join(tmpRoot, "package.json"),
		`${JSON.stringify(sbomPkg, null, 2)}\n`,
	);

	// Copy the repo's .npmrc into the temp dir so `npm install` can
	// resolve the `@1st-flock:` scope against the GitHub Packages
	// registry (the workspace ships two private deps —
	// `@1st-flock/donations` and `@1st-flock/payments`). The .npmrc
	// uses `${NPM_TOKEN}` envsubst, which propagates through
	// `process.env` below; CI sets it from the workflow's GITHUB_TOKEN,
	// devs set it from a personal access token. Without this copy, the temp
	// dir falls back to `registry.npmjs.org` and 404s on the private
	// scope — even though the parent project resolves them fine.
	const repoNpmrc = path.join(pkgRoot, "..", "..", ".npmrc");
	await fs.copyFile(repoNpmrc, path.join(tmpRoot, ".npmrc")).catch((err) => {
		throw new Error(
			`SBOM: could not copy ${repoNpmrc} into ${tmpRoot} — npm install would 404 on @1st-flock/* (${err.message})`,
		);
	});

	console.log(`SBOM: generating lockfile in ${tmpRoot}`);
	// `--legacy-peer-deps` mirrors how pnpm (our actual install tool)
	// resolves the workspace: react-plaid-link@3.6 still declares
	// react@^16||^17||^18 as a peer dep, but the embed runs on React 19.
	// pnpm tolerates that via auto-install-peers; npm refuses by default
	// with ERESOLVE. Without this flag we can't even materialize the
	// lockfile — the SBOM step is purely a manifest generator, not a real
	// install, so accepting the legacy peer-dep semantics is the correct
	// equivalence to the actual published install graph.
	execFileSync(
		"npm",
		["install", "--package-lock-only", "--omit=dev", "--legacy-peer-deps"],
		{
			cwd: tmpRoot,
			stdio: ["ignore", "inherit", "inherit"],
			// Clear npm_execpath so we use real npm, not pnpm — cyclonedx-npm
			// inherits the same env and we want the npm code path consistently.
			env: { ...process.env, npm_execpath: "" },
		},
	);

	// 3. Locate cyclonedx-npm (installed as our devDep).
	const cyclonedxBin = path.join(
		pkgRoot,
		"node_modules",
		".bin",
		"cyclonedx-npm",
	);
	await fs.access(cyclonedxBin).catch(() => {
		throw new Error(
			`cyclonedx-npm not found at ${cyclonedxBin} — run \`pnpm install\` first`,
		);
	});

	// 4. Generate the SBOM, pointing at the temp lockfile.
	const sbomOutPath = path.join(distDir, "sbom.json");
	await fs.mkdir(distDir, { recursive: true });
	console.log(`SBOM: invoking cyclonedx-npm → ${sbomOutPath}`);
	// `--ignore-npm-errors` is the cyclonedx-npm equivalent of the
	// `--legacy-peer-deps` we passed to `npm install` above. cyclonedx
	// shells out to `npm ls --json --long --all` to read the resolved
	// dependency graph, and `npm ls` re-validates peer deps even though
	// the install already succeeded — so it surfaces the same
	// react-plaid-link@3.6 vs react@19 mismatch as ELSPROBLEMS and
	// exits non-zero. The lockfile is complete and accurate; we just
	// need cyclonedx to parse it without bailing on the warning. The
	// post-generation `lit` / `lit-html` presence check below acts as
	// a smoke test that the resulting SBOM still includes every
	// expected runtime component.
	execFileSync(
		cyclonedxBin,
		[
			"--ignore-npm-errors",
			"--output-format",
			"JSON",
			"--output-file",
			sbomOutPath,
			"--spec-version",
			"1.5",
			"--omit",
			"dev",
			"--package-lock-only",
			"--mc-type",
			"library",
			"--output-reproducible",
			path.join(tmpRoot, "package.json"),
		],
		{
			stdio: ["ignore", "inherit", "inherit"],
			env: { ...process.env, npm_execpath: "" },
		},
	);

	// 5. Sanity-check.
	const sbom = JSON.parse(await fs.readFile(sbomOutPath, "utf8"));
	if (sbom.specVersion !== "1.5") {
		throw new Error(
			`SBOM specVersion mismatch: expected 1.5, got ${sbom.specVersion}`,
		);
	}
	if (sbom.bomFormat !== "CycloneDX") {
		throw new Error(
			`SBOM bomFormat mismatch: expected CycloneDX, got ${sbom.bomFormat}`,
		);
	}
	const componentCount = (sbom.components ?? []).length;
	console.log(
		`SBOM: ${componentCount} prod components written to ${sbomOutPath}`,
	);
	if (componentCount === 0) {
		throw new Error("SBOM has zero components — generation failed silently");
	}
	// Verify expected prod deps are present (smoke test). react-plaid-link
	// is included alongside lit / lit-html because it's the dep that drives
	// the `--legacy-peer-deps` + `--ignore-npm-errors` workarounds above —
	// if a future cyclonedx-npm change ever swallowed it silently, this
	// check makes the regression loud.
	const names = new Set((sbom.components ?? []).map((c) => c.name));
	for (const required of ["lit", "lit-html", "react-plaid-link"]) {
		if (!names.has(required)) {
			throw new Error(`SBOM missing expected runtime component: ${required}`);
		}
	}
} finally {
	// Clean up the temp dir even on failure — there's nothing useful in
	// it and the OS will gc it eventually but we'd rather be tidy.
	await fs.rm(tmpRoot, { recursive: true, force: true });
}
