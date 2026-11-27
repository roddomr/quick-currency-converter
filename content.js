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

// Currency patterns for detection
const CURRENCY_PATTERNS = {
    USD: /\$\s?[\d,]+\.?\d*/g,
    EUR: /€\s?[\d,]+\.?\d*/g,
    GBP: /£\s?[\d,]+\.?\d*/g,
    JPY: /¥\s?[\d,]+\.?\d*/g,
    MXN: /MX\$?\s?[\d,]+\.?\d*/gi,
    BRL: /R\$\s?[\d,]+\.?\d*/g,
    CAD: /C\$\s?[\d,]+\.?\d*/g,
    AUD: /A\$\s?[\d,]+\.?\d*/g
};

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

// Uppercase ISO codes that may override a symbol. ALL and TOP are omitted on
// purpose, so "$100 for ALL" and "$5 TOP" keep the symbol's currency.
const SUPPORTED_CURRENCY_CODES = [
    'USD', 'EUR', 'GBP', 'JPY', 'MXN', 'BRL', 'CAD', 'AUD', 'CHF', 'CNY',
    'INR', 'KRW', 'RUB', 'ZAR', 'SGD', 'HKD', 'SEK', 'NOK', 'DKK', 'PLN',
    'COP', 'ARS', 'CLP', 'PEN', 'ILS', 'THB', 'PHP'
];

// Symbols and tokens that may sit between an ISO code and its amount.
const CODE_AMOUNT_GAP = '(?:\\s|\\u00A0|\\u202F|MX\\$|R\\$|C\\$|A\\$|zł|kr|[€£¥₹₽₩₪฿₱$])*';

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
        if (/[\d][\s\u00A0\u202F]*$/.test(before) || /^[\s\u00A0\u202F]*[\d]/.test(after)) {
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

// Detect currency from text
function detectCurrency(text) {
    if (typeof text !== 'string') return settings.sourceCurrency;
    const cleanText = text.trim();

    const isoCode = findAdjacentIsoCode(cleanText);
    if (isoCode) return isoCode;

    // Check for specific currency prefixes first
    if (/^MX\$?/i.test(cleanText)) return 'MXN';
    if (/^R\$/i.test(cleanText)) return 'BRL';
    if (/^C\$/i.test(cleanText)) return 'CAD';
    if (/^A\$/i.test(cleanText)) return 'AUD';

    // Check for currency symbols. Longer keys are listed first in the map.
    for (const [symbol, currency] of Object.entries(SYMBOL_TO_CURRENCY)) {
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
function normalizeAmount(cleaned) {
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
        if (!/^\d+$/.test(head) || !/^\d+$/.test(tail)) return null;
        // DECISION: a lone separator followed by exactly 3 digits is a thousands
        // separator, so "1.234" and "1,234" mean 1234. A lone separator followed
        // by 1-2 digits is the decimal point ("12,50" → 12.5, "0.99" → 0.99).
        if (tail.length === 3) return head + tail;
        if (tail.length <= 2) return head + '.' + tail;
        if (separator === '.' && tail.length > 3) return head + '.' + tail;
        return null;
    }

    // Repeated separators are thousands groups only when every group is 3 digits.
    // "1,234,567" is valid; "1,2,3" and "1..2" are not a number.
    if (!/^\d+$/.test(parts[0])) return null;
    for (let i = 1; i < parts.length; i++) {
        if (!/^\d{3}$/.test(parts[i])) return null;
    }
    return parts.join('');
}

// Extract numeric value from text. Returns a finite number, or null for no match.
// Never returns NaN or Infinity.
function extractAmount(text) {
    try {
        if (typeof text !== 'string') return null;

        // Space, NBSP (U+00A0) and narrow NBSP (U+202F) are thousands separators.
        let cleaned = text.replace(/[\u00A0\u202F]/g, ' ').replace(/[^\d., ]/g, '').trim();
        if (!cleaned) return null;

        cleaned = cleaned.replace(/(\d) (?=\d{3}(?!\d))/g, '$1');
        if (/\s/.test(cleaned)) return null;

        const normalized = normalizeAmount(cleaned);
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

// Format currency with proper locale
function formatCurrency(amount, currency) {
    return new Intl.NumberFormat('en-US', {
        style: 'decimal',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(amount);
}

// Check if text contains a currency symbol
function hasCurrencySymbol(text) {
    if (typeof text !== 'string') return false;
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

    if (!selectedText) {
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
