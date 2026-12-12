/**
 * popup.js - Popup UI controller
 *
 * Manages all UI state and interactions in the popup window.
 * Communicates with content scripts via chrome.tabs.sendMessage.
 * Communicates with background service worker via chrome.runtime.sendMessage.
 */

(function () {
  'use strict';

  // ─── State ────────────────────────────────────────────────────────────────
  let _currentTabId = null;
  let _currentDomain = '';
  let _settings = null;
  let _pageState = 'idle'; // idle | translating | translated
  let _selectedText = '';
  let _totalItems = 0;

  // ─── DOM References ───────────────────────────────────────────────────────
  const $ = id => document.getElementById(id);

  const ui = {
    domainInfo: $('domain-info'),
    statusBanner: $('status-banner'),
    statusIcon: $('status-icon'),
    statusMessage: $('status-message'),
    noApiKeyWarning: $('no-api-key-warning'),
    actionSection: $('action-section'),
    styleSelect: $('style-select'),
    btnTranslate: $('btn-translate'),
    btnRestore: $('btn-restore'),
    btnTranslateSelection: $('btn-translate-selection'),
    progressSection: $('progress-section'),
    progressLabel: $('progress-label'),
    progressBar: $('progress-bar'),
    progressDone: $('progress-done'),
    progressTotal: $('progress-total'),
    progressBatch: $('progress-batch'),
    progressBatches: $('progress-batches'),
    btnCancel: $('btn-cancel'),
    resultSection: $('result-section'),
    resultIcon: $('result-icon'),
    resultText: $('result-text'),
    resultStats: $('result-stats'),
    footerModel: $('footer-model'),
    footerVersion: $('footer-version'),
    btnSettings: $('btn-settings'),
    btnOpenSettingsWarning: $('btn-open-settings-warning'),
  };

  // ─── Initialization ────────────────────────────────────────────────────────

  async function init() {
    // 1. Bind events synchronously FIRST so user clicks always respond
    bindEvents();

    // 2. Set static UI
    if (ui.footerVersion) {
      ui.footerVersion.textContent = `v${CONFIG?.VERSION || '1.0.0'}`;
    }

    // 3. Register background message listener
    chrome.runtime.onMessage.addListener(handleRuntimeMessage);

    // 4. Safe URL / tab detection (handles chrome://, edge://, file://, blank tabs without throwing)
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) {
        _currentTabId = tab.id;
        if (tab.url) {
          try {
            const parsed = new URL(tab.url);
            _currentDomain = parsed.hostname || parsed.protocol;
          } catch {
            _currentDomain = 'Web page';
          }
        } else {
          _currentDomain = 'Web page';
        }
        if (ui.domainInfo) {
          ui.domainInfo.textContent = _currentDomain;
        }
      }
    } catch (tabErr) {
      // Ignore tab query warnings on internal tabs
    }

    // 5. Load settings
    try {
      await loadSettings();
    } catch (setErr) {
      // Ignored
    }

    // 6. Load saved style preference
    if (_settings?.style && ui.styleSelect) {
      ui.styleSelect.value = _settings.style;
    }

    // 7. Update footer model
    if (ui.footerModel) {
      ui.footerModel.textContent = `Model: ${(_settings?.model || CONFIG.DEFAULT_MODEL).replace('models/', '')}`;
    }

    // 8. Check page state from content script
    try {
      await refreshPageState();
    } catch (pageErr) {
      // Ignored
    }
  }

  async function loadSettings() {
    const response = await sendToBackground({ action: 'get_settings' });
    if (response?.success) {
      _settings = response.settings;

      if (!_settings?.hasApiKey) {
        showNoApiKeyWarning();
      } else {
        hideNoApiKeyWarning();
      }
    }
  }

  async function refreshPageState() {
    try {
      const response = await sendToContentScript({ action: 'get_page_state' });
      if (response) {
        _pageState = response.state || 'idle';
        updateUIForState(_pageState, response.stats);
        if (response.hasTranslations) ui.btnRestore.classList.remove('hidden');
        showSelectionButton(response.selectionText || '');
      }
    } catch {
      // Page might not have content script loaded
    }
  }

  function openOptionsPage() {
    try {
      if (chrome.runtime.openOptionsPage) {
        chrome.runtime.openOptionsPage(() => {
          if (chrome.runtime.lastError) {
            chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html') });
          }
        });
      } else {
        chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html') });
      }
    } catch {
      chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html') });
    }
  }

  // ─── Event Bindings ────────────────────────────────────────────────────────

  function bindEvents() {
    // Translate Page
    ui.btnTranslate?.addEventListener('click', handleTranslatePage);

    // Restore Original
    ui.btnRestore?.addEventListener('click', handleRestoreOriginal);

    // Translate Selection
    ui.btnTranslateSelection?.addEventListener('click', handleTranslateSelection);

    // Cancel
    ui.btnCancel?.addEventListener('click', handleCancel);

    // Settings (with robust fallback)
    ui.btnSettings?.addEventListener('click', openOptionsPage);
    ui.btnOpenSettingsWarning?.addEventListener('click', openOptionsPage);

    // Style change - save preference
    ui.styleSelect?.addEventListener('change', async () => {
      await sendToBackground({
        action: 'save_settings',
        settings: { style: ui.styleSelect.value },
      });
    });

  }

  // ─── Action Handlers ───────────────────────────────────────────────────────

  async function handleTranslatePage() {
    if (!_settings?.hasApiKey) {
      showStatus('error', '🔑 Please configure your API key in Settings first.');
      return;
    }

    if (_pageState === 'translating') return;

    clearStatus();
    setTranslatingState();

    try {
      const response = await sendToContentScript({
        action: 'translate_page',
        options: { style: ui.styleSelect.value },
      });

      if (!response) {
        showStatus('error', '❌ Could not connect to the page. Try refreshing.');
        setIdleState();
        return;
      }

      if (response.error === 'already_translating') {
        // Already in progress
        return;
      }

      if (response.alreadyTranslated) {
        showStatus('info', '✅ Page is already translated.');
        setTranslatedState({ applied: 0, cached: 0, failed: 0 });
        return;
      }

      if (response.message === 'no_content') {
        showStatus('info', '⚠️ No English text found on this page.');
        setIdleState();
        return;
      }

      if (response.started) {
        _totalItems = response.totalItems;
        updateProgress({ done: 0, total: _totalItems, status: 'translating' });
      }

    } catch (err) {
      showStatus('error', `❌ ${err.message}`);
      setIdleState();
    }
  }

  async function handleRestoreOriginal() {
    const response = await sendToContentScript({ action: 'restore_original' });
    if (response?.success) {
      _pageState = 'idle';
      setIdleState();
      showStatus('success', '↩️ Original content restored.');
    }
  }

  async function handleTranslateSelection() {
    if (!_settings?.hasApiKey) {
      showStatus('error', '🔑 Please configure your API key in Settings first.');
      return;
    }

    if (!_selectedText) {
      showStatus('info', 'ℹ️ Please select text on the page first.');
      return;
    }

    ui.btnTranslateSelection.disabled = true;
    ui.btnTranslateSelection.querySelector('.btn-text').textContent = 'Translating...';

    try {
      const result = await sendToContentScript({
        action: 'translate_selection',
        options: { style: ui.styleSelect.value },
      });

      if (result?.success) {
        showStatus('success', `✅ ${result.applied} line(s) translated on page.`);
        ui.btnRestore.classList.remove('hidden');
      } else {
        showStatus('error', `❌ ${result?.error || 'Could not reach the page. Try refreshing.'}`);
      }
    } catch (err) {
      showStatus('error', `❌ ${err.message}`);
    } finally {
      ui.btnTranslateSelection.disabled = false;
      ui.btnTranslateSelection.querySelector('.btn-text').textContent = 'Translate Selected Text';
    }
  }

  async function handleCancel() {
    await sendToContentScript({ action: 'cancel_translation' });
    setIdleState();
    showStatus('info', '⏹️ Translation cancelled.');
  }

  // ─── Progress Updates ─────────────────────────────────────────────────────

  function handleRuntimeMessage(message) {
    if (message.action !== 'translation_update') return;
    const data = message.data;

    switch (data.type) {
      case 'progress':
        updateProgress(data);
        break;

      case 'complete':
        setTranslatedState(data);
        if (data.failed > 0) {
          showStatus('warning', `⚠️ ${data.applied} segments translated, ${data.failed} failed.`);
        } else {
          showStatus('success', `✅ ${data.applied} segments translated.`);
        }
        break;

      case 'error':
        handleTranslationError(data.error, data);
        setIdleState();
        break;

      case 'cancelled':
        setIdleState();
        break;

      case 'restored':
        setIdleState();
        break;
    }
  }

  function updateProgress({ done, total, batchIndex, totalBatches, status }) {
    ui.progressSection.classList.remove('hidden');
    ui.resultSection.classList.add('hidden');

    ui.progressDone.textContent = done || 0;
    ui.progressTotal.textContent = total || _totalItems;
    ui.progressBatch.textContent = (batchIndex ?? 0) + 1;
    ui.progressBatches.textContent = totalBatches || '?';

    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    ui.progressBar.style.width = `${pct}%`;
    ui.progressBar.classList.remove('indeterminate');

    if (status === 'extracting') {
      ui.progressLabel.textContent = 'Analyzing page...';
      ui.progressBar.classList.add('indeterminate');
    } else if (status === 'checking_cache') {
      ui.progressLabel.textContent = 'Checking cache...';
    } else {
      ui.progressLabel.textContent = `Translating (${pct}%)...`;
    }
  }

  // ─── UI State Management ──────────────────────────────────────────────────

  function setIdleState() {
    _pageState = 'idle';
    ui.btnTranslate.classList.remove('hidden');
    ui.btnTranslate.disabled = false;
    ui.btnTranslate.classList.remove('loading');
    ui.btnRestore.classList.add('hidden');
    ui.progressSection.classList.add('hidden');
    ui.resultSection.classList.add('hidden');
  }

  function setTranslatingState() {
    _pageState = 'translating';
    ui.btnTranslate.disabled = true;
    ui.btnTranslate.classList.add('loading');
    ui.btnRestore.classList.add('hidden');
    ui.resultSection.classList.add('hidden');
    ui.statusBanner.classList.add('hidden');
  }

  function setTranslatedState({ applied, failed, total }) {
    _pageState = 'translated';
    ui.btnTranslate.classList.add('hidden');
    ui.btnRestore.classList.remove('hidden');
    ui.progressSection.classList.add('hidden');
    ui.resultSection.classList.remove('hidden');

    if (failed === 0) {
      ui.resultIcon.textContent = '✅';
      ui.resultText.textContent = 'Translation complete';
    } else {
      ui.resultIcon.textContent = '⚠️';
      ui.resultText.textContent = 'Partial translation';
    }

    ui.resultStats.textContent = `${applied} segments translated${failed > 0 ? `, ${failed} failed` : ''}`;
  }

  function updateUIForState(state, stats) {
    if (state === 'translated') {
      setTranslatedState(stats || { applied: stats?.translated || 0, failed: stats?.failed || 0 });
    } else {
      setIdleState();
    }
  }

  // ─── Status Messages ──────────────────────────────────────────────────────

  function showStatus(type, message) {
    ui.statusBanner.className = `status-banner ${type}`;
    ui.statusMessage.textContent = message;
    ui.statusBanner.classList.remove('hidden');
  }

  function clearStatus() {
    ui.statusBanner.classList.add('hidden');
  }

  function handleTranslationError(errorCode, data) {
    const messages = {
      'rate_limited': '⏱️ API rate limit reached. Wait a moment and try again.',
      'auth_error': '🔑 Invalid API key. Please check Settings.',
      'model_not_found': '⚠️ Model not available. Please select another model in Settings.',
      'no_api_key': '🔑 API key not configured. Open Settings.',
      'network_error': '🌐 Network error. Check your internet connection.',
      'cancelled': '⏹️ Translation cancelled.',
      'quota_exceeded': '📊 Free tier quota exceeded for today. Try again tomorrow.',
    };

    const message = messages[errorCode] || `❌ Translation error: ${errorCode || 'unknown'}`;
    showStatus('error', message);
    setIdleState();
  }

  function showNoApiKeyWarning() {
    ui.noApiKeyWarning?.classList.remove('hidden');
    ui.btnTranslate.disabled = true;
  }

  function hideNoApiKeyWarning() {
    ui.noApiKeyWarning?.classList.add('hidden');
    ui.btnTranslate.disabled = false;
  }

  // ─── Selection Handling ───────────────────────────────────────────────────

  function showSelectionButton(text) {
    _selectedText = text;
    if (_selectedText.length < 3) return;
    ui.btnTranslateSelection.classList.remove('hidden');
    ui.btnTranslateSelection.querySelector('.btn-text').textContent =
      `Translate "${_selectedText.substring(0, 30)}${_selectedText.length > 30 ? '…' : ''}"`;
  }

  // ─── Communication Helpers ────────────────────────────────────────────────

  function sendToBackground(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          console.warn('[popup] Background error:', chrome.runtime.lastError.message);
          resolve(null);
        } else {
          resolve(response);
        }
      });
    });
  }

  function sendToTab(message) {
    return new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(_currentTabId, message, (response) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(response);
      });
    });
  }

  /**
   * Send to the content script; if the page was opened before the extension
   * was (re)loaded, inject the content scripts and retry once.
   */
  async function sendToContentScript(message) {
    if (!_currentTabId) return null;
    try {
      return await sendToTab(message);
    } catch {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: _currentTabId },
          files: ['scripts/config.js', 'scripts/dom-extractor.js', 'scripts/content.js'],
        });
        return await sendToTab(message);
      } catch (err) {
        console.warn('[popup] Content script unavailable:', err.message);
        return null;
      }
    }
  }

  // ─── Start ────────────────────────────────────────────────────────────────

  document.addEventListener('DOMContentLoaded', init);
})();
