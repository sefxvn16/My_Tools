# Personal EN→VI Translator — Chrome Extension

A lightweight, personal Chrome Extension for translating English web pages to Vietnamese using the **Gemini API Free Tier**. No subscriptions, no backends, no data collection.

---

## ⚠️ Privacy Notice

This extension sends selected web page content to **Google Gemini API** for translation.

- **Do NOT use with confidential, sensitive, or proprietary documents.**
- Data is sent only to Google Gemini (your own API key, your own Google Cloud Project).
- No data is collected by this extension or sent to any other service.
- No translation request is sent until you explicitly click "Translate".

---

## Features

- **Dịch vùng bôi đen** — chuột phải → "Dịch đoạn đã chọn (Anh ↔ Việt)", hoặc mở popup → nút Translate. Bản dịch đè lên đúng chỗ bản gốc, giữ nguyên dòng nào xuống dòng/dòng nào không (mỗi dòng gửi API là một mục riêng). Nút nổi **↺ Bản gốc** trả lại văn bản gốc.
- **Translate Full Page / Restore Original** — dịch cả trang theo cùng cơ chế dòng; Restore trả lại toàn bộ (kể cả các vùng chọn đã dịch).
- **Tự nhận chiều dịch** — văn bản có dấu tiếng Việt → dịch sang tiếng Anh; ngược lại → tiếng Việt.
- **Không phá layout** — chỉ thay nội dung text node, không bọc/cắt phần tử; phần đã dịch được tô nền vàng nhạt (CSS Highlight API).
- Giới hạn: khi đang hiển thị bản dịch, link/chữ đậm nằm giữa một dòng bị dồn vào một chỗ; bấm Bản gốc để trở lại đầy đủ.
- **3 Translation Styles**, **Local Cache**, **Free Tier Only** như trước.

---

## Installation

### 1. Get a Gemini API Key

