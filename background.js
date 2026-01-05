// Background service worker for fetching exchange rates

const EXCHANGE_API_URL = 'https://api.exchangerate-api.com/v4/latest/';

// Cache exchange rates for 30 minutes
let ratesCache = {};
let lastFetchTime = 0;
const CACHE_DURATION = 30 * 60 * 1000; // 30 minutes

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

// Fetch exchange rates
async function fetchRates(baseCurrency) {
  const now = Date.now();

  // Check cache
  if (ratesCache[baseCurrency] && (now - lastFetchTime) < CACHE_DURATION) {
    return ratesCache[baseCurrency];
  }

  try {
    const response = await fetch(`${EXCHANGE_API_URL}${baseCurrency}`);
    if (!response.ok) throw new Error('Failed to fetch rates');

    const data = await response.json();
    ratesCache[baseCurrency] = data.rates;
    lastFetchTime = now;

    return data.rates;
  } catch (error) {
    console.error('Error fetching rates:', error);
    throw error;
  }
}

// Convert currency
async function convertCurrency(amount, fromCurrency, toCurrency) {
  const rates = await fetchRates(fromCurrency);
  if (!rates[toCurrency]) throw new Error(`Currency ${toCurrency} not found`);

  return amount * rates[toCurrency];
}

// Listen for messages from content script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'convert') {
    convertCurrency(request.amount, request.from, request.to)
      .then(result => sendResponse({ success: true, result }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true; // Keep channel open for async response
  }

  if (request.action === 'getSymbols') {
    sendResponse({ symbols: CURRENCY_SYMBOLS });
    return true;
  }

  if (request.action === 'getRates') {
    fetchRates(request.base)
      .then(rates => sendResponse({ success: true, rates }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  // Force refresh - clear cache and fetch new rates
  if (request.action === 'forceRefresh') {
    ratesCache = {};
    lastFetchTime = 0;
    fetchRates(request.base)
      .then(rates => sendResponse({ success: true, rates }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }
});
