// Popup script for currency converter extension

const CURRENCIES = {
    USD: { name: 'US Dollar', symbol: '$', flag: '🇺🇸' },
    EUR: { name: 'Euro', symbol: '€', flag: '🇪🇺' },
    GBP: { name: 'British Pound', symbol: '£', flag: '🇬🇧' },
    JPY: { name: 'Japanese Yen', symbol: '¥', flag: '🇯🇵' },
    MXN: { name: 'Mexican Peso', symbol: '$', flag: '🇲🇽' },
    CAD: { name: 'Canadian Dollar', symbol: '$', flag: '🇨🇦' },
    AUD: { name: 'Australian Dollar', symbol: '$', flag: '🇦🇺' },
    CHF: { name: 'Swiss Franc', symbol: 'Fr', flag: '🇨🇭' },
    CNY: { name: 'Chinese Yuan', symbol: '¥', flag: '🇨🇳' },
    INR: { name: 'Indian Rupee', symbol: '₹', flag: '🇮🇳' },
    KRW: { name: 'South Korean Won', symbol: '₩', flag: '🇰🇷' },
    BRL: { name: 'Brazilian Real', symbol: 'R$', flag: '🇧🇷' },
    RUB: { name: 'Russian Ruble', symbol: '₽', flag: '🇷🇺' },
    ZAR: { name: 'South African Rand', symbol: 'R', flag: '🇿🇦' },
    SGD: { name: 'Singapore Dollar', symbol: '$', flag: '🇸🇬' },
    HKD: { name: 'Hong Kong Dollar', symbol: '$', flag: '🇭🇰' },
    SEK: { name: 'Swedish Krona', symbol: 'kr', flag: '🇸🇪' },
    NOK: { name: 'Norwegian Krone', symbol: 'kr', flag: '🇳🇴' },
    DKK: { name: 'Danish Krone', symbol: 'kr', flag: '🇩🇰' },
    PLN: { name: 'Polish Zloty', symbol: 'zł', flag: '🇵🇱' },
    COP: { name: 'Colombian Peso', symbol: '$', flag: '🇨🇴' },
    ARS: { name: 'Argentine Peso', symbol: '$', flag: '🇦🇷' },
    CLP: { name: 'Chilean Peso', symbol: '$', flag: '🇨🇱' },
    PEN: { name: 'Peruvian Sol', symbol: 'S/', flag: '🇵🇪' }
};

const POPULAR_RATES = ['EUR', 'GBP', 'MXN', 'JPY', 'CAD', 'AUD'];

let currentRates = {};
let settings = {
    sourceCurrency: 'USD',
    targetCurrency: 'MXN'
};

// DOM elements
const elements = {
    amount: document.getElementById('amount'),
    fromCurrency: document.getElementById('fromCurrency'),
    toCurrency: document.getElementById('toCurrency'),
    swapBtn: document.getElementById('swapBtn'),
    resultAmount: document.getElementById('resultAmount'),
    resultCurrency: document.getElementById('resultCurrency'),
    rateInfo: document.getElementById('rateInfo'),
    defaultSource: document.getElementById('defaultSource'),
    defaultTarget: document.getElementById('defaultTarget'),
    saveSettings: document.getElementById('saveSettings'),
    ratesGrid: document.getElementById('ratesGrid'),
    ratesUpdated: document.getElementById('ratesUpdated'),
    refreshRates: document.getElementById('refreshRates'),
    resultBox: document.getElementById('resultBox'),
    kofiHelpBtn: document.getElementById('kofiHelpBtn'),
    kofiTooltip: document.getElementById('kofiTooltip')
};

let ratesError = '';

function t(key, fallback, substitutions) {
    try {
        const i18n = typeof chrome !== 'undefined' && chrome && chrome.i18n;
        if (i18n && typeof i18n.getMessage === 'function') {
            const msg = substitutions === undefined
                ? i18n.getMessage(key)
                : i18n.getMessage(key, substitutions);
            if (typeof msg === 'string' && msg !== '') return msg;
        }
    } catch (e) { /* fall through */ }
    return fallback;
}

