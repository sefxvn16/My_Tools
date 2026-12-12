/**
 * gemini-client.js - Gemini API client
 *
 * Handles all communication with the Gemini API.
 * - Uses REST API directly (no SDK needed in extension context)
 * - Supports retry with exponential backoff
 * - Handles rate limiting (HTTP 429)
 * - Never falls back to paid models
 */

class GeminiClient {
  /**
   * @param {string} apiKey
   * @param {string} model - exact model ID, e.g. 'gemini-2.0-flash-lite'
   */
  constructor(apiKey, model) {
    this.apiKey = apiKey;
    this.model = model;
    this._abortController = null;
  }

  /**
   * Build the generateContent endpoint URL.
   * API key is passed via HTTP header (more secure than query param).
   */
  _getEndpointUrl() {
    const cleanModel = (this.model || CONFIG.DEFAULT_MODEL).replace(/^models\//, '');
    return `${CONFIG.GEMINI_API_BASE}/${cleanModel}:generateContent`;
  }

  /**
   * Build the response schema for batch translation (enforces JSON structure).
   * Using responseSchema guarantees valid, correctly-shaped JSON every time.
   */
  _getBatchResponseSchema() {
    return {
      type: 'OBJECT',
      properties: {
        translations: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              id: { type: 'STRING' },
              translated_text: { type: 'STRING' },
            },
            required: ['id', 'translated_text'],
          },
        },
      },
      required: ['translations'],
    };
  }

  /**
   * Send a generateContent request.
   *
   * @param {string} systemInstruction
   * @param {string} userPrompt
   * @param {AbortSignal} [signal]
   * @param {object|null} [responseSchema] - JSON schema to enforce response structure
   * @returns {Promise<string>} - raw text response from model
   */
  async generateContent(systemInstruction, userPrompt, signal = null, responseSchema = null) {
    const url = this._getEndpointUrl();

    // Sampling parameters are left at model defaults: Google advises keeping
    // Gemini 3+ at the default temperature (lower values can cause looping).
    const generationConfig = {
      responseMimeType: 'application/json',
    };

    // Add schema if provided - this enforces the JSON structure strictly
    if (responseSchema) {
      generationConfig.responseSchema = responseSchema;
    }

    const body = {
      system_instruction: {
        parts: [{ text: systemInstruction }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userPrompt }],
        },
      ],
      generationConfig,
    };

    let attempt = 0;
    let lastError = null;

    while (attempt < CONFIG.MAX_RETRIES) {
      try {
        const controller = new AbortController();
        // Combine external signal with timeout
        const timeoutId = setTimeout(() => controller.abort(), CONFIG.REQUEST_TIMEOUT_MS);

        if (signal) {
          signal.addEventListener('abort', () => controller.abort());
        }

        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            // Use header for API key (more secure than query param - not logged in URLs)
            'x-goog-api-key': this.apiKey,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        if (response.ok) {
          const data = await response.json();
          return this._extractText(data);
        }

        // Handle specific HTTP errors
        const errorData = await response.json().catch(() => ({}));
        const errorMessage = errorData?.error?.message || `HTTP ${response.status}`;

        if (response.status === 429) {
          // Rate limited - wait and retry
          const retryAfter = this._getRetryAfter(response, attempt);
          console.warn(`[GeminiClient] Rate limited. Waiting ${retryAfter}ms before retry ${attempt + 1}`);
          await this._delay(retryAfter, signal);
          attempt++;
          lastError = new GeminiError('RATE_LIMITED', `Rate limit exceeded. ${errorMessage}`, 429);
          continue;
        }

        if (response.status === 400) {
          // Bad request - likely invalid model or prompt issue, don't retry
          throw new GeminiError('BAD_REQUEST', errorMessage, 400);
        }

        if (response.status === 401 || response.status === 403) {
          // Auth error - don't retry
          throw new GeminiError('AUTH_ERROR', `Invalid API key or unauthorized: ${errorMessage}`, response.status);
        }

        if (response.status === 404) {
          // Model not found
          throw new GeminiError('MODEL_NOT_FOUND', `Model '${this.model}' not found or not available: ${errorMessage}`, 404);
        }

        if (response.status >= 500) {
          // Server error - retry
          const delay = this._getBackoffDelay(attempt);
          console.warn(`[GeminiClient] Server error ${response.status}. Retrying in ${delay}ms`);
          await this._delay(delay, signal);
          attempt++;
          lastError = new GeminiError('SERVER_ERROR', errorMessage, response.status);
          continue;
        }

        throw new GeminiError('API_ERROR', errorMessage, response.status);

      } catch (err) {
        if (err instanceof GeminiError) throw err;

        if (err.name === 'AbortError') {
          throw new GeminiError('CANCELLED', 'Request was cancelled', 0);
        }

        if (err.name === 'TypeError' || err.message.includes('fetch')) {
          // Network error
          const delay = this._getBackoffDelay(attempt);
          console.warn(`[GeminiClient] Network error. Retrying in ${delay}ms:`, err.message);
          await this._delay(delay, signal);
          attempt++;
          lastError = new GeminiError('NETWORK_ERROR', `Network error: ${err.message}`, 0);
          continue;
        }

        throw err;
      }
    }

    throw lastError || new GeminiError('MAX_RETRIES', 'Max retries exceeded', 0);
  }

  /**
   * Extract text from Gemini API response.
   */
  _extractText(data) {
    try {
      const candidate = data?.candidates?.[0];
      if (!candidate) {
        throw new GeminiError('EMPTY_RESPONSE', 'No candidates in response', 0);
      }

      // Check finish reason
      const finishReason = candidate.finishReason;
      if (finishReason === 'SAFETY') {
        throw new GeminiError('SAFETY_BLOCK', 'Response blocked by safety filter', 0);
      }
      if (finishReason === 'MAX_TOKENS') {
        console.warn('[GeminiClient] Response truncated due to max tokens');
        // Still try to use partial response
      }

      const text = candidate?.content?.parts?.[0]?.text;
      if (!text) {
        throw new GeminiError('EMPTY_RESPONSE', 'Empty text in response', 0);
      }

      return text;
    } catch (err) {
      if (err instanceof GeminiError) throw err;
      throw new GeminiError('PARSE_ERROR', `Failed to parse API response: ${err.message}`, 0);
    }
  }

  /**
   * Convenience wrapper: translate a batch with schema enforcement.
   * @param {string} systemInstruction
   * @param {string} userPrompt
   * @param {AbortSignal} [signal]
   */
  async translateBatch(systemInstruction, userPrompt, signal = null) {
    return this.generateContent(systemInstruction, userPrompt, signal, this._getBatchResponseSchema());
  }

  /**
   * Fetch all models available to this API key that support generateContent.
   * Useful to auto-detect valid models without guesswork.
   * @returns {Promise<Array<{id: string, name: string, displayName: string, isFlash: boolean}>>}
   */
  async listAvailableModels() {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models';
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': this.apiKey,
      },
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const msg = errData?.error?.message || `HTTP ${response.status}`;
      if (response.status === 400 || response.status === 403 || response.status === 401) {
        throw new GeminiError('AUTH_ERROR', `Invalid API Key: ${msg}`, response.status);
      }
      throw new GeminiError('API_ERROR', msg, response.status);
    }

    const data = await response.json();
    const models = data.models || [];

    // Filter for models supporting generateContent, prioritizing Flash models
    return models
      .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map(m => {
        const id = m.name.replace(/^models\//, '');
        return {
          id,
          name: m.name,
          displayName: m.displayName || id,
          description: m.description || '',
          isFlash: id.toLowerCase().includes('flash'),
        };
      })
      .sort((a, b) => (b.isFlash ? 1 : 0) - (a.isFlash ? 1 : 0));
  }

  /**
   * Test API key and model validity.
   * If the chosen model is 404, automatically tries other available Flash models.
   * @returns {Promise<{success: boolean, model: string, error?: string, autoSwitched?: boolean, availableModels?: Array}>}
   */
  async testConnection() {
    // 1. First try the configured model
    try {
      const result = await this.generateContent(
        'You are a translation assistant.',
        'Return the JSON object: {"status": "ok", "model": "' + this.model + '"}'
      );

      const parsed = JSON.parse(result);
      const availableModels = await this.listAvailableModels().catch(() => null);
      return {
        success: true,
        model: this.model,
        response: parsed,
        availableModels,
      };
    } catch (err) {
      // 2. If MODEL_NOT_FOUND (404), fetch live available models and auto-fallback
      if (err.code === 'MODEL_NOT_FOUND') {
        try {
          const available = await this.listAvailableModels();
          if (available.length > 0) {
            // Priority list of reliable fallback models (from newest to fallback)
            const priorityIds = CONFIG.AVAILABLE_MODELS.map(m => m.id);
            let candidate = null;

            for (const pid of priorityIds) {
              candidate = available.find(m => m.id === pid);
              if (candidate) break;
            }

            if (!candidate) {
              candidate = available.find(m => m.isFlash) || available[0];
            }

            if (candidate && candidate.id !== this.model) {
              this.model = candidate.id;
              // Test the new candidate
              await this.generateContent(
                'You are a translation assistant.',
                'Return the JSON object: {"status": "ok", "model": "' + this.model + '"}'
              );

              return {
                success: true,
                model: this.model,
                autoSwitched: true,
                availableModels: available,
              };
            }
          }
        } catch (fallbackErr) {
          // If fallback discovery also fails, return original error
        }
      }

      return {
        success: false,
        model: this.model,
        error: err.message,
        errorCode: err.code,
      };
    }
  }

  /**
   * Calculate exponential backoff delay.
   */
  _getBackoffDelay(attempt) {
    const delay = CONFIG.RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
    return Math.min(delay, CONFIG.RETRY_MAX_DELAY_MS);
  }

  /**
   * Get retry delay from response headers or fallback to backoff.
   */
  _getRetryAfter(response, attempt) {
    const retryAfterHeader = response.headers.get('Retry-After');
    if (retryAfterHeader) {
      const seconds = parseInt(retryAfterHeader, 10);
      if (!isNaN(seconds)) return seconds * 1000;
    }
    return this._getBackoffDelay(attempt);
  }

  /**
   * Delay with cancellation support.
   */
  async _delay(ms, signal) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new GeminiError('CANCELLED', 'Request was cancelled', 0));
        });
      }
    });
  }
}

/**
 * Custom error class for Gemini API errors.
 */
class GeminiError extends Error {
  constructor(code, message, httpStatus) {
    super(message);
    this.name = 'GeminiError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { GeminiClient, GeminiError };
}
