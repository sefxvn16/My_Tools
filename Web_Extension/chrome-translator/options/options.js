/**
 * options.js - Settings page controller
 */

(function () {
  'use strict';

  const $ = id => document.getElementById(id);

  // ─── DOM References ───────────────────────────────────────────────────────
  const ui = {
    apiKeyInput: $('api-key'),
    btnToggleKey: $('btn-toggle-key'),
    eyeIcon: $('eye-icon'),
    apiKeyStatus: $('api-key-status'),
    btnSaveKey: $('btn-save-key'),
    btnTestConnection: $('btn-test-connection'),
    btnDeleteKey: $('btn-delete-key'),
    testResult: $('test-result'),
    testIcon: $('test-icon'),
    testMessage: $('test-message'),
    modelSelect: $('model-select'),
    modelHint: $('model-hint'),
    modelInfoCard: $('model-info-card'),
    styleSelect: $('style-select'),
    cacheEntries: $('cache-entries'),
    cacheSize: $('cache-size'),
    btnRefreshStats: $('btn-refresh-stats'),
    btnClearCache: $('btn-clear-cache'),
    cacheFeedback: $('cache-feedback'),
    aboutVersion: $('about-version'),
    aboutPrompt: $('about-prompt'),
    btnSaveAll: $('btn-save-all'),
    saveStatus: $('save-status'),
  };

  let _hasExistingKey = false;
  let _keyVisible = false;

  // ─── Initialization ────────────────────────────────────────────────────────

  async function init() {
    // 1. Bind events synchronously so UI responds immediately
    bindEvents();

    // 2. Populate model selector
    populateModelSelector();

    // 3. Set about info
    if (ui.aboutVersion) ui.aboutVersion.textContent = CONFIG?.VERSION || '1.0.0';
    if (ui.aboutPrompt) ui.aboutPrompt.textContent = CONFIG?.PROMPT_VERSION || 'v1';

    // 4. Load settings & stats
    try {
      await loadSettings();
    } catch (err) {
      console.warn('[options] Settings load error:', err);
    }

    try {
      await refreshCacheStats();
    } catch (err) {
      console.warn('[options] Cache stats error:', err);
    }
  }

  function populateModelSelector() {
    ui.modelSelect.innerHTML = '';
    for (const model of CONFIG.AVAILABLE_MODELS) {
      const opt = document.createElement('option');
      opt.value = model.id;
      opt.textContent = model.label;
      ui.modelSelect.appendChild(opt);
    }
    updateModelInfo();
  }

  function updateAvailableModelsDropdown(models, selectedId) {
    if (!Array.isArray(models) || models.length === 0) return;

    ui.modelSelect.innerHTML = '';

    // Only include Flash or general text generation models
    const filtered = models.filter(m => m.isFlash || m.id.includes('flash') || m.id.includes('pro'));

    for (const m of (filtered.length > 0 ? filtered : models)) {
      const opt = document.createElement('option');
      opt.value = m.id;
      const isKnown = CONFIG.AVAILABLE_MODELS.find(k => k.id === m.id);
      opt.textContent = isKnown ? isKnown.label : `${m.displayName || m.id} (Available)`;
      ui.modelSelect.appendChild(opt);
    }

    if (selectedId) {
      ui.modelSelect.value = selectedId;
    }
    updateModelInfo();
  }

  async function loadSettings() {
    const response = await sendToBackground({ action: 'get_settings' });
    if (!response?.success) return;

    const settings = response.settings;
    _hasExistingKey = !!settings.hasApiKey;

    // Update API key field
    if (_hasExistingKey) {
      ui.apiKeyInput.placeholder = '●●●●●●●●●●●●●●●● (configured)';
      ui.apiKeyStatus.textContent = '✅ API key is configured';
      ui.apiKeyStatus.className = 'field-hint success';
    } else {
      ui.apiKeyStatus.textContent = '❌ Not configured';
      ui.apiKeyStatus.className = 'field-hint error';
    }

    // Model
    if (settings.model) {
      ui.modelSelect.value = settings.model;
      updateModelInfo();
    }

    // Style
    if (settings.style) {
      ui.styleSelect.value = settings.style;
    }
  }

  // ─── Events ───────────────────────────────────────────────────────────────

  function bindEvents() {
    // Toggle API key visibility
    ui.btnToggleKey.addEventListener('click', () => {
      _keyVisible = !_keyVisible;
      ui.apiKeyInput.type = _keyVisible ? 'text' : 'password';
      ui.eyeIcon.textContent = _keyVisible ? '🙈' : '👁️';
    });

    // Save API key
    ui.btnSaveKey.addEventListener('click', saveApiKey);

    // Test connection
    ui.btnTestConnection.addEventListener('click', testConnection);

    // Delete API key
    ui.btnDeleteKey.addEventListener('click', deleteApiKey);

    // Model change
    ui.modelSelect.addEventListener('change', updateModelInfo);

    // Cache actions
    ui.btnRefreshStats.addEventListener('click', refreshCacheStats);
    ui.btnClearCache.addEventListener('click', clearCache);

    // Save all
    ui.btnSaveAll.addEventListener('click', saveAll);
  }

  // ─── API Key Actions ──────────────────────────────────────────────────────

  async function saveApiKey() {
    const key = ui.apiKeyInput.value.trim();
    if (!key) {
      ui.apiKeyStatus.textContent = '⚠️ Please enter an API key';
      ui.apiKeyStatus.className = 'field-hint error';
      return;
    }

    if (key.length < 10) {
      ui.apiKeyStatus.textContent = '⚠️ API key is too short. Please check again.';
      ui.apiKeyStatus.className = 'field-hint error';
      return;
    }

    ui.btnSaveKey.disabled = true;
    ui.btnSaveKey.textContent = 'Saving...';

    const response = await sendToBackground({
      action: 'save_settings',
      settings: { apiKey: key },
    });

    ui.btnSaveKey.disabled = false;
    ui.btnSaveKey.textContent = 'Save API Key';

    if (response?.success) {
      _hasExistingKey = true;
      ui.apiKeyInput.value = '';
      ui.apiKeyInput.placeholder = '●●●●●●●●●●●●●●●● (configured)';
      ui.apiKeyStatus.textContent = '✅ API key saved successfully';
      ui.apiKeyStatus.className = 'field-hint success';
    } else {
      ui.apiKeyStatus.textContent = '❌ Failed to save API key';
      ui.apiKeyStatus.className = 'field-hint error';
    }
  }

  async function testConnection() {
    // If user typed a key in the input, test that key directly (no need to press Save first)
    const typedKey = ui.apiKeyInput.value.trim();
    const selectedModel = ui.modelSelect.value;

    if (!typedKey && !_hasExistingKey) {
      ui.testResult.classList.remove('hidden');
      ui.testResult.className = 'test-result error';
      ui.testIcon.textContent = '❌';
      ui.testMessage.textContent = 'Please enter your Gemini API key in the input above first.';
      return;
    }

    ui.btnTestConnection.disabled = true;
    ui.btnTestConnection.textContent = 'Testing...';
    ui.testResult.classList.add('hidden');

    const response = await sendToBackground({
      action: 'test_connection',
      apiKey: typedKey || undefined,
      model: selectedModel,
    });

    ui.btnTestConnection.disabled = false;
    ui.btnTestConnection.textContent = 'Test Connection';
    ui.testResult.classList.remove('hidden');

    if (response?.success) {
      ui.testResult.className = 'test-result success';
      ui.testIcon.textContent = '✅';

      if (response.autoSwitched) {
        ui.testMessage.textContent = `Connected! Model switched to active model: ${response.model}`;
      } else {
        ui.testMessage.textContent = `Connected successfully! Model: ${response.model}`;
      }

      // If live available models returned, update the dropdown
      if (Array.isArray(response.availableModels) && response.availableModels.length > 0) {
        updateAvailableModelsDropdown(response.availableModels, response.model);
      } else if (response.model) {
        ui.modelSelect.value = response.model;
        updateModelInfo();
      }

      // If tested with a newly typed key, it was auto-saved by background
      if (typedKey) {
        _hasExistingKey = true;
        ui.apiKeyInput.value = '';
        ui.apiKeyInput.placeholder = '●●●●●●●●●●●●●●●● (configured)';
        ui.apiKeyStatus.textContent = '✅ API key configured & saved';
        ui.apiKeyStatus.className = 'field-hint success';
      }
    } else {
      ui.testResult.className = 'test-result error';
      ui.testIcon.textContent = '❌';

      const errorMessages = {
        'no_api_key': 'No API key entered. Please paste your key above.',
        'AUTH_ERROR': 'Invalid API key. Please check and re-enter your key from Google AI Studio.',
        'MODEL_NOT_FOUND': `Model not found or not permitted. Try the default model (${CONFIG.DEFAULT_MODEL}).`,
        'RATE_LIMITED': 'Rate limited. Key works, but you have reached the quota for now.',
        'NETWORK_ERROR': 'Network error. Could not reach Google Gemini API.',
      };

      ui.testMessage.textContent = errorMessages[response?.errorCode] || response?.error || 'Connection failed.';
    }
  }

  async function deleteApiKey() {
    if (!confirm('Delete your API key? You will need to re-enter it to use the extension.')) {
      return;
    }

    await sendToBackground({
      action: 'save_settings',
      settings: { apiKey: '' },
    });

    _hasExistingKey = false;
    ui.apiKeyInput.value = '';
    ui.apiKeyInput.placeholder = 'AIza...';
    ui.apiKeyStatus.textContent = '❌ API key deleted';
    ui.apiKeyStatus.className = 'field-hint error';
    ui.testResult.classList.add('hidden');
  }

  // ─── Model Info ───────────────────────────────────────────────────────────

  function updateModelInfo() {
    // Free-tier limits change often and depend on the project: link to the live page
    ui.modelInfoCard.innerHTML = `
      <div class="stat-row">
        <span class="stat-label">Free tier limits:</span>
        <span class="stat-value"><a href="https://ai.google.dev/gemini-api/docs/rate-limits" target="_blank" rel="noopener">Gemini API rate limits</a></span>
      </div>
    `;
  }

  // ─── Cache ────────────────────────────────────────────────────────────────

  async function refreshCacheStats() {
    const response = await sendToBackground({ action: 'get_cache_stats' });
    if (response?.success) {
      ui.cacheEntries.textContent = response.stats.entryCount.toLocaleString();
      ui.cacheSize.textContent = `${response.stats.estimatedSizeKB} KB`;
    }
  }

  async function clearCache() {
    if (!confirm('Clear all cached translations? This cannot be undone.')) return;

    const response = await sendToBackground({ action: 'clear_cache' });

    ui.cacheFeedback.classList.remove('hidden');
    if (response?.success) {
      ui.cacheFeedback.className = 'feedback success';
      ui.cacheFeedback.textContent = `✅ Cleared ${response.cleared} cached translations.`;
      await refreshCacheStats();
    } else {
      ui.cacheFeedback.className = 'feedback error';
      ui.cacheFeedback.textContent = '❌ Failed to clear cache.';
    }

    setTimeout(() => { ui.cacheFeedback.classList.add('hidden'); }, 4000);
  }

  // ─── Save All ─────────────────────────────────────────────────────────────

  async function saveAll() {
    const typedKey = ui.apiKeyInput.value.trim();
    const settings = {
      model: ui.modelSelect.value,
      style: ui.styleSelect.value,
    };

    if (typedKey) {
      settings.apiKey = typedKey;
    }

    const response = await sendToBackground({
      action: 'save_settings',
      settings,
    });

    if (response?.success) {
      if (typedKey) {
        _hasExistingKey = true;
        ui.apiKeyInput.value = '';
        ui.apiKeyInput.placeholder = '●●●●●●●●●●●●●●●● (configured)';
        ui.apiKeyStatus.textContent = '✅ API key saved successfully';
        ui.apiKeyStatus.className = 'field-hint success';
      }
      ui.saveStatus.classList.remove('hidden');
      setTimeout(() => { ui.saveStatus.classList.add('hidden'); }, 3000);
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  function sendToBackground(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          console.warn('[options] Error:', chrome.runtime.lastError.message);
          resolve(null);
        } else {
          resolve(response);
        }
      });
    });
  }

  // ─── Start ────────────────────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', init);
})();
