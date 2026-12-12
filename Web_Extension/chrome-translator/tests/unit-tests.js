/**
 * tests/unit-tests.js - Automated unit tests for translation engine components
 *
 * These tests run in a browser environment (content script context or test page).
 * They test the core logic without making real API calls.
 *
 * Run via: open tests/test-runner.html in Chrome after loading the extension.
 */

const TestRunner = {
  results: [],
  passed: 0,
  failed: 0,

  async run(name, testFn) {
    try {
      await testFn();
      this.results.push({ name, status: 'PASS' });
      this.passed++;
      console.log(`✅ PASS: ${name}`);
    } catch (err) {
      this.results.push({ name, status: 'FAIL', error: err.message });
      this.failed++;
      console.error(`❌ FAIL: ${name} — ${err.message}`);
    }
  },

  assert(condition, message) {
    if (!condition) throw new Error(message || 'Assertion failed');
  },

  assertEqual(a, b, message) {
    if (a !== b) throw new Error(message || `Expected ${JSON.stringify(a)} === ${JSON.stringify(b)}`);
  },

  assertDeepEqual(a, b, message) {
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      throw new Error(message || `Expected ${JSON.stringify(a)} === ${JSON.stringify(b)}`);
    }
  },

  summary() {
    console.log(`\n📊 Results: ${this.passed} passed, ${this.failed} failed out of ${this.results.length} tests`);
    return { passed: this.passed, failed: this.failed, results: this.results };
  },
};

// ─── Tests: Config ────────────────────────────────────────────────────────

async function runConfigTests() {
  await TestRunner.run('CONFIG has DEFAULT_MODEL', () => {
    TestRunner.assert(CONFIG.DEFAULT_MODEL, 'DEFAULT_MODEL should be set');
    TestRunner.assert(CONFIG.DEFAULT_MODEL.includes('gemini'), 'Default model should be a Gemini model');
  });

  await TestRunner.run('CONFIG AVAILABLE_MODELS contains default', () => {
    const found = CONFIG.AVAILABLE_MODELS.find(m => m.id === CONFIG.DEFAULT_MODEL);
    TestRunner.assert(found, 'Default model should be in AVAILABLE_MODELS');
  });

  await TestRunner.run('CONFIG EXCLUDED_TAGS contains expected tags', () => {
    const requiredTags = ['SCRIPT', 'STYLE', 'CODE', 'PRE', 'TEXTAREA', 'INPUT'];
    for (const tag of requiredTags) {
      TestRunner.assert(CONFIG.EXCLUDED_TAGS.has(tag), `EXCLUDED_TAGS should contain ${tag}`);
    }
  });

  await TestRunner.run('CONFIG BATCH_MAX_CHARS is reasonable', () => {
    TestRunner.assert(CONFIG.BATCH_MAX_CHARS >= 1000, 'Batch should allow at least 1000 chars');
    TestRunner.assert(CONFIG.BATCH_MAX_CHARS <= 20000, 'Batch should not exceed 20000 chars');
  });
}

// ─── Tests: Translation Prompts ────────────────────────────────────────────

async function runPromptTests() {
  await TestRunner.run('PROMPTS.getSystemInstruction returns string', () => {
    const instruction = PROMPTS.getSystemInstruction('natural');
    TestRunner.assert(typeof instruction === 'string', 'Should return a string');
    TestRunner.assert(instruction.length > 100, 'Should be a meaningful prompt');
  });

  await TestRunner.run('PROMPTS.getSystemInstruction handles all styles', () => {
    for (const style of ['natural', 'academic', 'literal']) {
      const instruction = PROMPTS.getSystemInstruction(style);
      TestRunner.assert(instruction.length > 50, `Style "${style}" should produce a prompt`);
    }
  });

  await TestRunner.run('PROMPTS.getBatchTranslationPrompt formats correctly', () => {
    const items = [
      { id: 'node_1', text: 'Hello world', context: '' },
      { id: 'node_2', text: 'This is a test', context: 'Article title' },
    ];
    const prompt = PROMPTS.getBatchTranslationPrompt(items, 'natural');
    TestRunner.assert(prompt.includes('node_1'), 'Prompt should contain item IDs');
    TestRunner.assert(prompt.includes('Hello world'), 'Prompt should contain source text');
    TestRunner.assert(prompt.includes('"translations"'), 'Prompt should specify output structure');
  });

  await TestRunner.run('PROMPTS.getBatchTranslationPrompt follows direction', () => {
    const prompt = PROMPTS.getBatchTranslationPrompt([{ id: 'node_1', text: 'Xin chào thế giới' }], 'natural', 'en');
    TestRunner.assert(prompt.includes('Xin chào thế giới'), 'Should include the text');
    TestRunner.assert(prompt.includes('into English'), 'vi->en prompt should target English');
    TestRunner.assert(prompt.includes('translated_text'), 'Should specify output field');
  });

  await TestRunner.run('PROMPTS contains security instruction', () => {
    const instruction = PROMPTS.getSystemInstruction('natural');
    TestRunner.assert(
      instruction.toLowerCase().includes('untrusted') || instruction.toLowerCase().includes('instructions'),
      'System prompt should mention prompt injection protection'
    );
  });
}

