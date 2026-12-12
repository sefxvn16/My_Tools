# PDF to Audiobook Studio

Chuyển sách PDF hoặc Word (.docx) thành giọng nói bằng **Microsoft Azure Speech** (giọng Neural Hoài My, Nam Minh, Jenny, Guy). Đọc đúng nội dung gốc, không dịch.

Dùng được theo hai cách:
- Chạy local: `python run.py`, mở http://127.0.0.1:8000.
- Làm backend cho tab **Text to Speech** trên https://transcript-me.pages.dev. Bản deploy nằm ở thư mục `tts-service/` của repo Transcript và chạy trên Render.

## Tính năng

- **Nguồn tài liệu** (`app/downloader.py`): upload PDF/DOCX, hoặc link Google Drive, Google Docs, OneDrive hay link trực tiếp. Định dạng được nhận diện theo nội dung file. Giới hạn 50 MB. Link trỏ tới địa chỉ nội bộ (localhost, mạng LAN, metadata server) bị chặn.
- **Trích xuất** (`app/extractor.py`):
  - PDF qua `pypdfium2` (sách 259 trang < 1 giây, vài MB RAM): bỏ header, footer, số trang; nối từ bị ngắt dòng bằng gạch nối. PDF dạng ảnh (scan) được chia theo trang và nhận dạng chữ (OCR) bằng Azure Document Intelligence cho đúng các phần người dùng chọn (`app/ocr.py`, ~6 giây/trang, gói F0 500 trang/tháng).
  - Chia tài liệu thành các phần để chọn nghe: theo mục lục (bookmark) của PDF, theo heading của Word, hoặc theo độ dài (~20 phút/phần) nếu không có cấu trúc.
  - DOCX qua `python-docx`: lấy đoạn văn và bảng theo đúng thứ tự trong tài liệu.
  - Chia đoạn tối đa 1.800 ký tự, ngắt ở cuối câu.
- **Giọng đọc** (`app/tts.py`): gọi Azure Speech REST API, có tự giới hạn 20 request/60 giây theo gói Free F0. Lỗi 429/5xx được thử lại có backoff; lỗi key/region báo ngay.
- **Chế độ 1, tải MP3**: chạy nền, xử lý song song. Gộp thành 1 file hoặc chia phần khoảng 15–20 phút, có kèm ZIP.
- **Chế độ 2, nghe ngay**: phát từng đoạn, prefetch trước 2 đoạn kế tiếp. Mỗi đoạn chỉ được sinh một lần dù có nhiều request cùng lúc.
- File và phiên cũ hơn 6 giờ được dọn tự động.

## Cấu hình Azure Speech

1. Vào Azure portal, tạo resource **Speech** với gói **Free F0**: 0,5 triệu ký tự/tháng, tối đa 20 request mỗi 60 giây.
2. Mở mục **Keys and Endpoint**, lấy **Key** và **Location/Region** (ví dụ `southeastasia`).
3. Chạy local: copy `.env.example` thành `.env`, rồi điền `AZURE_SPEECH_KEY` và `AZURE_SPEECH_REGION`. Không commit file `.env`.
4. Trên Render: đặt hai biến này trong mục Environment của service `transcript-tts`.

## Cấu hình OCR (PDF dạng ảnh)

Tạo resource **Document Intelligence** gói **Free F0** (500 trang/tháng, 20 lần gọi/phút, mỗi lần 2 trang, ảnh ≤ 4 MB), lấy **Endpoint** và **KEY 1** ở Keys and Endpoint, đặt `AZURE_DOCINTEL_ENDPOINT` và `AZURE_DOCINTEL_KEY` (file `.env` khi chạy local, Environment trên Render). Thiếu hai biến này thì PDF dạng ảnh không đọc được, các file có chữ vẫn bình thường.

## Chạy local

```bash
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
python run.py
```

Yêu cầu Python 3.11 trở lên.

## API chính

| Method | Path | Mô tả |
|---|---|---|
| GET | `/health` | `{"status": "ok", "tts_configured": true/false}` |
| POST | `/api/document` | form: `file` hoặc `url` → `doc_id`, danh sách phần (tiêu đề, trang, số ký tự, phút ước tính) |
| POST | `/api/document/{doc_id}/ocr` | form: `section_ids` → `task_id`, số trang cần OCR; tiến độ xem ở `/api/process/offline/status/{task_id}` |
| POST | `/api/process/offline` | form: `doc_id` + `section_ids` (vd. `3,5`) hoặc `file`/`url` (cả tài liệu), `voice`, `rate`, `merge_option` → `task_id` |
| GET | `/api/process/offline/status/{task_id}` | tiến độ và danh sách file |
| GET | `/download/offline_{task_id}/{filename}` | tải file (Content-Disposition: attachment) |
| POST | `/api/player/init` | form: `doc_id` + `section_ids` hoặc `file`/`url`, `voice`, `rate` → `session_id`, danh sách đoạn |
| GET | `/api/player/chunk/{session_id}/{idx}` | văn bản và `audio_url` của đoạn |
| POST | `/api/player/prefetch/{session_id}` | `{"chunk_indices": [n, n+1]}` |
