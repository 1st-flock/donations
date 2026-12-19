import { describe, expect, it } from "vitest";
import { processorSdkFrom } from "./processor-sdk.js";

const url = "https://tokenizer.example/loader.js";

describe("processorSdkFrom", () => {
	it("maps the two API fields to the payments SDK config", () => {
		expect(
			processorSdkFrom({
				card_tokenizer_script_url: url,
				card_tokenizer_global: "TokenizerJs",
			}),
		).toEqual({ scriptUrl: url, globalName: "TokenizerJs" });
	});

	it("is undefined when the API sends neither field (an API before the change)", () => {
		expect(processorSdkFrom({})).toBeUndefined();
	});

	it.each([
		["missing global", { card_tokenizer_script_url: url }],
		["missing url", { card_tokenizer_global: "TokenizerJs" }],
		[
			"null fields",
			{ card_tokenizer_script_url: null, card_tokenizer_global: null },
		],
		[
			"empty url",
			{ card_tokenizer_script_url: "", card_tokenizer_global: "T" },
		],
		[
			"relative url",
			{ card_tokenizer_script_url: "/loader.js", card_tokenizer_global: "T" },
		],
		[
			"not a url",
			{ card_tokenizer_script_url: "not a url", card_tokenizer_global: "T" },
		],
		[
			"http on a public host",
			{
				card_tokenizer_script_url: "http://tokenizer.example/x.js",
				card_tokenizer_global: "T",
			},
		],
		[
			"javascript: url",
			{
				card_tokenizer_script_url: "javascript:alert(1)",
				card_tokenizer_global: "T",
			},
		],
		[
			"data: url",
			{
				card_tokenizer_script_url: "data:text/javascript,1",
				card_tokenizer_global: "T",
			},
		],
		[
			"global with a dot",
			{ card_tokenizer_script_url: url, card_tokenizer_global: "a.b" },
		],
		[
			"global with code",
			{ card_tokenizer_script_url: url, card_tokenizer_global: "x;alert(1)" },
		],
		[
			"global starting with a digit",
			{ card_tokenizer_script_url: url, card_tokenizer_global: "1x" },
		],
		[
			"non-string global",
			{
				card_tokenizer_script_url: url,
				card_tokenizer_global: 5 as unknown as string,
			},
		],
	])("is undefined for %s", (_name, fields) => {
		expect(processorSdkFrom(fields)).toBeUndefined();
	});

	it("allows http only for a local development host", () => {
		for (const host of ["localhost:5174", "127.0.0.1:8080"]) {
			expect(
				processorSdkFrom({
					card_tokenizer_script_url: `http://${host}/x.js`,
					card_tokenizer_global: "T",
				}),
			).toEqual({ scriptUrl: `http://${host}/x.js`, globalName: "T" });
		}
	});
});
