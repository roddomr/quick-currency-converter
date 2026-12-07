# Privacy Policy

This policy describes what data the **Quick Currency Converter** Chrome extension stores, accesses, and transmits, based directly on its source code.

## Storage

- **Settings (`chrome.storage.sync`)**: The extension stores only two 3-letter ISO currency codes: `sourceCurrency` and `targetCurrency`. They are written in `popup.js` (`saveSettings`) and read in `popup.js` (`loadSettings`) and `content.js`. If you have Chrome Sync turned on, Chrome can sync these two settings across your signed-in Chrome browsers; they are not local-only.
- **Exchange-rate cache (`chrome.storage.local`)**: The background service worker (`background.js`) caches exchange rates under one key per base currency, `rates:<BASE>` (for example, `rates:USD`), storing `{ rates, fetchedAt }`. This storage is used only as a 30-minute exchange-rate cache and is not synced. If refreshing an expired cache entry fails, the extension does not write to storage.

## Network Requests

The extension makes network requests only from `background.js`:

- It sends `GET` requests to `https://api.exchangerate-api.com/v4/latest/<BASE>`, where `<BASE>` is a 3-letter uppercase currency code (for example, `USD`).
- The extension adds no API key, no query string, no request body, and no custom headers.
- The extension does not send your selected text, the page URL, cookies, or personal identifiers in the request—only the base currency code appears in the URL path.
- Because Chrome still sends a standard HTTPS request, ExchangeRate-API may receive standard network request metadata such as your IP address and `User-Agent`. Refer to [ExchangeRate-API](https://www.exchangerate-api.com/) for its own data and privacy practices.

## On-Page Processing and Internal Messages

- The content script (`content.js`) runs on all URLs (`<all_urls>`) so it can read the text you currently select on a webpage and decide whether to show a conversion tooltip. It does not upload page content.
- Selected text is parsed locally in `content.js`.
- When a conversion or rate lookup is needed, `chrome.runtime.sendMessage` sends only structured internal messages (`action`, along with `amount`, `from`, `to`, or `base` as needed) to the extension's background service worker. Those messages stay inside Chrome and are not HTTP requests.

## What the Extension Does Not Include

- No analytics, telemetry, advertising, or tracking pixels.
- No remote scripts or third-party widgets. `manifest.json` enforces `script-src 'self'; object-src 'self'` for extension pages, and `popup.html` and the content scripts load only local files bundled with the extension.
