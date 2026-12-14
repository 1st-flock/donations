import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { inlineStyleHashes } from "./inline-style-hashes.mjs";

const csp = (text) =>
	`sha256-${crypto.createHash("sha256").update(text, "utf8").digest("base64")}`;

describe("the inline <style> hashes the give frame's policy allows", () => {
	it("hashes the text a browser hashes, for both ways React writes a constant <style>", () => {
		const source = [
			'(0,o.jsx)("style",{children:"[data-x] iframe{height:24px!important}"})',
			'(0,G.jsx)("style",{dangerouslySetInnerHTML:{__html:"[data-y]{scrollbar-width:none}"},nonce:r})',
		].join(";");
		expect(inlineStyleHashes(source)).toEqual(
			[
				csp("[data-x] iframe{height:24px!important}"),
				csp("[data-y]{scrollbar-width:none}"),
			].sort(),
		);
	});

	it("unescapes the literal first, as the browser sees the text", () => {
		const source = String.raw`("style",{children:"a::after{content:\"—\x41\"}"})`;
		expect(inlineStyleHashes(source)).toEqual([csp('a::after{content:"—A"}')]);
	});

	it("finds nothing in a <style> built at runtime (that one must carry the nonce)", () => {
		expect(
			// biome-ignore lint/suspicious/noTemplateCurlyInString: the input is minified bundle text that contains a template literal.
			inlineStyleHashes('("style",{children:`body{padding-right:${gap}px}`})'),
		).toEqual([]);
		expect(inlineStyleHashes("no styles here")).toEqual([]);
	});

	it("lists each hash once", () => {
		const one = '("style",{children:"p{}"})';
		expect(inlineStyleHashes(`${one};${one}`)).toHaveLength(1);
	});
});
