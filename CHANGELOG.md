# Changelog

All notable changes to Quick Currency Converter are documented in this file.
The format is based on Keep a Changelog.

## [1.0.0]

### Added
- Selection tooltip: select a currency amount on a webpage (currency symbol, ISO code, or written currency name) to see the conversion; hold Alt while selecting a bare number to convert it from the default source currency.
- Bare-number selections use a currency marker directly next to the number in the page (for example a separate "$" element).
- Toolbar popup with a quick converter (From/To, swap), Selection Settings for default source and target currencies saved in chrome.storage.sync (defaults USD to MXN), and a Popular Rates grid with manual refresh.
- Readable error messages in the popup when exchange rates cannot be loaded.
- Required "Rates By Exchange Rate API" attribution link in the popup footer.
- PRIVACY.md privacy policy, README, and MIT LICENSE.
- Discreet "Support on Ko-fi" link with a "?" tooltip explaining one-time and monthly donations.
- Automatic English/Spanish popup text using chrome.i18n (_locales/en, _locales/es), following the browser UI language, with English as the default.
- One-line hint in the popup footer: "Select any price on a webpage to convert it instantly."
- Unit tests (Vitest), a parsing timing test, Playwright end-to-end tests, and GitHub Actions workflows for tests and Semgrep, plus Dependabot.

### Changed
- Exchange rates now come from the keyless ExchangeRate-API v6 endpoint (https://open.er-api.com/v6/latest/<BASE>) over HTTPS.
- Rates are cached per base currency in chrome.storage.local until the API's next update time (24-hour fallback, 48-hour cap). If a refresh fails, the last cached rates are kept and marked stale.
- Popup builds DOM with safe APIs instead of innerHTML; extension messages are validated.
