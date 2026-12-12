# PLAN: PDF/Word thành giọng nói, nghe trên điện thoại

Cập nhật: 2026-11-18 · Phiên: 1
Mục tiêu: Upload PDF/DOCX (hoặc link Drive/OneDrive/URL) từ điện thoại, nghe bằng giọng Microsoft Azure Speech (nghe ngay hoặc tải MP3 nghe offline). Không dịch.
Phạm vi: Sửa trực tiếp (không backup). App Python `pdf_audiobook/` là backend; deploy lên Render như `transcript-downloader-trial`; thêm tab Text to Speech vào https://transcript-me.pages.dev (repo `G:\My Drive\3_AI_plus\Projects\My_Tools\Transcript`). Push/deploy cần người dùng xác nhận riêng.

## Phần 1: tối ưu code (đã xong)

- [x] 1. main.py: dedup chunk chế độ 2, song song chế độ 1, xóa chunk tạm
  - Kết quả: PASS: e2e 2 request đồng thời/đoạn chỉ xử lý 1 lần; chế độ 1 4 đoạn trong 4,0s, chỉ còn _Full.mp3
- [x] 2. downloader.py: resolve 1drv.ms trong thread
  - Kết quả: PASS: asyncio.to_thread; py_compile OK (chưa thử link thật)
- [x] 3. extractor.py: regex tách câu (crash mọi PDF), viết tắt, gạch nối, gộp nhánh
  - Kết quả: PASS: t_extract.py: 3 câu đúng, 46 chunk max 1799, ghép lại khớp 100%
- [x] 4. player.js: race chuyển đoạn, textContent, prefetch sớm, autoplay
  - Kết quả: PASS: trình duyệt, Next 3 lần → đoạn 4 đúng file, console không lỗi
- [x] 5. requirements: bỏ jinja2, aiofiles
  - Kết quả: PASS: grep rỗng; uvicorn khởi động, GET / 200

## Phần 2: theo mục tiêu mới

