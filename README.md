# Quick Currency Converter - Chrome Extension

A powerful Chrome extension that lets you **select any currency amount** on a webpage and instantly see its conversion to your preferred currency (default: Mexican Pesos).

## ✨ Features

- **Real-time Selection Conversion**: Simply select any text containing a currency amount and see the conversion instantly
- **Smart Currency Detection**: Automatically detects USD ($), EUR (€), GBP (£), JPY (¥), MXN, and more
- **Beautiful Popup Interface**: Quick converter with swap functionality
- **Customizable Settings**: Set your default source and target currencies
- **Live Exchange Rates**: Uses free ExchangeRate-API for accurate, up-to-date rates
- **Caching**: Rates are cached for 1 hour to reduce API calls

## 🚀 Installation

### From Source (Developer Mode)

1. **Open Chrome** and navigate to `chrome://extensions/`
2. **Enable Developer Mode** (toggle in the top-right corner)
3. Click **"Load unpacked"**
4. **Select the extension folder** (`currency-converter-extension`)
5. The extension icon will appear in your toolbar!

## 📖 How to Use

### Text Selection Conversion
1. Visit any webpage with prices or currency amounts
2. **Select the text** containing the currency (e.g., "$119", "100 USD", "€50")
3. A beautiful tooltip will appear showing the conversion

### Popup Converter
1. Click the extension icon in the toolbar
2. Enter an amount
3. Select source and target currencies
4. See the conversion instantly
5. Use the swap button to quickly reverse currencies

### Settings
1. Open the popup
2. Scroll to "Selection Settings"
3. Set your preferred default source and target currencies
4. Click "Save Settings"

## 🎯 Supported Currencies

USD, EUR, GBP, JPY, MXN, CAD, AUD, CHF, CNY, INR, KRW, BRL, RUB, ZAR, SGD, HKD, SEK, NOK, DKK, PLN, COP, ARS, CLP, PEN, and many more!

## 🛠️ Technical Details

- **Manifest Version**: 3 (latest Chrome extension standard)
- **API**: [ExchangeRate-API](https://www.exchangerate-api.com/) (free tier)
- **Storage**: Chrome Sync Storage for settings
- **No tracking**: Your data stays local

## 📝 Example Usage

On the page you shared, you could select:
- "$2850" → Shows conversion to MXN
- "119" (if preceded by $) → Shows conversion to MXN
- "$4950" → Shows conversion to MXN

The extension automatically detects the currency symbol and converts accordingly!

---

Made with 💜 for easy currency conversion
