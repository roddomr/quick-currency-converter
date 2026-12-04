import { execFileSync } from 'child_process';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../helpers/load-background.js';
import { loadContentFile, loadContentSource } from '../helpers/load-content.js';

const pr = loadContentFile();
// content.js on main before PR 4 was squash-merged. origin/main is that merge now.
const main = loadContentSource(execFileSync('git', ['show', '05e12bd514f6b7b590797a1649c52ba51156bbe6:content.js'], {
  cwd: ROOT,
  encoding: 'utf8',
}));
const previous = loadContentSource(execFileSync('git', ['show', '2de419cd5ecd234b40433a449d420221427b35b2:content.js'], {
  cwd: ROOT,
  encoding: 'utf8',
}));
const at4b79 = loadContentSource(execFileSync('git', ['show', '4b79f89b47d52d7516e4ce0f47e4bcef034e4cad:content.js'], {
  cwd: ROOT,
  encoding: 'utf8',
}));
const at734 = loadContentSource(execFileSync('git', ['show', '734056f5c77c3d5cbc9d35db4b65dcbee79a66ec:content.js'], {
  cwd: ROOT,
  encoding: 'utf8',
}));

function signature(api, text) {
  let amount;
  try {
    amount = api.extractAmount(text);
  } catch (error) {
    return `throw:${error.name}`;
  }
  let currency = '';
  let triggers = false;
  try {
    currency = api.detectCurrency(text);
    triggers = api.hasCurrencySymbol(text);
  } catch (error) {
    return `throw:${error.name}`;
  }
  const finite = typeof amount === 'number' && Number.isFinite(amount);
  const tag = finite
    ? String(amount)
    : amount === null
      ? 'null'
      : Number.isNaN(amount)
        ? 'NaN'
        : amount === Infinity
          ? 'Infinity'
          : amount === -Infinity
            ? '-Infinity'
            : typeof amount;
  return `${tag}|${currency}|${triggers ? 1 : 0}`;
}

