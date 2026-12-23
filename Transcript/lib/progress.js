// Reading progress for Text to Speech: the last page read in each PDF, shared across devices.
//
// Storage: one JSON value in the KV namespace bound as READING. Free KV allows 1,000 writes a day;
// the page saves at most once a minute while playing, plus once when playback stops.
// Access: open, by the owner's choice (single user, no key to remember).

export const MAX_ITEMS = 200;
const STORE_KEY = "progress";
const ID_RE = /^[fu]:[0-9a-f]{64}$/;

// Keeps only well-formed entries; ids are "f:" + SHA-256 of the file or "u:" + SHA-256 of the link.
export function cleanItems(items) {
  const out = {};
  if (!items || typeof items !== "object" || Array.isArray(items)) return out;
  for (const [id, v] of Object.entries(items)) {
    if (!ID_RE.test(id) || !v || typeof v !== "object") continue;
    const page = Number(v.page);
    const pages = v.pages == null ? null : Number(v.pages);
    const updatedAt = Number(v.updatedAt);
    if (!Number.isInteger(page) || page < 1 || page > 100000) continue;
    if (pages !== null && (!Number.isInteger(pages) || pages < 1 || pages > 100000)) continue;
    if (!Number.isFinite(updatedAt) || updatedAt <= 0) continue;
    out[id] = { name: String(v.name || "").slice(0, 200), page, pages, updatedAt };
    // Link tài liệu (nguồn "Dán link") để bấm mở lại từ danh sách đã nghe
    if (id.startsWith("u:") && typeof v.url === "string" && /^https?:\/\//.test(v.url)) out[id].url = v.url.slice(0, 2000);
  }
  return out;
}

// For each file the newer save wins, so two devices never move each other backwards.
export function mergeItems(base, incoming) {
  const merged = { ...base };
  for (const [id, v] of Object.entries(incoming)) {
    if (!merged[id] || merged[id].updatedAt < v.updatedAt) merged[id] = v;
  }
  const ids = Object.keys(merged).sort((a, b) => merged[b].updatedAt - merged[a].updatedAt);
  return Object.fromEntries(ids.slice(0, MAX_ITEMS).map((id) => [id, merged[id]]));
}

export async function readProgress(env) {
  const raw = await env.READING.get(STORE_KEY);
  try {
    return cleanItems(JSON.parse(raw || "{}"));
  } catch {
    return {};
  }
}

export async function writeProgress(env, items) {
  await env.READING.put(STORE_KEY, JSON.stringify(items));
}
