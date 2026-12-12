/**
 * config.js - Central configuration for the Chrome Translator Extension
 *
 * All model names, API endpoints, and configurable constants are managed here.
 * Do NOT hardcode model names or API endpoints in other files.
 */

var CONFIG = {
  // ─── Extension Info ───────────────────────────────────────────────────────
  VERSION: '1.0.0',
  NAME: 'Personal EN→VI Translator',

  // ─── Gemini API ───────────────────────────────────────────────────────────
  // Endpoint format: https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
  GEMINI_API_BASE: 'https://generativelanguage.googleapis.com/v1beta/models',
  GEMINI_API_VERSION: 'v1beta',

  // Default model. Model IDs checked against ai.google.dev (2026-11):
  // gemini-2.0-* and 1.5-* are shut down; 2.5 models are restricted to past users.
  // Options page replaces this list with the live list from the API after "Test Connection".
  DEFAULT_MODEL: 'gemini-3.5-flash-lite',

  AVAILABLE_MODELS: [
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (recommended)' },
    { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite' },
    { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (legacy)' },
  ],

  // ─── Translation Settings ────────────────────────────────────────────────
  DEFAULT_STYLE: 'natural', // 'natural' | 'academic' | 'literal'

  TRANSLATION_STYLES: {
    natural: 'Natural Vietnamese',
    academic: 'Academic / Professional',
    literal: 'Literal (Study Mode)',
  },

  // ─── Batching ─────────────────────────────────────────────────────────────
  // Max characters per batch sent to Gemini (conservative for free tier token limits)
  BATCH_MAX_CHARS: 4000,
  // Max number of text nodes per batch
  BATCH_MAX_NODES: 50,
  // Concurrent batch requests (1 = sequential, keeps rate limit safe)
  BATCH_CONCURRENCY: 1,

  // ─── Retry & Rate Limiting ────────────────────────────────────────────────
  MAX_RETRIES: 3,
  RETRY_BASE_DELAY_MS: 2000, // exponential backoff starting point
  RETRY_MAX_DELAY_MS: 30000,
  REQUEST_TIMEOUT_MS: 60000,

  // ─── Cache ────────────────────────────────────────────────────────────────
  CACHE_VERSION: 4, // increment to invalidate old caches when prompt changes
  // Prompt version - bump this when translation prompt changes to invalidate cache
  PROMPT_VERSION: 'v5',

  // ─── DOM Extraction ───────────────────────────────────────────────────────
  // Elements whose text content should NEVER be translated
  EXCLUDED_TAGS: new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'KBD', 'SAMP', 'VAR',
    'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'OPTGROUP',
    'SVG', 'MATH', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED',
    'HEAD', 'META', 'LINK', 'BASE', 'TITLE',
    'TEMPLATE',
  ]),

  // CSS classes / IDs patterns to skip (advertisement, cookie banners, etc.)
  EXCLUDED_PATTERNS: [
    /\bad\b/i, /\badvert/i, /\bcookie/i, /\bbanner/i,
    /\bwidget/i, /\bsocial/i, /\bshare/i, /\btracking/i,
  ],

  // Minimum text length to bother translating (skip very short noise like "•", "|")
  MIN_TEXT_LENGTH: 3,

  // ─── UI ───────────────────────────────────────────────────────────────────
  POPUP_WIDTH: 340,
};

// Export for use in other scripts (content scripts use global scope)
if (typeof module !== 'undefined' && module.exports) {
  module.exports = CONFIG;
}