1. Go to [Google AI Studio](https://aistudio.google.com/apikey)
2. Create a **new Google Cloud Project** dedicated to this extension
3. Generate an API key for that project
4. Keep the API key — you'll need it in step 3

> **Important:** Create a dedicated project to keep your quota for this extension separate from other projects.

### 2. Install the Extension

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable **Developer mode** (toggle in top-right corner)
3. Click **"Load unpacked"**
4. Select the `chrome-translator` folder (the folder containing `manifest.json`)
5. The extension icon (🌐) will appear in your toolbar

### 3. Configure API Key

1. Click the extension icon in the toolbar
2. Click the ⚙️ Settings icon (or right-click the icon → Options)
3. Paste your API key in the **API Key** field
4. Click **Save API Key**
5. Click **Test Connection** to verify it works

---

## Usage

### Translate a Page

1. Navigate to any English website
2. Click the 🌐 extension icon
3. (Optional) Select a translation style
4. Click **Translate Page**
5. Wait for progress to complete
6. Click **Restore Original** to go back

### Translate Selected Text

1. Select any English text on the page by highlighting it
2. Click the extension icon → click **"Translate [selected text]"**
   — OR —
   Right-click the selected text → **"Translate to Vietnamese"**
3. A popup shows the translation
4. Click **Copy Translation** to copy it

---

## Settings

| Setting | Description |
|---|---|
| API Key | Your Gemini API key (stored locally, never transmitted to other services) |
| Model | Gemini model to use for translation |
| Default Style | Translation style preference |
| Cache | View cache statistics and clear cached translations |

---

## Models & Free Tier Limits

| Model | Notes |
|---|---|
| gemini-3.5-flash-lite *(default)* | Khuyến nghị cho bản mới |
| gemini-3.1-flash-lite | Dự phòng |
| gemini-2.5-flash-lite | Chỉ dùng được nếu tài khoản đã từng dùng 2.5 |

Danh sách thật lấy từ API sau khi bấm **Test Connection**. Giới hạn free tier xem tại https://ai.google.dev/gemini-api/docs/rate-limits (thay đổi theo thời gian và theo project).

> The extension will show an error and stop when rate limits are reached. It will **never** automatically switch to paid models.

---

## Translation Styles

| Style | Best for |
|---|---|
| **Natural** | News, blogs, general reading |
| **Academic / Professional** | Technical docs, research papers, business content |
| **Literal** | Language learners who want to compare with original |

---

## Known Limitations

1. **Dynamic content**: Content loaded after page translation (e.g., infinite scroll, lazy-loaded sections) will not be automatically translated. Use "Translate Page" again if needed.

2. **Very complex SPAs**: Some Single Page Applications may re-render content after translation, reverting to English. "Restore Original" may not capture post-render additions.

3. **Code blocks**: Intentionally excluded from translation. `<code>`, `<pre>`, and `<script>` elements are never translated.

4. **Very long pages**: Pages with thousands of text segments will require many API calls and may hit the daily free-tier request limit.

5. **Mixed language pages**: Content with Vietnamese text is detected and skipped to avoid re-translating. The detection heuristic (5% Vietnamese character ratio) may occasionally skip bilingual content.

6. **Frames and iframes**: Content inside `<iframe>` elements is not translated.

7. **No auto-translate on page load**: The extension never sends data without your explicit action.

---

## Project Structure

```
chrome-translator/
├── manifest.json                 # Extension manifest (MV3)
├── icons/                        # Extension icons (16/32/48/128px)
├── popup/
│   ├── popup.html                # Main popup UI
│   ├── popup.css                 # Popup styles
│   └── popup.js                  # Popup controller
├── options/
│   ├── options.html              # Settings page
│   ├── options.css               # Settings styles
│   └── options.js                # Settings controller
├── scripts/
│   ├── config.js                 # Central configuration (models, limits, etc.)
│   ├── background-sw.js          # Service worker entry point
│   ├── background.js             # Service worker logic (API calls, cache)
│   ├── content.js                # Content script (DOM manipulation)
│   ├── dom-extractor.js          # DOM analysis and text node extraction
│   ├── gemini-client.js          # Gemini API client
│   ├── cache.js                  # Translation cache (chrome.storage.local)
│   └── translation-prompts.js   # Prompt templates
└── tests/
    ├── test-runner.html          # In-browser unit test runner
    └── unit-tests.js             # Automated unit tests
```

---

## Updating a Model

If a model becomes unavailable (HTTP 404 from API):

1. Open Settings → Model Selection
2. Select a different model from the list
3. Click **Save All Settings**
4. Click **Test Connection** to verify

The extension will **never automatically switch models** or call paid APIs.

---

## Security

- API key is stored in `chrome.storage.local` (local to your browser profile)
- API key is passed via HTTP header (`x-goog-api-key`) — not exposed in URLs
- API key is never sent to websites you visit — only to `generativelanguage.googleapis.com`
- No external analytics or tracking code
- No remote code loading (all scripts bundled in extension)

---

## Troubleshooting

| Problem | Solution |
|---|---|
| "API Key Required" warning | Open Settings → save your Gemini API key |
| "Invalid API key" error | Verify key at [Google AI Studio](https://aistudio.google.com/apikey) |
| "Model not found" error | Go to Settings → select a different model |
| "Rate limited" error | Wait a minute (RPM limit) or until midnight PT (RPD limit) |
| Translation doesn't appear | Check if content is inside `<code>`, `<iframe>`, or similar excluded elements |
| Extension icon not showing | Right-click Chrome toolbar → Extensions → pin EN→VI Translator |

---

## Development

### Running Tests

1. Load the extension in Chrome (Developer Mode)
2. Open `tests/test-runner.html` via a local server or directly
3. Click "Run All Tests"

Or open Chrome DevTools → Console and run:
```javascript
runAllTests().then(console.log);
```

### Updating Translation Prompts

If you modify `translation-prompts.js`, increment `PROMPT_VERSION` in `config.js` to invalidate the cache:

```javascript
// config.js
PROMPT_VERSION: 'v2', // was 'v1'
```

---

## License

Personal use only. Not for commercial distribution.
