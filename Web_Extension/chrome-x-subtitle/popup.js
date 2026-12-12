const $ = (id) => document.getElementById(id);
const bg = (type, extra = {}) => chrome.runtime.sendMessage({ target: 'background', type, ...extra });
const TR_OPTS = { sourceLanguage: 'en', targetLanguage: 'vi' };
let tab = null;
let running = false;

async function refreshStatus() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const res = await bg('status');
  const s = res && res.session;
  running = !!(s && tab && s.tabId === tab.id);
  if (running) {
    $('status').textContent = s.paused
      ? 'Đã tạm dừng: hết phần Whisper miễn phí hôm nay.'
      : `Đang bật. Nhận dạng: ${s.stt || '?'}. Dịch: ${s.translator || '?'}.`;
    $('toggle').textContent = 'Tắt phụ đề';
  } else {
    $('status').textContent = s ? 'Đang bật ở một tab khác.' : 'Chưa bật. Mở video trên X rồi bấm nút dưới.';
    $('toggle').textContent = 'Bật phụ đề cho tab này';
  }
}

async function refreshUsage() {
  const r = await bg('whisper-today');
  if (r && r.ok) $('usage').textContent = `Whisper dự phòng hôm nay: ${Math.round(r.min)}/${r.limit} phút miễn phí.`;
}

async function refreshTranslator() {
  if (!('Translator' in self)) {
    $('trStatus').textContent = 'Chrome này chưa có bộ dịch trên máy (cần Chrome 138+ trên máy tính đủ cấu hình). Có thể nhập khoá Gemini để dự phòng.';
    return 'unavailable';
  }
  const av = await Translator.availability(TR_OPTS).catch(() => 'unavailable');
  const text = {
    available: 'Đã sẵn sàng, dịch ngay trên máy.',
    downloadable: 'Chưa tải. Bấm nút bên dưới (tải một lần).',
    downloading: 'Đang tải bộ dịch...',
    unavailable: 'Máy không chạy được bộ dịch của Chrome. Có thể nhập khoá Gemini để dự phòng.',
  };
  $('trStatus').textContent = text[av] || av;
  $('download').hidden = !(av === 'downloadable' || av === 'downloading');
  return av;
}

// Tải model cần thao tác bấm của người dùng, nên làm ở popup.
async function downloadTranslator() {
  $('download').disabled = true;
  try {
    await Translator.create({
      ...TR_OPTS,
      monitor(m) {
        m.addEventListener('downloadprogress', (e) => {
          $('trStatus').textContent = `Đang tải bộ dịch... ${Math.round(e.loaded * 100)}%`;
        });
      },
    });
  } catch (e) {
    $('trStatus').textContent = 'Tải bộ dịch lỗi: ' + e.message;
  }
  $('download').disabled = false;
  await refreshTranslator();
}

$('download').onclick = downloadTranslator;

$('toggle').onclick = async () => {
  $('toggle').disabled = true;
  try {
    if (running) {
      await bg('stop');
    } else {
      const av = await refreshTranslator();
      if (av === 'downloadable') await downloadTranslator();
      $('status').textContent = 'Đang bật...';
      const res = await bg('start', { tabId: tab.id });
      if (!res || !res.ok) throw new Error((res && res.error) || 'Không bật được');
    }
  } catch (e) {
    $('status').textContent = 'Lỗi: ' + e.message;
    $('toggle').disabled = false;
    return;
  }
  $('toggle').disabled = false;
  await refreshStatus();
};

chrome.storage.local.get(XSUB.DEFAULTS, (s) => {
  $('fontSize').value = String(s.fontSize);
  $('stt').value = s.stt === 'whisper' ? 'whisper' : 'auto';
  $('geminiKey').value = s.geminiKey;
});
$('fontSize').onchange = () => chrome.storage.local.set({ fontSize: Number($('fontSize').value) });
$('stt').onchange = () => chrome.storage.local.set({ stt: $('stt').value });
$('saveKey').onclick = async () => {
  await chrome.storage.local.set({ geminiKey: $('geminiKey').value.trim() });
  $('saveKey').textContent = 'Đã lưu (áp dụng khi bật lại)';
};

refreshStatus();
refreshUsage();
refreshTranslator();