// ─── Tests: DOM Extractor ─────────────────────────────────────────────────

async function runDOMExtractorTests() {
  // Create a test DOM
  function createTestDOM() {
    const div = document.createElement('div');
    div.innerHTML = `
      <h1>Article Title</h1>
      <p>This is a paragraph with English text that should be translated.</p>
      <script>var x = "This should NOT be translated";</script>
      <code>console.log("This should NOT be translated");</code>
      <pre>function test() { return "no translate"; }</pre>
      <p>Another paragraph with more English content here.</p>
      <input type="text" value="Do not translate this input">
      <p data-test="table">Table-like content: <strong>Bold text</strong> and <em>italic text</em>.</p>
      <p>Short</p>
      <p>Hi</p>
    `;
    return div;
  }

  await TestRunner.run('DOMExtractor extracts text nodes from content', () => {
    const extractor = new DOMExtractor();
    const testRoot = createTestDOM();
    document.body.appendChild(testRoot);

    const items = extractor.extractTextNodes(testRoot);
    document.body.removeChild(testRoot);

    TestRunner.assert(items.length > 0, 'Should find text nodes');
  });

  await TestRunner.run('DOMExtractor excludes SCRIPT content', () => {
    const extractor = new DOMExtractor();
    const testRoot = createTestDOM();
    document.body.appendChild(testRoot);

    const items = extractor.extractTextNodes(testRoot);
    document.body.removeChild(testRoot);

    const hasScript = items.some(i => i.text.includes('This should NOT be translated'));
    TestRunner.assert(!hasScript, 'Should not include script content');
  });

  await TestRunner.run('DOMExtractor excludes CODE content', () => {
    const extractor = new DOMExtractor();
    const testRoot = createTestDOM();
    document.body.appendChild(testRoot);

    const items = extractor.extractTextNodes(testRoot);
    document.body.removeChild(testRoot);

    const hasCode = items.some(i => i.text.includes('console.log'));
    TestRunner.assert(!hasCode, 'Should not include code content');
  });

  await TestRunner.run('DOMExtractor skips very short text', () => {
    const extractor = new DOMExtractor();
    const testRoot = createTestDOM();
    document.body.appendChild(testRoot);

    const items = extractor.extractTextNodes(testRoot);
    document.body.removeChild(testRoot);

    // "Hi" is 2 chars, below MIN_TEXT_LENGTH of 3
    const hasHi = items.some(i => i.text.trim() === 'Hi');
    TestRunner.assert(!hasHi, 'Should skip "Hi" (too short)');
  });

  await TestRunner.run('DOMExtractor assigns unique IDs', () => {
    const extractor = new DOMExtractor();
    const testRoot = createTestDOM();
    document.body.appendChild(testRoot);

    const items = extractor.extractTextNodes(testRoot);
    document.body.removeChild(testRoot);

    const ids = items.map(i => i.id);
    const uniqueIds = new Set(ids);
    TestRunner.assertEqual(ids.length, uniqueIds.size, 'All IDs should be unique');
  });

  await TestRunner.run('DOMExtractor can apply and restore translations', () => {
    const extractor = new DOMExtractor();
    const testRoot = document.createElement('div');
    testRoot.innerHTML = '<p>Hello world</p><p>Good morning</p>';
    document.body.appendChild(testRoot);

    const items = extractor.extractTextNodes(testRoot);
    TestRunner.assert(items.length >= 2, 'Should find at least 2 text nodes');

    // Build translation map
    const translationMap = new Map();
    items.forEach(item => {
      translationMap.set(item.id, `[Translated: ${item.text}]`);
    });

    extractor.applyTranslations(translationMap);

    // Verify translations applied
    const content = testRoot.textContent;
    TestRunner.assert(content.includes('[Translated:'), 'Translations should be applied');

    // Restore
    const restored = extractor.restoreOriginal();
    TestRunner.assert(restored > 0, 'Should restore at least 1 node');

    const restoredContent = testRoot.textContent;
    TestRunner.assert(restoredContent.includes('Hello world'), 'Original text should be restored');
    TestRunner.assert(!restoredContent.includes('[Translated:'), 'Translated text should be removed');

    document.body.removeChild(testRoot);
  });

  await TestRunner.run('DOMExtractor preserves surrounding whitespace on restore', () => {
    const extractor = new DOMExtractor();
    const testRoot = document.createElement('p');
    testRoot.textContent = '  Hello world  '; // with surrounding spaces
    document.body.appendChild(testRoot);

    const items = extractor.extractTextNodes(testRoot);
    if (items.length > 0) {
      const map = new Map([[items[0].id, 'Xin chào']]);
      extractor.applyTranslations(map);
      extractor.restoreOriginal();

      // Content should be restored with original whitespace
      TestRunner.assertEqual(testRoot.textContent, '  Hello world  ', 'Should restore with original whitespace');
    }

    document.body.removeChild(testRoot);
  });

  await TestRunner.run('DOMExtractor getStats tracks state correctly', () => {
    const extractor = new DOMExtractor();
    const testRoot = document.createElement('div');
    testRoot.innerHTML = '<p>Hello</p><p>World this is longer</p>';
    document.body.appendChild(testRoot);

    const items = extractor.extractTextNodes(testRoot);
    const stats = extractor.getStats();

    TestRunner.assert(stats.total === items.length, 'Stats should track total correctly');
    TestRunner.assert(stats.pending === items.length, 'All items should be pending initially');
    TestRunner.assertEqual(stats.isTranslated, false, 'Should not be translated initially');

    document.body.removeChild(testRoot);
  });
}