// class "same": main and this branch agree.
// class "intended": they differ, and the branch result is what the PR's acceptance rules require.
// class "regression": they differ, and the branch result is not covered by those rules.
const rows = [
  ['$1,234.56', 'same', '1234.56|USD|1'],
  ['€12,50', 'same', '12.5|EUR|1'],
  ['£5', 'same', '5|GBP|1'],
  ['¥1000', 'same', '1000|JPY|1'],
  ['$0.99', 'same', '0.99|USD|1'],
  ['1000 USD', 'same', '1000|USD|1'],
  ['12,50', 'same', '12.5|USD|0'],
  ['12.50', 'same', '12.5|USD|0'],
  ['0,5', 'same', '0.5|USD|0'],
  ['1,234.56', 'same', '1234.56|USD|0'],
  ['1.234,56', 'same', '1234.56|USD|0'],
  ['1.234.567,89', 'same', '1234567.89|USD|0'],
  ['1,234,567', 'same', '1234567|USD|0'],
  ['1.234.567', 'same', '1234567|USD|0'],
  ['1,234,567.89', 'same', '1234567.89|USD|0'],
  ['1 234,56 €', 'same', '1234.56|EUR|1'],
  ['1\u00A0234,56 €', 'same', '1234.56|EUR|1'],
  ['1\u202F234,56 €', 'same', '1234.56|EUR|1'],
  ['1 234', 'same', '1234|USD|0'],
  ['1 234 567', 'same', '1234567|USD|0'],
  ['$100.00', 'same', '100|USD|1'],
  ['100.00', 'same', '100|USD|0'],
  ['$1,234.56 today', 'same', '1234.56|USD|1'],
  ['($1,234.56)', 'same', '1234.56|USD|1'],
  ['$100!', 'same', '100|USD|1'],
  ['mx$50', 'same', '50|MXN|1'],
  ['R$1.234,56', 'same', '1234.56|BRL|1'],
  ['R$10', 'same', '10|BRL|1'],
  ['C$10', 'same', '10|CAD|1'],
  ['A$10', 'same', '10|AUD|1'],
  ['100 EUR', 'same', '100|EUR|1'],
  ['100 CHF', 'same', '100|CHF|1'],
  ['100 MXN', 'same', '100|MXN|1'],
  ['MXN 100', 'same', '100|MXN|1'],
  ['MXN $100', 'same', '100|MXN|1'],
  ['USD 100', 'same', '100|USD|1'],
  ['$100 ABC', 'same', '100|USD|1'],
  ['$100 for ALL', 'same', '100|USD|1'],
  ['$5 TOP', 'same', '5|USD|1'],
  ['$100 mxn', 'same', '100|USD|1'],
  ['$100 for all', 'same', '100|USD|1'],
  ['ALL $100', 'same', '100|USD|1'],
  ['$5 top', 'same', '5|USD|1'],
  ['100 euro', 'same', '100|EUR|1'],
  ['EUR100', 'same', '100|USD|0'],
  ['100USD', 'same', '100|USD|0'],
  ['$100USD', 'same', '100|USD|1'],
  ['€100USD', 'same', '100|EUR|1'],
  ['$-5', 'same', '5|USD|1'],
  ['-€12,50', 'same', '12.5|EUR|1'],
  ['−100', 'same', '100|USD|0'],
  ['€−12,50', 'same', '12.5|EUR|1'],
  ['($5.00)', 'same', '5|USD|1'],
  ['1.23456', 'same', '1.23456|USD|0'],
  ['1,2,3.4', 'same', '123.4|USD|0'],
  ['1.2.3,4', 'same', '123.4|USD|0'],
  ['$100 $200', 'same', '100200|USD|1'],
  ['$100  $200', 'same', '100200|USD|1'],
  ['1\t234', 'same', '1234|USD|0'],
  ['1\n234', 'same', '1234|USD|0'],
  ['Qty 2   $100', 'same', '2100|USD|1'],
  ['2  100 USD', 'same', '2100|USD|1'],
  ['Page 12  345', 'same', '12345|USD|0'],
  ['＄100', 'same', '100|USD|0'],

  // A lone comma with 3 digits is thousands. A single dot is a decimal and matches main.
  ['$1,234', 'intended', '1234|USD|1'],
  ['MX$1,070', 'intended', '1070|MXN|1'],
  ['¥ 1,000', 'intended', '1000|JPY|1'],
  ['1.234', 'same', '1.234|USD|0'],
  ['$1.234', 'same', '1.234|USD|1'],
  ['1,234', 'intended', '1234|USD|0'],
  ['12,500', 'intended', '12500|USD|0'],
  ['12.500', 'same', '12.5|USD|0'],
  ['$12.500', 'same', '12.5|USD|1'],
  ['$0.125', 'same', '0.125|USD|1'],
  ['$0.500', 'same', '0.5|USD|1'],
  ['$1.500', 'same', '1.5|USD|1'],
  ['$100.000', 'same', '100|USD|1'],
  ['1,2345', 'intended', 'null|USD|0'],
  ['1.2345', 'same', '1.2345|USD|0'],

  // AC5. Malformed input is no match instead of a stripped or partial number.
  ['1,2,3', 'intended', 'null|USD|0'],
  ['1..2', 'intended', 'null|USD|0'],
  ['1.2.3', 'intended', 'null|USD|0'],
  [',50', 'intended', 'null|USD|0'],
  ['1,', 'intended', 'null|USD|0'],
  ['50.', 'same', '50|USD|0'],
  ['1.', 'same', '1|USD|0'],
  ['12,', 'intended', 'null|USD|0'],
  ['', 'intended', 'null|USD|0'],
  ['   ', 'intended', 'null|USD|0'],
  ['$', 'intended', 'null|USD|1'],
  ['€', 'intended', 'null|EUR|1'],
  ['1 23', 'intended', 'null|USD|0'],
  ['1 2345', 'intended', 'null|USD|0'],
  ['1  234', 'same', '1234|USD|0'],
  ['$100 and $200', 'intended', 'null|USD|1'],
  ['TOP', 'intended', 'null|USD|0'],
  [`1${'0'.repeat(400)}`, 'intended', 'null|USD|0'],
  ['9'.repeat(301), 'intended', 'null|USD|0'],
  ['9'.repeat(308), 'intended', 'null|USD|0'],
  ['9'.repeat(309), 'intended', 'null|USD|0'],
  ['１００', 'intended', 'null|USD|0'],
  ['$１００', 'intended', 'null|USD|1'],

  // AC7. Symbols that used to fall through to USD.
  ['₹100', 'intended', '100|INR|1'],
  ['100₹', 'intended', '100|INR|1'],
  ['₽100', 'intended', '100|RUB|1'],
  ['100₽', 'intended', '100|RUB|1'],
  ['₩100', 'intended', '100|KRW|1'],
  ['100₩', 'intended', '100|KRW|1'],
  ['₪100', 'intended', '100|ILS|1'],
  ['100₪', 'intended', '100|ILS|1'],
  ['฿100', 'intended', '100|THB|1'],
  ['100฿', 'intended', '100|THB|1'],
  ['₱100', 'intended', '100|PHP|1'],
  ['100₱', 'intended', '100|PHP|1'],
  ['100zł', 'intended', '100|PLN|1'],
  ['zł 100', 'intended', '100|PLN|1'],
  ['100 zł', 'intended', '100|PLN|1'],
  ['zł100', 'intended', '100|PLN|1'],

  // AC8. kr is SEK, and a real adjacent code overrides it.
  ['100 kr', 'intended', '100|SEK|1'],
  ['kr 100', 'intended', '100|SEK|1'],
  ['100 kr NOK', 'intended', '100|NOK|1'],
  ['100 KR', 'intended', '100|SEK|1'],
  ['a kr 5', 'intended', '5|SEK|1'],
  ['100 SEK', 'intended', '100|SEK|1'],
  ['100 NOK', 'intended', '100|NOK|1'],
  ['NOK 100', 'intended', '100|NOK|1'],
  ['100 DKK', 'intended', '100|DKK|1'],
  ['100 PLN', 'intended', '100|PLN|1'],
  ['SGD 100', 'intended', '100|SGD|1'],
  ['100 ZAR', 'intended', '100|ZAR|1'],
  ['$5 PEN', 'intended', '5|PEN|1'],
  ['100 kr sek', 'intended', '100|SEK|1'],
  ['SEK 100 kr', 'intended', '100|SEK|1'],

  // AC9. kr and zł no longer match inside words or as a lone token.
  ['The word kr appears in this prose', 'intended', 'null|USD|0'],
  ['kr', 'intended', 'null|USD|0'],
  ['okra costs 50', 'intended', '50|USD|0'],
  ['100 kronor', 'intended', '100|USD|0'],
  ['100kronor', 'intended', '100|USD|0'],
  ['złoty 100', 'intended', '100|USD|0'],
  ['złoty', 'intended', 'null|USD|0'],
  ['okrakr 10', 'intended', '10|USD|0'],

  // AC11. An adjacent uppercase code wins over a symbol.
  ['$100 MXN', 'intended', '100|MXN|1'],
  ['€100 USD', 'intended', '100|USD|1'],
  ['See USD rates: $100 MXN', 'intended', '100|MXN|1'],

  // AC13. Lowercase codes no longer match the case-insensitive scan.
  ['100 mxn', 'intended', '100|MXN|0'],
  ['100 eur', 'intended', '100|USD|0'],
  ['100 inr', 'intended', '100|USD|0'],
  ['100 usd', 'intended', '100|USD|0'],
  ['100 chf', 'intended', '100|USD|0'],
  ['100 brl', 'intended', '100|USD|0'],
  ['100 cad', 'intended', '100|USD|0'],
  ['100 aud', 'intended', '100|USD|0'],
  ['100 cny', 'intended', '100|USD|0'],
  ['100 gbp', 'intended', '100|GBP|0'],
  ['100 jpy', 'intended', '100|JPY|0'],

  // Sentence periods and Indian grouping now follow the documented rules.
  // Where main already returned the same amount and currency, the row is "same".
  ['$100.', 'same', '100|USD|1'],
  ['£5.', 'same', '5|GBP|1'],
  ['$4.', 'same', '4|USD|1'],
  ['$1,234.', 'same', '1234|USD|1'],
  ['$1,234.56.', 'same', '1234.56|USD|1'],
  ['The price is $100.', 'same', '100|USD|1'],
  ['€12,50.', 'intended', '12.5|EUR|1'],
  ['100 zł.', 'intended', '100|PLN|1'],
  ['100zł.', 'intended', '100|PLN|1'],
  ['100 kr.', 'intended', '100|SEK|1'],
  ['5 kr.', 'intended', '5|SEK|1'],
  ['ca. $5', 'intended', '5|USD|1'],
  ['₹1,23,456', 'intended', '123456|INR|1'],
  ['1,23,456', 'same', '123456|USD|0'],

  // A dot directly followed by a digit is a decimal, including a leading one.
  // An ellipsis that is not between digits is dropped. Both now match main.
  ['.50', 'same', '0.5|USD|0'],
  ['.5', 'same', '0.5|USD|0'],
  ['$.50', 'same', '0.5|USD|1'],
  ['.50 USD', 'same', '0.5|USD|1'],
  ['USD .50', 'same', '0.5|USD|1'],
  ['Wait... $5', 'same', '5|USD|1'],
  ['$5...', 'same', '5|USD|1'],
  ['The price is $5...', 'same', '5|USD|1'],
  ['$5.', 'same', '5|USD|1'],
  ['$5..', 'same', '5|USD|1'],
  ['$ .50', 'same', '0.5|USD|1'],

  // ".." between digits is no match. A dot that is not directly followed by a
  // digit is dropped, so ". 50" becomes 50. ".." with no digit before it keeps
  // the dot that a digit follows, so "..5" is 0.5.
  ['5...50', 'intended', 'null|USD|0'],
  ['. 50', 'intended', '50|USD|0'],
  ['0.50.', 'intended', '0.5|USD|0'],
  ['€,50', 'intended', 'null|EUR|1'],
  ['..5', 'intended', '0.5|USD|0'],

  // Cap is raw length, before whitespace normalization. Main still converts.
  [' '.repeat(295) + '$19.99', 'regression', 'null|USD|0'],
  [productParagraph(), 'regression', 'null|USD|0'],
];

