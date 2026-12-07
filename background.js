// Background service worker for fetching exchange rates

const EXCHANGE_API_URL = 'https://api.exchangerate-api.com/v4/latest/';

// One chrome.storage.local entry per base, e.g. "rates:USD" → { rates, fetchedAt }.
const CACHE_DURATION = 30 * 60 * 1000; // 30 minutes
const BASE_PATTERN = /^[A-Z]{3}$/;

// Currency symbols mapping
const CURRENCY_SYMBOLS = {
  '$': 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  '₹': 'INR',
  '₽': 'RUB',
  '₩': 'KRW',
  '₪': 'ILS',
  '฿': 'THB',
  'R$': 'BRL',
  'C$': 'CAD',
  'A$': 'AUD',
  'MX$': 'MXN',
  '₱': 'PHP',
  'zł': 'PLN',
  'kr': 'SEK',
  'CHF': 'CHF'
};

function ratesKey(base) {
  return `rates:${base}`;
}

function normalizeBase(baseCurrency) {
  if (typeof baseCurrency !== 'string') return '';
  return baseCurrency.trim().toUpperCase();
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Missing, malformed, non-numeric, or future fetchedAt is a cache miss.
function usableEntry(value, now) {
  if (!isPlainObject(value) || !isPlainObject(value.rates)) return null;
  if (typeof value.fetchedAt !== 'number' || !Number.isFinite(value.fetchedAt)) return null;
  if (value.fetchedAt > now) return null;
  return { rates: value.rates, fetchedAt: value.fetchedAt };
}

async function readEntry(base, now) {
  try {
    const stored = await chrome.storage.local.get(ratesKey(base));
    return usableEntry(stored && stored[ratesKey(base)], now);
  } catch (error) {
    return null;
  }
}

async function requestRates(base) {
  const response = await fetch(`${EXCHANGE_API_URL}${base}`);
  if (!response || !response.ok) {
    throw new Error('Failed to fetch rates');
  }

  const data = await response.json();
  if (!isPlainObject(data) || !isPlainObject(data.rates)) {
    throw new Error('Invalid rate data');
  }

  return data.rates;
}

// Fetch exchange rates. Fresh entries skip the network. A failed refresh of an
// expired entry returns { rates, stale: true } and does not write storage.
async function fetchRates(baseCurrency, options = {}) {
  const base = normalizeBase(baseCurrency);
  if (!BASE_PATTERN.test(base)) {
    throw new Error('Enter a valid 3-letter currency code.');
  }

  const now = Date.now();
  const entry = await readEntry(base, now);
  if (entry && !options.force && (now - entry.fetchedAt) < CACHE_DURATION) {
    return { rates: entry.rates, stale: false };
  }

  let rates;
  try {
    rates = await requestRates(base);
  } catch (error) {
    console.error('Error fetching rates:', error);
    if (entry) {
      return { rates: entry.rates, stale: true };
    }
    throw new Error('Could not load exchange rates. Check your connection and try again.');
  }

  const fetchedAt = Date.now();
  await chrome.storage.local.set({
    [ratesKey(base)]: { rates, fetchedAt }
  });
  return { rates, stale: false };
}

// Convert currency. A stale cache is not a current rate: the tooltip treats
// any success as fresh, so the convert path returns an error instead.
async function convertCurrency(amount, fromCurrency, toCurrency) {
  const { rates, stale } = await fetchRates(fromCurrency);
  if (stale) {
    throw new Error('Rates are out of date and could not be refreshed. Try again later.');
  }
  const rate = Object.hasOwn(rates, toCurrency) ? rates[toCurrency] : undefined;
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    throw new Error('Currency not found');
  }

  const result = amount * rate;
  if (!Number.isFinite(result)) throw new Error('Invalid amount');
  return result;
}

function sendRates(result) {
  return { success: true, rates: result.rates, stale: !!result.stale };
}

function sendFailure(error) {
  const message = error && typeof error.message === 'string' && error.message && !/[\r\n]/.test(error.message)
    ? error.message
    : 'Could not load exchange rates. Try again.';
  return { success: false, error: message };
}

// Message type is request.action. Anything else is ignored, as before:
// no reply, no fetch, and no storage write.
const MESSAGE_ACTIONS = ['convert', 'getSymbols', 'getRates', 'forceRefresh'];

function isTrustedSender(sender) {
  return !!sender && typeof sender.id === 'string' && sender.id === chrome.runtime.id;
}

// Non-negative amounts must be finite and below 1e15. A negative number is
// still multiplied by the rate. convertCurrency rejects a non-finite product.
function isAllowedAmount(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return false;
  if (amount < 0) return true;
  return amount < 1e15;
}

function rejectMessage(sendResponse, error) {
  sendResponse({ success: false, error });
}

// Listen for messages from content script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  const action = request && typeof request === 'object' ? request.action : undefined;
  if (!MESSAGE_ACTIONS.includes(action)) return;

  if (!isTrustedSender(sender)) {
    rejectMessage(sendResponse, 'Unauthorized');
    return;
  }

  if (action === 'convert') {
    if (!isAllowedAmount(request.amount)) {
      rejectMessage(sendResponse, 'Invalid amount');
      return;
    }
    if (typeof request.from !== 'string' || !BASE_PATTERN.test(request.from) ||
        typeof request.to !== 'string' || !BASE_PATTERN.test(request.to)) {
      rejectMessage(sendResponse, 'Invalid currency');
      return;
    }

    convertCurrency(request.amount, request.from, request.to)
      .then(result => sendResponse({ success: true, result }))
      .catch(error => sendResponse(sendFailure(error)));
    return true; // Keep channel open for async response
  }

  if (action === 'getSymbols') {
    sendResponse({ symbols: CURRENCY_SYMBOLS });
    return true;
  }

  if (action === 'getRates') {
    fetchRates(request.base)
      .then(result => sendResponse(sendRates(result)))
      .catch(error => sendResponse(sendFailure(error)));
    return true;
  }

  // Force refresh — refetch this base only; other bases stay as they are.
  if (action === 'forceRefresh') {
    fetchRates(request.base, { force: true })
      .then(result => sendResponse(sendRates(result)))
      .catch(error => sendResponse(sendFailure(error)));
    return true;
  }
});
