import { cleanItems, keyMatches, mergeItems, readProgress, writeProgress } from "../../lib/progress.js";

// GET: every saved reading position. POST { items }: merge new positions and return the result.
async function guard(request, env) {
  if (!env.READING || !env.READING_SYNC_KEY) {
    return Response.json({ error: "Website chưa bật đồng bộ trang đang đọc." }, { status: 503 });
  }
  if (!(await keyMatches(request.headers.get("x-sync-key"), env.READING_SYNC_KEY))) {
    return Response.json({ error: "Mã đồng bộ không đúng." }, { status: 401 });
  }
  return null;
}

const noStore = { "cache-control": "no-store" };

export async function onRequestGet({ request, env }) {
  const denied = await guard(request, env);
  if (denied) return denied;
  return Response.json({ items: await readProgress(env) }, { headers: noStore });
}

export async function onRequestPost({ request, env }) {
  const denied = await guard(request, env);
  if (denied) return denied;
  if (Number(request.headers.get("content-length")) > 65536) {
    return Response.json({ error: "Dữ liệu quá lớn." }, { status: 413 });
  }
  let body;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return Response.json({ error: "Dữ liệu không hợp lệ." }, { status: 400 });
  }
  const incoming = cleanItems(body?.items);
  const current = await readProgress(env);
  const merged = mergeItems(current, incoming);
  if (JSON.stringify(merged) !== JSON.stringify(current)) await writeProgress(env, merged);
  return Response.json({ items: merged }, { headers: noStore });
}