function productParagraph() {
  let text = 'The listed price is $19.99 for this handmade stoneware mug with a lid';
  while (text.length < 340) text += ' and a gift box';
  return text;
}

describe('differential versus origin/main content.js', () => {
  const cases = rows.map(([text, kind, expected]) => ({
    label: JSON.stringify(text).replaceAll('$', '＄'),
    text,
    kind,
    expected,
  }));

  it.each(cases)('$label is $kind', ({ text, kind, expected }) => {
    const mainSig = signature(main, text);
    const prSig = signature(pr, text);
    expect(prSig, `branch result for ${JSON.stringify(text)}`).toBe(expected);
    if (kind === 'same') {
      expect(mainSig, `main disagreed on ${JSON.stringify(text)}`).toBe(prSig);
    } else {
      expect(mainSig, `${kind} row did not actually change: ${JSON.stringify(text)}`).not.toBe(prSig);
    }
  });

  it('reports every input in the table whose result changed', () => {
    const changed = rows
      .filter(([text]) => signature(main, text) !== signature(pr, text))
      .map(([text, kind, expected]) => ({
        input: text,
        main: signature(main, text),
        branch: expected,
        class: kind,
      }));
    const regressions = changed.filter((row) => row.class === 'regression').map((row) => row.input);
    expect(regressions).toEqual([
      ' '.repeat(295) + '$19.99',
      productParagraph(),
    ]);
    expect(changed.every((row) => row.class === 'intended' || row.class === 'regression')).toBe(true);
    expect(changed.some((row) => row.class === 'intended')).toBe(true);
  });

  it('does not throw when main would throw on a non-string', () => {
    expect(signature(main, null)).toBe('throw:TypeError');
    expect(signature(pr, null)).toBe('null|USD|0');
    expect(signature(main, undefined)).toBe('throw:TypeError');
    expect(signature(pr, undefined)).toBe('null|USD|0');
  });
});

