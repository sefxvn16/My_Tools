/**
 * cache.js - Translation cache using chrome.storage.local
 *
 * Cache design:
 * - Key: SHA-256 hash of (sourceText + style + model + promptVersion)
 * - Value: { translatedText, timestamp, model, style }
 * - Storage: chrome.storage.local (no server required)
 * - Expiry: once a day, entries older than MAX_AGE_DAYS are removed and the
 *   cache is trimmed to MAX_ENTRIES, so it never fills chrome.storage.local
 *   (10 MB, shared with the settings and the API key)
 * - LRU-like eviction: when storage is full anyway, remove oldest entries
 *
 * The cache does NOT store API keys or full page content.
 * It stores individual translated text segments only.
 */

class TranslationCache {
  constructor() {
    this.CACHE_PREFIX = 'txcache_';
    this.META_KEY = 'txcache_meta';
    this._memoryCache = new Map(); // In-memory L1 cache for session
    this._metaLoaded = false;
    this._meta = { entries: [], totalSize: 0 }; // Track entry metadata for eviction
    this.MAX_AGE_DAYS = 30;
    this.MAX_ENTRIES = 5000;
    this.PRUNE_KEY = 'cvt_cache_last_prune'; // outside CACHE_PREFIX on purpose
  }

  /**
   * Remove expired entries and keep at most MAX_ENTRIES; runs at most once a day.
   */
  async pruneIfDue() {
    try {
      const { [this.PRUNE_KEY]: last = 0 } = await chrome.storage.local.get(this.PRUNE_KEY);
      const now = Date.now();
      if (now - last < 24 * 3600 * 1000) return;
      await chrome.storage.local.set({ [this.PRUNE_KEY]: now });

      const allData = await chrome.storage.local.get(null);
      const entries = Object.entries(allData)
        .filter(([k]) => k.startsWith(this.CACHE_PREFIX))
        .map(([k, v]) => ({ key: k, timestamp: v?.timestamp || 0 }))
        .sort((a, b) => b.timestamp - a.timestamp); // newest first
      const cutoff = now - this.MAX_AGE_DAYS * 24 * 3600 * 1000;
      const remove = entries
        .filter((e, i) => e.timestamp < cutoff || i >= this.MAX_ENTRIES)
        .map(e => e.key);
      if (remove.length > 0) {
        await chrome.storage.local.remove(remove);
        remove.forEach(k => this._memoryCache.delete(k));
      }
    } catch (err) {
      console.warn('[Cache] Error during prune:', err);
    }
  }

  /**
   * Generate a cache key for a translation request.
   * @param {string} sourceText
   * @param {string} style
   * @param {string} model
   * @param {string} promptVersion
   * @returns {Promise<string>}
   */
  async generateKey(sourceText, style, model, promptVersion) {
    const input = `${sourceText}|||${style}|||${model}|||${promptVersion}`;
    const hash = await this._sha256(input);
    return `${this.CACHE_PREFIX}${hash}`;
  }

  /**
   * Look up a cached translation.
   * @param {string} sourceText
   * @param {string} style
   * @param {string} model
   * @param {string} promptVersion
   * @returns {Promise<string|null>}
   */
  async get(sourceText, style, model, promptVersion) {
    const key = await this.generateKey(sourceText, style, model, promptVersion);

    // Check L1 memory cache first
    if (this._memoryCache.has(key)) {
      return this._memoryCache.get(key);
    }

    // Check L2 storage cache
    try {
      const result = await chrome.storage.local.get(key);
      if (result[key]) {
        const cached = result[key];
        // Update L1 cache
        this._memoryCache.set(key, cached.translatedText);
        return cached.translatedText;
      }
    } catch (err) {
      console.warn('[Cache] Error reading cache:', err);
    }

    return null;
  }

  /**
   * Store a translation in cache.
   * @param {string} sourceText
   * @param {string} translatedText
   * @param {string} style
   * @param {string} model
   * @param {string} promptVersion
   */
  async set(sourceText, translatedText, style, model, promptVersion) {
    const key = await this.generateKey(sourceText, style, model, promptVersion);

    const entry = {
      translatedText,
      sourceText: sourceText.substring(0, 50), // Store just prefix for debugging
      style,
      model,
      promptVersion,
      timestamp: Date.now(),
    };

    // Update L1 cache
    this._memoryCache.set(key, translatedText);

    // Update L2 storage
    try {
      await chrome.storage.local.set({ [key]: entry });
    } catch (err) {
      if (err.message && err.message.includes('QUOTA_BYTES')) {
        // Storage full - evict old entries and retry
        await this._evictOldEntries();
        try {
          await chrome.storage.local.set({ [key]: entry });
        } catch (retryErr) {
          console.warn('[Cache] Failed to store entry after eviction:', retryErr);
        }
      } else {
        console.warn('[Cache] Error writing to cache:', err);
      }
    }
  }

