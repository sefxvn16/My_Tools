/**
 * dom-extractor.js - Split DOM text into visual lines and translate them in place
 *
 * A "line" is a run of text nodes that the browser renders on the same line:
 * it ends at a block-level element boundary or at a <br>. Each line is sent
 * to the API as one item, so the translation always has exactly the same
 * line structure as the original.
 *
 * Applying a translation never moves, wraps or clones elements: the whole
 * translated line is written into the longest text node of that line and the
 * other text nodes of the line are emptied. Restore writes every original
 * string back, so the page returns to exactly its previous state.
 */

var DOMExtractor = class DOMExtractor {
  constructor() {
    // id -> { nodes: Text[], originals: string[], host: Text, status }
    this._nodeMap = new Map();
    this._nodeCounter = 0;
    this._translationApplied = false;
    this._blockCache = new Map();
  }

  /**
   * Collect translatable lines under root (optionally limited to a Range).
   *
   * @param {Element} [root=document.body]
   * @param {object} [opts]
   * @param {Range} [opts.range] - only text inside this range (boundary text nodes are split)
   * @param {Set<Text>} [opts.skipNodes] - nodes already owned by another translation
   * @param {string} [opts.targetLang] - 'vi' | 'en'; lines already in this language are skipped
   * @returns {Array<{id: string, text: string}>}
   */
  extractTextNodes(root = document.body, opts = {}) {
    if (!root) return [];

    this._nodeMap.clear();
    this._nodeCounter = 0;
    this._translationApplied = false;
    this._blockCache = new Map();

    const { range, skipNodes, targetLang = 'vi' } = opts;
    if (range) {
      DOMExtractor.isolateRange(range);
      root = range.commonAncestorContainer;
      if (root.nodeType === 3) root = root.parentNode;
    }

    // Group text nodes into lines
    const lines = [];
    let current = null;

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
      { acceptNode: (node) => this._shouldAcceptNode(node) }
    );

    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeType === 1) {
        // Only <br> elements are returned as elements: they end the line
        current = null;
        continue;
      }
      if (range && !range.intersectsNode(node)) continue;
      if (skipNodes && skipNodes.has(node)) { current = null; continue; }

      const block = this._nearestBlock(node);
      if (!current || current.block !== block) {
        current = { block, nodes: [], hasProse: false };
        lines.push(current);
      }
      current.nodes.push(node);
      if (!DOMExtractor._inInlineCode(node)) current.hasProse = true;
    }

    const items = [];
    for (const line of lines) {
      if (!line.hasProse) continue; // a line made only of inline code stays as is
      const text = line.nodes.map(n => n.textContent).join('').replace(/\s+/g, ' ').trim();

      if (text.length < CONFIG.MIN_TEXT_LENGTH) continue;
      if (!/\p{L}{2,}/u.test(text)) continue;

      const isVietnamese = DOMExtractor.isLikelyVietnamese(text);
      if (targetLang === 'vi' && isVietnamese) continue;
      if (targetLang === 'en' && !isVietnamese) continue;

      const host = line.nodes.reduce((a, b) => (b.textContent.trim().length > a.textContent.trim().length ? b : a));
      const id = `node_${++this._nodeCounter}`;
      this._nodeMap.set(id, {
        nodes: line.nodes,
        originals: line.nodes.map(n => n.textContent),
        host,
        status: 'pending', // pending | translated | failed | restored
      });
      items.push({ id, text });
    }

    return items;
  }

  /**
   * Write translations into the DOM.
   * @param {Map<string, string>} translationMap - id -> translated text
   */
  applyTranslations(translationMap) {
    let applied = 0;
    let failed = 0;

    for (const [id, translatedText] of translationMap) {
      const entry = this._nodeMap.get(id);
      const text = (translatedText || '').replace(/\s+/g, ' ').trim();
      if (!entry || !text) {
        if (entry) entry.status = 'failed';
        failed++;
        continue;
      }

      const first = entry.originals[0];
      const last = entry.originals[entry.originals.length - 1];
      const lead = first.match(/^\s*/)[0] ? ' ' : '';
      const trail = last.match(/\s*$/)[0] ? ' ' : '';

      for (const n of entry.nodes) {
        n.textContent = n === entry.host ? lead + text + trail : '';
      }
      entry.status = 'translated';
      applied++;
    }

    if (applied > 0) this._translationApplied = true;
    return { applied, failed };
  }

  /**
   * Put every original string back.
   * @returns {number} number of lines restored
   */
  restoreOriginal() {
    let restored = 0;
    for (const entry of this._nodeMap.values()) {
      if (entry.status !== 'translated') continue;
      entry.nodes.forEach((n, i) => { n.textContent = entry.originals[i]; });
      entry.status = 'restored';
      restored++;
    }
    this._translationApplied = false;
    return restored;
  }

  /** Text nodes that currently hold a translation (for highlighting). */
  getTranslatedHosts() {
    const hosts = [];
    for (const entry of this._nodeMap.values()) {
      if (entry.status === 'translated') hosts.push(entry.host);
    }
    return hosts;
  }

  /** Every text node of a translated line (to avoid translating twice). */
  getOwnedNodes() {
    const nodes = [];
    for (const entry of this._nodeMap.values()) {
      if (entry.status === 'translated') nodes.push(...entry.nodes);
    }
    return nodes;
  }

  getStats() {
    let pending = 0, translated = 0, failed = 0, restored = 0;
    for (const entry of this._nodeMap.values()) {
      if (entry.status === 'pending') pending++;
      else if (entry.status === 'translated') translated++;
      else if (entry.status === 'failed') failed++;
      else if (entry.status === 'restored') restored++;
    }
    return {
      total: this._nodeMap.size,
      pending,
      translated,
      failed,
      restored,
      isTranslated: this._translationApplied,
    };
  }

  isTranslated() {
    return this._translationApplied;
  }

  getTotalNodes() {
    return this._nodeMap.size;
  }

  // ─── Static helpers ───────────────────────────────────────────────────────

  /**
   * Split the text nodes at the range boundaries so that every text node
   * inside the range is fully selected. The range is updated to cover them.
   */
  static isolateRange(range) {
    let sc = range.startContainer, so = range.startOffset;
    let ec = range.endContainer, eo = range.endOffset;

    if (ec.nodeType === 3 && eo > 0 && eo < ec.length) {
      ec.splitText(eo); // ec keeps [0, eo)
    }
    if (sc.nodeType === 3 && so > 0 && so < sc.length) {
      const tail = sc.splitText(so);
      if (ec === sc) ec = tail;
      sc = tail;
      so = 0;
    }
    range.setStart(sc, so);
    range.setEnd(ec, ec.nodeType === 3 ? ec.length : eo);
  }

  /**
   * Vietnamese detection: share of letters carrying Vietnamese-specific diacritics.
   */
  static isLikelyVietnamese(text) {
    const letters = (text.match(/\p{L}/gu) || []).length;
    if (letters === 0) return false;
    const viChars = (text.match(/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/giu) || []).length;
    return viChars / letters > 0.08;
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  _shouldAcceptNode(node) {
    if (node.nodeType === 1) {
      const tag = node.tagName;
      if (DOMExtractor.INLINE_CODE_TAGS.has(tag)) {
        // Inline code is kept inside its sentence (the prompt keeps identifiers verbatim);
        // code rendered as a block is never translated
        return DOMExtractor._isBlockElement(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      }
      if (CONFIG.EXCLUDED_TAGS.has(tag)) return NodeFilter.FILTER_REJECT;
      const editable = node.getAttribute('contenteditable');
      if (editable !== null && editable !== 'false') return NodeFilter.FILTER_REJECT;
      if (node.getAttribute('aria-hidden') === 'true') return NodeFilter.FILTER_REJECT;
      if (node.getAttribute('data-cvt-ui') !== null) return NodeFilter.FILTER_REJECT;
      if (typeof node.checkVisibility === 'function' && !node.checkVisibility()) {
        return NodeFilter.FILTER_REJECT;
      }
      return tag === 'BR' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    }

    if (!node.textContent || !node.textContent.trim()) return NodeFilter.FILTER_REJECT;

    // When walking from a range root, an excluded ancestor may sit above the root
    let el = node.parentElement;
    while (el) {
      if (CONFIG.EXCLUDED_TAGS.has(el.tagName) && !DOMExtractor.INLINE_CODE_TAGS.has(el.tagName)) {
        return NodeFilter.FILTER_REJECT;
      }
      el = el.parentElement;
    }
    return NodeFilter.FILTER_ACCEPT;
  }

  /** Nearest ancestor rendered as a block (anything not display:inline*). */
  _nearestBlock(textNode) {
    let el = textNode.parentElement;
    while (el && el.parentElement) {
      let isBlock = this._blockCache.get(el);
      if (isBlock === undefined) {
        isBlock = DOMExtractor._isBlockElement(el);
        this._blockCache.set(el, isBlock);
      }
      if (isBlock) return el;
      el = el.parentElement;
    }
    return el;
  }

  static _inInlineCode(textNode) {
    for (let el = textNode.parentElement; el; el = el.parentElement) {
      if (DOMExtractor.INLINE_CODE_TAGS.has(el.tagName)) return true;
    }
    return false;
  }

  static _isBlockElement(el) {
    if (typeof getComputedStyle === 'function') {
      const display = getComputedStyle(el).display;
      return !display.startsWith('inline') && display !== 'contents' && display !== 'ruby';
    }
    return DOMExtractor.BLOCK_TAGS.has(el.tagName);
  }
};

DOMExtractor.INLINE_CODE_TAGS = new Set(['CODE', 'KBD', 'SAMP', 'VAR']);

// Fallback when computed styles are unavailable (unit tests)
DOMExtractor.BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BODY', 'DD', 'DETAILS', 'DIV', 'DL', 'DT',
  'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'SECTION', 'SUMMARY', 'TABLE', 'TD', 'TH',
  'TR', 'UL',
]);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = DOMExtractor;
}