// previous is the signature on 2de419c, before a single dot became a decimal.
const sincePrevious = [
  ['$1.500', '1.5|USD|1', '1500|USD|1'],
  ['$12.500', '12.5|USD|1', '12500|USD|1'],
  ['1.234', '1.234|USD|0', '1234|USD|0'],
  ['$1.234', '1.234|USD|1', '1234|USD|1'],
  ['1.234 €', '1234|EUR|1', '1234|EUR|1'],
  ['$100.000', '100|USD|1', '100000|USD|1'],
  ['12.500', '12.5|USD|0', '12500|USD|0'],
  ['1.500', '1.5|USD|0', '1500|USD|0'],
  ['100.000', '100|USD|0', '100000|USD|0'],
  ['12.345', '12.345|USD|0', '12345|USD|0'],
  ['MX$1.500', '1.5|MXN|1', '1500|MXN|1'],
  ['€1.500', '1500|EUR|1', '1500|EUR|1'],
  ['1.000', '1|USD|0', '1000|USD|0'],
  ['$1.000', '1|USD|1', '1000|USD|1'],
  ['1.500.000', '1500000|USD|0', '1500000|USD|0'],
  ['1.234.567,89', '1234567.89|USD|0', '1234567.89|USD|0'],
  ['1,500', '1500|USD|0', '1500|USD|0'],
  ['1,500.25', '1500.25|USD|0', '1500.25|USD|0'],
  ['1.500,25', '1500.25|USD|0', '1500.25|USD|0'],
  ['.50', '0.5|USD|0', '0.5|USD|0'],
  ['$5...', '5|USD|1', '5|USD|1'],
  ['$0.125', '0.125|USD|1', '0.125|USD|1'],
  ['1,00,000', '100000|USD|0', '100000|USD|0'],
  ['1..5', 'null|USD|0', 'null|USD|0'],
  ['1,234', '1234|USD|0', '1234|USD|0'],
  ['12,500', '12500|USD|0', '12500|USD|0'],
];

