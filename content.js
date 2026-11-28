// Content script for detecting text selection and showing conversion tooltip

let tooltip = null;
let settings = {
    targetCurrency: 'MXN',
    sourceCurrency: 'USD'
};

// Check if extension context is still valid
function isExtensionContextValid() {
    try {
        return chrome.runtime && !!chrome.runtime.id;
    } catch (e) {
        return false;
    }
}

// Safe wrapper for chrome.runtime.sendMessage
function safeSendMessage(message, callback) {
    if (!isExtensionContextValid()) {
        console.log('Currency Converter: Extension context invalidated. Please reload the page.');
        if (callback) callback({ success: false, error: 'Extension reloaded. Refresh the page.' });
        return;
    }

    try {
        chrome.runtime.sendMessage(message, (response) => {
            if (chrome.runtime.lastError) {
                console.log('Currency Converter:', chrome.runtime.lastError.message);
                if (callback) callback({ success: false, error: 'Extension error' });
                return;
            }
            if (callback) callback(response);
        });
    } catch (e) {
        console.log('Currency Converter: Error sending message', e);
        if (callback) callback({ success: false, error: 'Extension error' });
    }
}

// Load settings from storage safely
try {
    if (isExtensionContextValid()) {
        chrome.storage.sync.get(['targetCurrency', 'sourceCurrency'], (result) => {
            if (chrome.runtime.lastError) return;
            if (result.targetCurrency) settings.targetCurrency = result.targetCurrency;
            if (result.sourceCurrency) settings.sourceCurrency = result.sourceCurrency;
        });
    }
} catch (e) {
    console.log('Currency Converter: Could not load settings');
}

// Listen for settings changes safely
try {
    if (isExtensionContextValid()) {
        chrome.storage.onChanged.addListener((changes) => {
            if (!isExtensionContextValid()) return;
            if (changes.targetCurrency) settings.targetCurrency = changes.targetCurrency.newValue;
            if (changes.sourceCurrency) settings.sourceCurrency = changes.sourceCurrency.newValue;
        });
    }
} catch (e) {
    console.log('Currency Converter: Could not add settings listener');
}

// Symbol to currency mapping. Every entry in hasCurrencySymbol must appear here.
// Multi-character symbols are listed before "$" so "MX$" is not read as USD.
// DECISION: "kr" defaults to SEK. An adjacent ISO code overrides it
// ("100 kr NOK" is NOK, handled below). It never falls back to USD.
const SYMBOL_TO_CURRENCY = {
    'MX$': 'MXN',
    'R$': 'BRL',
    'C$': 'CAD',
    'A$': 'AUD',
    '€': 'EUR',
    '£': 'GBP',
    '¥': 'JPY',
    '₹': 'INR',
    '₽': 'RUB',
    '₩': 'KRW',
    '₪': 'ILS',
    '฿': 'THB',
    '₱': 'PHP',
    'zł': 'PLN',
    'kr': 'SEK',
    '$': 'USD'
};

// Checked longest-first so "R$" is not read as "$".
const SYMBOLS_LONGEST_FIRST = Object.entries(SYMBOL_TO_CURRENCY)
    .sort((a, b) => b[0].length - a[0].length);

// A lone separator plus exactly 3 digits is ambiguous. These supported
// currencies use a comma as the decimal point, so "." + 3 digits is thousands
// ("1.500 €" = 1500) and "," + 3 digits is a decimal ("1,500 €" = 1.5).
// UYU, CZK, TRY, IDR, and VND are not in the extension. KWD, BHD, OMR, and
// JOD (3 decimal places) are not supported either.
const COMMA_DECIMAL_CURRENCIES = new Set([
    'EUR', 'BRL', 'ARS', 'CLP', 'COP', 'PLN', 'SEK', 'NOK', 'DKK', 'RUB'
]);

// Uppercase ISO codes that may override a symbol. ALL and TOP are omitted on
// purpose, so "$100 for ALL" and "$5 TOP" keep the symbol's currency.
const SUPPORTED_CURRENCY_CODES = [
    'USD', 'EUR', 'GBP', 'JPY', 'MXN', 'BRL', 'CAD', 'AUD', 'CHF', 'CNY',
    'INR', 'KRW', 'RUB', 'ZAR', 'SGD', 'HKD', 'SEK', 'NOK', 'DKK', 'PLN',
    'COP', 'ARS', 'CLP', 'PEN', 'ILS', 'THB', 'PHP'
];