// ─── Tests: Translation Engine Batching ───────────────────────────────────

async function runBatchingTests() {
  await TestRunner.run('createBatches respects BATCH_MAX_NODES limit', () => {
    // Generate items exceeding batch node limit
    const items = Array.from({ length: 120 }, (_, i) => ({
      id: `node_${i}`,
      text: 'Short text',
      context: '',
    }));

    const batches = createTestBatches(items, CONFIG.BATCH_MAX_NODES, CONFIG.BATCH_MAX_CHARS);

    for (const batch of batches) {
      TestRunner.assert(
        batch.length <= CONFIG.BATCH_MAX_NODES,
        `Batch should not exceed ${CONFIG.BATCH_MAX_NODES} nodes`
      );
    }

    // Verify all items accounted for
    const total = batches.reduce((sum, b) => sum + b.length, 0);
    TestRunner.assertEqual(total, items.length, 'All items should be in batches');
  });

  await TestRunner.run('createBatches respects BATCH_MAX_CHARS limit', () => {
    // Generate items that would overflow char limit
    const longText = 'A'.repeat(500);
    const items = Array.from({ length: 20 }, (_, i) => ({
      id: `node_${i}`,
      text: longText,
      context: '',
    }));

    const batches = createTestBatches(items, CONFIG.BATCH_MAX_NODES, CONFIG.BATCH_MAX_CHARS);

    for (const batch of batches) {
      const totalChars = batch.reduce((sum, item) => sum + item.text.length, 0);
      TestRunner.assert(
        totalChars <= CONFIG.BATCH_MAX_CHARS || batch.length === 1,
        'Batch should not exceed char limit (single oversized items are allowed)'
      );
    }
  });

  function createTestBatches(items, maxNodes, maxChars) {
    const batches = [];
    let currentBatch = [];
    let currentChars = 0;

    for (const item of items) {
      const itemChars = item.text.length;
      const wouldExceedChars = currentChars + itemChars > maxChars;
      const wouldExceedNodes = currentBatch.length >= maxNodes;

      if ((wouldExceedChars || wouldExceedNodes) && currentBatch.length > 0) {
        batches.push(currentBatch);
        currentBatch = [];
        currentChars = 0;
      }

      currentBatch.push(item);
      currentChars += itemChars;
    }

    if (currentBatch.length > 0) batches.push(currentBatch);
    return batches;
  }
}

// ─── Tests: Response Parsing ──────────────────────────────────────────────