describe('differential versus 2de419c', () => {
  const cases = sincePrevious.map(([text, now, before]) => ({
    label: JSON.stringify(text).replaceAll('$', '＄'),
    text,
    now,
    before,
    changed: now !== before,
  }));

  it.each(cases)('$label is $now', ({ text, now, before }) => {
    expect(signature(pr, text), JSON.stringify(text)).toBe(now);
    expect(signature(previous, text), `2de419c for ${JSON.stringify(text)}`).toBe(before);
    if (now === before) {
      expect(signature(pr, text)).toBe(signature(previous, text));
    } else {
      expect(signature(main, text), `main for ${JSON.stringify(text)}`).toBe(now);
    }
  });

  it('lists every catalog input whose result changed since 2de419c', () => {
    const changed = sincePrevious
      .filter(([text]) => signature(previous, text) !== signature(pr, text))
      .map(([text, now, before]) => ({ input: text, previous: before, now }));
    expect(changed.map((row) => row.input)).toEqual([
      '$1.500',
      '$12.500',
      '1.234',
      '$1.234',
      '$100.000',
      '12.500',
      '1.500',
      '100.000',
      '12.345',
      'MX$1.500',
      '1.000',
      '$1.000',
    ]);
    expect(changed.every((row) => row.previous !== row.now)).toBe(true);
  });
});

