import { cleanItems, mergeItems, readProgress, writeProgress } from "../../lib/progress.js";

// GET: every saved reading position. POST { items }: merge new positions and return the result.
// No sign-in: the owner chose not to use a key, so anyone who finds this address can read the list.
// Guards keep strangers from filling the store: size limit, entry limit, strict validation.
async function guard(request, env) {
  if (!env.READING) {
    return Response.json({ error: "Website chưa bật đồng bộ trang đang đọc." }, { status: 503 });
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
  if (Object.keys(incoming).length > 20) {
    return Response.json({ error: "Gửi quá nhiều mục một lần." }, { status: 413 });
  }
  const current = await readProgress(env);
  const merged = mergeItems(current, incoming);
  if (JSON.stringify(merged) !== JSON.stringify(current)) await writeProgress(env, merged);
  return Response.json({ items: merged }, { headers: noStore });
}
