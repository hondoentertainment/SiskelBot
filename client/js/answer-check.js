/**
 * Shows, next to each statement in an answer, whether the saved documents say the same.
 * The comparison itself runs on the server (lib/answer-check.js).
 */
(function () {
  'use strict';

  const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, div';
  const MARKS = { supported: '✓', differs: '!', unsupported: '?' };
  const LABELS = {
    supported: 'Matches your documents',
    differs: 'Differs from your documents',
    unsupported: 'No matching text in your documents',
  };
  const REASONS = {
    number: 'The closest passage has a different number.',
    name: 'The closest passage has a different name.',
    opposite: 'The closest passage seems to say the opposite.',
  };

  /** Visible text with one line per block, and where each text node starts in it. */
  function readText(contentEl) {
    const walker = document.createTreeWalker(contentEl, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let text = '';
    let lastBlock = null;
    for (let node; (node = walker.nextNode()); ) {
      const block = node.parentElement.closest(BLOCKS);
      if (block.closest('pre, h1, h2, h3, h4, h5, h6')) continue;
      if (lastBlock && block !== lastBlock && !text.endsWith('\n')) text += '\n';
      lastBlock = block;
      nodes.push({ node, start: text.length });
      text += node.data;
    }
    return { text, nodes };
  }

  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c != null));
    return node;
  }

  const describe = (claim) => LABELS[claim.status] + (claim.source ? ': ' + claim.source.title : '');

  function summaryText(counts) {
    const parts = [];
    if (counts.supported) parts.push(counts.supported + (counts.supported === 1 ? ' statement matches' : ' statements match'));
    if (counts.differs) parts.push(counts.differs + (counts.differs === 1 ? ' differs' : ' differ'));
    if (counts.unsupported) parts.push(counts.unsupported + (counts.unsupported === 1 ? ' has no matching text' : ' have no matching text'));
    return 'Checked against your documents: ' + parts.join(', ');
  }

  async function openDocument(claim, options) {
    document.getElementById('document-viewer')?.remove();
    const { source } = claim;
    const body = el('div', { className: 'document-viewer-text' }, 'Loading…');
    const close = el('button', { type: 'button', textContent: 'Close' });
    const title = el('h2', { id: 'document-viewer-title', textContent: source.title });
    const dialog = el('dialog', { id: 'document-viewer' },
      el('header', {}, title, close),
      el('p', { className: 'document-viewer-claim', textContent: 'The answer says: ' + claim.text + (claim.reason ? ' ' + REASONS[claim.reason] : '') }),
      body);
    dialog.setAttribute('aria-labelledby', title.id);
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();

    const quote = el('mark', { textContent: source.quote });
    try {
      const url = '/api/knowledge/documents/' + encodeURIComponent(source.id) + '?workspace=' + encodeURIComponent(options.workspace);
      const res = await fetch(url, options.fetchOptions());
      if (res.status === 404) {
        body.replaceChildren('This document has been removed or replaced since the answer was checked. The passage was:\n\n', quote);
        return;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const { content } = await res.json();
      const start = content.slice(source.start, source.end) === source.quote ? source.start : content.indexOf(source.quote);
      if (start < 0) body.replaceChildren('This document has changed since the answer was checked. The passage was:\n\n', quote);
      else body.replaceChildren(content.slice(0, start), quote, content.slice(start + source.quote.length));
      quote.scrollIntoView({ block: 'center' });
    } catch (_) {
      body.replaceChildren('Could not load the whole document. The passage is:\n\n', quote);
    }
  }

  function render(messageEl, result, options) {
    const contentEl = messageEl?.querySelector('.message-content');
    if (!contentEl || !Array.isArray(result?.claims) || !result.claims.length) return;
    contentEl.querySelectorAll('.claim-mark').forEach((m) => m.remove());
    contentEl.normalize();
    messageEl.querySelector('.answer-check')?.remove();

    const { text, nodes } = readText(contentEl);
    const list = el('ol', {});
    const details = el('details', {},
      el('summary', { textContent: summaryText(result.counts) }),
      list,
      el('p', {
        className: 'answer-check-note',
        textContent: 'This compares wording, numbers and names. It can miss a fact that is worded very differently, so open the passage when it matters.' +
          (result.partial ? ' Only part of the answer or library was checked because of its size.' : ''),
      }));
    const box = el('div', { className: 'answer-check' }, details);

    const open = (claim, item) => {
      if (claim.source) return openDocument(claim, options);
      details.open = true;
      item.scrollIntoView({ block: 'nearest' });
    };

    const items = result.claims.map((claim) => {
      const item = el('li', {},
        el('span', { className: 'answer-check-label claim-' + claim.status, textContent: LABELS[claim.status] + ': ' }),
        claim.text,
        claim.reason ? el('p', { textContent: REASONS[claim.reason] }) : null,
        claim.source ? el('p', { textContent: claim.source.title + ': “' + claim.source.quote + '”' }) : null);
      if (claim.source) {
        const button = el('button', { type: 'button', textContent: 'Open passage' });
        button.addEventListener('click', () => open(claim, item));
        item.append(el('div', {}, button));
      }
      list.append(item);
      return item;
    });

    // Last to first, so that splitting a text node leaves earlier positions valid.
    for (let i = result.claims.length - 1; i >= 0; i--) {
      const claim = result.claims[i];
      if (text.slice(claim.start, claim.end) !== claim.text) continue;
      const at = nodes.findLast((n) => n.start < claim.end);
      if (!at) continue;
      const mark = el('button', { type: 'button', className: 'claim-mark claim-' + claim.status, title: describe(claim) });
      mark.dataset.mark = MARKS[claim.status];
      mark.setAttribute('aria-label', describe(claim));
      mark.addEventListener('click', () => open(claim, items[i]));
      const offset = claim.end - at.start;
      if (offset >= at.node.data.length) at.node.after(mark);
      else at.node.splitText(offset).before(mark);
    }
    messageEl.append(box);
  }

  /** Ask the server to check the answer on screen, show the result and return it. Returns null if there is nothing to show. */
  async function check(messageEl, options) {
    const contentEl = messageEl?.querySelector('.message-content');
    if (!contentEl) return null;
    const { text } = readText(contentEl);
    if (!text.trim()) return null;
    try {
      const res = await fetch('/api/knowledge/check-answer', {
        ...options.fetchOptions(),
        method: 'POST',
        body: JSON.stringify({ answer: text, workspace: options.workspace }),
      });
      if (!res.ok) return null;
      const result = { ...(await res.json()), workspace: options.workspace };
      if (!result.claims?.length) return null;
      render(messageEl, result, options);
      return result;
    } catch (_) {
      return null;
    }
  }

  window.SiskelAnswerCheck = { check, render };
})();
