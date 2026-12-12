"""
Khởi động nhanh ứng dụng PDF Audiobook Studio.
Tự động kiểm tra thư mục lưu trữ, khởi chạy FastAPI và mở trình duyệt web.
"""

import os
import sys
import time
import webbrowser
import threading
from pathlib import Path

# Đảm bảo đường dẫn thư mục hiện tại nằm trong sys.path
CURRENT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(CURRENT_DIR))

# Đảm bảo các thư mục lưu trữ đã tồn tại
(CURRENT_DIR / "storage" / "uploads").mkdir(parents=True, exist_ok=True)
(CURRENT_DIR / "storage" / "audio_output").mkdir(parents=True, exist_ok=True)


def open_browser_delayed(url: str, delay_seconds: float = 1.5):
    """Mở trình duyệt sau khi máy chủ đã sẵn sàng."""
    time.sleep(delay_seconds)
    print(f"\n[INFO] Đang mở trình duyệt tới: {url} ...")
    webbrowser.open(url)


def print_banner(host: str, port: int):
    url = f"http://{host}:{port}"
    print("=" * 68)
    print("   🎙️  PDF TO AUDIOBOOK STUDIO - GIỌNG NÓI AZURE SPEECH  🎙️")
    print("=" * 68)
    print(f" * Máy chủ Web:     {url}")
    print(" * TTS Engine:      Microsoft Azure Speech (Neural)")
    print(" * Tài liệu:        PDF (pdfplumber), Word .docx (python-docx)")
    print(" * Chế độ 1:        Xuất file MP3 offline / Đóng gói ZIP tải về")
    print(" * Chế độ 2:        Đọc ngay trên trình duyệt (prefetch)")
    print("=" * 68)
    print(" Bấm Ctrl + C để dừng máy chủ.\n")


def main():
    import uvicorn
    host = "127.0.0.1"
    port = 8000
    url = f"http://{host}:{port}"

    print_banner(host, port)

    # Chạy thread mở trình duyệt
    threading.Thread(target=open_browser_delayed, args=(url,), daemon=True).start()

    # Khởi chạy Uvicorn server
    uvicorn.run(
        "app.main:app",
        host=host,
        port=port,
        reload=False,
        log_level="info"
    )


if __name__ == "__main__":
    main()
