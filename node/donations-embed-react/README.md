# @1st-flock/donations-embed-react

Thin React wrapper around the `<flock-donate>` web component shipped by `@1st-flock/donations-embed`. Hides the custom-element registration, the camelCase / kebab-case attribute translation, and the host CustomEvent → React `on*` handler wiring behind a familiar React component API.

## Installation

```sh
pnpm add @1st-flock/donations-embed @1st-flock/donations-embed-react react react-dom
# or
npm install @1st-flock/donations-embed @1st-flock/donations-embed-react react react-dom
```

The wrapper requires React 18 or 19 + `@1st-flock/donations-embed` as peer dependencies.

## Quickstart

```tsx
import { FlockDonate } from "@1st-flock/donations-embed-react";

export function GivePage() {
  return (
    <FlockDonate
      publishableKey="pk_live_..."
      mode="modal"
      triggerLabel="Give"
      funds={["general", "building", "missions"]}
      defaultFund="general"
      frequency={["one-time", "monthly", "annual"]}
      defaultFrequency="monthly"
      coverFees
      recurring
      theme="modern"
      successMode="callback"
      suggestedAmounts={[25, 50, 100, 500]}
      minAmount={5}
      maxAmount={5000}
      language="en"
      onOpened={(detail) => console.log("opened", detail)}
      onStep={(detail) => console.log("step", detail)}
      onComplete={(detail) => analytics.track("donate", detail)}
      onFailed={(detail) => console.error("failed", detail)}
      onClosed={(detail) => console.log("closed", detail)}
    />
  );
}
```

Importing `FlockDonate` (or any other symbol from the package) auto-registers the underlying `<flock-donate>` web component on `window` — no separate setup step is required.

## Props

| Prop                | Type                                | HTML attribute        | Notes                                                        |
| ------------------- | ----------------------------------- | --------------------- | ------------------------------------------------------------ |
| `publishableKey`    | `string` (required)                 | `publishable-key`     | `pk_live_…` or `pk_test_…`                                   |
| `mode`              | `"inline" \| "modal" \| "drawer"`   | `mode`                | Defaults to `"inline"`.                                      |
| `triggerLabel`      | `string`                            | `trigger-label`       | Modal/drawer button text. Defaults to `"Give"`.              |
| `funds`             | `string \| string[] \| null`        | `funds`               | Fund IDs. Empty array hides the picker. `null` = org default. |
| `defaultFund`       | `string \| null`                    | `default-fund`        | Pre-selected fund ID.                                        |
| `frequency`         | `string \| FlockDonateFrequency[]`  | `frequency`           | Allowed frequency identifiers.                               |
| `defaultFrequency`  | `FlockDonateFrequency`              | `default-frequency`   | Pre-selected frequency.                                      |
| `coverFees`         | `boolean`                           | `cover-fees`          | `true` → `"true"`, `false` removes the attribute.            |
| `recurring`         | `boolean`                           | `recurring`           | Same boolean semantics as `coverFees`.                       |
| `theme`             | `"modern" \| "minimal" \| "classic" \| "playful"` | `theme` | Defaults to `"modern"`.                            |
| `successMode`       | `"inline" \| "redirect" \| "callback"` | `success-mode`     | Post-donation behaviour.                                     |
| `successUrl`        | `string \| null`                    | `success-url`         | Required when `successMode="redirect"`.                      |
| `suggestedAmounts`  | `string \| number[] \| null`        | `suggested-amounts`   | Dollars (NOT cents).                                         |
| `minAmount`         | `number`                            | `min-amount`          | Dollars. Defaults to `1`.                                    |
| `maxAmount`         | `number \| null`                    | `max-amount`          | Dollars.                                                     |
| `language`          | `string`                            | `language`            | BCP-47 tag. Defaults to `"en"`.                              |
| `noAnalytics`       | `boolean`                           | `data-no-analytics`   | Suppress the 5 host events when set.                         |

Plus `className`, `id`, `style`, and `ref` (`ref` resolves to the underlying `<flock-donate>` HTMLElement).

## Events

| Prop          | CustomEvent name             | Detail type                          |
| ------------- | ---------------------------- | ------------------------------------ |
| `onOpened`    | `flock-donation-opened`      | `FlockDonationOpenedDetail`          |
| `onStep`      | `flock-donation-step`        | `FlockDonationStepDetail`            |
| `onComplete`  | `flock-donation-complete`    | `FlockDonationCompleteDetail`        |
| `onFailed`    | `flock-donation-failed`      | `FlockDonationFailedDetail`          |
| `onClosed`    | `flock-donation-closed`      | `FlockDonationClosedDetail`          |

Setting `noAnalytics` suppresses every event in the stream.

## Bundling notes

The wrapper is ESM-only. Modern bundlers (Vite, Next.js, esbuild, Webpack 5) handle ESM natively. Consumers stuck on CommonJS-only stacks should use the lower-level `@1st-flock/donations-embed` web component directly with their bundler's interop layer.

## Why does test output show "publishable-key required" warnings?

The underlying web component's `connectedCallback` validates the `publishable-key` attribute the moment the element is appended to the DOM. React 19 invokes refs **after** the element is appended, so the wrapper's first attribute-sync runs a tick after the warning is logged. The warning is harmless — by the time the donor flow renders, the attribute is set correctly. To silence the noise in tests, attach a `console.error` filter in your test setup.

## License

UNLICENSED — internal 1st Flock library.
