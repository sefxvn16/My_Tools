// Cấu hình chung, dùng cho popup, background và offscreen.
var XSUB = {
  DEFAULTS: {
    stt: 'auto',       // 'auto' | 'webspeech' | 'whisper'
    fontSize: 22,      // cỡ chữ tiếng Việt (px)
    geminiKey: '',     // tuỳ chọn: dự phòng khi máy không có bộ dịch của Chrome
  },
  // Dự phòng nhận dạng giọng nói: endpoint Whisper (Workers AI) của Transcript đang chạy.
  WHISPER_URL: 'https://transcript-me.pages.dev/api/whisper',
  WHISPER_CHUNK_SEC: 6,
  // Hạn mức miễn phí Workers AI ~214 phút Whisper/ngày (10.000 neuron, đặt lại 00:00 UTC),
  // dùng chung với trang Transcript. Extension tự dừng ở 120 phút để không bao giờ vượt.
  WHISPER_DAILY_MIN: 120,
  GEMINI_MODEL: 'gemini-3.5-flash-lite',
  GEMINI_URL: 'https://generativelanguage.googleapis.com/v1beta/models',
};
