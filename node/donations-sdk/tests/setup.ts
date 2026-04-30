import "vitest";

/**
 * happy-dom 15.x ships a `Storage` getter on `window` whose backing
 * implementation is missing the standard `setItem`/`getItem`/`removeItem`
 * methods when running on Node 25 (Node ships its own built-in `Storage`
 * that requires `--localstorage-file=…` to be functional and clashes with
 * happy-dom's). Replace the whole thing with an in-memory polyfill so the
 * embed code can use `window.localStorage` exactly the way a browser would.
 *
 * Cleared between tests via individual `beforeEach` hooks; we don't reset
 * here globally because some tests want to seed cache before mounting.
 *
 * We also disable happy-dom's automatic `<script src>` fetching so the
 * tokenization tests can inject script tags without happy-dom trying to
 * actually network-load them — tests synthesize the load events manually
 * and stub the vendor global on `window` instead.
 */

// biome-ignore lint/suspicious/noExplicitAny: happy-dom internals
const happyDomWindow = window as any;
if (happyDomWindow.happyDOM?.settings) {
	// Disable script + CSS file loading so happy-dom doesn't try to fetch
	// real network resources during tests. The tokenization tests use the
	// `injectScript` override instead of the real injection path so they
	// can synthesize load events deterministically.
	happyDomWindow.happyDOM.settings.disableJavaScriptFileLoading = true;
	happyDomWindow.happyDOM.settings.disableCSSFileLoading = true;
}

class InMemoryStorage implements Storage {
	private _data = new Map<string, string>();

	get length(): number {
		return this._data.size;
	}

	clear(): void {
		this._data.clear();
	}

	getItem(key: string): string | null {
		return this._data.has(key) ? (this._data.get(key) ?? null) : null;
	}

	key(index: number): string | null {
		return Array.from(this._data.keys())[index] ?? null;
	}

	removeItem(key: string): void {
		this._data.delete(key);
	}

	setItem(key: string, value: string): void {
		this._data.set(key, String(value));
	}
}

const localStoragePolyfill = new InMemoryStorage();
const sessionStoragePolyfill = new InMemoryStorage();

// Use defineProperty so we override happy-dom's getter cleanly.
Object.defineProperty(window, "localStorage", {
	value: localStoragePolyfill,
	writable: true,
	configurable: true,
});
Object.defineProperty(window, "sessionStorage", {
	value: sessionStoragePolyfill,
	writable: true,
	configurable: true,
});

// Mirror onto globalThis so `localStorage` (no `window.`) also works.
Object.defineProperty(globalThis, "localStorage", {
	value: localStoragePolyfill,
	writable: true,
	configurable: true,
});
Object.defineProperty(globalThis, "sessionStorage", {
	value: sessionStoragePolyfill,
	writable: true,
	configurable: true,
});
