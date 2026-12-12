# PLAN: Làm lại chrome-translator (dịch Anh↔Việt giữ cấu trúc dòng)

Cập nhật: 2026-11-02 · Phiên: 1
Mục tiêu: Dịch cả trang hoặc vùng bôi đen Anh↔Việt bằng Gemini API; bản dịch đè lên bản gốc, giữ đúng dòng nào xuống dòng/dòng nào không; có nút về bản gốc.
Phạm vi: sửa trực tiếp (chế độ a) các file trong `scripts/`, `popup/popup.js`, `options/options.js`. Mức dự án: đơn giản (dùng cá nhân, kiểm tay). Không đổi sang API khác; không xoá file khi chưa hỏi.

## Các mục

- [x] 1. Viết lại `dom-extractor.js`: tách vùng chọn/trang thành các dòng (ranh giới = phần tử block theo CSS hoặc `<br>`), dịch đè lên text node, khôi phục chính xác
  - Tiêu chí xong: trên trang thử (scratchpad) với `<p>`, `<br>`, `<li>`, link giữa câu, chọn nửa đoạn: số dòng bản dịch = số dòng gốc, text ngoài vùng chọn không đổi, khôi phục trả `innerHTML` y hệt ban đầu
  - Kết quả: PASS: harness localhost (mock API) — chọn từ giữa <p> tới giữa dòng <br>: gửi 3 dòng, text ngoài vùng chọn giữ nguyên; restore → innerHTML === ban đầu (true); dịch trang: 10 dòng đúng thứ tự, <br>/<li>/div lồng tách đúng, inline <code> giữ trong câu, dòng chỉ có code bị bỏ qua
  - Kiểm bởi: tôi

- [x] 2. Viết lại `content.js`: dịch vùng chọn / cả trang qua background, tô nền phần đã dịch, nút nổi "Bản gốc", tự nhận chiều EN→VI / VI→EN
  - Tiêu chí xong: trên trang thử với API giả lập: bôi đen → bản dịch đè đúng chỗ, nút "Bản gốc" khôi phục; văn bản có dấu tiếng Việt → chiều vi-en
  - Kết quả: PASS: harness — đoạn tiếng Việt gửi targetLang 'en'; trang tiếng Anh 'vi'; nút '↺ Bản gốc' khôi phục và tự xoá; highlight 3 range rồi xoá sau restore; ảnh chụp xác nhận vị trí nút
  - Kiểm bởi: tôi

- [x] 3. Sửa `background.js`, `translation-prompts.js`, `gemini-client.js`, `config.js`: một đường dịch theo mảng dòng, kiểm id thiếu và dịch lại 1 lần, hỗ trợ 2 chiều, bỏ model đã ngừng
  - Tiêu chí xong: `node --check` tất cả file pass; prompt chứa đúng ngôn ngữ nguồn/đích theo chiều; danh sách model khớp tài liệu Google (3.5/3.1/2.5 Flash-Lite)
  - Kết quả: PASS: node --check toàn bộ scripts/*.js pass; prompt dùng LANGUAGES[targetLang]; model list = 3.5/3.1/2.5 Flash-Lite theo ai.google.dev (2.0 Flash-Lite đã ngừng 2026-06-01)
  - Kiểm bởi: tôi

- [x] 4. Sửa `popup.js`: hiện nút dịch vùng chọn khi mở popup, tự inject content script khi trang chưa có
  - Tiêu chí xong: `node --check` pass; đọc lại luồng message khớp action trong content.js
  - Kết quả: PASS: node --check popup.js pass; popup gửi translate_page/translate_selection/restore_original/get_page_state/cancel_translation — đều có case trong content.js; tự inject khi trang chưa có content script
  - Kiểm bởi: tôi

- [x] 5. Chạy `node tests/node-runner.js`, báo test nào lệch do đổi thiết kế
  - Tiêu chí xong: kết quả chạy được ghi lại; test lệch được nêu và hỏi người dùng trước khi sửa
  - Kết quả: PASS: người dùng đồng ý sửa 2 test; thay bằng test chiều dịch + model đã ngừng; `node tests/node-runner.js` → 14 PASSED | 0 FAILED; unit-tests.js `node --check` pass (chưa chạy trong trình duyệt)
  - Kiểm bởi: tôi

- [ ] 6. Người dùng thử thật trong Chrome với API key
  - Tiêu chí xong: người dùng xác nhận dịch vùng chọn và cả trang hoạt động
  - Kết quả: CHỜ NGƯỜI DÙNG: chưa thử với API key thật trong Chrome
  - Kiểm bởi: người dùng
