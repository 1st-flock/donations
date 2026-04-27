# @1st-flock/donations-embed

Embeddable browser donation flow for 1st Flock. Ships a single `<flock-donate>` web component that any host site can drop in to accept donations.

> **Status:** scaffold (`0.0.0-alpha`). The real donor flow, render modes, and theme binding ship in subsequent plan steps.

## Quickstart

### CDN (any HTML page)

```html
<script src="https://embed.1stflock.com/v1.js" async></script>
<flock-donate publishable-key="pk_live_yourkey"></flock-donate>
```

### Bundler (TypeScript / framework)

```bash
pnpm add @1st-flock/donations-embed
```

```ts
import "@1st-flock/donations-embed";

// Then in your template:
// <flock-donate publishable-key="pk_live_yourkey"></flock-donate>
```

### React (Plan 4F — placeholder)

```ts
import { FlockDonate } from "@1st-flock/donations-embed/react";

<FlockDonate publishableKey="pk_live_yourkey" />;
```

## Development

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Architecture notes

- Built on Lit 3 web components for framework-agnostic embedding.
- All donation processing routes through 1st Flock's API; no third-party SDKs are loaded directly in this scaffold.
- Two distribution formats: ESM (for bundlers) and IIFE (for the CDN script tag, which auto-registers `<flock-donate>`).

> Documentation will be expanded in a later plan step. This README is a placeholder.