async function runResponseParsingTests() {
  function parseResponse(rawResponse, expectedItems) {
    const result = new Map();
    let parsed;

    try {
      parsed = JSON.parse(rawResponse);
    } catch (e) {
      const jsonMatch = rawResponse.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
      if (jsonMatch) {
        try { parsed = JSON.parse(jsonMatch[1]); } catch { return result; }
      } else {
        const objMatch = rawResponse.match(/\{[\s\S]*\}/);
        if (objMatch) {
          try { parsed = JSON.parse(objMatch[0]); } catch { return result; }
        } else { return result; }
      }
    }

    if (!parsed?.translations) return result;

    for (const item of parsed.translations) {
      if (item.id && item.translated_text) {
        result.set(item.id, item.translated_text);
      }
    }
    return result;
  }

  await TestRunner.run('Parse valid JSON response', () => {
    const response = JSON.stringify({
      translations: [
        { id: 'node_1', translated_text: 'Xin chào thế giới' },
        { id: 'node_2', translated_text: 'Đây là bài kiểm tra' },
      ],
    });

    const items = [{ id: 'node_1', text: 'a' }, { id: 'node_2', text: 'b' }];
    const result = parseResponse(response, items);

    TestRunner.assertEqual(result.size, 2, 'Should parse 2 translations');
    TestRunner.assertEqual(result.get('node_1'), 'Xin chào thế giới', 'Should parse translation 1');
  });

  await TestRunner.run('Handle markdown-wrapped JSON', () => {
    const response = '```json\n{"translations":[{"id":"n1","translated_text":"Bản dịch"}]}\n```';
    const result = parseResponse(response, [{ id: 'n1', text: 'a' }]);
    TestRunner.assertEqual(result.get('n1'), 'Bản dịch', 'Should extract from markdown wrapper');
  });

  await TestRunner.run('Return empty map for invalid JSON', () => {
    const result = parseResponse('This is not JSON at all', []);
    TestRunner.assertEqual(result.size, 0, 'Should return empty map for invalid JSON');
  });

  await TestRunner.run('Handle missing translations gracefully', () => {
    const response = JSON.stringify({
      translations: [
        { id: 'node_1', translated_text: 'Bản dịch 1' },
        // node_2 is missing
      ],
    });

    const items = [{ id: 'node_1', text: 'a' }, { id: 'node_2', text: 'b' }];
    const result = parseResponse(response, items);

    TestRunner.assertEqual(result.size, 1, 'Should parse what is available');
    TestRunner.assert(result.has('node_1'), 'Should have node_1');
    TestRunner.assert(!result.has('node_2'), 'Should not have node_2 (missing)');
  });
}

// ─── Tests: Cache Key Generation ──────────────────────────────────────────

async function runCacheTests() {
  await TestRunner.run('Cache generates different keys for different text', async () => {
    const cache = new TranslationCache();
    const key1 = await cache.generateKey('Hello', 'natural', 'gemini-2.0-flash-lite', 'v1');
    const key2 = await cache.generateKey('World', 'natural', 'gemini-2.0-flash-lite', 'v1');
    TestRunner.assert(key1 !== key2, 'Different text should produce different keys');
  });

  await TestRunner.run('Cache generates different keys for different styles', async () => {
    const cache = new TranslationCache();
    const key1 = await cache.generateKey('Hello', 'natural', 'gemini-2.0-flash-lite', 'v1');
    const key2 = await cache.generateKey('Hello', 'academic', 'gemini-2.0-flash-lite', 'v1');
    TestRunner.assert(key1 !== key2, 'Different styles should produce different keys');
  });

  await TestRunner.run('Cache generates different keys for different prompt versions', async () => {
    const cache = new TranslationCache();
    const key1 = await cache.generateKey('Hello', 'natural', 'gemini-2.0-flash-lite', 'v1');
    const key2 = await cache.generateKey('Hello', 'natural', 'gemini-2.0-flash-lite', 'v2');
    TestRunner.assert(key1 !== key2, 'Different prompt versions should produce different keys');
  });

  await TestRunner.run('Cache key is deterministic', async () => {
    const cache = new TranslationCache();
    const key1 = await cache.generateKey('Hello world', 'natural', 'gemini-2.0-flash-lite', 'v1');
    const key2 = await cache.generateKey('Hello world', 'natural', 'gemini-2.0-flash-lite', 'v1');
    TestRunner.assertEqual(key1, key2, 'Same inputs should produce same key');
  });
}

// ─── Main Test Runner ──────────────────────────────────────────────────────

async function runAllTests() {
  console.group('🧪 Running unit tests...');

  await runConfigTests();
  await runPromptTests();
  await runDOMExtractorTests();
  await runBatchingTests();
  await runResponseParsingTests();
  await runCacheTests();

  const summary = TestRunner.summary();
  console.groupEnd();

  return summary;
}

// Auto-run if in test context
if (typeof window !== 'undefined') {
  window.runAllTests = runAllTests;
  window.TestRunner = TestRunner;
}
