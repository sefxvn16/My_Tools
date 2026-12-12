/**
 * background-sw.js - Service Worker Entry Point
 *
 * This is the service worker entry point declared in manifest.json.
 * It imports all required modules in the correct order.
 *
 * Using importScripts() because service workers in MV3 support this.
 * The "type": "module" in manifest allows ES module imports as well,
 * but importScripts is simpler and avoids CORS for local scripts.
 */

// Import all dependencies in order
importScripts(
  'config.js',
  'translation-prompts.js',
  'gemini-client.js',
  'cache.js',
  'background.js'
);
