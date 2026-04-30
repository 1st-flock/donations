/**
 * Human-readable step names for screen-reader announcements and any other
 * UI surface that needs a per-step heading. The order matches the
 * spec-defined step indices 0..8 (mirrored in `step-router.ts`'s
 * `STEP_TAGS`).
 *
 * These strings are deliberately separated from the per-step components
 * because the announcer in `step-router.ts` needs to know the heading
 * BEFORE the step element renders — it can't grab the in-template `h2`
 * after the fact without race conditions.
 */
export const STEP_NAMES = [
	"Choose your gift amount",
	"Choose how often",
	"Choose your start date",
	"Choose where your gift goes",
	"Cover processing fees",
	"Tell us about you",
	"Choose how to pay",
	"Confirm your gift",
	"Thank you",
] as const;

export const STEP_TOTAL = STEP_NAMES.length;

/**
 * Build the screen-reader announcement string for a given step index.
 * Returns null when the index is out of bounds.
 */
export function announceStep(stepIndex: number): string | null {
	const name = STEP_NAMES[stepIndex];
	if (!name) return null;
	return `Step ${stepIndex + 1} of ${STEP_TOTAL}: ${name}`;
}
