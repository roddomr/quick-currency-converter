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

// Symbol to currency mapping
const SYMBOL_TO_CURRENCY = {
    '$': 'USD',
    '€': 'EUR',
    '£': 'GBP',
    '¥': 'JPY',
    'MX$': 'MXN',
    'R$': 'BRL',
    'C$': 'CAD',
    'A$': 'AUD'
};

// Detect currency from text
function detectCurrency(text) {
    const cleanText = text.trim();

    // Check for specific currency prefixes first
    if (/^MX\$?/i.test(cleanText)) return 'MXN';
    if (/^R\$/i.test(cleanText)) return 'BRL';
    if (/^C\$/i.test(cleanText)) return 'CAD';
    if (/^A\$/i.test(cleanText)) return 'AUD';

    // Check for currency symbols
    for (const [symbol, currency] of Object.entries(SYMBOL_TO_CURRENCY)) {
        if (cleanText.includes(symbol)) return currency;
    }

    // Check for currency codes in text
    const currencyCodeMatch = cleanText.match(/\b(USD|EUR|GBP|JPY|MXN|BRL|CAD|AUD|CHF|INR|KRW)\b/i);
    if (currencyCodeMatch) return currencyCodeMatch[1].toUpperCase();

    // Check for written currency names
    if (/dollar|usd/i.test(cleanText)) return 'USD';
    if (/euro/i.test(cleanText)) return 'EUR';
    if (/pound|gbp/i.test(cleanText)) return 'GBP';
    if (/peso|mxn/i.test(cleanText)) return 'MXN';
    if (/yen|jpy/i.test(cleanText)) return 'JPY';

    // Default to source currency setting
    return settings.sourceCurrency;
}

// Extract numeric value from text
function extractAmount(text) {
    // Remove currency symbols and clean up
    const cleaned = text.replace(/[^\d.,]/g, '');

    // Handle different number formats (1,234.56 or 1.234,56)
    let normalized = cleaned;

    // Count dots and commas
    const dots = (cleaned.match(/\./g) || []).length;
    const commas = (cleaned.match(/,/g) || []).length;

    if (dots === 1 && commas === 0) {
        // Standard format: 1234.56
        normalized = cleaned;
    } else if (commas === 1 && dots === 0) {
        // European format: 1234,56
        normalized = cleaned.replace(',', '.');
    } else if (dots > 0 && commas > 0) {
        // Mixed format - determine which is decimal separator
        const lastDot = cleaned.lastIndexOf('.');
        const lastComma = cleaned.lastIndexOf(',');

        if (lastDot > lastComma) {
            // Format: 1,234.56
            normalized = cleaned.replace(/,/g, '');
        } else {
            // Format: 1.234,56
            normalized = cleaned.replace(/\./g, '').replace(',', '.');
        }
    } else if (commas > 1) {
        // Multiple commas as thousand separators: 1,234,567
        normalized = cleaned.replace(/,/g, '');
    } else if (dots > 1) {
        // Multiple dots as thousand separators: 1.234.567
        normalized = cleaned.replace(/\./g, '');
    }

    return parseFloat(normalized);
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
    const symbols = ['$', '€', '£', '¥', '₹', '₽', '₩', '₪', '฿', '₱', 'zł', 'kr'];
    const currencyCodes = /\b(USD|EUR|GBP|JPY|MXN|CAD|AUD|CHF|CNY|INR|BRL|KRW)\b/i;

    // Check for currency symbols
    for (const symbol of symbols) {
        if (text.includes(symbol)) return true;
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