- [x] 6. Xóa hẳn chức năng dịch (translator.py, deep-translator, tùy chọn và khung song ngữ trên UI)
  - Tiêu chí xong: grep "translat" trong app/static/templates rỗng; e2e 2 chế độ PASS
  - Kết quả: PASS: grep translat/deep_translator rỗng; e2e2.py ALL PASS với Azure thật (mục 6b); py_compile, node --check OK. Edge-TTS lỗi upstream (rany2/edge-tts#473; 1815 ký tự 6/6 lỗi) nên người dùng chọn Azure Speech chính thức; đã thay tts.py (REST, giới hạn 20 req/60s, retry 429/5xx, 401 báo ngay), mock test 9/9 PASS.
- [x] 6b. Test thật với Azure Speech (cần key)
  - Tiêu chí xong: e2e2.py ALL PASS với key thật (PDF + DOCX, 2 chế độ, chia phần + ZIP)
  - Kết quả: PASS: e2e2.py RESULT ALL PASS (24 kiểm tra) với Azure thật 05/11/2026: mode1 PDF 1 file 14,1s, download attachment MP3 2,85 MB; mode1 DOCX chia phần 2 MP3 + ZIP 28,1s; mode2 DOCX đoạn trùng request dùng chung audio, prefetch OK; chunk tạm đã xóa. Gọi thử 1 câu: 27.792 byte MP3 trong 0,6s. Resource seafox-tts (Free F0, Southeast Asia, resource group tts-rg; deployment complete 05/11/2026). Key do người dùng dán vào pdf_audiobook/.env.
- [x] 7. Hỗ trợ .docx (python-docx), nhận diện file theo nội dung (PDF/DOCX) cho cả upload và link
  - Tiêu chí xong: DOCX mẫu trích ra đúng chữ, chia đoạn; file sai định dạng bị từ chối 400
  - Kết quả: PASS: DOCX đọc thành tiếng cả 2 chế độ với Azure thật (mục 6b). Trích xuất: DOCX 110 đoạn văn + bảng → 11 chunk ≤ 1800, có tiêu đề, bảng ("Tên, Giá trị."), câu cuối; .txt và zip giả bị 400.
- [x] 8. Backend sẵn sàng chạy public trên Render: Dockerfile, /health, CORS cho transcript-me.pages.dev, endpoint tải MP3 (Content-Disposition), giới hạn 50 MB, dọn file cũ > 6 giờ, chặn link trỏ vào IP nội bộ
  - Tiêu chí xong: docker-less: uvicorn chạy với PORT env; test CORS header, /health 200, upload > 50 MB bị 413, link http://127.0.0.1 bị 400
  - Kết quả: PASS: Render tự tạo service transcript-tts từ render.yaml sau push 3796291, Docker build chạy; https://transcript-tts.onrender.com/health trả {"status":"ok","tts_configured":false}, header x-render-origin-server: uvicorn. Local: /health 200; CORS cho pages.dev, chặn origin khác; preflight 200; >50 MB 413; link 127.0.0.1/localhost/169.254.169.254/file:// bị 400; /download attachment, bỏ tiền tố tên; path traversal 404. Đã tạo Transcript/tts-service (copy app, diff -r khớp) + Dockerfile + service transcript-tts trong render.yaml.
- [x] 9. Transcript site: nút Transcript / Text to Speech ở header; Transcript giữ nguyên giao diện; Text to Speech gồm upload/link, giọng, tốc độ, nghe ngay (player) hoặc tải MP3
  - Tiêu chí xong: local (wrangler/python http) chuyển 2 tab đúng, tab Transcript không đổi hành vi; TTS chạy với backend local; không tràn ngang 320–1440px; console không lỗi
  - Kết quả: PASS: backend thật, lời gọi Azure thay bằng MP3 im lặng trong scratchpad; #tts/#transcript chuyển đúng, aria-current đúng; DOCX → 11 đoạn, tự phát và tự sang đoạn; Next×3+Prev 6→8 đúng chunk_0008; MP3 chia phần → 2 MP3 + ZIP, link tải 200; link sai/nội bộ báo lỗi; 14 trường hợp 320–1440px × 2 tab không tràn, mọi nút ≥ 44px; console chỉ có 400 của ca test link nội bộ. Chưa thử điện thoại thật.
- [x] 10. Deploy: commit/push repo Transcript (Pages tự deploy) và tạo service Render
  - Tiêu chí xong: production /, /tts.js 200; backend Render /health 200; thử 1 PDF thật trên production
  - Kết quả: PASS: push 3796291; Pages /, /tts.js, /styles.css 200, tts.js khớp local; Render transcript-tts /health tts_configured=true sau khi người dùng đặt key; e2e2.py ALL PASS với https://transcript-tts.onrender.com (mode1 PDF 4,3s, DOCX chia phần + ZIP 5,7s, mode2 OK); trên https://transcript-me.pages.dev/#tts upload PDF → Nghe ngay phát đoạn 1 (02:11) sau 3s, Tải MP3 → 1,1 MB MP3 sau 3,4s; tab #transcript vẫn hiển thị đúng. Link W3C dummy.pdf bị site đó chặn 403 (báo lỗi rõ). Budget Azure canh-bao-1usd ($0.01), chi tiêu 0. Chưa thử trên điện thoại thật.

## Phần 3: sửa lỗi sách lớn và chọn chương để nghe (06/11/2026)

- [x] 11. Sửa lỗi Render hết RAM với sách lớn
  - Tiêu chí xong: sách 259 trang trích xuất được, RAM thấp
  - Kết quả: PASS: Render Events báo "Ran out of memory (used over 512MB)" với 704chien-luoc-dai-duong-xanh.pdf. Đo: pdfplumber 47,1s / 848 MB, pypdfium2 0,8s / 7 MB, cùng nội dung. Đổi sang pypdfium2 (đã là phụ thuộc của pdfplumber; requirements thay pdfplumber bằng pypdfium2). Bỏ được header "ha.ngohuu Page N" (so khớp sau khi thay số).
- [x] 12. Báo rõ PDF dạng ảnh
  - Tiêu chí xong: PDF không có lớp chữ trả 400 với thông báo "dạng ảnh"
  - Kết quả: PASS: "chiến lược pdf.pdf" (10 trang, Microsoft Print To PDF, 0 ký tự) và Blue Ocean 353 trang (chỉ có watermark www.Sachvui.Com) đều báo "PDF dạng ảnh". OCR chưa làm.
- [x] 13. Chia tài liệu theo chương/mục, người dùng chọn phần muốn nghe
  - Tiêu chí xong: /api/document trả danh sách phần; init/offline chỉ đọc phần đã chọn; UI chọn phần trên điện thoại
  - Kết quả: PASS: chia theo bookmark PDF (chọn cấp nông nhất không có phần > 25% sách), heading DOCX, hoặc theo dung lượng ~20 phút. Đại dương xanh → 28 phần (Chương 1–9, phụ lục); Chiến lược Cạnh tranh → 25 phần (chương 1–16, phụ lục; bỏ bookmark chú thích [n]); DOCX 3 chương → 3 phần. e2e3.py ALL PASS (10 kiểm tra) với Azure thật: phân tích 0,5s, Chương 9 → 7 đoạn, MP3 1 phần ngắn, doc hết hạn 404, luồng cũ vẫn chạy. UI local: mặc định chưa chọn, báo lỗi khi chưa chọn, đọc đúng Chương 9, quay lại giữ lựa chọn, nút bắt đầu dưới danh sách, 375px không tràn, nút ≥ 44px, console sạch.
- [x] 14. Push và kiểm tra production
  - Tiêu chí xong: Render deploy live, production chọn chương và đọc được
  - Kết quả: PASS: người dùng duyệt push; commit dfd1c4d. Render deploy xong (POST /api/document trả 400 khi thiếu file). e2e3.py ALL PASS với https://transcript-tts.onrender.com: sách 259 trang phân tích 6,1s → 28 phần, Chương 9 → 7 đoạn có audio, MP3 1 phần ngắn tải được. Sách 447 trang: 18,3s → 25 phần, /health vẫn ok sau đó (không hết RAM). Pages tts.js khớp local. Chưa thử điện thoại thật.
- [x] 15. OCR cho PDF dạng ảnh (Azure Document Intelligence F0)
  - Tiêu chí xong: PDF ảnh chia theo trang, chỉ OCR phần chọn, đọc được; chạy trên production
  - Kết quả: PASS: production 18/11/2026 (commit eaffe7b đã trên origin/main; service Render `transcript-tts`, URL https://transcript-tts-6rig.onrender.com sau khi chuyển workspace ở b2ec612). Người dùng thêm AZURE_DOCINTEL_ENDPOINT/KEY trên Render; /health ocr_configured=true. Test "chiến lược pdf.pdf": needs_ocr, init trước OCR 409, OCR 10 trang 63s → 9.306 ký tự, init sau OCR 6 đoạn, audio đoạn 0 663.984 byte, OCR lại 0 trang. Hai lần thử trước lỗi do cấu hình (401; rồi biến endpoint chứa key, thông báo lỗi lộ key trên trang status công khai) → cần regenerate key seafox-ocr. Local trước đó PASS: resource seafox-ocr (Free F0, Southeast Asia, tts-rg; portal ghi 20 lần gọi/phút, 500 trang/tháng). e2e4.py ALL PASS (8 kiểm tra): "chiến lược pdf.pdf" 10 trang OCR 60s → 9.306 ký tự tiếng Việt đúng dấu, init trước OCR 409, sau OCR 6 đoạn có audio, OCR lại 0 trang. UI local: mục lục ghi "ảnh scan, cần nhận dạng chữ 10 trang", tiến độ từng trang, tự phát sau OCR, quay lại hiện ~14 phút · 9.306 ký tự, console sạch. Ảnh trang 340–440 KB (< 4 MB). Chờ: xác nhận push; người dùng đặt AZURE_DOCINTEL_ENDPOINT/KEY trên Render.

## Phần 4: chuyển vào My_Tools (11/11/2026)

- [x] 16. Chuyển `Transcript` và `text_to_speech` vào `projects\My_Tools`, giữ nguyên file đăng nhập
  - Tiêu chí xong: thư mục cũ không còn; số file khớp; hash `.env` không đổi; Git của Transcript nguyên trạng
  - Kết quả: PASS: `text_to_speech` 4.158 file, `Transcript` 177 file; hash `.env` và `.env.example` khớp; Transcript vẫn main...origin/main với DESIGN.md, PLAN.md chưa commit. Windows chặn chuyển từ trong phiên nên người dùng tự chuyển `text_to_speech` bằng Explorer. Thư mục memory cũ trống, không có gì để chuyển.
- [x] 17. Tạo lại venv ở vị trí mới
  - Tiêu chí xong: venv tạo từ requirements.txt; app khởi động, /health 200
  - Kết quả: PASS: pip check không lỗi; /health 200 (tts_configured, ocr_configured đều true), GET / 200; hash `.env` vẫn khớp sau đó. Script chuyển tạm đã xóa.
