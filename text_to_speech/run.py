"""
File khởi động nhanh từ thư mục gốc dự án.
Chuyển tiếp và khởi chạy ứng dụng trong thư mục pdf_audiobook/.
"""

import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
PDF_AUDIOBOOK_DIR = ROOT_DIR / "pdf_audiobook"

# Đưa pdf_audiobook vào sys.path
sys.path.insert(0, str(PDF_AUDIOBOOK_DIR))

if __name__ == "__main__":
    from run import main
    main()
