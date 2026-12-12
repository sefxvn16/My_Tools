// Daily usage cap shared by every caller of /api/whisper (this site and the X subtitle extension).
//
// Workers AI gives 10,000 free Neurons a day; Whisper large-v3-turbo uses 46.63 Neurons per
// audio minute, so about 214 minutes. The cap stays below that so the account is never billed.
// https://developers.cloudflare.com/workers-ai/platform/pricing/
//
// Storage: a KV namespace bound as USAGE counts across every Cloudflare data center.
// Without that binding the count falls back to the Cache API, which is kept per data center,
// so the cap then holds per location rather than worldwide.

export const WHISPER_DAILY_SECONDS = 200 * 60;

// Workers AI resets its daily allocation at 00:00 UTC (07:00 in Hanoi).
function dayKey(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function secondsUntilReset(now = new Date()) {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(60, Math.ceil((next - now.getTime()) / 1000));
}

const cacheUrl = (key) => `https://usage.internal/${key}`;

async function readCount(env, key) {
  if (env.USAGE) return Number(await env.USAGE.get(key)) || 0;
  const hit = await caches.default.match(cacheUrl(key));
  return hit ? Number(await hit.text()) || 0 : 0;
}

async function writeCount(env, key, value) {
  const ttl = secondsUntilReset() + 3600;
  if (env.USAGE) return env.USAGE.put(key, String(value), { expirationTtl: ttl });
  return caches.default.put(
    cacheUrl(key),
    new Response(String(value), { headers: { "cache-control": `max-age=${ttl}` } })
  );
}

// Returns { ok, used, limit } after adding `seconds`; ok=false means the request must be refused
// and nothing was added. Counts are approximate under heavy concurrency, which the margin covers.
export async function reserveWhisperSeconds(env, seconds) {
  const key = `whisper-${dayKey()}`;
  const used = await readCount(env, key);
  if (used + seconds > WHISPER_DAILY_SECONDS) {
    return { ok: false, used, limit: WHISPER_DAILY_SECONDS };
  }
  await writeCount(env, key, used + seconds);
  return { ok: true, used: used + seconds, limit: WHISPER_DAILY_SECONDS };
}