// Selected text longer than this is no match and never reaches a regex.
const MAX_SELECTION_LENGTH = 300;

// One character class, no alternation. Every whitespace run becomes a single
// ASCII space so later patterns only mention " ".
function normalizeSelectionWhitespace(text) {
    return text.replace(/[\s\u00A0\u202F]+/g, ' ');
}

// Keep a "." between digits, and a leading decimal point (directly followed
// by a digit, not preceded by one): ".50" is 0.50. Drop every other "."
// ("$100.", "ca. $5", "Wait... $5"). ".." between digits ("1..2") is not
// a number. An ellipsis that is not between digits is just dropped.
function dropPeriodsNotBetweenDigits(text) {
    for (let i = 0; i < text.length - 1; i++) {
        if (text[i] !== '.' || text[i + 1] !== '.') continue;
        let start = i;
        while (start > 0 && text[start - 1] === '.') start--;
        let end = i + 1;
        while (end + 1 < text.length && text[end + 1] === '.') end++;
        const prevDigit = start > 0 && text[start - 1] >= '0' && text[start - 1] <= '9';
        const nextDigit = end + 1 < text.length && text[end + 1] >= '0' && text[end + 1] <= '9';
        if (prevDigit && nextDigit) return null;
        i = end;
    }

    let out = '';
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch !== '.') {
            out += ch;
            continue;
        }
        const nextDigit = i + 1 < text.length && text[i + 1] >= '0' && text[i + 1] <= '9';
        if (nextDigit) out += ch;
    }
    return out;
}

// Symbols that may sit between an ISO code and its amount. Whitespace is
// already an ASCII space. Each alternative starts with a different character,
// so the * cannot re-split one run.
const CODE_AMOUNT_GAP = '(?: |MX\\$|R\\$|C\\$|A\\$|zł|kr|[€£¥₹₽₩₪฿₱$])*';

// "kr" and "zł" count only as whole tokens next to a number, never inside a word
// ("okra", "kronor", "złoty") and never as a lone "kr" in prose.
function isCurrencyTokenNextToNumber(text, token) {
    const flags = token === 'kr' ? 'gi' : 'g';
    const re = new RegExp('(^|[^A-Za-z])' + token + '([^A-Za-z]|$)', flags);
    let match;
    while ((match = re.exec(text)) !== null) {
        const start = match.index + match[1].length;
        const end = start + token.length;
        const before = text.slice(0, start);
        const after = text.slice(end);
        if (/\d *$/.test(before) || /^ *\d/.test(after)) {
            return true;
        }
    }
    return false;
}

function matchesCurrencySymbol(text, symbol) {
    if (symbol === 'kr' || symbol === 'zł') {
        return isCurrencyTokenNextToNumber(text, symbol);
    }
    return text.includes(symbol);
}

// DECISION: an explicit uppercase 3-letter supported code next to the amount
// wins over ANY symbol, including unambiguous ones ("$100 MXN", "MXN $100",
// "MXN 100", "100 kr NOK", "€100 USD"). "$100 ABC" is not a supported code.
function findAdjacentIsoCode(text) {
    const pattern = new RegExp('\\b(' + SUPPORTED_CURRENCY_CODES.join('|') + ')\\b', 'g');
    const beforeRe = new RegExp('\\d' + CODE_AMOUNT_GAP + '$', 'i');
    const afterRe = new RegExp('^' + CODE_AMOUNT_GAP + '\\d', 'i');
    let match;
    while ((match = pattern.exec(text)) !== null) {
        const start = match.index;
        const end = start + match[1].length;
        if (beforeRe.test(text.slice(0, start)) || afterRe.test(text.slice(end))) {
            return match[1];
        }
    }
    return null;
}

// Detect currency from text. Longer selections are no match: the default
// source currency, with no regex.
function detectCurrency(text) {
    if (typeof text !== 'string' || text.length > MAX_SELECTION_LENGTH) {
        return settings.sourceCurrency;
    }
    return detectCurrencyUncapped(text);
}

