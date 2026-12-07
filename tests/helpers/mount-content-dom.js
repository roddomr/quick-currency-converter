import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';
import { ROOT } from './load-background.js';

const CONTENT_PATH = path.join(ROOT, 'content.js');

function wrapHtml(html) {
  if (/^\s*<!doctype|^\s*<html/i.test(html)) {
    return html;
  }
  return `<!DOCTYPE html><html><body>${html}</body></html>`;
}

// Load content.js into a JSDOM page built from an HTML string using jsdom's
// real window.getSelection() and Range APIs.
export function mountContentDom({ html = '', sync = {} } = {}) {
  const dom = new JSDOM(wrapHtml(html), {
    url: 'https://example.com/prices',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const { document } = window;
  const messages = [];
  let lastError = null;

  window.chrome = {
    runtime: {
      id: 'qa-extension',
      get lastError() {
        return lastError;
      },
      sendMessage(message, callback) {
        messages.push(structuredClone(message));
        lastError = null;
        if (callback) callback({ success: true, result: message.amount });
      },
    },
    storage: {
      sync: {
        get(_keys, callback) {
          callback(sync);
        },
      },
      onChanged: {
        addListener() {},
      },
    },
  };

  window.eval(fs.readFileSync(CONTENT_PATH, 'utf8'));

  function selectRange(range) {
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection;
  }

  function selectNodeContents(element) {
    const range = document.createRange();
    range.selectNodeContents(element);
    return selectRange(range);
  }

  function selectTextIn(node, substring) {
    const textNode = node.nodeType === 3 ? node : node.firstChild;
    if (!textNode || textNode.nodeType !== 3) {
      throw new Error('Expected a Text node or element whose firstChild is a Text node');
    }
    const start = textNode.data.indexOf(substring);
    if (start === -1) {
      throw new Error(`Substring ${JSON.stringify(substring)} not found in ${JSON.stringify(textNode.data)}`);
    }
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + substring.length);
    return selectRange(range);
  }

  function mouseup(init = {}, target = document) {
    target.dispatchEvent(new window.MouseEvent('mouseup', {
      bubbles: true,
      clientX: 24,
      clientY: 24,
      ...init,
    }));
  }

  async function settle(ms = 450) {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  return {
    dom,
    window,
    document,
    messages,
    selectRange,
    selectNodeContents,
    selectTextIn,
    mouseup,
    settle,
  };
}
