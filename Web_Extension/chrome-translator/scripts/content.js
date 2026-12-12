/**
 * content.js - Content Script
 *
 * - Translate the selected text or the whole page, line by line, in place
 * - Highlight translated text (CSS Custom Highlight API, no DOM changes)
 * - Floating "Bản gốc" button to restore a translated selection
 * - Direction is detected automatically: Vietnamese text -> English, otherwise -> Vietnamese
 *
 * All API calls go through the background service worker (API key stays there).
 */

(function () {
  'use strict';

  // Injected on demand (toolbar button or context menu); never register twice on one page
  if (window.__cvtContentLoaded) return;
  window.__cvtContentLoaded = true;

  // ─── State ────────────────────────────────────────────────────────────────
  // Each translation (page or selection) is a session: { extractor, button }
  const _sessions = [];
  let _pageSession = null;
  let _state = 'idle'; // page translation state: idle | translating | translated
  let _abortController = null;
  let _lastRange = null;

  const HIGHLIGHT_NAME = 'cvt-translated';
  const FATAL_ERRORS = new Set(['rate_limited', 'auth_error', 'no_api_key', 'model_not_found', 'extension_invalidated']);

  // ─── Message Listener ─────────────────────────────────────────────────────
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    handleMessage(message, sendResponse);
    return true;
  });

  async function handleMessage(message, sendResponse) {
    try {
      switch (message.action) {
        case 'translate_page':
          await handleTranslatePage(message, sendResponse);
          break;

        case 'translate_selection':
          await handleTranslateSelection(message, sendResponse);
          break;

        case 'restore_original':
          sendResponse({ success: true, restored: restoreAll() });
          break;

        case 'cancel_translation':
          _abortController?.abort();
          sendResponse({ success: true });
          break;

        case 'get_page_state':
          sendResponse({
            state: _state,
            stats: _pageSession ? _pageSession.extractor.getStats() : null,
            hasTranslations: _sessions.length > 0,
            selectionText: getSelectionText().substring(0, 200),
          });
          break;

        default:
          sendResponse({ success: false, error: `Unknown action: ${message.action}` });
      }
    } catch (err) {
      console.error('[content] Unhandled error:', err);
      sendResponse({ success: false, error: err.message });
    }
  }

  // ─── Page Translation ─────────────────────────────────────────────────────

  async function handleTranslatePage(message, sendResponse) {
    if (_state === 'translating') {
      sendResponse({ success: false, error: 'already_translating' });
      return;
    }
    if (_pageSession) {
      sendResponse({ success: true, alreadyTranslated: true });
      return;
    }

    const sample = (document.body.innerText || '').substring(0, 5000);
    const targetLang = DOMExtractor.isLikelyVietnamese(sample) ? 'en' : 'vi';

    const extractor = new DOMExtractor();
    const items = extractor.extractTextNodes(document.body, { skipNodes: ownedNodes(), targetLang });
    if (items.length === 0) {
      sendResponse({ success: true, message: 'no_content', applied: 0 });
      return;
    }

    sendResponse({ success: true, started: true, totalItems: items.length });

    _state = 'translating';
    _abortController = new AbortController();
    // Register before translating so "restore" also undoes a partial translation
    const session = { extractor, button: null };
    _pageSession = session;
    _sessions.push(session);

    const result = await translateItems(extractor, items, message.options, targetLang, _abortController.signal,
      (done, batchIndex, totalBatches) => notifyPopup({
        type: 'progress', done, total: items.length, batchIndex, totalBatches, status: 'translating',
      }));

    if (_pageSession === session) {
      if (result.applied > 0) _state = 'translated';
      else restoreSession(session);
    }
    refreshHighlight();

    if (result.cancelled) {
      notifyPopup({ type: 'cancelled', applied: result.applied });
    } else if (result.error) {
      notifyPopup({ type: 'error', error: result.error, applied: result.applied });
    } else {
      notifyPopup({ type: 'complete', applied: result.applied, failed: result.failed, total: items.length });
    }
  }

  // ─── Selection Translation ────────────────────────────────────────────────

  async function handleTranslateSelection(message, sendResponse) {
    const range = getActiveRange();
    if (!range) {
      sendResponse({ success: false, error: 'no_selection' });
      return;
    }

    const targetLang = DOMExtractor.isLikelyVietnamese(range.toString()) ? 'en' : 'vi';
    const anchorRect = range.getBoundingClientRect();

    const extractor = new DOMExtractor();
    const items = extractor.extractTextNodes(document.body, { range, skipNodes: ownedNodes(), targetLang });
    window.getSelection()?.removeAllRanges();
    _lastRange = null;

    if (items.length === 0) {
      showToast('Không có đoạn văn bản nào cần dịch trong vùng chọn.');
      sendResponse({ success: false, error: 'no_content' });
      return;
    }

    const session = { extractor, button: null };
    session.button = createFloatingButton(anchorRect, '⏳ Đang dịch…', null);

    const result = await translateItems(extractor, items, message.options, targetLang, null, null);

    session.button.remove();
    session.button = null;

    if (result.applied > 0) {
      _sessions.push(session);
      refreshHighlight();
      session.button = createFloatingButton(anchorRect, '↺ Bản gốc', () => restoreSession(session));
    }

    if (result.error || result.applied === 0) {
      showToast(errorText(result.error || 'api_error'));
    }

    sendResponse({ success: result.applied > 0, applied: result.applied, failed: result.failed, error: result.error });
  }

  // ─── Translation Pipeline ─────────────────────────────────────────────────

  /**
   * Send items to the background in batches and apply each batch as it returns.
   * @returns {Promise<{applied: number, failed: number, error?: string, cancelled?: boolean}>}
   */
  async function translateItems(extractor, items, options, targetLang, signal, onProgress) {
    const batches = createBatches(items, CONFIG.BATCH_MAX_NODES, CONFIG.BATCH_MAX_CHARS);
    let applied = 0;
    let failed = 0;

    for (let i = 0; i < batches.length; i++) {
      if (signal?.aborted) return { applied, failed, cancelled: true };
      onProgress?.(applied, i, batches.length);

      const result = await sendMessageToBackground({
        action: 'translate_batch',
        items: batches[i],
        options,
        targetLang,
      });
      if (signal?.aborted) return { applied, failed, cancelled: true };

      if (result.success) {
        const map = new Map(result.translations.map(t => [t.id, t.translated_text]));
        const res = extractor.applyTranslations(map);
        applied += res.applied;
        failed += batches[i].length - res.applied;
        refreshHighlight(extractor);
      } else {
        failed += batches[i].length;
        if (FATAL_ERRORS.has(result.error)) return { applied, failed, error: result.error };
        console.warn(`[content] Batch ${i + 1} failed:`, result.error, result.errorMessage);
      }
    }

    return { applied, failed };
  }

  // ─── Restore ──────────────────────────────────────────────────────────────

  function restoreSession(session) {
    session.extractor.restoreOriginal();
    session.button?.remove();
    const idx = _sessions.indexOf(session);
    if (idx >= 0) _sessions.splice(idx, 1);
    if (session === _pageSession) {
      _pageSession = null;
      _state = 'idle';
    }
    refreshHighlight();
  }

  function restoreAll() {
    _abortController?.abort();
    let restored = 0;
    // Newest first, so overlapping sessions unwind in reverse order
    for (const session of [..._sessions].reverse()) {
      restored += session.extractor.getStats().translated;
      restoreSession(session);
    }
    _state = 'idle';
    return restored;
  }

  function ownedNodes() {
    const set = new Set();
    for (const s of _sessions) s.extractor.getOwnedNodes().forEach(n => set.add(n));
    return set;
  }

  // ─── Highlight ────────────────────────────────────────────────────────────

  /**
   * Re-paint the highlight over every translated text node.
   * @param {DOMExtractor} [pending] - a session still in progress (not yet in _sessions)
   */
  function refreshHighlight(pending) {
    if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return;
    ensureHighlightStyle();

    const extractors = _sessions.map(s => s.extractor);
    if (pending && !extractors.includes(pending)) extractors.push(pending);

    const ranges = [];
    for (const ex of extractors) {
      for (const host of ex.getTranslatedHosts()) {
        const r = document.createRange();
        r.selectNodeContents(host);
        ranges.push(r);
      }
    }
    if (ranges.length) CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...ranges));
    else CSS.highlights.delete(HIGHLIGHT_NAME);
  }

  function ensureHighlightStyle() {
    if (document.getElementById('cvt-highlight-style')) return;
    const style = document.createElement('style');
    style.id = 'cvt-highlight-style';
    style.textContent = `::highlight(${HIGHLIGHT_NAME}) { background-color: rgba(255, 214, 102, 0.35); }`;
    (document.head || document.documentElement).appendChild(style);
  }

  // ─── Floating Button ──────────────────────────────────────────────────────

  /**
   * Small button placed under the translated selection. Shadow DOM keeps page CSS out.
   */
  function createFloatingButton(rect, label, onClick) {
    const host = document.createElement('div');
    host.setAttribute('data-cvt-ui', '');
    host.style.cssText = `position:absolute;z-index:2147483647;top:${rect.bottom + window.scrollY + 4}px;left:${Math.max(4, rect.left + window.scrollX)}px;`;

    const root = host.attachShadow({ mode: 'open' });
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.style.cssText = `
      all: initial; cursor: ${onClick ? 'pointer' : 'default'};
      font: 600 12px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: #fff; background: #2f6fde; padding: 6px 10px; border-radius: 14px;
      box-shadow: 0 2px 8px rgba(0,0,0,.25);`;
    if (onClick) {
      btn.title = 'Trả lại văn bản gốc';
      btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(); });
    }
    root.appendChild(btn);
    document.body.appendChild(host);
    return host;
  }

  // ─── Selection Tracking ───────────────────────────────────────────────────

  function currentSelectionRange() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (range.toString().trim().length < CONFIG.MIN_TEXT_LENGTH) return null;
    return range;
  }

  function getActiveRange() {
    const range = currentSelectionRange();
    if (range) return range.cloneRange();
    if (_lastRange && _lastRange.startContainer.isConnected) return _lastRange;
    return null;
  }

  function getSelectionText() {
    return (getActiveRange()?.toString() || '').trim();
  }

  // Remember the selection: some pages clear it on right-click or when the popup opens
  function rememberSelection(e) {
    if (e.target?.closest?.('[data-cvt-ui]')) return;
    const range = currentSelectionRange();
    if (range) _lastRange = range.cloneRange();
  }
  document.addEventListener('mouseup', rememberSelection);
  document.addEventListener('keyup', rememberSelection);
  document.addEventListener('contextmenu', rememberSelection);

  // ─── Utilities ────────────────────────────────────────────────────────────

  function errorText(error) {
    const messages = {
      rate_limited: 'Đã chạm giới hạn của Gemini API (free tier). Đợi một lúc rồi thử lại.',
      auth_error: 'API key không hợp lệ. Mở Cài đặt của tiện ích để kiểm tra.',
      model_not_found: 'Model không khả dụng. Chọn model khác trong Cài đặt.',
      no_api_key: 'Chưa có API key. Mở Cài đặt để dán API key.',
      extension_invalidated: 'Tiện ích vừa được tải lại. Nhấn F5 để tải lại trang.',
    };
    return messages[error] || `Dịch thất bại: ${error}`;
  }

  function showToast(text) {
    document.querySelectorAll('[data-cvt-toast]').forEach(t => t.remove());
    const toast = document.createElement('div');
    toast.setAttribute('data-cvt-ui', '');
    toast.setAttribute('data-cvt-toast', '');
    toast.style.cssText = `
      position:fixed;bottom:24px;right:24px;z-index:2147483647;max-width:360px;
      background:#1f2430;color:#fff;padding:10px 14px;border-radius:8px;
      font:13px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      box-shadow:0 4px 16px rgba(0,0,0,.3);`;
    toast.textContent = text;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 5000);
  }

  function sendMessageToBackground(message) {
    return new Promise((resolve) => {
      if (!chrome.runtime?.id) {
        resolve({ success: false, error: 'extension_invalidated' });
        return;
      }
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            const err = chrome.runtime.lastError.message || '';
            resolve({ success: false, error: err.includes('context invalidated') ? 'extension_invalidated' : err });
          } else {
            resolve(response || { success: false, error: 'no_response' });
          }
        });
      } catch (err) {
        resolve({ success: false, error: 'extension_invalidated' });
      }
    });
  }

  function notifyPopup(data) {
    chrome.runtime.sendMessage({ action: 'translation_update', data }).catch(() => {});
  }

  function createBatches(items, maxNodes, maxChars) {
    const batches = [];
    let current = [];
    let chars = 0;
    for (const item of items) {
      if (current.length > 0 && (current.length >= maxNodes || chars + item.text.length > maxChars)) {
        batches.push(current);
        current = [];
        chars = 0;
      }
      current.push(item);
      chars += item.text.length;
    }
    if (current.length > 0) batches.push(current);
    return batches;
  }
})();
