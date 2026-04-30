/**
 * Ambient type declaration for `*.css` imports.
 *
 * `styles-injector.ts` imports `./_generated/styles.css` and tsup's esbuild
 * pipeline turns the import into the file's text via the `text` loader
 * configured in `tsup.config.ts`. TypeScript itself doesn't know about the
 * loader, so without this declaration `tsc` reports `error TS2307: Cannot
 * find module './_generated/styles.css'` regardless of whether the file
 * exists on disk at typecheck time.
 *
 * The default export is typed as `string` because that's exactly what the
 * `text` loader produces — the raw, un-parsed CSS source.
 */
declare module "*.css" {
	const content: string;
	export default content;
}