function detectCurrencyUncapped(text) {
    if (typeof text !== 'string') return settings.sourceCurrency;
    const cleanText = normalizeSelectionWhitespace(text).trim();

    const isoCode = findAdjacentIsoCode(cleanText);
    if (isoCode) return isoCode;

    // Check for specific currency prefixes first
    if (/^MX\$?/i.test(cleanText)) return 'MXN';
    if (/^R\$/i.test(cleanText)) return 'BRL';
    if (/^C\$/i.test(cleanText)) return 'CAD';
    if (/^A\$/i.test(cleanText)) return 'AUD';

    // Longer symbols first, so "R$" wins over "$".
    for (const [symbol, currency] of SYMBOLS_LONGEST_FIRST) {
        if (matchesCurrencySymbol(cleanText, symbol)) return currency;
    }

    // Check for written currency names
    if (/dollar|usd/i.test(cleanText)) return 'USD';
    if (/euro/i.test(cleanText)) return 'EUR';
    if (/pound|gbp/i.test(cleanText)) return 'GBP';
    if (/peso|mxn/i.test(cleanText)) return 'MXN';
    if (/yen|jpy/i.test(cleanText)) return 'JPY';

    // Default to source currency setting
    return settings.sourceCurrency;
}

// Turn a separator string into a plain decimal string, or null when it is malformed.
// currency decides only the ambiguous case: one separator, exactly 3 digits,
// and a non-zero integer part.
function normalizeAmount(cleaned, currency) {
    const dots = (cleaned.match(/\./g) || []).length;
    const commas = (cleaned.match(/,/g) || []).length;

    if (dots === 0 && commas === 0) {
        return /^\d+$/.test(cleaned) ? cleaned : null;
    }

    // When both separators appear, the last one is the decimal point.
    if (dots > 0 && commas > 0) {
        const lastDot = cleaned.lastIndexOf('.');
        const lastComma = cleaned.lastIndexOf(',');
        const normalized = lastDot > lastComma
            ? cleaned.replace(/,/g, '')
            : cleaned.replace(/\./g, '').replace(',', '.');
        return /^\d+(\.\d+)?$/.test(normalized) ? normalized : null;
    }

    const separator = commas > 0 ? ',' : '.';
    const parts = cleaned.split(separator);

    if (parts.length === 2) {
        const head = parts[0];
        const tail = parts[1];
        if (!/^\d+$/.test(tail)) return null;
        // A leading decimal point has no integer digits (".50" → 0.50).
        // A leading comma (",50") is not a number.
        if (head === '') return separator === '.' ? '0.' + tail : null;
        if (!/^\d+$/.test(head)) return null;
        // A leading zero stays a decimal for either separator ("0.125", "0,500").
        // 1-2 digits are a decimal ("12,50", "R$ 1,50"). 4+ digits after a
        // single dot are a decimal ("12.3456"); 4+ after a comma are not a
        // number. Exactly 3 digits with a non-zero integer part follows the
        // currency: comma-decimal uses "." as thousands and "," as the decimal
        // ("1.500 €" = 1500, "1,500 €" = 1.5). Everyone else does the reverse
        // ("$1.500" = 1.5, "$1,500" = 1500). Two or more dots are grouping,
        // handled below ("1.500.000").
        const commaDecimal = COMMA_DECIMAL_CURRENCIES.has(currency);
        if (/^0+$/.test(head)) return '0.' + tail;
        if (separator === '.') {
            if (tail.length === 3 && commaDecimal) return head + tail;
            return head + '.' + tail;
        }
        if (tail.length <= 2 || (tail.length === 3 && commaDecimal)) return head + '.' + tail;
        if (tail.length === 3) return head + tail;
        return null;
    }

    // Western thousands: every group after the first is 3 digits ("1,234,567").
    // Indian grouping: groups of 2 digits before a final group of 3 ("1,23,456").
    // "1,2,3" and "1..2" are not a number.
    if (!/^\d+$/.test(parts[0])) return null;
    const groups = parts.slice(1);
    const western = groups.every((part) => part.length === 3);
    const indian = groups[groups.length - 1].length === 3
        && groups.slice(0, -1).every((part) => part.length === 2);
    if (!western && !indian) return null;
    return parts.join('');
}

// Extract numeric value from text. Returns a finite number, or null for no match.
// Never returns NaN or Infinity. Selections over 300 characters are no match.
function extractAmount(text) {
    if (typeof text !== 'string' || text.length > MAX_SELECTION_LENGTH) return null;
    return extractAmountUncapped(text);
}

