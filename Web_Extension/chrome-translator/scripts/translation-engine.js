/**
 * translation-engine.js - Core translation orchestrator
 *
 * Coordinates the full translation pipeline:
 * 1. Extract text nodes from DOM (via DOMExtractor)
 * 2. Check cache for existing translations
 * 3. Batch uncached items
 * 4. Send to Gemini API (via GeminiClient)
 * 5. Validate and parse responses
 * 6. Store results in cache
 * 7. Apply translations to DOM
 * 8. Report progress
 */

class TranslationEngine {
  /**
   * @param {GeminiClient} geminiClient
   * @param {TranslationCache} cache
   * @param {DOMExtractor} domExtractor
   */
  constructor(geminiClient, cache, domExtractor) {
    this.client = geminiClient;
    this.cache = cache;
    this.extractor = domExtractor;
    this._abortController = null;
    this._isTranslating = false;
  }

  /**
   * Translate the full page.
   *
   * @param {object} options
   * @param {string} options.style - 'natural' | 'academic' | 'literal'
   * @param {string} options.model
   * @param {string} options.promptVersion
   * @param {function} options.onProgress - callback(progress: {done, total, batches, batchesDone, status})
   * @param {AbortSignal} [options.signal]
   * @returns {Promise<{success: boolean, applied: number, cached: number, failed: number, error?: string}>}
   */
  async translatePage({ style, model, promptVersion, onProgress, signal }) {
    if (this._isTranslating) {
      return { success: false, error: 'Translation already in progress' };
    }

    this._isTranslating = true;

    try {
      // 1. Extract text nodes
      onProgress?.({ status: 'extracting', done: 0, total: 0 });
      const items = this.extractor.extractTextNodes(document.body);

      if (items.length === 0) {
        return { success: true, applied: 0, cached: 0, failed: 0, message: 'No translatable text found' };
      }

      onProgress?.({ status: 'checking_cache', done: 0, total: items.length });

      // 2. Check cache for all items
      const cachedMap = await this.cache.getBatch(items, style, model, promptVersion);
      const cachedTranslations = new Map(); // id -> translatedText (from cache)
      const uncachedItems = [];

      for (const item of items) {
        if (cachedMap.has(item.id)) {
          cachedTranslations.set(item.id, cachedMap.get(item.id));
        } else {
          uncachedItems.push(item);
        }
      }

      // 3. Apply cached translations immediately for fast feedback
      if (cachedTranslations.size > 0) {
        this.extractor.applyTranslations(cachedTranslations);
        onProgress?.({
          status: 'translating',
          done: cachedTranslations.size,
          total: items.length,
          cached: cachedTranslations.size,
        });
      }

      let totalApplied = cachedTranslations.size;
      let totalFailed = 0;

      // 4. Batch and translate uncached items
      if (uncachedItems.length > 0) {
        const batches = this._createBatches(uncachedItems);
        const systemInstruction = PROMPTS.getSystemInstruction(style);

        onProgress?.({
          status: 'translating',
          done: totalApplied,
          total: items.length,
          batches: batches.length,
          batchesDone: 0,
        });

        for (let i = 0; i < batches.length; i++) {
          // Check for cancellation
          if (signal?.aborted) {
            return {
              success: false,
              applied: totalApplied,
              cached: cachedTranslations.size,
              failed: totalFailed,
              error: 'cancelled',
            };
          }

          const batch = batches[i];

          try {
            const result = await this._translateBatch(
              batch,
              systemInstruction,
              style,
              model,
              promptVersion,
              signal
            );

            // Apply translations from this batch
            const batchTranslationMap = new Map();
            const cacheItems = [];

            for (const item of batch) {
              const translated = result.get(item.id);
              if (translated) {
                batchTranslationMap.set(item.id, translated);
                cacheItems.push({
                  id: item.id,
                  sourceText: item.text,
                  translatedText: translated,
                });
                totalApplied++;
              } else {
                totalFailed++;
              }
            }

            this.extractor.applyTranslations(batchTranslationMap);

            // Save batch to cache
            await this.cache.setBatch(cacheItems, style, model, promptVersion);

          } catch (err) {
            if (err.code === 'CANCELLED') {
              return {
                success: false,
                applied: totalApplied,
                cached: cachedTranslations.size,
                failed: totalFailed,
                error: 'cancelled',
              };
            }

            if (err.code === 'RATE_LIMITED') {
              // If rate limited, report and stop — don't crash
              return {
                success: false,
                applied: totalApplied,
                cached: cachedTranslations.size,
                failed: totalFailed + (batch.length),
                error: 'rate_limited',
                errorMessage: err.message,
              };
            }

            if (err.code === 'AUTH_ERROR') {
              return {
                success: false,
                applied: totalApplied,
                cached: cachedTranslations.size,
                failed: totalFailed,
                error: 'auth_error',
                errorMessage: err.message,
              };
            }

            // For other errors, log and continue with next batch
            console.error(`[TranslationEngine] Batch ${i + 1} failed:`, err);
            totalFailed += batch.length;
          }

          onProgress?.({
            status: 'translating',
            done: totalApplied,
            total: items.length,
            batches: batches.length,
            batchesDone: i + 1,
          });

          // Rate limiting: small delay between batches
          if (i < batches.length - 1) {
            await this._delay(300);
          }
        }
      }

      onProgress?.({
        status: totalFailed > 0 ? 'partial' : 'complete',
        done: totalApplied,
        total: items.length,
        failed: totalFailed,
      });

      return {
        success: true,
        applied: totalApplied,
        cached: cachedTranslations.size,
        failed: totalFailed,
      };

    } finally {
      this._isTranslating = false;
    }
  }

