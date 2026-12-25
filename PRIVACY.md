# Privacy Policy

Last updated: December 25, 2026

This policy describes what data the **Quick Currency Converter** Chrome extension stores, accesses, and transmits, based directly on its source code.

## Storage and Retention

- **Settings (`chrome.storage.sync`)**: The extension stores only two 3-letter ISO currency codes: `sourceCurrency` and `targetCurrency`. They are written in `popup.js` (`saveSettings`) and read in `popup.js` (`loadSettings`) and `content.js`. `chrome.storage.sync` stores your settings and syncs via Google Chrome Sync if enabled; settings remain stored until you change them or clear extension data.
- **Exchange-rate cache (`chrome.storage.local`)**: The background service worker (`background.js`) caches exchange rates under one key per base currency, `rates:<BASE>` (for example, `rates:USD`), storing `{ rates, fetchedAt, nextUpdateAt }`. This storage is local-only and is not synced. `chrome.storage.local` stores cached exchange rates per base currency, refreshed after `time_next_update_unix` (capped at 48 hours, with a 24-hour fallback if missing or invalid) and not automatically deleted on expiry until overwritten or extension data is cleared. If refreshing an expired cache entry fails, the extension does not write to storage.

## Network Requests

The extension makes network requests only from `background.js`:

- It sends `GET` requests to `https://open.er-api.com/v6/latest/<BASE>`, where `<BASE>` is a 3-letter uppercase currency code (for example, `USD`).
- The extension adds no API key, no query string, no request body, and no custom headers.
- The extension does not send your selected text, the page URL, cookies, or personal identifiers in the request—only the 3-letter base currency code appears in the URL path.
- Because Chrome still sends a standard HTTPS request, ExchangeRate-API may receive standard network request headers and metadata such as your IP address and `User-Agent`. Refer to [ExchangeRate-API Terms](https://www.exchangerate-api.com/terms) for its own terms and data practices.

## On-Page Processing and Internal Messages

- The content script (`content.js`) runs on all URLs (`<all_urls>`) so it can read the text you currently select on a webpage and decide whether to show a conversion tooltip. It does not upload page content.
- Selected text is parsed locally in `content.js`. When you double-click or select a bare number, the extension inspects up to 16 adjacent characters on each side of the selection locally in the page to detect a nearby currency symbol or code, and never transmits that text anywhere.
- When a conversion or rate lookup is needed, `chrome.runtime.sendMessage` sends only structured internal messages (`action`, along with `amount`, `from`, `to`, or `base` as needed) to the extension's background service worker. Those messages stay inside Chrome and are not HTTP requests.

## What the Extension Does Not Include

- No analytics, telemetry, advertising, or tracking pixels.
- No remote scripts or third-party widgets. `manifest.json` enforces `script-src 'self'; object-src 'self'` for extension pages, and `popup.html` and the content scripts load only local files bundled with the extension.

## Contact

For questions or concerns regarding this privacy policy, please open an issue on [GitHub Issues](https://github.com/roddomr/quick-currency-converter/issues).