function applyLocalization() {
    try {
        const ui = typeof chrome !== 'undefined' && chrome && chrome.i18n && typeof chrome.i18n.getUILanguage === 'function'
            ? chrome.i18n.getUILanguage()
            : '';
        if (ui) {
            document.documentElement.lang = ui.split('-')[0];
        }
    } catch (e) { /* fall through */ }

    document.querySelectorAll('[data-i18n]').forEach(el => {
        if (el.children.length > 0) return;
        const key = el.getAttribute('data-i18n');
        if (!key) return;
        el.textContent = t(key, el.textContent.trim());
    });

    document.querySelectorAll('[data-i18n-title]').forEach(el => {
        const key = el.getAttribute('data-i18n-title');
        if (!key) return;
        const fallback = el.getAttribute('title') || '';
        el.setAttribute('title', t(key, fallback));
    });

    document.querySelectorAll('[data-i18n-aria-label]').forEach(el => {
        const key = el.getAttribute('data-i18n-aria-label');
        if (!key) return;
        const fallback = el.getAttribute('aria-label') || '';
        el.setAttribute('aria-label', t(key, fallback));
    });
}

// Initialize
document.addEventListener('DOMContentLoaded', init);

async function init() {
    applyLocalization();
    setupKofiTooltip();
    populateCurrencySelects();
    await loadSettings();
    await fetchRates();
    setupEventListeners();
    convert();
}

// Populate currency dropdowns
function populateCurrencySelects() {
    const selects = [
        elements.fromCurrency,
        elements.toCurrency,
        elements.defaultSource,
        elements.defaultTarget
    ];

    selects.forEach(select => {
        select.replaceChildren();
        Object.entries(CURRENCIES).forEach(([code, data]) => {
            const option = document.createElement('option');
            option.value = code;
            option.textContent = `${data.flag} ${code} - ${data.name}`;
            select.appendChild(option);
        });
    });
}

// Load settings from storage
async function loadSettings() {
    return new Promise(resolve => {
        chrome.storage.sync.get(['sourceCurrency', 'targetCurrency'], result => {
            if (result.sourceCurrency) settings.sourceCurrency = result.sourceCurrency;
            if (result.targetCurrency) settings.targetCurrency = result.targetCurrency;

            elements.fromCurrency.value = settings.sourceCurrency;
            elements.toCurrency.value = settings.targetCurrency;
            elements.defaultSource.value = settings.sourceCurrency;
            elements.defaultTarget.value = settings.targetCurrency;

            resolve();
        });
    });
}

function localizeBackgroundError(raw) {
    switch (raw) {
        case 'Could not load exchange rates. Check your connection and try again.':
            return t('errorCheckConnection', 'Could not load exchange rates. Check your connection and try again.');
        case 'Could not load exchange rates. Try again.':
            return t('errorLoadRates', 'Could not load exchange rates. Try again.');
        case 'Rates are out of date and could not be refreshed. Try again later.':
            return t('errorStaleRatesLater', 'Rates are out of date and could not be refreshed. Try again later.');
        case 'Enter a valid 3-letter currency code.':
            return t('errorInvalidBase', 'Enter a valid 3-letter currency code.');
        case 'Unauthorized':
            return t('errorUnauthorized', 'Unauthorized');
        default:
            return '';
    }
}

function readableRatesError(response, runtimeError) {
    if (runtimeError || !response) {
        return t('errorLoadRates', 'Could not load exchange rates. Try again.');
    }
    if (response.stale) {
        return t('errorStaleRates', 'Exchange rates are out of date and could not be refreshed. Try again.');
    }
    const raw = typeof response.error === 'string' ? response.error.trim() : '';
    const localized = localizeBackgroundError(raw);
    if (localized) {
        return localized;
    }
    if (raw && raw.length <= 180 && !/[\r\n]/.test(raw)) {
        return raw;
    }
    return t('errorCheckConnection', 'Could not load exchange rates. Check your connection and try again.');
}

