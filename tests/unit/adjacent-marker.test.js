import { describe, expect, it } from 'vitest';
import { mountContentDom } from '../helpers/mount-content-dom.js';

describe('adjacent currency marker lookup (AC 1-19)', () => {
  it('AC 1: converts bare number in adjacent span (<span>$</span><span>15.21</span>)', async () => {
    const app = mountContentDom({
      html: '<div class="price"><span>$</span><span id="amt">15.21</span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    app.selectNodeContents(app.document.getElementById('amt'));
    app.mouseup();
    await app.settle();

    expect(app.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' },
    ]);

    // Windows double-click often includes a trailing space inside the range.
    const appSpace = mountContentDom({
      html: '<div class="price"><span>$</span><span id="amt">15.21 </span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    appSpace.selectNodeContents(appSpace.document.getElementById('amt'));
    appSpace.mouseup();
    await appSpace.settle();

    expect(appSpace.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' },
    ]);
  });

  it('AC 2: converts bare number selected inside a single text node ($15.21)', async () => {
    const app = mountContentDom({
      html: '<p id="p">$15.21</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    app.selectTextIn(app.document.getElementById('p'), '15.21');
    app.mouseup();
    await app.settle();

    expect(app.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' },
    ]);
  });

  it('AC 3: converts across nested inline spans when selection crosses <b>', async () => {
    const app = mountContentDom({
      html: '<div><span class="cur">$</span><span id="wrap"><b id="whole">15</b>.21</span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    const whole = app.document.getElementById('whole');
    const wrap = app.document.getElementById('wrap');
    const range = app.document.createRange();
    range.setStart(whole.firstChild, 0);
    range.setEnd(wrap.lastChild, 3);
    app.selectRange(range);
    app.mouseup();
    await app.settle();

    expect(app.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' },
    ]);
  });

  it('AC 4: handles US$ with space/NBSP as USD and MX$ as MXN (not USD)', async () => {
    const cases = [
      { html: '<p id="p">US$ 15.21</p>', expectedFrom: 'USD' },
      { html: '<p id="p">US$&nbsp;15.21</p>', expectedFrom: 'USD' },
      { html: '<p id="p">MX$15.21</p>', expectedFrom: 'MXN' },
      { html: '<p id="p">C$15.21</p>', expectedFrom: 'CAD' },
      { html: '<p id="p">A$15.21</p>', expectedFrom: 'AUD' },
      { html: '<p id="p">R$15.21</p>', expectedFrom: 'BRL' },
    ];

    const apps = cases.map(({ html }) => {
      const app = mountContentDom({
        html,
        sync: { sourceCurrency: 'USD', targetCurrency: 'EUR' },
      });
      app.selectTextIn(app.document.getElementById('p'), '15.21');
      app.mouseup();
      return app;
    });
    await apps[0].settle();

    cases.forEach(({ expectedFrom }, i) => {
      expect(apps[i].messages).toEqual([
        { action: 'convert', amount: 15.21, from: expectedFrom, to: 'EUR' },
      ]);
    });
  });

  it('AC 5: handles uppercase prefix ISO codes (USD 15 and USD15)', async () => {
    const withSpace = mountContentDom({
      html: '<p id="p">USD 15</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    withSpace.selectTextIn(withSpace.document.getElementById('p'), '15');
    withSpace.mouseup();

    const glued = mountContentDom({
      html: '<p id="p">USD15</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    glued.selectTextIn(glued.document.getElementById('p'), '15');
    glued.mouseup();

    await withSpace.settle();

    expect(withSpace.messages).toEqual([
      { action: 'convert', amount: 15, from: 'USD', to: 'MXN' },
    ]);
    expect(glued.messages).toEqual([
      { action: 'convert', amount: 15, from: 'USD', to: 'MXN' },
    ]);
  });

  it('AC 6: handles suffix symbols and codes (15,21 €, 15.21 USD, 100 kr)', async () => {
    const eur = mountContentDom({
      html: '<p id="p">15,21 €</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    eur.selectTextIn(eur.document.getElementById('p'), '15,21');
    eur.mouseup();

    const usd = mountContentDom({
      html: '<p id="p">15.21 USD</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    usd.selectTextIn(usd.document.getElementById('p'), '15.21');
    usd.mouseup();

    const sek = mountContentDom({
      html: '<p id="p">100 kr</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    sek.selectTextIn(sek.document.getElementById('p'), '100');
    sek.mouseup();

    // Trailing space inside selection (Windows double-click) before suffix code.
    const trailingSpace = mountContentDom({
      html: '<p id="p">15.21 USD</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    trailingSpace.selectTextIn(trailingSpace.document.getElementById('p'), '15.21 ');
    trailingSpace.mouseup();

    await eur.settle();

    expect(eur.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'EUR', to: 'MXN' },
    ]);
    expect(usd.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' },
    ]);
    expect(sek.messages).toEqual([
      { action: 'convert', amount: 100, from: 'SEK', to: 'MXN' },
    ]);
    expect(trailingSpace.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' },
    ]);
  });

  it('AC 7: applies comma-decimal rule using the adjacent currency (€1.500 -> 1500 EUR, $1.500 -> 1.5 USD)', async () => {
    const eur = mountContentDom({
      html: '<p id="p">€1.500</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    eur.selectTextIn(eur.document.getElementById('p'), '1.500');
    eur.mouseup();

    const eurComma = mountContentDom({
      html: '<p id="p">€1,500</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    eurComma.selectTextIn(eurComma.document.getElementById('p'), '1,500');
    eurComma.mouseup();

    const usd = mountContentDom({
      html: '<p id="p">$1.500</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    usd.selectTextIn(usd.document.getElementById('p'), '1.500');
    usd.mouseup();

    await eur.settle();

    expect(eur.messages).toEqual([
      { action: 'convert', amount: 1500, from: 'EUR', to: 'MXN' },
    ]);
    expect(eurComma.messages).toEqual([
      { action: 'convert', amount: 1.5, from: 'EUR', to: 'MXN' },
    ]);
    expect(usd.messages).toEqual([
      { action: 'convert', amount: 1.5, from: 'USD', to: 'MXN' },
    ]);
  });

  it('AC 8: selection with its own symbol and Alt-held selections keep existing behavior', async () => {
    const withSymbol = mountContentDom({
      html: '<div><span>€</span><span id="amt">$15.21</span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    withSymbol.selectNodeContents(withSymbol.document.getElementById('amt'));
    withSymbol.mouseup();

    const altHeld = mountContentDom({
      html: '<div><span>€</span><span id="amt">15.21</span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    altHeld.selectNodeContents(altHeld.document.getElementById('amt'));
    altHeld.mouseup({ altKey: true });

    await withSymbol.settle();

    expect(withSymbol.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' },
    ]);
    expect(altHeld.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' },
    ]);
  });

  it('AC 9: stays silent for bare numbers with no adjacent marker', async () => {
    const bare = mountContentDom({
      html: '<p id="p">15.21</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    bare.selectNodeContents(bare.document.getElementById('p'));
    bare.mouseup();

    const qty = mountContentDom({
      html: '<p id="p">Qty 3</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    qty.selectTextIn(qty.document.getElementById('p'), '3');
    qty.mouseup();

    const tableHeader = mountContentDom({
      html: '<table><thead><tr><th>$</th></tr></thead><tbody><tr><td id="cell">15.21</td></tr></tbody></table>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    tableHeader.selectNodeContents(tableHeader.document.getElementById('cell'));
    tableHeader.mouseup();

    await bare.settle();

    expect(bare.messages).toEqual([]);
    expect(qty.messages).toEqual([]);
    expect(tableHeader.messages).toEqual([]);
  });

  it('AC 10: stays silent when marker is >1 whitespace away or across block/shadow boundaries', async () => {
    const cases = [
      { html: '<p id="p">$  15.21</p>', pick: (d, a) => a.selectTextIn(d.getElementById('p'), '15.21') },
      { html: '<p id="p">$ - 15.21</p>', pick: (d, a) => a.selectTextIn(d.getElementById('p'), '15.21') },
      { html: '<table><tr><td>Price: $</td><td id="c">15.21</td></tr></table>', pick: (d, a) => a.selectNodeContents(d.getElementById('c')) },
      { html: '<div><span>$</span><br><span id="c">15.21</span></div>', pick: (d, a) => a.selectNodeContents(d.getElementById('c')) },
      { html: '<div><span style="display:block">$</span><span id="c">15.21</span></div>', pick: (d, a) => a.selectNodeContents(d.getElementById('c')) },
      { html: '<style>.blk{display:block}</style><div><span class="blk">$</span><span id="c">15.21</span></div>', pick: (d, a) => a.selectNodeContents(d.getElementById('c')) },
      { html: '<div><div>$</div><span id="c">15.21</span></div>', pick: (d, a) => a.selectNodeContents(d.getElementById('c')) },
      { html: '<ul><li>$</li><li id="c">15.21</li></ul>', pick: (d, a) => a.selectNodeContents(d.getElementById('c')) },
    ];

    const apps = cases.map(({ html, pick }) => {
      const app = mountContentDom({
        html,
        sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
      });
      pick(app.document, app);
      app.mouseup();
      return app;
    });

    // Shadow root boundary: marker in light DOM must not bleed into shadow DOM.
    const shadowApp = mountContentDom({
      html: '<div><span>$</span><span id="host"></span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    const host = shadowApp.document.getElementById('host');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<span id="inner">15.21</span>';
    const shadowRange = shadowApp.document.createRange();
    shadowRange.selectNodeContents(shadow.getElementById('inner'));
    const fakeSel = {
      rangeCount: 1,
      getRangeAt: () => shadowRange,
      toString: () => '15.21',
    };
    expect(shadowApp.window.findAdjacentMarkerCurrency(fakeSel, '15.21')).toBeNull();

    await apps[0].settle();

    apps.forEach((app) => {
      expect(app.messages).toEqual([]);
    });
  });

  it('AC 11: stays silent for partial numbers, but allows a trailing sentence period', async () => {
    const partialLeft = mountContentDom({
      html: '<p id="p">$15.21</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    partialLeft.selectTextIn(partialLeft.document.getElementById('p'), '5.21');
    partialLeft.mouseup();

    const partialRightBare = mountContentDom({
      html: '<p id="p">15.21</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    partialRightBare.selectTextIn(partialRightBare.document.getElementById('p'), '15');
    partialRightBare.mouseup();

    const partialRightMarked = mountContentDom({
      html: '<p id="p">$15.21</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    partialRightMarked.selectTextIn(partialRightMarked.document.getElementById('p'), '15');
    partialRightMarked.mouseup();

    const partialCents = mountContentDom({
      html: '<p id="p">$15.21</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    partialCents.selectTextIn(partialCents.document.getElementById('p'), '21');
    partialCents.mouseup();

    const sentencePeriod = mountContentDom({
      html: '<p id="p">$15.21.</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    sentencePeriod.selectTextIn(sentencePeriod.document.getElementById('p'), '15.21');
    sentencePeriod.mouseup();

    await partialLeft.settle();

    expect(partialLeft.messages).toEqual([]);
    expect(partialRightBare.messages).toEqual([]);
    expect(partialRightMarked.messages).toEqual([]);
    expect(partialCents.messages).toEqual([]);
    expect(sentencePeriod.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' },
    ]);
  });

  it('AC 12: stays silent on conflicting markers on both sides, converts when both agree', async () => {
    const conflicting = mountContentDom({
      html: '<p id="p">$15.21 EUR</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    conflicting.selectTextIn(conflicting.document.getElementById('p'), '15.21');
    conflicting.mouseup();

    const agreeing = mountContentDom({
      html: '<p id="p">$ 15.21 USD</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    agreeing.selectTextIn(agreeing.document.getElementById('p'), '15.21');
    agreeing.mouseup();

    await conflicting.settle();

    expect(conflicting.messages).toEqual([]);
    expect(agreeing.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' },
    ]);
  });

  it('AC 13: stays silent for lowercase or embedded codes and partial tokens', async () => {
    const cases = [
      { html: '<p id="p">usd 15</p>', sub: '15' },
      { html: '<p id="p">XUSD15</p>', sub: '15' },
      { html: '<p id="p">15USDT</p>', sub: '15' },
      { html: '<p id="p">100 kronor</p>', sub: '100' },
      { html: '<p id="p">100 złoty</p>', sub: '100' },
    ];

    const apps = cases.map(({ html, sub }) => {
      const app = mountContentDom({
        html,
        sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
      });
      app.selectTextIn(app.document.getElementById('p'), sub);
      app.mouseup();
      return app;
    });

    await apps[0].settle();

    apps.forEach((app) => {
      expect(app.messages).toEqual([]);
    });
  });

  it('AC 14: stays silent for ranges and lists where the marker belongs to another number', async () => {
    const rangeDash = mountContentDom({
      html: '<p id="p">$10–15.21</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    rangeDash.selectTextIn(rangeDash.document.getElementById('p'), '15.21');
    rangeDash.mouseup();

    const slashList = mountContentDom({
      html: '<p id="p">$10 / 15.21</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    slashList.selectTextIn(slashList.document.getElementById('p'), '15.21');
    slashList.mouseup();

    await rangeDash.settle();

    expect(rangeDash.messages).toEqual([]);
    expect(slashList.messages).toEqual([]);
  });

  it('AC 15: stays silent for selections inside input and textarea elements', async () => {
    const inputApp = mountContentDom({
      html: '<div><span>$</span><input id="inp" value="15.21"></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    const inp = inputApp.document.getElementById('inp');
    inp.focus();
    inp.setSelectionRange(0, 5);
    inputApp.mouseup({}, inp);

    // Also guard the Chromium pattern where a range wraps the <input> node in its parent.
    const wrapRange = inputApp.document.createRange();
    wrapRange.selectNode(inp);
    const wrappedSel = {
      rangeCount: 1,
      getRangeAt: () => wrapRange,
      toString: () => '15.21',
    };
    expect(inputApp.window.findAdjacentMarkerCurrency(wrappedSel, '15.21')).toBeNull();

    const taApp = mountContentDom({
      html: '<div><span>$</span><textarea id="ta">15.21</textarea></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    const ta = taApp.document.getElementById('ta');
    ta.focus();
    taApp.selectNodeContents(ta);
    taApp.mouseup({}, ta);

    await inputApp.settle();

    expect(inputApp.messages).toEqual([]);
    expect(taApp.messages).toEqual([]);
  });

  it('AC 17: lookup does not modify the page DOM; only the tooltip is added on convert', async () => {
    const app = mountContentDom({
      html: '<div id="card"><span>$</span><span id="amt">15.21</span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    const beforeHtml = app.document.body.innerHTML;
    const selection = app.selectNodeContents(app.document.getElementById('amt'));

    const code = app.window.findAdjacentMarkerCurrency(selection, '15.21');
    expect(code).toBe('USD');
    expect(app.document.body.innerHTML).toBe(beforeHtml);

    app.mouseup();
    await app.settle();

    const tooltip = app.document.getElementById('currency-converter-tooltip');
    expect(tooltip).toBeTruthy();
    tooltip.remove();
    expect(app.document.body.innerHTML).toBe(beforeHtml);
  });

  it('AC 18: lookup is bounded to nearby characters/nodes and handles minimal mock selections', () => {
    const app = mountContentDom({
      html: `<div><span>$</span>${'<span></span>'.repeat(100)}<span id="amt">15.21</span></div>`,
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    const selection = app.selectNodeContents(app.document.getElementById('amt'));
    expect(app.window.findAdjacentMarkerCurrency(selection, '15.21')).toBeNull();

    // Minimal selection mock (like existing tests: only toString, no rangeCount/getRangeAt)
    expect(app.window.findAdjacentMarkerCurrency({ toString: () => '15.21' }, '15.21')).toBeNull();
    expect(app.window.findAdjacentMarkerCurrency(null, '15.21')).toBeNull();
  });

  it('AC 19: sends only {action, amount, from, to} with no surrounding page text', async () => {
    const app = mountContentDom({
      html: '<div><span>SECRET_USER_DATA: $</span><span id="amt">15.21</span><span> PRIVATE_NOTES</span></div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    app.selectNodeContents(app.document.getElementById('amt'));
    app.mouseup();
    await app.settle();

    expect(app.messages).toHaveLength(1);
    const payload = app.messages[0];
    expect(Object.keys(payload).sort()).toEqual(['action', 'amount', 'from', 'to']);
    expect(payload).toEqual({
      action: 'convert',
      amount: 15.21,
      from: 'USD',
      to: 'MXN',
    });
    expect(JSON.stringify(payload)).not.toContain('SECRET_USER_DATA');
    expect(JSON.stringify(payload)).not.toContain('PRIVATE_NOTES');
  });

  it('AC 20: treats US + single space + $ as USD (single text node and split spans)', async () => {
    const singleNode = mountContentDom({
      html: '<p id="p">US $14.50</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    singleNode.selectTextIn(singleNode.document.getElementById('p'), '14.50');
    singleNode.mouseup();

    const splitSpan = mountContentDom({
      html: '<div><span>US</span> <span>$</span><span id="amt">14.50</span></div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    splitSpan.selectNodeContents(splitSpan.document.getElementById('amt'));
    splitSpan.mouseup();

    const splitNbsp = mountContentDom({
      html: '<div><span>US</span>&nbsp;<span>$</span><span id="amt">14.50</span></div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    splitNbsp.selectNodeContents(splitNbsp.document.getElementById('amt'));
    splitNbsp.mouseup();

    await singleNode.settle();

    const expected = [{ action: 'convert', amount: 14.5, from: 'USD', to: 'MXN' }];
    expect(singleNode.messages).toEqual(expected);
    expect(splitSpan.messages).toEqual(expected);
    expect(splitNbsp.messages).toEqual(expected);
  });

  it('AC 21: treats <CODE> + optional single space + $ as one marker where code wins (MXN $286.68 -> MXN, not USD)', async () => {
    const singleNode = mountContentDom({
      html: '<p id="p">MXN $286.68</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'EUR' },
    });
    singleNode.selectTextIn(singleNode.document.getElementById('p'), '286.68');
    singleNode.mouseup();

    const gluedCodeDollar = mountContentDom({
      html: '<p id="p">MXN$286.68</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'EUR' },
    });
    gluedCodeDollar.selectTextIn(gluedCodeDollar.document.getElementById('p'), '286.68');
    gluedCodeDollar.mouseup();

    const splitSpans = mountContentDom({
      html: '<div><span>MXN</span> <span>$</span><span id="amt">286.68</span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'EUR' },
    });
    splitSpans.selectNodeContents(splitSpans.document.getElementById('amt'));
    splitSpans.mouseup();

    const cadSplit = mountContentDom({
      html: '<div><span>CAD</span> <span>$</span><span id="amt">50.00</span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'EUR' },
    });
    cadSplit.selectNodeContents(cadSplit.document.getElementById('amt'));
    cadSplit.mouseup();

    await singleNode.settle();

    const expectedMxn = [{ action: 'convert', amount: 286.68, from: 'MXN', to: 'EUR' }];
    expect(singleNode.messages).toEqual(expectedMxn);
    expect(gluedCodeDollar.messages).toEqual(expectedMxn);
    expect(splitSpans.messages).toEqual(expectedMxn);
    expect(cadSplit.messages).toEqual([
      { action: 'convert', amount: 50, from: 'CAD', to: 'EUR' },
    ]);
  });

  it('AC 22: full-text selection of US $14.50 gives USD and MXN $286.68 gives MXN', async () => {
    const usFull = mountContentDom({
      html: '<p id="p">US $14.50</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    expect(usFull.window.detectCurrency('US $14.50')).toBe('USD');
    expect(usFull.window.extractAmount('US $14.50')).toBe(14.5);
    usFull.selectNodeContents(usFull.document.getElementById('p'));
    usFull.mouseup();

    const mxnFull = mountContentDom({
      html: '<p id="p">MXN $286.68</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'EUR' },
    });
    expect(mxnFull.window.detectCurrency('MXN $286.68')).toBe('MXN');
    expect(mxnFull.window.extractAmount('MXN $286.68')).toBe(286.68);
    mxnFull.selectNodeContents(mxnFull.document.getElementById('p'));
    mxnFull.mouseup();

    const mxnSplitFull = mountContentDom({
      html: '<div id="wrap"><span>MXN</span> <span>$</span><span>286.68</span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'EUR' },
    });
    mxnSplitFull.selectNodeContents(mxnSplitFull.document.getElementById('wrap'));
    mxnSplitFull.mouseup();

    await usFull.settle();

    expect(usFull.messages).toEqual([
      { action: 'convert', amount: 14.5, from: 'USD', to: 'MXN' },
    ]);
    expect(mxnFull.messages).toEqual([
      { action: 'convert', amount: 286.68, from: 'MXN', to: 'EUR' },
    ]);
    expect(mxnSplitFull.messages).toEqual([
      { action: 'convert', amount: 286.68, from: 'MXN', to: 'EUR' },
    ]);
  });

  it('AC 23: handles eBay glued word (14.50or) with tight rules for split spans, single nodes, trailing spaces, codes, and guards', async () => {
    // 1. Split-span markup without trailing space: US $<span>14.50</span><span>or</span> Best Offer
    const splitNoSpace = mountContentDom({
      html: '<div>US $<span id="num">14.50</span><span id="word">or</span> Best Offer</div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    const r1 = splitNoSpace.document.createRange();
    r1.setStart(splitNoSpace.document.getElementById('num').firstChild, 0);
    r1.setEnd(splitNoSpace.document.getElementById('word').firstChild, 2);
    splitNoSpace.selectRange(r1);
    splitNoSpace.mouseup();

    // 2. Split-span markup with trailing space inside selection: "14.50or "
    const splitWithSpace = mountContentDom({
      html: '<div>US $<span id="num">14.50</span><span id="word">or </span>Best Offer</div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    const r2 = splitWithSpace.document.createRange();
    r2.setStart(splitWithSpace.document.getElementById('num').firstChild, 0);
    r2.setEnd(splitWithSpace.document.getElementById('word').firstChild, 3);
    splitWithSpace.selectRange(r2);
    splitWithSpace.mouseup();

    // 3. Single text node without and with trailing space
    const singleNoSpace = mountContentDom({
      html: '<p id="p">US $14.50or Best Offer</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    singleNoSpace.selectTextIn(singleNoSpace.document.getElementById('p'), '14.50or');
    singleNoSpace.mouseup();

    const singleWithSpace = mountContentDom({
      html: '<p id="p">US $14.50or Best Offer</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    singleWithSpace.selectTextIn(singleWithSpace.document.getElementById('p'), '14.50or ');
    singleWithSpace.mouseup();

    // 4. Trailing uppercase supported code: agreeing (US $ + 14.50USD -> USD), conflicting (US $ + 14.50EUR -> silent), standalone (14.50EUR -> EUR)
    const gluedAgree = mountContentDom({
      html: '<p id="p">US $14.50USD</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    gluedAgree.selectTextIn(gluedAgree.document.getElementById('p'), '14.50USD');
    gluedAgree.mouseup();

    const gluedConflict = mountContentDom({
      html: '<p id="p">US $14.50EUR</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    gluedConflict.selectTextIn(gluedConflict.document.getElementById('p'), '14.50EUR');
    gluedConflict.mouseup();

    const gluedStandaloneCode = mountContentDom({
      html: '<p id="p">14.50EUR</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    gluedStandaloneCode.selectTextIn(gluedStandaloneCode.document.getElementById('p'), '14.50EUR');
    gluedStandaloneCode.mouseup();

    // 5. Lowercase/embedded trailing code: 14.50usd with US $ -> ignorable word -> USD; 14.50usd alone -> silent; 14.50USDT alone -> silent
    const gluedLowerWithPrefix = mountContentDom({
      html: '<p id="p">US $14.50usd</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    gluedLowerWithPrefix.selectTextIn(gluedLowerWithPrefix.document.getElementById('p'), '14.50usd');
    gluedLowerWithPrefix.mouseup();

    const gluedLowerAlone = mountContentDom({
      html: '<p id="p">14.50usd</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    gluedLowerAlone.selectTextIn(gluedLowerAlone.document.getElementById('p'), '14.50usd');
    gluedLowerAlone.mouseup();

    const gluedEmbeddedAlone = mountContentDom({
      html: '<p id="p">14.50USDT</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    gluedEmbeddedAlone.selectTextIn(gluedEmbeddedAlone.document.getElementById('p'), '14.50USDT');
    gluedEmbeddedAlone.mouseup();

    // 6. Do not read page text after selection when trailing letters are present (EUR after selection does not conflict)
    const ignoreAfterPageText = mountContentDom({
      html: '<div>US $<span id="num">14.50</span><span id="word">or</span> EUR</div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    const r6 = ignoreAfterPageText.document.createRange();
    r6.setStart(ignoreAfterPageText.document.getElementById('num').firstChild, 0);
    r6.setEnd(ignoreAfterPageText.document.getElementById('word').firstChild, 2);
    ignoreAfterPageText.selectRange(r6);
    ignoreAfterPageText.mouseup();

    // 7. Partial-number left guard (14.50or selected from inside 114.50or) and no-marker bare 14.50or -> silent
    const partialGlued = mountContentDom({
      html: '<p id="p">US $114.50or</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    partialGlued.selectTextIn(partialGlued.document.getElementById('p'), '14.50or');
    partialGlued.mouseup();

    const bareGlued = mountContentDom({
      html: '<p id="p">14.50or Best Offer</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    bareGlued.selectTextIn(bareGlued.document.getElementById('p'), '14.50or');
    bareGlued.mouseup();

    // 8. Tight shape rejections: letters before number, second number, extra punctuation, space before word
    const badPrefix = mountContentDom({
      html: '<p id="p">US $or14.50</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    badPrefix.selectTextIn(badPrefix.document.getElementById('p'), 'or14.50');
    badPrefix.mouseup();

    const badSecondNum = mountContentDom({
      html: '<p id="p">US $14.50or2</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    badSecondNum.selectTextIn(badSecondNum.document.getElementById('p'), '14.50or2');
    badSecondNum.mouseup();

    const badPunct = mountContentDom({
      html: '<p id="p">US $14.50or!</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    badPunct.selectTextIn(badPunct.document.getElementById('p'), '14.50or!');
    badPunct.mouseup();

    const badSpacedWord = mountContentDom({
      html: '<p id="p">US $14.50 or</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    badSpacedWord.selectTextIn(badSpacedWord.document.getElementById('p'), '14.50 or');
    badSpacedWord.mouseup();

    await splitNoSpace.settle();

    const usd1450 = [{ action: 'convert', amount: 14.5, from: 'USD', to: 'MXN' }];
    expect(splitNoSpace.messages).toEqual(usd1450);
    expect(splitWithSpace.messages).toEqual(usd1450);
    expect(singleNoSpace.messages).toEqual(usd1450);
    expect(singleWithSpace.messages).toEqual(usd1450);
    expect(gluedAgree.messages).toEqual(usd1450);
    expect(gluedConflict.messages).toEqual([]);
    expect(gluedStandaloneCode.messages).toEqual([
      { action: 'convert', amount: 14.5, from: 'EUR', to: 'MXN' },
    ]);
    expect(gluedLowerWithPrefix.messages).toEqual(usd1450);
    expect(gluedLowerAlone.messages).toEqual([]);
    expect(gluedEmbeddedAlone.messages).toEqual([]);
    expect(ignoreAfterPageText.messages).toEqual(usd1450);
    expect(partialGlued.messages).toEqual([]);
    expect(bareGlued.messages).toEqual([]);
    expect(badPrefix.messages).toEqual([]);
    expect(badSecondNum.messages).toEqual([]);
    expect(badPunct.messages).toEqual([]);
    expect(badSpacedWord.messages).toEqual([]);
  });

  it('R1: allows inline children blockified inside flex/grid containers, keeps div siblings and new boundary tags silent', async () => {
    // Explicit block display on spans inside a flex container (simulates browser blockification)
    const flexBlockified = mountContentDom({
      html: '<style>.row{display:flex}.row>span{display:block}</style><div class="row"><span>$</span><span id="x">15.21</span></div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    flexBlockified.selectNodeContents(flexBlockified.document.getElementById('x'));
    flexBlockified.mouseup();

    const gridBlockified = mountContentDom({
      html: '<style>.row{display:grid}.row>span{display:block}</style><div class="row"><span>$</span><span id="x">15.21</span></div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    gridBlockified.selectNodeContents(gridBlockified.document.getElementById('x'));
    gridBlockified.mouseup();

    const inlineFlex = mountContentDom({
      html: '<span style="display:inline-flex"><span>$</span><span id="x">15.21</span></span>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    inlineFlex.selectNodeContents(inlineFlex.document.getElementById('x'));
    inlineFlex.mouseup();

    // Two divs (even inside a flex container) stay silent
    const divSiblings = mountContentDom({
      html: '<div style="display:flex"><div>$</div><div id="x">15.21</div></div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    divSiblings.selectNodeContents(divSiblings.document.getElementById('x'));
    divSiblings.mouseup();

    // New boundary tags (button, svg, select) stop traversal
    const buttonBoundary = mountContentDom({
      html: '<div><button>$</button><span id="x">15.21</span></div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    buttonBoundary.selectNodeContents(buttonBoundary.document.getElementById('x'));
    buttonBoundary.mouseup();

    await flexBlockified.settle();

    const expected = [{ action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' }];
    expect(flexBlockified.messages).toEqual(expected);
    expect(gridBlockified.messages).toEqual(expected);
    expect(inlineFlex.messages).toEqual(expected);
    expect(divSiblings.messages).toEqual([]);
    expect(buttonBoundary.messages).toEqual([]);
  });

  it('R2: treats newline-containing indentation as one space, keeps multi-space without newline silent', async () => {
    const newlineUsd = mountContentDom({
      html: '<div><span>$</span>\n  <span id="amt">15.21</span></div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    newlineUsd.selectNodeContents(newlineUsd.document.getElementById('amt'));
    newlineUsd.mouseup();

    const newlineMxn = mountContentDom({
      html: '<div><span>MXN</span>\n  <span>$</span><span id="amt">286.68</span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'EUR' },
    });
    newlineMxn.selectNodeContents(newlineMxn.document.getElementById('amt'));
    newlineMxn.mouseup();

    const twoSpaces = mountContentDom({
      html: '<p id="p">$  15.21</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    twoSpaces.selectTextIn(twoSpaces.document.getElementById('p'), '15.21');
    twoSpaces.mouseup();

    const twoTabs = mountContentDom({
      html: '<p id="p">$\t\t15.21</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    twoTabs.selectTextIn(twoTabs.document.getElementById('p'), '15.21');
    twoTabs.mouseup();

    await newlineUsd.settle();

    expect(newlineUsd.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'USD', to: 'MXN' },
    ]);
    expect(newlineMxn.messages).toEqual([
      { action: 'convert', amount: 286.68, from: 'MXN', to: 'EUR' },
    ]);
    expect(twoSpaces.messages).toEqual([]);
    expect(twoTabs.messages).toEqual([]);
  });

  it('R3: resolves supported prefix letters before $ and stays silent on unknown/lowercase/4+ letter prefixes', async () => {
    const converts = [
      { html: '<p id="p">MX $286.68</p>', sub: '286.68', amount: 286.68, from: 'MXN' },
      { html: '<p id="p">C $14.50</p>', sub: '14.50', amount: 14.5, from: 'CAD' },
      { html: '<p id="p">CA $14.50</p>', sub: '14.50', amount: 14.5, from: 'CAD' },
      { html: '<p id="p">AU $14.50</p>', sub: '14.50', amount: 14.5, from: 'AUD' },
      { html: '<p id="p">A $14.50</p>', sub: '14.50', amount: 14.5, from: 'AUD' },
      { html: '<p id="p">R $14.50</p>', sub: '14.50', amount: 14.5, from: 'BRL' },
      { html: '<p id="p">$15.21</p>', sub: '15.21', amount: 15.21, from: 'USD' },
    ];
    const silents = [
      { html: '<p id="p">NZ $100</p>', sub: '100' },
      { html: '<p id="p">HK$100</p>', sub: '100' },
      { html: '<p id="p">XMX$15</p>', sub: '15' },
      { html: '<p id="p">mxn $15</p>', sub: '15' },
      { html: '<p id="p">ABCD$15</p>', sub: '15' },
      { html: '<p id="p">Price $15</p>', sub: '15' },
    ];

    const convertApps = converts.map(({ html, sub }) => {
      const app = mountContentDom({
        html,
        sync: { sourceCurrency: 'USD', targetCurrency: 'EUR' },
      });
      app.selectTextIn(app.document.getElementById('p'), sub);
      app.mouseup();
      return app;
    });
    const silentApps = silents.map(({ html, sub }) => {
      const app = mountContentDom({
        html,
        sync: { sourceCurrency: 'USD', targetCurrency: 'EUR' },
      });
      app.selectTextIn(app.document.getElementById('p'), sub);
      app.mouseup();
      return app;
    });

    await convertApps[0].settle();

    converts.forEach(({ amount, from }, i) => {
      expect(convertApps[i].messages).toEqual([
        { action: 'convert', amount, from, to: 'EUR' },
      ]);
    });
    silentApps.forEach((app) => {
      expect(app.messages).toEqual([]);
    });
  });

  it('R4: suffix lookup does not steal the next price prefix symbol', async () => {
    const qtyBeforePrice = mountContentDom({
      html: '<div><span id="qty">2</span> <span>$15.21</span></div>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    qtyBeforePrice.selectNodeContents(qtyBeforePrice.document.getElementById('qty'));
    qtyBeforePrice.mouseup();

    const strikeBeforePrice = mountContentDom({
      html: '<div><del id="old">MX$300</del><span>$15.00</span></div>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'EUR' },
    });
    strikeBeforePrice.selectTextIn(strikeBeforePrice.document.getElementById('old'), '300');
    strikeBeforePrice.mouseup();

    const euroSuffix = mountContentDom({
      html: '<p id="p">15,21 \u20AC</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    euroSuffix.selectTextIn(euroSuffix.document.getElementById('p'), '15,21');
    euroSuffix.mouseup();

    await qtyBeforePrice.settle();

    expect(qtyBeforePrice.messages).toEqual([]);
    expect(strikeBeforePrice.messages).toEqual([
      { action: 'convert', amount: 300, from: 'MXN', to: 'EUR' },
    ]);
    expect(euroSuffix.messages).toEqual([
      { action: 'convert', amount: 15.21, from: 'EUR', to: 'MXN' },
    ]);
  });

  it('R5: partial-number guards reject leading dot/comma before digit and split space-grouped thousands', async () => {
    // R5(a): dot or comma immediately before a digit selection
    const dotBeforeUsd = mountContentDom({
      html: '<p id="p">.50 USD</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    dotBeforeUsd.selectTextIn(dotBeforeUsd.document.getElementById('p'), '50');
    dotBeforeUsd.mouseup();

    const dollarDot = mountContentDom({
      html: '<p id="p">$.50</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    dollarDot.selectTextIn(dollarDot.document.getElementById('p'), '50');
    dollarDot.mouseup();

    // Selecting ".50" itself inside "$.50" still converts
    const fullLeadingDot = mountContentDom({
      html: '<p id="p">$.50</p>',
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    fullLeadingDot.selectTextIn(fullLeadingDot.document.getElementById('p'), '.50');
    fullLeadingDot.mouseup();

    // R5(b): space/NBSP/NNBSP thousands groups (first group or last group selected)
    const firstGroupSpace = mountContentDom({
      html: '<p id="p">\u20AC1 500</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    firstGroupSpace.selectTextIn(firstGroupSpace.document.getElementById('p'), '1');
    firstGroupSpace.mouseup();

    const firstGroupNbsp = mountContentDom({
      html: '<p id="p">\u20AC1\u00A0500</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    firstGroupNbsp.selectTextIn(firstGroupNbsp.document.getElementById('p'), '1');
    firstGroupNbsp.mouseup();

    const lastGroupSpace = mountContentDom({
      html: '<p id="p">1 500 \u20AC</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    lastGroupSpace.selectTextIn(lastGroupSpace.document.getElementById('p'), '500');
    lastGroupSpace.mouseup();

    const lastGroupNnbsp = mountContentDom({
      html: '<p id="p">1\u202F500 \u20AC</p>',
      sync: { sourceCurrency: 'USD', targetCurrency: 'MXN' },
    });
    lastGroupNnbsp.selectTextIn(lastGroupNnbsp.document.getElementById('p'), '500');
    lastGroupNnbsp.mouseup();

    await dotBeforeUsd.settle();

    expect(dotBeforeUsd.messages).toEqual([]);
    expect(dollarDot.messages).toEqual([]);
    expect(fullLeadingDot.messages).toEqual([
      { action: 'convert', amount: 0.5, from: 'USD', to: 'MXN' },
    ]);
    expect(firstGroupSpace.messages).toEqual([]);
    expect(firstGroupNbsp.messages).toEqual([]);
    expect(lastGroupSpace.messages).toEqual([]);
    expect(lastGroupNnbsp.messages).toEqual([]);
  });

  it('R6: stays under 50ms on huge whitespace-padded selections and 1 MB text nodes', () => {
    const hugeWs = `${' '.repeat(50000)}15.21`;
    const wsApp = mountContentDom({
      html: `<p id="p">$${hugeWs}</p>`,
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    const wsNode = wsApp.document.getElementById('p').firstChild;
    const wsRange = wsApp.document.createRange();
    wsRange.setStart(wsNode, 1);
    wsRange.setEnd(wsNode, wsNode.data.length);
    const wsSel = wsApp.selectRange(wsRange);

    const t0 = performance.now();
    const wsResult = wsApp.window.findAdjacentMarkerCurrency(wsSel, '15.21');
    const wsElapsed = performance.now() - t0;
    expect(wsResult).toBeNull();
    expect(wsElapsed).toBeLessThan(50);

    // 1 MB text node with "$15.21" right in the middle
    const pad = 'a'.repeat(500000);
    const bigApp = mountContentDom({
      html: `<p id="p">${pad}: $15.21 ${pad}</p>`,
      sync: { sourceCurrency: 'EUR', targetCurrency: 'MXN' },
    });
    const bigNode = bigApp.document.getElementById('p').firstChild;
    const numStart = pad.length + 3; // right after ": $"
    const bigRange = bigApp.document.createRange();
    bigRange.setStart(bigNode, numStart);
    bigRange.setEnd(bigNode, numStart + 5);
    const bigSel = bigApp.selectRange(bigRange);

    const t1 = performance.now();
    const bigResult = bigApp.window.findAdjacentMarkerCurrency(bigSel, '15.21');
    const bigElapsed = performance.now() - t1;
    expect(bigResult).toBe('USD');
    expect(bigElapsed).toBeLessThan(50);
  });
});