function extractAmountUncapped(text) {
    try {
        if (typeof text !== 'string') return null;

        const folded = dropPeriodsNotBetweenDigits(normalizeSelectionWhitespace(text));
        if (folded == null) return null;

        // Space, NBSP (U+00A0) and narrow NBSP (U+202F) are thousands separators.
        // Whitespace is already a single ASCII space.
        let cleaned = folded.replace(/[^\d., ]/g, '').trim();
        if (!cleaned) return null;

        cleaned = cleaned.replace(/(\d) (?=\d{3}(?!\d))/g, '$1');
        if (cleaned.indexOf(' ') !== -1) return null;

        const normalized = normalizeAmount(cleaned, detectCurrencyUncapped(text));
        if (normalized == null) return null;

        const value = Number(normalized);
        return Number.isFinite(value) ? value : null;
    } catch (e) {
        return null;
    }
}

// Create tooltip element
function createTooltip() {
    if (tooltip) return tooltip;

    tooltip = document.createElement('div');
    tooltip.id = 'currency-converter-tooltip';
    tooltip.innerHTML = `
    <div class="cct-header">
      <span class="cct-icon">💱</span>
      <span class="cct-title">Currency Converter</span>
      <button class="cct-close">×</button>
    </div>
    <div class="cct-content">
      <div class="cct-original"></div>
      <div class="cct-arrow">→</div>
      <div class="cct-converted"></div>
    </div>
    <div class="cct-rate"></div>
    <div class="cct-loading" style="display:none;">
      <div class="cct-spinner"></div>
      Converting...
    </div>
    <div class="cct-error" style="display:none;"></div>
  `;

    document.body.appendChild(tooltip);

    // Close button handler
    tooltip.querySelector('.cct-close').addEventListener('click', () => {
        hideTooltip();
    });

    return tooltip;
}

// Show tooltip at position
function showTooltip(x, y) {
    const tooltip = createTooltip();
    tooltip.style.display = 'block';

    // Position tooltip
    const rect = tooltip.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    let left = x + 10;
    let top = y + 10;

    // Adjust if tooltip goes off screen
    if (left + rect.width > viewportWidth) {
        left = x - rect.width - 10;
    }
    if (top + rect.height > viewportHeight) {
        top = y - rect.height - 10;
    }

    tooltip.style.left = `${left + window.scrollX}px`;
    tooltip.style.top = `${top + window.scrollY}px`;
}

// Hide tooltip
function hideTooltip() {
    if (tooltip) {
        tooltip.style.display = 'none';
    }
}

// Update tooltip content
function updateTooltip(original, converted, rate, fromCurrency, toCurrency) {
    if (!tooltip) return;

    const loading = tooltip.querySelector('.cct-loading');
    const content = tooltip.querySelector('.cct-content');
    const error = tooltip.querySelector('.cct-error');
    const rateEl = tooltip.querySelector('.cct-rate');

    loading.style.display = 'none';
    error.style.display = 'none';
    content.style.display = 'flex';
    rateEl.style.display = 'block';

    tooltip.querySelector('.cct-original').textContent = `${formatCurrency(original, fromCurrency)} ${fromCurrency}`;
    tooltip.querySelector('.cct-converted').textContent = `${formatCurrency(converted, toCurrency)} ${toCurrency}`;
    rateEl.textContent = `1 ${fromCurrency} = ${rate.toFixed(4)} ${toCurrency}`;
}

// Show loading state
function showLoading() {
    if (!tooltip) return;

    const loading = tooltip.querySelector('.cct-loading');
    const content = tooltip.querySelector('.cct-content');
    const error = tooltip.querySelector('.cct-error');
    const rateEl = tooltip.querySelector('.cct-rate');

    loading.style.display = 'flex';
    content.style.display = 'none';
    error.style.display = 'none';
    rateEl.style.display = 'none';
}

// Show error state
function showError(message) {
    if (!tooltip) return;

    const loading = tooltip.querySelector('.cct-loading');
    const content = tooltip.querySelector('.cct-content');
    const error = tooltip.querySelector('.cct-error');
    const rateEl = tooltip.querySelector('.cct-rate');

    loading.style.display = 'none';
    content.style.display = 'none';
    error.style.display = 'block';
    rateEl.style.display = 'none';

    error.textContent = `❌ ${message}`;
}