// now, 4b79f89, main. A change is only the ambiguous 3-digit separator.
const since4b79 = [
  [
    "1.500 €",
    "1500|EUR|1",
    "1.5|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "€1.500",
    "1500|EUR|1",
    "1.5|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "1,500 €",
    "1.5|EUR|1",
    "1500|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "R$ 1.500",
    "1500|BRL|1",
    "1.5|BRL|1",
    "1.5|BRL|1"
  ],
  [
    "R$1,500",
    "1.5|BRL|1",
    "1500|BRL|1",
    "1.5|BRL|1"
  ],
  [
    "R$1.500",
    "1500|BRL|1",
    "1.5|BRL|1",
    "1.5|BRL|1"
  ],
  [
    "see R$1.500",
    "1500|BRL|1",
    "1.5|BRL|1",
    "1.5|USD|1"
  ],
  [
    "total R$1.500",
    "1500|BRL|1",
    "1.5|BRL|1",
    "1.5|USD|1"
  ],
  [
    "EUR 1.500",
    "1500|EUR|1",
    "1.5|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "1.500 BRL",
    "1500|BRL|1",
    "1.5|BRL|1",
    "1.5|BRL|1"
  ],
  [
    "ARS 1.500",
    "1500|ARS|1",
    "1.5|ARS|1",
    "1.5|USD|0"
  ],
  [
    "CLP 1.500",
    "1500|CLP|1",
    "1.5|CLP|1",
    "1.5|USD|0"
  ],
  [
    "COP 1.500",
    "1500|COP|1",
    "1.5|COP|1",
    "1.5|USD|0"
  ],
  [
    "PLN 1.500",
    "1500|PLN|1",
    "1.5|PLN|1",
    "1.5|USD|0"
  ],
  [
    "SEK 1.500",
    "1500|SEK|1",
    "1.5|SEK|1",
    "1.5|USD|0"
  ],
  [
    "NOK 1.500",
    "1500|NOK|1",
    "1.5|NOK|1",
    "1.5|USD|0"
  ],
  [
    "DKK 1.500",
    "1500|DKK|1",
    "1.5|DKK|1",
    "1.5|USD|0"
  ],
  [
    "RUB 1.500",
    "1500|RUB|1",
    "1.5|RUB|1",
    "1.5|USD|0"
  ],
  [
    "1.500 ARS",
    "1500|ARS|1",
    "1.5|ARS|1",
    "1.5|USD|0"
  ],
  [
    "1.500 CLP",
    "1500|CLP|1",
    "1.5|CLP|1",
    "1.5|USD|0"
  ],
  [
    "1.500 COP",
    "1500|COP|1",
    "1.5|COP|1",
    "1.5|USD|0"
  ],
  [
    "1.500 PLN",
    "1500|PLN|1",
    "1.5|PLN|1",
    "1.5|USD|0"
  ],
  [
    "1.500 SEK",
    "1500|SEK|1",
    "1.5|SEK|1",
    "1.5|USD|0"
  ],
  [
    "1.500 NOK",
    "1500|NOK|1",
    "1.5|NOK|1",
    "1.5|USD|0"
  ],
  [
    "1.500 DKK",
    "1500|DKK|1",
    "1.5|DKK|1",
    "1.5|USD|0"
  ],
  [
    "1.500 RUB",
    "1500|RUB|1",
    "1.5|RUB|1",
    "1.5|USD|0"
  ],
  [
    "$1.500",
    "1.5|USD|1",
    "1.5|USD|1",
    "1.5|USD|1"
  ],
  [
    "$1,500",
    "1500|USD|1",
    "1500|USD|1",
    "1.5|USD|1"
  ],
  [
    "MX$1.500",
    "1.5|MXN|1",
    "1.5|MXN|1",
    "1.5|MXN|1"
  ],
  [
    "total MX$1.500",
    "1.5|MXN|1",
    "1.5|MXN|1",
    "1.5|USD|1"
  ],
  [
    "US$1.500",
    "1.5|USD|1",
    "1.5|USD|1",
    "1.5|USD|1"
  ],
  [
    "USD 1.500",
    "1.5|USD|1",
    "1.5|USD|1",
    "1.5|USD|1"
  ],
  [
    "£1.500",
    "1.5|GBP|1",
    "1.5|GBP|1",
    "1.5|GBP|1"
  ],
  [
    "¥1.500",
    "1.5|JPY|1",
    "1.5|JPY|1",
    "1.5|JPY|1"
  ],
  [
    "C$1.500",
    "1.5|CAD|1",
    "1.5|CAD|1",
    "1.5|CAD|1"
  ],
  [
    "A$1.500",
    "1.5|AUD|1",
    "1.5|AUD|1",
    "1.5|AUD|1"
  ],
  [
    "0.500 €",
    "0.5|EUR|1",
    "0.5|EUR|1",
    "0.5|EUR|1"
  ],
  [
    "0,500 €",
    "0.5|EUR|1",
    "0.5|EUR|1",
    "0.5|EUR|1"
  ],
  [
    "1.500,25 €",
    "1500.25|EUR|1",
    "1500.25|EUR|1",
    "1500.25|EUR|1"
  ],
  [
    "1,500.25 €",
    "1500.25|EUR|1",
    "1500.25|EUR|1",
    "1500.25|EUR|1"
  ],
  [
    "1.500.000 €",
    "1500000|EUR|1",
    "1500000|EUR|1",
    "1500000|EUR|1"
  ],
  [
    "€1.50",
    "1.5|EUR|1",
    "1.5|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "€1,50",
    "1.5|EUR|1",
    "1.5|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "€1.5",
    "1.5|EUR|1",
    "1.5|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "€.50",
    "0.5|EUR|1",
    "0.5|EUR|1",
    "0.5|EUR|1"
  ],
  [
    "1.500",
    "1.5|USD|0",
    "1.5|USD|0",
    "1.5|USD|0"
  ],
  [
    "1,500",
    "1500|USD|0",
    "1500|USD|0",
    "1.5|USD|0"
  ],
  [
    "1.234",
    "1.234|USD|0",
    "1.234|USD|0",
    "1.234|USD|0"
  ],
  [
    "1.234 €",
    "1234|EUR|1",
    "1.234|EUR|1",
    "1.234|EUR|1"
  ],
  [
    "€1.234",
    "1234|EUR|1",
    "1.234|EUR|1",
    "1.234|EUR|1"
  ],
  [
    "1,234 €",
    "1.234|EUR|1",
    "1234|EUR|1",
    "1.234|EUR|1"
  ],
  [
    "€1,234",
    "1.234|EUR|1",
    "1234|EUR|1",
    "1.234|EUR|1"
  ],
  [
    "12.500 €",
    "12500|EUR|1",
    "12.5|EUR|1",
    "12.5|EUR|1"
  ],
  [
    "€12.500",
    "12500|EUR|1",
    "12.5|EUR|1",
    "12.5|EUR|1"
  ],
  [
    "1.500 zł",
    "1500|PLN|1",
    "1.5|PLN|1",
    "1.5|USD|1"
  ],
  [
    "zł1.500",
    "1500|PLN|1",
    "1.5|PLN|1",
    "1.5|USD|1"
  ],
  [
    "1,500 zł",
    "1.5|PLN|1",
    "1500|PLN|1",
    "1.5|USD|1"
  ],
  [
    "1.500 kr",
    "1500|SEK|1",
    "1.5|SEK|1",
    "1.5|USD|1"
  ],
  [
    "1,500 kr",
    "1.5|SEK|1",
    "1500|SEK|1",
    "1.5|USD|1"
  ],
  [
    "kr 1.500",
    "1500|SEK|1",
    "1.5|SEK|1",
    "1.5|USD|1"
  ],
  [
    "1.500 kr NOK",
    "1500|NOK|1",
    "1.5|NOK|1",
    "1.5|USD|1"
  ],
  [
    "1,500 kr NOK",
    "1.5|NOK|1",
    "1500|NOK|1",
    "1.5|USD|1"
  ],
  [
    "1.500 ₽",
    "1500|RUB|1",
    "1.5|RUB|1",
    "1.5|USD|1"
  ],
  [
    "₽1.500",
    "1500|RUB|1",
    "1.5|RUB|1",
    "1.5|USD|1"
  ],
  [
    "1,500 ₽",
    "1.5|RUB|1",
    "1500|RUB|1",
    "1.5|USD|1"
  ],
  [
    "€ 1.500",
    "1500|EUR|1",
    "1.5|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "1.500€",
    "1500|EUR|1",
    "1.5|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "EUR1.500",
    "1.5|USD|0",
    "1.5|USD|0",
    "1.5|USD|0"
  ],
  [
    "1.500EUR",
    "1.5|USD|0",
    "1.5|USD|0",
    "1.5|USD|0"
  ],
  [
    "$1.500 €",
    "1500|EUR|1",
    "1.5|EUR|1",
    "1.5|USD|1"
  ],
  [
    "€1.500 $",
    "1500|EUR|1",
    "1.5|EUR|1",
    "1.5|USD|1"
  ],
  [
    "$1,500 €",
    "1.5|EUR|1",
    "1500|EUR|1",
    "1.5|USD|1"
  ],
  [
    "€1,500 $",
    "1.5|EUR|1",
    "1500|EUR|1",
    "1.5|USD|1"
  ],
  [
    "BRL 1,500",
    "1.5|BRL|1",
    "1500|BRL|1",
    "1.5|BRL|1"
  ],
  [
    "1,500 BRL",
    "1.5|BRL|1",
    "1500|BRL|1",
    "1.5|BRL|1"
  ],
  [
    "ARS 1,500",
    "1.5|ARS|1",
    "1500|ARS|1",
    "1.5|USD|0"
  ],
  [
    "SEK 1,500",
    "1.5|SEK|1",
    "1500|SEK|1",
    "1.5|USD|0"
  ],
  [
    "1,500 SEK",
    "1.5|SEK|1",
    "1500|SEK|1",
    "1.5|USD|0"
  ],
  [
    "PLN 1,500",
    "1.5|PLN|1",
    "1500|PLN|1",
    "1.5|USD|0"
  ],
  [
    "DKK 1,500",
    "1.5|DKK|1",
    "1500|DKK|1",
    "1.5|USD|0"
  ],
  [
    "COP 1,500",
    "1.5|COP|1",
    "1500|COP|1",
    "1.5|USD|0"
  ],
  [
    "CLP 1,500",
    "1.5|CLP|1",
    "1500|CLP|1",
    "1.5|USD|0"
  ],
  [
    "RUB 1,500",
    "1.5|RUB|1",
    "1500|RUB|1",
    "1.5|USD|0"
  ],
  [
    "NOK 1,500",
    "1.5|NOK|1",
    "1500|NOK|1",
    "1.5|USD|0"
  ],
  [
    "₹1,23,456",
    "123456|INR|1",
    "123456|INR|1",
    "123456|USD|1"
  ],
  [
    "₹1,00,000",
    "100000|INR|1",
    "100000|INR|1",
    "100000|USD|1"
  ],
  [
    "₹1,500",
    "1500|INR|1",
    "1500|INR|1",
    "1.5|USD|1"
  ],
  [
    "₹1.500",
    "1.5|INR|1",
    "1.5|INR|1",
    "1.5|USD|1"
  ],
  [
    "1.500 CHF",
    "1.5|CHF|1",
    "1.5|CHF|1",
    "1.5|CHF|1"
  ],
  [
    "CHF 1.500",
    "1.5|CHF|1",
    "1.5|CHF|1",
    "1.5|CHF|1"
  ],
  [
    "1.500 MXN",
    "1.5|MXN|1",
    "1.5|MXN|1",
    "1.5|MXN|1"
  ],
  [
    "MXN 1.500",
    "1.5|MXN|1",
    "1.5|MXN|1",
    "1.5|MXN|1"
  ],
  [
    "1.50 €",
    "1.5|EUR|1",
    "1.5|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "1,50 €",
    "1.5|EUR|1",
    "1.5|EUR|1",
    "1.5|EUR|1"
  ],
  [
    ".50 €",
    "0.5|EUR|1",
    "0.5|EUR|1",
    "0.5|EUR|1"
  ],
  [
    "€.5",
    "0.5|EUR|1",
    "0.5|EUR|1",
    "0.5|EUR|1"
  ],
  [
    "€,50",
    "null|EUR|1",
    "null|EUR|1",
    "0.5|EUR|1"
  ],
  [
    "1.5000 €",
    "1.5|EUR|1",
    "1.5|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "1,5000 €",
    "null|EUR|1",
    "null|EUR|1",
    "1.5|EUR|1"
  ],
  [
    "$0.125",
    "0.125|USD|1",
    "0.125|USD|1",
    "0.125|USD|1"
  ],
  [
    "1..5",
    "null|USD|0",
    "null|USD|0",
    "15|USD|0"
  ],
  [
    "$5...",
    "5|USD|1",
    "5|USD|1",
    "5|USD|1"
  ]
];