function showRatesError(message) {
    ratesError = message || t('errorLoadRates', 'Could not load exchange rates. Try again.');
    currentRates = {};
    elements.ratesGrid.replaceChildren();
    elements.ratesUpdated.textContent = t('ratesUnavailable', 'Rates unavailable');
    elements.resultBox.classList.add('has-error');
    elements.resultAmount.textContent = ratesError;
    elements.resultCurrency.textContent = '';
    elements.rateInfo.textContent = '';
}

function applyFreshRates(rates, updatedLabel) {
    currentRates = rates;
    ratesError = '';
    elements.resultBox.classList.remove('has-error');
    updateRatesGrid();
    elements.ratesUpdated.textContent = updatedLabel;
}

// Fetch exchange rates
async function fetchRates() {
    const baseCurrency = elements.fromCurrency.value;

    return new Promise(resolve => {
        chrome.runtime.sendMessage({ action: 'getRates', base: baseCurrency }, response => {
            const runtimeError = chrome.runtime.lastError;
            if (runtimeError || !response || !response.success || response.stale || !response.rates) {
                showRatesError(readableRatesError(response, runtimeError));
            } else {
                const time = new Date().toLocaleTimeString();
                applyFreshRates(response.rates, t('lastUpdated', `Last updated: ${time}`, [time]));
            }
            resolve();
        });
    });
}

// Force refresh rates for the selected base currency
async function forceRefreshRates() {
    const baseCurrency = elements.fromCurrency.value;

    // Add spinning animation
    elements.refreshRates.classList.add('spinning');

    return new Promise(resolve => {
        chrome.runtime.sendMessage({ action: 'forceRefresh', base: baseCurrency }, response => {
            // Remove spinning animation
            elements.refreshRates.classList.remove('spinning');

            const runtimeError = chrome.runtime.lastError;
            if (runtimeError || !response || !response.success || response.stale || !response.rates) {
                if (ratesError || !Object.keys(currentRates).length) {
                    showRatesError(readableRatesError(response, runtimeError));
                }
                elements.ratesUpdated.textContent = t('updateFailed', 'Update failed. Try again.');
            } else {
                const time = new Date().toLocaleTimeString();
                applyFreshRates(response.rates, t('lastUpdatedRefreshed', `Last updated: ${time} ✓`, [time]));
                convert();
            }
            resolve();
        });
    });
}

// Update popular rates grid
function updateRatesGrid() {
    const baseCurrency = elements.fromCurrency.value;
    elements.ratesGrid.replaceChildren();

    POPULAR_RATES.forEach(currency => {
        if (currency === baseCurrency) return;

        const rate = currentRates[currency];
        if (!rate) return;

        const card = document.createElement('div');
        card.className = 'rate-card';

        const currencyLabel = document.createElement('span');
        currencyLabel.className = 'rate-currency';
        currencyLabel.textContent = `${CURRENCIES[currency].flag} ${currency}`;

        const valueLabel = document.createElement('span');
        valueLabel.className = 'rate-value';
        valueLabel.textContent = rate.toFixed(4);

        card.append(currencyLabel, valueLabel);
        elements.ratesGrid.appendChild(card);
    });
}

// Convert currency
function convert() {
    const amount = parseFloat(elements.amount.value) || 0;
    const fromCurrency = elements.fromCurrency.value;
    const toCurrency = elements.toCurrency.value;

    if (!ratesError && fromCurrency === toCurrency) {
        elements.resultBox.classList.remove('has-error');
        elements.resultAmount.textContent = formatNumber(amount);
        elements.resultCurrency.textContent = toCurrency;
        elements.rateInfo.textContent = t('sameCurrency', 'Same currency');
        return;
    }

    const rate = !ratesError && currentRates[toCurrency];
    if (!rate) {
        if (ratesError) {
            elements.resultBox.classList.add('has-error');
            elements.resultAmount.textContent = ratesError;
            elements.resultCurrency.textContent = '';
            elements.rateInfo.textContent = '';
            return;
        }
        elements.resultBox.classList.remove('has-error');
        elements.resultAmount.textContent = '--';
        elements.resultCurrency.textContent = '';
        elements.rateInfo.textContent = t('rateNotAvailable', 'Rate not available');
        return;
    }

    ratesError = '';
    elements.resultBox.classList.remove('has-error');
    const result = amount * rate;
    elements.resultAmount.textContent = formatNumber(result);
    elements.resultCurrency.textContent = toCurrency;
    elements.rateInfo.textContent = `1 ${fromCurrency} = ${rate.toFixed(4)} ${toCurrency}`;
}