// Format a finite amount for the tooltip. USD stays the historical decimal
// string. Other real currencies use Intl currency style. Unusual or invalid
// codes fall back to a readable number plus the code, and never throw.
function readableNumber(amount) {
    return new Intl.NumberFormat('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(amount);
}

function formatCurrency(amount, currency) {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
        return '--';
    }

    const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';

    if (code === 'USD') {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: 'USD',
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        }).formatToParts(amount)
            .filter((part) => part.type !== 'currency' && part.type !== 'literal')
            .map((part) => part.value)
            .join('');
    }

    if (code === 'JPY') {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: 'JPY',
            minimumFractionDigits: 0,
            maximumFractionDigits: 0
        }).format(amount);
    }

    if (/^[A-Z]{3}$/.test(code) && Intl.supportedValuesOf('currency').includes(code)) {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: code
        }).format(amount);
    }

    return code ? `${readableNumber(amount)} ${code}` : readableNumber(amount);
}

// Check if text contains a currency symbol. A too-long selection does not.
function hasCurrencySymbol(text) {
    if (typeof text !== 'string' || text.length > MAX_SELECTION_LENGTH) return false;
    return hasCurrencySymbolUncapped(text);
}

function hasCurrencySymbolUncapped(text) {
    if (typeof text !== 'string') return false;
    text = normalizeSelectionWhitespace(text);
    const symbols = ['$', '€', '£', '¥', '₹', '₽', '₩', '₪', '฿', '₱', 'zł', 'kr'];
    // Uppercase supported codes only, at word boundaries.
    const currencyCodes = new RegExp('\\b(' + SUPPORTED_CURRENCY_CODES.join('|') + ')\\b');

    // Check for currency symbols. "kr" and "zł" must be tokens next to a number.
    for (const symbol of symbols) {
        if (matchesCurrencySymbol(text, symbol)) return true;
    }

    // Check for currency codes
    if (currencyCodes.test(text)) return true;

    // Check for written currency names
    if (/dollar|euro|pound|peso|yen/i.test(text)) return true;

    return false;
}

// Handle text selection
function handleSelection(event) {
    const selection = window.getSelection();
    const selectedText = selection.toString().trim();

    if (!selectedText || selectedText.length > MAX_SELECTION_LENGTH) {
        hideTooltip();
        return;
    }

    // Check if selection contains a number
    const amount = extractAmount(selectedText);
    if (isNaN(amount) || amount <= 0) {
        hideTooltip();
        return;
    }

    // SMART TRIGGER LOGIC:
    // - If text has currency symbol ($100, €50, etc.) → auto convert
    // - If just a number (1070) → only convert if Alt key is held
    const hasSymbol = hasCurrencySymbol(selectedText);
    const altKeyHeld = event.altKey;

    if (!hasSymbol && !altKeyHeld) {
        // Plain number without Alt key - don't show tooltip
        hideTooltip();
        return;
    }

    // Detect source currency
    const detectedCurrency = detectCurrency(selectedText);

    // Don't convert if source and target are the same
    if (detectedCurrency === settings.targetCurrency) {
        hideTooltip();
        return;
    }

    // Show tooltip
    showTooltip(event.clientX, event.clientY);
    showLoading();

    // Request conversion from background script (with safety wrapper)
    safeSendMessage({
        action: 'convert',
        amount: amount,
        from: detectedCurrency,
        to: settings.targetCurrency
    }, (response) => {
        if (response && response.success) {
            // Calculate rate
            const rate = response.result / amount;
            updateTooltip(amount, response.result, rate, detectedCurrency, settings.targetCurrency);
        } else {
            showError(response?.error || 'Conversion failed. Reload page if persists.');
        }
    });
}

// Debounce function
function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

// Listen for mouse up events (text selection)
document.addEventListener('mouseup', debounce(handleSelection, 300));

// Hide tooltip on scroll or click elsewhere
document.addEventListener('scroll', hideTooltip);
document.addEventListener('mousedown', (e) => {
    if (tooltip && !tooltip.contains(e.target)) {
        // Small delay to allow new selection
        setTimeout(() => {
            const selection = window.getSelection();
            if (!selection.toString().trim()) {
                hideTooltip();
            }
        }, 100);
    }
});

// Hide tooltip on escape key
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        hideTooltip();
    }
});
