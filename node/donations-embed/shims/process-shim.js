// Minimal `process` shim for the iife browser bundle.
//
// Most `process.env.NODE_ENV` references are statically rewritten by
// esbuild's `define` (see tsup.config.ts). A few transitive deps still
// reach for a bare `process` global at module scope (especially
// dev-error helpers that read `process.env.NODE_ENV` at runtime). For
// those we ship this shim so they get an empty object rather than a
// ReferenceError.
//
// Real Node `process` features (process.argv, process.platform, etc.)
// are NOT polyfilled — code that needs them in the browser is broken
// regardless of what we do here, and silently providing fake values
// would mask the bug.

if (typeof globalThis.process === "undefined") {
	globalThis.process = { env: { NODE_ENV: "production" } };
}
export default globalThis.process;
