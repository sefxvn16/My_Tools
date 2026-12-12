// Điều phối: chụp âm thanh tab, mở offscreen document, chuyển phụ đề tới tab.
importScripts('config.js');

const OFFSCREEN_URL = 'offscreen.html';

async function getSession() {
  return (await chrome.storage.session.get('session')).session || null;
}
async function setSession(s) {
  if (s) await chrome.storage.session.set({ session: s });
  else await chrome.storage.session.remove('session');
}

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification: 'Nghe âm thanh tab đang phát video để tạo phụ đề tiếng Việt, rồi phát lại âm thanh cho người xem.',
  });
}

async function injectOverlay(tabId) {
  await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
}

async function start(tabId) {
  if (await getSession()) await stop();
  await injectOverlay(tabId);
  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  await ensureOffscreen();
  const settings = await chrome.storage.local.get(XSUB.DEFAULTS);
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'start', streamId, settings });
  if (!res || !res.ok) {
    await stop();
    throw new Error((res && res.error) || 'Không khởi động được phần nghe âm thanh');
  }
  await setSession({ tabId, stt: res.stt, translator: res.translator });
  await chrome.action.setBadgeBackgroundColor({ color: '#0d9488' });
  await chrome.action.setBadgeText({ tabId, text: 'ON' });
  return res;
}

async function stop() {
  const s = await getSession();
  await setSession(null);
  if (await chrome.offscreen.hasDocument()) {
    try { await chrome.runtime.sendMessage({ target: 'offscreen', type: 'stop' }); } catch (_) {}
    await chrome.offscreen.closeDocument().catch(() => {});
  }
  if (s) {
    chrome.tabs.sendMessage(s.tabId, { type: 'xsub-hide' }).catch(() => {});
    chrome.action.setBadgeText({ tabId: s.tabId, text: '' }).catch(() => {});
  }
}

async function toTab(msg) {
  const s = await getSession();
  if (s) chrome.tabs.sendMessage(s.tabId, msg).catch(() => {});
}

// Đếm số giây âm thanh đã gửi Whisper trong ngày (theo ngày UTC, trùng lúc Workers AI đặt lại hạn mức).
async function whisperToday() {
  const day = new Date().toISOString().slice(0, 10);
  const { whisperUsage: u } = await chrome.storage.local.get('whisperUsage');
  return u && u.day === day ? u : { day, sec: 0 };
}

async function useWhisper(sec) {
  const u = await whisperToday();
  if (u.sec + sec > XSUB.WHISPER_DAILY_MIN * 60) return { allowed: false };
  u.sec += sec;
  await chrome.storage.local.set({ whisperUsage: u });
  return { allowed: true };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.target !== 'background') return;
  const done = (p) => p.then((r) => sendResponse({ ok: true, ...r }), (e) => sendResponse({ ok: false, error: e.message }));
  switch (msg.type) {
    case 'start': done(start(msg.tabId)); return true;
    case 'stop': done(stop().then(() => ({}))); return true;
    case 'status': done(getSession().then((session) => ({ session }))); return true;
    case 'whisper-use': done(useWhisper(msg.sec)); return true;
    case 'whisper-today': done(whisperToday().then((u) => ({ min: u.sec / 60, limit: XSUB.WHISPER_DAILY_MIN }))); return true;
    case 'engine':
      if (msg.info && msg.info.paused) {
        getSession().then((s) => s && chrome.action.setBadgeText({ tabId: s.tabId, text: 'MAX' }).catch(() => {}));
      }
      getSession().then((s) => s && setSession({ ...s, ...msg.info }));
      return;
    case 'caption':
    case 'notice':
      toTab({ ...msg, type: 'xsub-' + msg.type });
      return;
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const s = await getSession();
  if (s && s.tabId === tabId) stop();
});

// Trang tải lại hẳn thì lớp phụ đề mất; gắn lại (âm thanh tab vẫn đang được nghe).
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete') return;
  const s = await getSession();
  if (s && s.tabId === tabId) injectOverlay(tabId).catch(() => {});
});
