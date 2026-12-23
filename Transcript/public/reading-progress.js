// Ghi nhớ trang đang đọc của từng tài liệu: lưu ngay trong trình duyệt, và đồng bộ qua /api/progress
// (Cloudflare KV) khi thiết bị đã nhập mã đồng bộ ở trang key.html. Mất mạng vẫn lưu được trên máy.
const LOCAL_KEY = "tts-reading-progress";
const SYNC_KEY = "reading-sync-key";
const SYNC_EVERY_MS = 60000; // KV miễn phí cho 1.000 lần ghi mỗi ngày

let items = loadLocal();
let dirty = {}; // các mục chưa gửi lên máy chủ
let lastSync = 0;
let timer = null;
const listeners = new Set();

function loadLocal() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function saveLocal() {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(items));
    localStorage.setItem(`${LOCAL_KEY}-pending`, JSON.stringify(dirty));
  } catch { /* trình duyệt chặn lưu: vẫn dùng được trong phiên này */ }
}

try {
  dirty = JSON.parse(localStorage.getItem(`${LOCAL_KEY}-pending`) || "{}") || {};
} catch { dirty = {}; }

function syncKey() {
  try { return localStorage.getItem(SYNC_KEY) || ""; } catch { return ""; }
}

export const syncEnabled = () => Boolean(syncKey());

function merge(incoming) {
  let changed = false;
  for (const [id, v] of Object.entries(incoming || {})) {
    if (!items[id] || items[id].updatedAt < v.updatedAt) {
      items[id] = v;
      changed = true;
    }
  }
  return changed;
}

function notify() {
  listeners.forEach((fn) => fn());
}

export function onChange(fn) {
  listeners.add(fn);
}

async function hex(buffer) {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Nhận ra file theo nội dung, nên đổi tên file vẫn khớp; link nhận theo địa chỉ.
export async function fileId(file) {
  return `f:${await hex(await file.arrayBuffer())}`;
}

export async function linkId(url) {
  return `u:${await hex(new TextEncoder().encode(url.trim()))}`;
}

export const get = (id) => items[id] || null;

export function recent(limit = 8) {
  return Object.entries(items)
    .map(([id, v]) => ({ id, ...v }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);
}

// Ghi trang đang đọc; gửi lên máy chủ ngay nếu `now`, không thì tối đa mỗi phút một lần.
export function record(id, { name, page, pages, url }, now = false) {
  if (!id || !Number.isInteger(page) || page < 1) return;
  const prev = items[id];
  if (prev && prev.page === page) {
    if (now) scheduleSync(true); // gửi nốt nếu còn mục chưa đồng bộ
    return;
  }
  const entry = { name, page, pages: pages || null, updatedAt: Date.now() };
  if (url) entry.url = url;
  items[id] = entry;
  dirty[id] = entry;
  saveLocal();
  notify();
  scheduleSync(now);
}

function scheduleSync(now) {
  if (!syncEnabled() || !Object.keys(dirty).length) return;
  clearTimeout(timer);
  const wait = now ? 0 : Math.max(0, lastSync + SYNC_EVERY_MS - Date.now());
  timer = setTimeout(() => push(), wait);
}

async function request(method, body, keepalive = false) {
  const res = await fetch("/api/progress", {
    method,
    keepalive,
    headers: { "x-sync-key": syncKey(), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function push(keepalive = false) {
  const sending = dirty;
  if (!syncEnabled() || !Object.keys(sending).length) return;
  dirty = {};
  lastSync = Date.now();
  try {
    const data = await request("POST", { items: sending }, keepalive);
    if (merge(data.items)) notify();
  } catch {
    dirty = { ...sending, ...dirty }; // gửi lại lần sau
  }
  saveLocal();
}

// Lấy vị trí đã lưu từ máy khác, rồi gửi những gì máy này lưu lúc mất mạng.
export async function pull() {
  if (!syncEnabled()) return { ok: false };
  try {
    const data = await request("GET");
    if (merge(data.items)) notify();
    saveLocal();
    if (Object.keys(dirty).length) await push();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// Đóng tab hoặc chuyển ứng dụng trên điện thoại: gửi nốt phần chưa đồng bộ
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") push(true);
});
