// Chạy trong offscreen document: nghe âm thanh tab, nhận dạng tiếng Anh, dịch sang tiếng Việt.
// Nhận dạng: Web Speech API của Chrome (mặc định), dự phòng Whisper của Transcript (Workers AI).
// Dịch: Translator API có sẵn của Chrome, dự phòng Gemini gói miễn phí nếu có khoá.

let stream = null;
let audioCtx = null;
let settings = null;
let active = false;
let recognizer = null;
let whisperNode = null;
let whisperPaused = false;   // true khi đã chạm giới hạn Whisper trong ngày
let translator = null;     // đối tượng Translator của Chrome
let translateChain = Promise.resolve();
let history = [];          // vài câu tiếng Anh gần nhất, làm ngữ cảnh cho Gemini và Whisper
let seq = 0;

const send = (type, data) => chrome.runtime.sendMessage({ target: 'background', type, ...data }).catch(() => {});
const notice = (text) => send('notice', { text });

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.target !== 'offscreen') return;
  if (msg.type === 'start') {
    start(msg.streamId, msg.settings).then(sendResponse, (e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'stop') { stopAll(); sendResponse({ ok: true }); }
});

async function start(streamId, s) {
  settings = s;
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false,
  });
  // Khi bị chụp, tab bị tắt tiếng: phát lại để người xem vẫn nghe được.
  audioCtx = new AudioContext();
  const source = audioCtx.createMediaStreamSource(stream);
  source.connect(audioCtx.destination);
  active = true;

  const translatorName = await setupTranslator();
  let stt = null;
  if (settings.stt !== 'whisper' && await startWebSpeech()) stt = 'Chrome (Web Speech)';
  if (!stt) {
    startWhisper(source);
    stt = 'Whisper (Transcript)';
  }
  return { ok: true, stt, translator: translatorName };
}

function stopAll() {
  active = false;
  if (recognizer) { try { recognizer.abort(); } catch (_) {} recognizer = null; }
  if (whisperNode) { whisperNode.disconnect(); whisperNode = null; }
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (audioCtx) audioCtx.close().catch(() => {});
  stream = audioCtx = null;
}

// ─── Dịch ──────────────────────────────────────────────────────────────────

async function setupTranslator() {
  if ('Translator' in self) {
    try {
      const opts = { sourceLanguage: 'en', targetLanguage: 'vi' };
      // Model chỉ tải được khi người dùng bấm (popup làm việc đó); ở đây chỉ dùng khi đã có sẵn.
      if (await Translator.availability(opts) === 'available') {
        translator = await Translator.create(opts);
        return 'Chrome Translator (trên máy)';
      }
    } catch (_) { /* rơi xuống dự phòng */ }
  }
  if (settings.geminiKey) return 'Gemini (gói miễn phí)';
  notice('Chưa có bộ dịch: mở popup bấm "Tải bộ dịch" hoặc nhập khoá Gemini. Tạm hiện tiếng Anh.');
  return 'Chưa có';
}

async function translate(text) {
  if (translator) return translator.translate(text);
  if (settings.geminiKey) return geminiTranslate(text);
  return text;
}