// Format number with commas
function formatNumber(num) {
    return new Intl.NumberFormat('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(num);
}

// Setup event listeners
function setupEventListeners() {
    // Amount input
    elements.amount.addEventListener('input', convert);

    // Currency selects
    elements.fromCurrency.addEventListener('change', async () => {
        await fetchRates();
        convert();
    });

    elements.toCurrency.addEventListener('change', convert);

    // Swap button - swaps currencies AND updates amount to the converted value
    elements.swapBtn.addEventListener('click', async () => {
        // Get the current converted result before swapping
        const currentAmount = parseFloat(elements.amount.value) || 0;
        const rate = currentRates[elements.toCurrency.value];
        const convertedAmount = rate ? currentAmount * rate : currentAmount;

        // Swap the currencies
        const temp = elements.fromCurrency.value;
        elements.fromCurrency.value = elements.toCurrency.value;
        elements.toCurrency.value = temp;

        // Update the amount to the converted value (rounded to 2 decimals)
        elements.amount.value = convertedAmount.toFixed(2);

        // Fetch new rates for the new base currency and convert
        await fetchRates();
        convert();
    });

    // Save settings
    elements.saveSettings.addEventListener('click', saveSettings);

    // Refresh rates button
    elements.refreshRates.addEventListener('click', forceRefreshRates);
}

function setupKofiTooltip() {
    const btn = elements.kofiHelpBtn;
    const tooltip = elements.kofiTooltip;
    if (!btn || !tooltip) return;

    let pinned = false;

    const setVisible = (visible) => {
        tooltip.hidden = !visible;
        btn.setAttribute('aria-expanded', visible ? 'true' : 'false');
    };

    const closeTooltip = () => {
        pinned = false;
        setVisible(false);
    };

    btn.addEventListener('mouseenter', () => {
        setVisible(true);
    });

    btn.addEventListener('mouseleave', () => {
        if (!pinned) {
            setVisible(false);
        }
    });

    btn.addEventListener('focus', () => {
        setVisible(true);
    });

    btn.addEventListener('blur', () => {
        if (!pinned) {
            setVisible(false);
        }
    });

    btn.addEventListener('click', (event) => {
        event.stopPropagation();
        pinned = !pinned;
        setVisible(pinned);
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !tooltip.hidden) {
            closeTooltip();
        }
    });

    document.addEventListener('click', (event) => {
        if (tooltip.hidden) return;
        if (btn.contains(event.target) || tooltip.contains(event.target)) return;
        closeTooltip();
    });
}

// Save settings
function saveSettings() {
    const sourceCurrency = elements.defaultSource.value;
    const targetCurrency = elements.defaultTarget.value;

    chrome.storage.sync.set({ sourceCurrency, targetCurrency }, () => {
        // Visual feedback
        const btn = elements.saveSettings;
        const previous = Array.from(btn.childNodes).map((node) => node.cloneNode(true));
        btn.replaceChildren(savedCheckIcon(), document.createTextNode(t('savedFeedback', 'Saved!')));
        btn.style.background = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';

        setTimeout(() => {
            btn.replaceChildren(...previous);
            btn.style.background = '';
        }, 2000);
    });
}

function svgEl(name, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', name);
    Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, value));
    return el;
}

function savedCheckIcon() {
    const svg = svgEl('svg', {
        width: '16',
        height: '16',
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '2'
    });
    svg.appendChild(svgEl('polyline', { points: '20 6 9 17 4 12' }));
    return svg;
}