  /**
   * Batch lookup for multiple source texts.
   * Returns a Map of sourceText -> translatedText (only for cache hits).
   * @param {Array<{id: string, text: string}>} items
   * @param {string} style
   * @param {string} model
   * @param {string} promptVersion
   * @returns {Promise<Map<string, string>>} id -> translatedText
   */
  async getBatch(items, style, model, promptVersion) {
    const results = new Map();
    const keys = await Promise.all(
      items.map(item => this.generateKey(item.text, style, model, promptVersion))
    );

    // Check L1 memory cache
    const uncachedKeys = [];
    const keyToItemId = new Map();

    items.forEach((item, i) => {
      const key = keys[i];
      keyToItemId.set(key, item.id);

      if (this._memoryCache.has(key)) {
        results.set(item.id, this._memoryCache.get(key));
      } else {
        uncachedKeys.push(key);
      }
    });

    // Batch lookup from storage for uncached items
    if (uncachedKeys.length > 0) {
      try {
        const storageResult = await chrome.storage.local.get(uncachedKeys);
        for (const key of uncachedKeys) {
          if (storageResult[key]) {
            const itemId = keyToItemId.get(key);
            const translatedText = storageResult[key].translatedText;
            this._memoryCache.set(key, translatedText);
            results.set(itemId, translatedText);
          }
        }
      } catch (err) {
        console.warn('[Cache] Error in batch cache lookup:', err);
      }
    }

    return results;
  }

  /**
   * Store multiple translations at once.
   * @param {Array<{id: string, sourceText: string, translatedText: string}>} items
   * @param {string} style
   * @param {string} model
   * @param {string} promptVersion
   */
  async setBatch(items, style, model, promptVersion) {
    const storageEntries = {};

    for (const item of items) {
      if (!item.translatedText) continue;

      const key = await this.generateKey(item.sourceText, style, model, promptVersion);

      this._memoryCache.set(key, item.translatedText);

      storageEntries[key] = {
        translatedText: item.translatedText,
        sourceText: item.sourceText.substring(0, 50),
        style,
        model,
        promptVersion,
        timestamp: Date.now(),
      };
    }

    if (Object.keys(storageEntries).length === 0) return;

    await this.pruneIfDue();
    try {
      await chrome.storage.local.set(storageEntries);
    } catch (err) {
      if (err.message && err.message.includes('QUOTA_BYTES')) {
        await this._evictOldEntries();
        await chrome.storage.local.set(storageEntries).catch(() => {});
      } else {
        console.warn('[Cache] Error in batch cache write:', err);
      }
    }
  }

  /**
   * Clear all cached translations.
   */
  async clear() {
    this._memoryCache.clear();

    // Get all cache keys and remove them
    try {
      const allData = await chrome.storage.local.get(null);
      const cacheKeys = Object.keys(allData).filter(k => k.startsWith(this.CACHE_PREFIX));
      if (cacheKeys.length > 0) {
        await chrome.storage.local.remove(cacheKeys);
      }
      return cacheKeys.length;
    } catch (err) {
      console.error('[Cache] Error clearing cache:', err);
      return 0;
    }
  }

  /**
   * Get cache statistics.
   * @returns {Promise<{entryCount: number, estimatedSizeKB: number}>}
   */
  async getStats() {
    try {
      const allData = await chrome.storage.local.get(null);
      const cacheKeys = Object.keys(allData).filter(k => k.startsWith(this.CACHE_PREFIX));

      // Estimate size
      let estimatedSize = 0;
      for (const key of cacheKeys) {
        estimatedSize += JSON.stringify(allData[key]).length;
      }

      return {
        entryCount: cacheKeys.length,
        estimatedSizeKB: Math.round(estimatedSize / 1024),
      };
    } catch (err) {
      return { entryCount: 0, estimatedSizeKB: 0 };
    }
  }

  // ─── Private Methods ───────────────────────────────────────────────────────

  /**
   * Remove oldest cache entries to free space.
   */
  async _evictOldEntries() {
    try {
      const allData = await chrome.storage.local.get(null);
      const cacheEntries = Object.entries(allData)
        .filter(([k]) => k.startsWith(this.CACHE_PREFIX))
        .map(([k, v]) => ({ key: k, timestamp: v.timestamp || 0 }))
        .sort((a, b) => a.timestamp - b.timestamp); // oldest first

      // Remove oldest 25% of entries
      const toRemove = cacheEntries.slice(0, Math.ceil(cacheEntries.length * 0.25));
      const keysToRemove = toRemove.map(e => e.key);

      if (keysToRemove.length > 0) {
        await chrome.storage.local.remove(keysToRemove);
        // Also clear from memory cache
        for (const key of keysToRemove) {
          this._memoryCache.delete(key);
        }
        console.info(`[Cache] Evicted ${keysToRemove.length} old entries`);
      }
    } catch (err) {
      console.error('[Cache] Error during eviction:', err);
    }
  }

  /**
   * SHA-256 hash using Web Crypto API.
   */
  async _sha256(text) {
    const encoder = new TextEncoder();
    const data = encoder.encode(text);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('').substring(0, 32);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TranslationCache;
}
