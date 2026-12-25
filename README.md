# Quick Currency Converter - Chrome Extension

A Chrome Manifest V3 extension that lets you **select a currency amount** on a webpage to see a conversion tooltip, or convert amounts in the toolbar popup (defaults: `USD` to `MXN`).

## ✨ Features

- **Selection Conversion Tooltip**: Select text containing a currency symbol, a supported ISO currency code, or a written currency name (`dollar`, `euro`, `pound`, `peso`, `yen`) to see a conversion tooltip. Hold `Alt` while selecting a plain number with no symbol to convert it from your default source currency.
- **Toolbar Popup Converter**: Convert an amount between currencies (`From` / `To`), swap currencies, view popular rates, and manually refresh exchange rates.
- **Synced Settings**: Configure default source and target currencies (default: `USD` → `MXN`), saved in `chrome.storage.sync` (`sourceCurrency`, `targetCurrency`).
- **Rate Cache**: Exchange rates are fetched from [ExchangeRate-API](https://www.exchangerate-api.com/) (`https://open.er-api.com/v6/latest/<BASE>`) and cached per base currency in `chrome.storage.local` (not sync) until `time_next_update_unix` (with a 24-hour fallback, capped at 48 hours) to reduce API calls.

## 🚀 Installation

### From Source (Developer Mode)

1. **Open Chrome** and navigate to `chrome://extensions/`
2. **Enable Developer Mode** (toggle in the top-right corner)
3. Click **"Load unpacked"**
4. **Select the folder that contains `manifest.json`** (for example, the cloned `quick-currency-converter` directory)
5. The extension icon will appear in your toolbar!

## 📖 How to Use

### Text Selection Conversion
1. Visit any webpage with prices or currency amounts
2. **Select the text** containing a currency symbol, a supported ISO code, or a written name (e.g., `"$119"`, `"100 USD"`, `"€50"`, `"50 euros"`)
3. A tooltip will appear showing the conversion to your target currency
4. To convert a **plain number with no symbol** (e.g., `"1070"`), hold `Alt` while selecting it — it converts using your default source and target currencies

### Popup Converter
1. Click the extension icon in the toolbar
2. Enter an amount
3. Select source (`From`) and target (`To`) currencies
4. View the converted amount and exchange rate
5. Use the **swap button** to reverse currencies, check the **Popular Rates** grid, or click the **refresh button** to manually refetch rates for the selected base currency

### Settings
1. Open the popup
2. Scroll to **"Selection Settings"**
3. Set your preferred **Default Source** and **Default Target** currencies
4. Click **"Save Settings"**

## 🎯 Supported Currencies

**Popup dropdowns (24 currencies):**
USD, EUR, GBP, JPY, MXN, CAD, AUD, CHF, CNY, INR, KRW, BRL, RUB, ZAR, SGD, HKD, SEK, NOK, DKK, PLN, COP, ARS, CLP, PEN

**Text selection detection:**
Recognizes all 24 currencies above, plus **ILS** (`₪`), **THB** (`฿`), and **PHP** (`₱`) when parsing selected text on webpages. `ILS`, `THB`, and `PHP` are detected in page selections only and are not listed in the popup dropdowns.

## 🔒 Permissions

- **`storage`**: Needed to read and write default currency settings (`chrome.storage.sync`) and the exchange-rate cache (`chrome.storage.local`).
- **Content script `matches: ["<all_urls>"]`**: The content script (`content.js`) and stylesheet (`content.css`) run on every page so the conversion tooltip can appear when you select text. The extension does not request host access to those pages for network calls.
- **`host_permissions` (`https://open.er-api.com/*`)**: The only network permission; used by the background service worker (`background.js`) to fetch exchange rates.

For full details on storage and network behavior, see [PRIVACY.md](PRIVACY.md).

## 🛠️ Technical Details

- **Manifest Version**: 3
- **Exchange Rates**: [ExchangeRate-API](https://www.exchangerate-api.com/) (`https://open.er-api.com/v6/latest/<BASE>`)
- **Settings Storage**: `chrome.storage.sync` (`sourceCurrency`, `targetCurrency`)
- **Rate Cache**: `chrome.storage.local` (cached per base currency until `time_next_update_unix`, with a 24-hour fallback and 48-hour max)

## 🧪 Tests

Test dependencies are `devDependencies` only and are not needed to load the extension in Chrome.

```bash
npm ci
npm test
npm run test:timing
npm run test:e2e
```

## 📄 Credits, Privacy, and License

- Exchange rates provided by [ExchangeRate-API](https://www.exchangerate-api.com/)
- Privacy Policy: [PRIVACY.md](PRIVACY.md)
- License: MIT — see [LICENSE](LICENSE)
