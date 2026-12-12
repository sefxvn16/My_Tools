"""
Mức trần dùng chung mỗi tháng cho Azure (mọi người gọi máy chủ này đều tính chung),
đặt thấp hơn hạn mức gói Free F0 để không bao giờ dùng quá:
- Azure Speech F0: 0,5 triệu ký tự/tháng -> trần 450.000 ký tự
- Document Intelligence F0: 500 trang/tháng -> trần 450 trang
Nguồn: https://azure.microsoft.com/en-us/pricing/details/cognitive-services/speech-services/

Bộ đếm nằm trong bộ nhớ: Render gói miễn phí khởi động lại khi máy ngủ hoặc deploy, lúc đó đếm lại từ 0.
Vì vậy đây là lớp chặn thêm; nếu resource Azure ở gói F0 thì chính Azure vẫn chặn ở mức miễn phí và không tính tiền.
Đổi mức qua biến môi trường TTS_MONTHLY_CHARS và OCR_MONTHLY_PAGES.
"""

import os
import threading
from datetime import datetime, timezone

TTS_MONTHLY_CHARS = int(os.environ.get("TTS_MONTHLY_CHARS", "450000"))
OCR_MONTHLY_PAGES = int(os.environ.get("OCR_MONTHLY_PAGES", "450"))

_lock = threading.Lock()
_used = {}  # (loại, "YYYY-MM") -> số đã dùng


class QuotaExceeded(RuntimeError):
    pass


def _month() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m")


def reserve(kind: str, amount: int) -> None:
    """Cộng amount vào bộ đếm tháng này; vượt trần thì báo lỗi và không cộng."""
    limit = TTS_MONTHLY_CHARS if kind == "tts" else OCR_MONTHLY_PAGES
    unit = "ký tự đọc" if kind == "tts" else "trang nhận dạng chữ"
    key = (kind, _month())
    with _lock:
        for k in [k for k in _used if k[1] != key[1]]:
            del _used[k]
        used = _used.get(key, 0)
        if used + amount > limit:
            raise QuotaExceeded(
                f"Đã dùng hết hạn mức miễn phí tháng này ({limit:,} {unit}). Hạn mức mở lại vào đầu tháng sau."
                .replace(",", ".")
            )
        _used[key] = used + amount


def usage() -> dict:
    month = _month()
    return {
        "month": month,
        "tts_chars": _used.get(("tts", month), 0), "tts_limit": TTS_MONTHLY_CHARS,
        "ocr_pages": _used.get(("ocr", month), 0), "ocr_limit": OCR_MONTHLY_PAGES,
    }
