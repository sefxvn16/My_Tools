/**
 * background.js - Service Worker
 *
 * Handles:
 * - All Gemini API calls (API key never leaves the service worker)
 * - Translation cache reads/writes
 * - Context menu
 *
 * MV3 rules: listeners registered synchronously at top level, no global state,
 * return true from onMessage for async responses.
 */

const CONTENT_SCRIPTS = ['scripts/config.js', 'scripts/dom-extractor.js', 'scripts/content.js'];

// ─── Context Menu ─────────────────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'cvt-translate-selection',
    title: 'Dịch đoạn đã chọn (Anh ↔ Việt)',
    contexts: ['selection'],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'cvt-translate-selection' || !tab?.id) return;

  const settings = await getSettings();
  if (!settings.apiKey) {
    chrome.action.setBadgeText({ text: '!', tabId: tab.id });
    chrome.action.setBadgeBackgroundColor({ color: '#e74c3c', tabId: tab.id });
    chrome.runtime.openOptionsPage();
    return;
  }

  const message = { action: 'translate_selection', options: { style: settings.style } };
  try {
    await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    // Page was open before the extension was (re)loaded: inject and retry once
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_SCRIPTS });
      await chrome.tabs.sendMessage(tab.id, message);
    } catch (err) {
      console.warn('[background] Cannot reach content script:', err.message);
    }
  }
});

// ─── Message Listener ─────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender, sendResponse);
  return true;
});

// Actions that change settings or the cache may only come from the extension's own pages
// (popup, options), never from a content script running inside a web page.
const PAGE_ONLY_ACTIONS = new Set(['test_connection', 'save_settings', 'clear_cache', 'get_cache_stats']);

async function handleMessage(message, sender, sendResponse) {
  try {
    if (sender.id !== chrome.runtime.id || (PAGE_ONLY_ACTIONS.has(message?.action) && sender.tab)) {
      sendResponse({ success: false, error: 'forbidden' });
      return;
    }
    switch (message.action) {
      case 'translate_batch': {
        const settings = await getSettings();
        if (!settings.apiKey) {
          sendResponse({ success: false, error: 'no_api_key' });
          return;
        }
        sendResponse(await translateBatch(message.items, message.targetLang, message.options, settings));
        break;
      }

      case 'test_connection': {
        const settings = await getSettings();
        const apiKey = (message.apiKey && message.apiKey.trim()) || settings.apiKey;
        if (!apiKey) {
          sendResponse({ success: false, error: 'no_api_key', errorCode: 'no_api_key' });
          return;
        }

        const client = new GeminiClient(apiKey, message.model || settings.model || CONFIG.DEFAULT_MODEL);
        const result = await client.testConnection();
        if (result.success) {
          const toSave = { model: result.model };
          if (message.apiKey) toSave.apiKey = message.apiKey.trim();
          await saveSettings(toSave);
        }
        sendResponse(result);
        break;
      }

      case 'save_settings':
        await saveSettings(message.settings);
        sendResponse({ success: true });
        break;

      case 'get_settings': {
        const settings = await getSettings();
        // Never expose the API key via messages
        sendResponse({
          success: true,
          settings: { ...settings, apiKey: settings.apiKey ? '***configured***' : '', hasApiKey: !!settings.apiKey },
        });
        break;
      }

      case 'clear_cache':
        sendResponse({ success: true, cleared: await new TranslationCache().clear() });
        break;

      case 'get_cache_stats':
        sendResponse({ success: true, stats: await new TranslationCache().getStats() });
        break;

      case 'translation_update':
        // Progress broadcast from content script to popup; nothing to do here
        sendResponse({ success: true });
        break;

      default:
        sendResponse({ success: false, error: `Unknown action: ${message.action}` });
    }
  } catch (err) {
    console.error('[background] Error handling message:', err);
    sendResponse({ success: false, error: err.message, code: err.code });
  }
}

// ─── Translation ──────────────────────────────────────────────────────────