async function geminiTranslate(text) {
  const context = history.slice(-3, -1).join(' ');
  const res = await fetch(`${XSUB.GEMINI_URL}/${XSUB.GEMINI_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': settings.geminiKey },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: 'Bạn dịch phụ đề video từ tiếng Anh sang tiếng Việt tự nhiên, ngắn gọn. Chỉ trả về bản dịch của câu cần dịch, không giải thích.' }] },
      contents: [{ role: 'user', parts: [{ text: (context ? `Ngữ cảnh trước đó: ${context}\n` : '') + `Câu cần dịch: ${text}` }] }],
    }),
  });
  if (res.status === 429) throw new Error('Gemini đã hết hạn mức miễn phí, tạm hiện tiếng Anh.');
  if (!res.ok) throw new Error(`Gemini lỗi HTTP ${res.status}`);
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p.text || '').join('').trim() || text;
}

function handleFinal(text) {
  text = text.replace(/\s+/g, ' ').trim();
  if (!text) return;
  history.push(text);
  if (history.length > 5) history.shift();
  const id = ++seq;
  // Dịch tuần tự để phụ đề giữ đúng thứ tự.
  translateChain = translateChain.then(async () => {
    let vi;
    try { vi = await translate(text); } catch (e) { notice(e.message); vi = text; }
    if (active) send('caption', { id, vi });
  });
}

// ─── Nhận dạng bằng Web Speech API ────────────────────────────────────────

function startWebSpeech() {
  const SR = self.SpeechRecognition || self.webkitSpeechRecognition;
  const track = stream.getAudioTracks()[0];
  if (!SR || !track) return Promise.resolve(false);

  return new Promise((resolve) => {
    let started = false;
    const rec = new SR();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onstart = () => { if (!started) { started = true; resolve(true); } };
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) handleFinal(e.results[i][0].transcript);
      }
    };
    rec.onerror = (e) => {
      if (!started) { resolve(false); return; }
      if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(e.error)) {
        // Lỗi không tự hết: chuyển sang Whisper.
        recognizer = null;
        notice('Nhận dạng của Chrome lỗi (' + e.error + '), chuyển sang Whisper.');
        send('engine', { info: { stt: 'Whisper (Transcript)' } });
        if (active && audioCtx) startWhisper(audioCtx.createMediaStreamSource(stream));
      }
    };
    // Chrome tự dừng sau một lúc im lặng; còn đang bật thì nghe lại.
    rec.onend = () => {
      if (active && recognizer === rec) {
        try { rec.start(track); } catch (_) { setTimeout(() => active && recognizer === rec && rec.start(track), 500); }
      }
    };
    recognizer = rec;
    try { rec.start(track); } catch (_) { recognizer = null; resolve(false); return; }
    setTimeout(() => { if (!started) { recognizer = null; try { rec.abort(); } catch (_) {} resolve(false); } }, 5000);
  });
}

// ─── Dự phòng: Whisper qua endpoint của Transcript ─────────────────────────

function startWhisper(source) {
  const ratio = audioCtx.sampleRate / 16000;
  const target = 16000 * XSUB.WHISPER_CHUNK_SEC;
  let buf = new Float32Array(16000 * 30);
  let len = 0;
  let busy = false;

  // ScriptProcessor cũ nhưng gọn; nối vào nút gain = 0 để chạy mà không phát thêm tiếng.
  const node = audioCtx.createScriptProcessor(4096, 1, 1);
  const mute = audioCtx.createGain();
  mute.gain.value = 0;
  source.connect(node);
  node.connect(mute).connect(audioCtx.destination);
  whisperNode = node;

  node.onaudioprocess = (e) => {
    const input = e.inputBuffer.getChannelData(0);
    for (let pos = 0; pos + ratio <= input.length && len < buf.length; pos += ratio) {
      let sum = 0, n = 0;
      for (let k = Math.floor(pos); k < Math.floor(pos + ratio); k++) { sum += input[k]; n++; }
      buf[len++] = n ? sum / n : 0;
    }
    if (len >= target && !busy) {
      const chunk = buf.slice(0, len);
      len = 0;
      busy = true;
      sendWhisper(chunk).finally(() => { busy = false; });
    }
    if (len >= buf.length) len = 0; // mạng quá chậm: bỏ đoạn cũ để phụ đề không trễ mãi
  };
}

async function sendWhisper(samples) {
  let energy = 0;
  for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
  if (Math.sqrt(energy / samples.length) < 0.004) return; // im lặng: không gửi, tiết kiệm hạn mức
  if (whisperPaused) return;
  // Hỏi background còn hạn mức trong ngày không (offscreen không dùng được chrome.storage).
  const quota = await chrome.runtime.sendMessage({ target: 'background', type: 'whisper-use', sec: samples.length / 16000 }).catch(() => null);
  if (!quota || !quota.allowed) {
    whisperPaused = true;
    notice(`Đã dùng hết ${XSUB.WHISPER_DAILY_MIN} phút Whisper miễn phí hôm nay. Phụ đề tạm dừng đến 7 giờ sáng mai (giờ Việt Nam).`);
    send('engine', { info: { paused: true } });
    return;
  }
  const audio = await blobToBase64(encodeWav(samples));
  const prompt = history.slice(-2).join(' ');
  const url = `${XSUB.WHISPER_URL}?lang=en${prompt ? '&prompt=' + encodeURIComponent(prompt) : ''}`;
  try {
    const res = await fetch(url, { method: 'POST', body: audio });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { notice(data.error || `Whisper lỗi HTTP ${res.status}`); return; }
    if (active && data.text) handleFinal(data.text);
  } catch (e) {
    notice('Không gọi được Whisper: ' + e.message);
  }
}

function encodeWav(samples) {
  const rate = 16000;
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
