/**
 * A gift given inside a live stream's player: the confirm carries
 * show_name_on_screen, with the name the form previewed (shown_name), only
 * when the donor ticked "Show my name on screen" on a gift that is not
 * anonymous -- the server names the gift only with exactly that name.
 */
import type { CreateDonationData } from "@1st-flock/donations";
import { describe, expect, it, vi } from "vitest";

import type { BackendClient, EmbedConfig } from "./api/backend-client.js";
import { buildOnCreateDonation } from "./react-mount.js";

const CONFIG = {
	funds: [{ id: "fund-1", name: "General Fund", is_default: true }],
} as unknown as EmbedConfig;

function backend() {
	const confirmSession = vi.fn().mockResolvedValue({ donation_id: "d-1" });
	const fake = {
		createSession: vi.fn().mockResolvedValue({ session_id: "s-1" }),
		confirmSession,
	} as unknown as BackendClient;
	return { fake, confirmSession };
}

const GIFT: CreateDonationData = {
	amount: 25,
	payment_method_type: "card",
	donor_covered_fees: false,
	is_anonymous: false,
	donor_first_name: "Ada",
	donor_last_name: "Lovelace",
	donor_email: "ada@example.com",
	payment_tokenize_result: { id: "pm-1", customer_id: "cus-1", method: "card" },
} as CreateDonationData;

describe("a live-stream gift's confirm", () => {
	it("asks for the donor's name on screen when they ticked it", async () => {
		const { fake, confirmSession } = backend();
		await buildOnCreateDonation(fake, CONFIG, { id: null })({
			...GIFT,
			show_name_on_screen: true,
			shown_name: "Ada L.",
		});
		expect(confirmSession).toHaveBeenCalledWith(
			"s-1",
			expect.objectContaining({
				show_name_on_screen: true,
				shown_name: "Ada L.",
				is_anonymous: false,
				// The names apart, so the server builds "Ada L." by the rule the preview showed.
				donor: expect.objectContaining({
					name: "Ada Lovelace",
					first_name: "Ada",
					last_name: "Lovelace",
				}),
			}),
		);
	});

	it("asks nothing without the name the form previewed (no name to show)", async () => {
		const { fake, confirmSession } = backend();
		await buildOnCreateDonation(fake, CONFIG, { id: null })({
			...GIFT,
			show_name_on_screen: true,
		});
		const sent = confirmSession.mock.calls[0]?.[1];
		expect(sent).not.toHaveProperty("show_name_on_screen");
		expect(sent).not.toHaveProperty("shown_name");
	});

	it("asks nothing when they did not", async () => {
		const { fake, confirmSession } = backend();
		await buildOnCreateDonation(fake, CONFIG, { id: null })(GIFT);
		expect(confirmSession.mock.calls[0]?.[1]).not.toHaveProperty(
			"show_name_on_screen",
		);
	});

	it("never for an anonymous gift, whatever else was sent", async () => {
		const { fake, confirmSession } = backend();
		await buildOnCreateDonation(fake, CONFIG, { id: null })({
			...GIFT,
			is_anonymous: true,
			show_name_on_screen: true,
			shown_name: "Ada L.",
		});
		const sent = confirmSession.mock.calls[0]?.[1];
		expect(sent).toMatchObject({
			is_anonymous: true,
			donor: { name: "Anonymous Donor" },
		});
		expect(sent).not.toHaveProperty("show_name_on_screen");
		expect(sent).not.toHaveProperty("shown_name");
		expect(sent.donor).not.toHaveProperty("first_name");
		expect(sent.donor).not.toHaveProperty("last_name");
	});
});