const ERROR_CODES = {
  RATE_LIMITED: 'rate_limited',
  AUTH_ERROR: 'auth_error',
  MODEL_NOT_FOUND: 'model_not_found',
};

/**
 * Translate a batch of lines. Lines missing from the model's answer are
 * requested once more; lines still missing are left untranslated.
 *
 * @param {Array<{id: string, text: string}>} items
 * @param {string} targetLang - 'vi' | 'en'
 * @param {object} options - { style }
 * @param {object} settings - { apiKey, model, style }
 * @returns {Promise<{success: boolean, translations?: Array<{id, translated_text}>, error?: string}>}
 */
async function translateBatch(items, targetLang, options, settings) {
  const model = settings.model || CONFIG.DEFAULT_MODEL;
  const style = options?.style || settings.style || CONFIG.DEFAULT_STYLE;
  const lang = targetLang === 'en' ? 'en' : 'vi';
  const cacheStyle = `${style}:${lang}`;

  const cache = new TranslationCache();
  const cached = await cache.getBatch(items, cacheStyle, model, CONFIG.PROMPT_VERSION);
  const translations = items.filter(i => cached.has(i.id)).map(i => ({ id: i.id, translated_text: cached.get(i.id) }));

  let pending = items.filter(i => !cached.has(i.id));
  const client = new GeminiClient(settings.apiKey, model);
  const systemInstruction = PROMPTS.getSystemInstruction(style, lang);

  for (let attempt = 0; attempt < 2 && pending.length > 0; attempt++) {
    let parsed;
    try {
      const raw = await client.translateBatch(systemInstruction, PROMPTS.getBatchTranslationPrompt(pending, style, lang));
      parsed = parseTranslationResponse(raw);
    } catch (err) {
      console.error('[background] Batch translation error:', err);
      // Return what we have; the content script counts the rest as failed
      if (translations.length > 0 && !ERROR_CODES[err.code]) break;
      return { success: false, error: ERROR_CODES[err.code] || 'api_error', errorMessage: err.message };
    }

    const fresh = [];
    for (const item of pending) {
      const text = parsed.get(item.id);
      if (text && text.trim()) fresh.push({ id: item.id, sourceText: item.text, translatedText: text.trim() });
    }
    await cache.setBatch(fresh, cacheStyle, model, CONFIG.PROMPT_VERSION);
    fresh.forEach(f => translations.push({ id: f.id, translated_text: f.translatedText }));

    const done = new Set(fresh.map(f => f.id));
    pending = pending.filter(i => !done.has(i.id));
    if (pending.length > 0) console.warn(`[background] ${pending.length} line(s) missing in response, attempt ${attempt + 1}`);
  }

  return { success: true, translations };
}

/**
 * Parse the structured batch response into Map(id -> translated_text).
 */
function parseTranslationResponse(rawResponse) {
  const result = new Map();
  let parsed;
  try {
    parsed = JSON.parse(rawResponse);
  } catch {
    const match = rawResponse.match(/\{[\s\S]*\}/);
    if (!match) return result;
    try { parsed = JSON.parse(match[0]); } catch { return result; }
  }

  if (!Array.isArray(parsed?.translations)) return result;
  for (const item of parsed.translations) {
    if (item?.id && typeof item.translated_text === 'string') result.set(item.id, item.translated_text);
  }
  return result;
}

// ─── Settings ─────────────────────────────────────────────────────────────

async function getSettings() {
  const data = await chrome.storage.local.get('settings');
  return data.settings || { apiKey: '', model: CONFIG.DEFAULT_MODEL, style: CONFIG.DEFAULT_STYLE };
}

async function saveSettings(newSettings) {
  const existing = await getSettings();
  await chrome.storage.local.set({
    settings: {
      ...existing,
      ...newSettings,
      // Never overwrite apiKey with the masked value
      // An empty string deletes the key; the masked value keeps the stored one
      apiKey: typeof newSettings.apiKey === 'string' && newSettings.apiKey !== '***configured***'
        ? newSettings.apiKey.trim()
        : existing.apiKey,
    },
  });
}