  /**
   * Translate a single selected text snippet.
   * Returns the translation without modifying the DOM.
   *
   * @param {string} text
   * @param {string} style
   * @param {string} model
   * @param {string} promptVersion
   * @param {AbortSignal} [signal]
   * @returns {Promise<{success: boolean, translation?: string, error?: string}>}
   */
  async translateSelection(text, style, model, promptVersion, signal = null) {
    // Check cache first
    const cached = await this.cache.get(text, style, model, promptVersion);
    if (cached) {
      return { success: true, translation: cached, fromCache: true };
    }

    const systemInstruction = PROMPTS.getSystemInstruction(style);
    const userPrompt = PROMPTS.getSelectionTranslationPrompt(text, style);

    try {
      const rawResponse = await this.client.generateContent(systemInstruction, userPrompt, signal);
      const parsed = this._parseSelectionResponse(rawResponse);

      if (parsed) {
        // Cache the result
        await this.cache.set(text, parsed, style, model, promptVersion);
        return { success: true, translation: parsed };
      }

      return { success: false, error: 'invalid_response' };

    } catch (err) {
      return {
        success: false,
        error: err.code || 'unknown',
        errorMessage: err.message,
      };
    }
  }

  // ─── Private Methods ───────────────────────────────────────────────────────

  /**
   * Translate a single batch of items.
   * Returns a Map of id -> translatedText.
   */
  async _translateBatch(items, systemInstruction, style, model, promptVersion, signal) {
    // Strip context from items (don't send extra data to API)
    const apiItems = items.map(({ id, text, context }) => ({
      id,
      text,
      ...(context ? { context } : {}),
    }));

    const userPrompt = PROMPTS.getBatchTranslationPrompt(apiItems, style);
    const rawResponse = await this.client.generateContent(systemInstruction, userPrompt, signal);

    return this._parseBatchResponse(rawResponse, items);
  }

  /**
   * Parse and validate batch translation response.
   * Returns Map of id -> translatedText.
   */
  _parseBatchResponse(rawResponse, expectedItems) {
    const result = new Map();

    let parsed;
    try {
      // First try direct parse
      parsed = JSON.parse(rawResponse);
    } catch (e) {
      // Try to extract JSON from potential markdown wrapper
      const jsonMatch = rawResponse.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
      if (jsonMatch) {
        try {
          parsed = JSON.parse(jsonMatch[1]);
        } catch (e2) {
          console.error('[TranslationEngine] Failed to parse response:', rawResponse.substring(0, 200));
          return result;
        }
      } else {
        // Try to find JSON object in response
        const objMatch = rawResponse.match(/\{[\s\S]*\}/);
        if (objMatch) {
          try {
            parsed = JSON.parse(objMatch[0]);
          } catch (e3) {
            console.error('[TranslationEngine] Failed to extract JSON from response');
            return result;
          }
        } else {
          return result;
        }
      }
    }

    // Validate structure
    if (!parsed || !Array.isArray(parsed.translations)) {
      console.error('[TranslationEngine] Invalid response structure:', parsed);
      return result;
    }

    // Build expected ID set for validation
    const expectedIds = new Set(expectedItems.map(i => i.id));
    const seenIds = new Set();

    for (const item of parsed.translations) {
      if (!item.id || !item.translated_text) continue;
      if (!expectedIds.has(item.id)) {
        console.warn(`[TranslationEngine] Unexpected ID in response: ${item.id}`);
        continue;
      }
      if (seenIds.has(item.id)) {
        console.warn(`[TranslationEngine] Duplicate ID in response: ${item.id}`);
        continue;
      }

      seenIds.add(item.id);
      result.set(item.id, item.translated_text);
    }

    // Log missing IDs
    for (const id of expectedIds) {
      if (!seenIds.has(id)) {
        console.warn(`[TranslationEngine] Missing translation for ID: ${id}`);
      }
    }

    return result;
  }

  /**
   * Parse single-item selection response.
   */
  _parseSelectionResponse(rawResponse) {
    let parsed;
    try {
      parsed = JSON.parse(rawResponse);
    } catch (e) {
      const jsonMatch = rawResponse.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
      if (jsonMatch) {
        try { parsed = JSON.parse(jsonMatch[1]); } catch { return null; }
      } else {
        return null;
      }
    }

    return parsed?.translated_text || null;
  }

  /**
   * Group items into batches respecting char and node count limits.
   */
  _createBatches(items) {
    const batches = [];
    let currentBatch = [];
    let currentChars = 0;

    for (const item of items) {
      const itemChars = item.text.length;

      const wouldExceedChars = currentChars + itemChars > CONFIG.BATCH_MAX_CHARS;
      const wouldExceedNodes = currentBatch.length >= CONFIG.BATCH_MAX_NODES;

      if ((wouldExceedChars || wouldExceedNodes) && currentBatch.length > 0) {
        batches.push(currentBatch);
        currentBatch = [];
        currentChars = 0;
      }

      currentBatch.push(item);
      currentChars += itemChars;
    }

    if (currentBatch.length > 0) {
      batches.push(currentBatch);
    }

    return batches;
  }

  _delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TranslationEngine;
}