describe('differential versus 4b79f89', () => {
  const cases = since4b79.map(([text, now, before, trunk]) => ({
    label: JSON.stringify(text).replaceAll('$', '＄'),
    text,
    now,
    before,
    trunk,
  }));

  it.each(cases)('$label is $now', ({ text, now, before, trunk }) => {
    expect(signature(pr, text), JSON.stringify(text)).toBe(now);
    expect(signature(at4b79, text), '4b79f89 for ' + JSON.stringify(text)).toBe(before);
    expect(signature(main, text), 'main for ' + JSON.stringify(text)).toBe(trunk);
  });

  it('lists every catalog input whose result changed since 4b79f89', () => {
    const changed = since4b79
      .filter(([text]) => signature(at4b79, text) !== signature(pr, text))
      .map(([text]) => text);
    expect(changed).toEqual(since4b79.filter((row) => row[1] !== row[2]).map((row) => row[0]));
    expect(changed).toEqual([
  "1.500 €",
  "€1.500",
  "1,500 €",
  "R$ 1.500",
  "R$1,500",
  "R$1.500",
  "see R$1.500",
  "total R$1.500",
  "EUR 1.500",
  "1.500 BRL",
  "ARS 1.500",
  "CLP 1.500",
  "COP 1.500",
  "PLN 1.500",
  "SEK 1.500",
  "NOK 1.500",
  "DKK 1.500",
  "RUB 1.500",
  "1.500 ARS",
  "1.500 CLP",
  "1.500 COP",
  "1.500 PLN",
  "1.500 SEK",
  "1.500 NOK",
  "1.500 DKK",
  "1.500 RUB",
  "1.234 €",
  "€1.234",
  "1,234 €",
  "€1,234",
  "12.500 €",
  "€12.500",
  "1.500 zł",
  "zł1.500",
  "1,500 zł",
  "1.500 kr",
  "1,500 kr",
  "kr 1.500",
  "1.500 kr NOK",
  "1,500 kr NOK",
  "1.500 ₽",
  "₽1.500",
  "1,500 ₽",
  "€ 1.500",
  "1.500€",
  "$1.500 €",
  "€1.500 $",
  "$1,500 €",
  "€1,500 $",
  "BRL 1,500",
  "1,500 BRL",
  "ARS 1,500",
  "SEK 1,500",
  "1,500 SEK",
  "PLN 1,500",
  "DKK 1,500",
  "COP 1,500",
  "CLP 1,500",
  "RUB 1,500",
  "NOK 1,500"
]);
  });
});

describe('parsing versus 734056f', () => {
  const texts = [...new Set([
    ...rows.map(([text]) => text),
    ...sincePrevious.map(([text]) => text),
    ...since4b79.map(([text]) => text),
    null,
    undefined,
  ])];

  it('matches extract, currency, and symbol on the full catalog', () => {
    const diffs = texts
      .filter((text) => signature(at734, text) !== signature(pr, text))
      .map((text) => ({ text, main: signature(at734, text), branch: signature(pr, text) }));
    expect(diffs).toEqual([]);
  });
});
