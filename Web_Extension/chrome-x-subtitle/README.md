# X Phụ Đề Việt (Chrome Extension)

Hiện phụ đề tiếng Việt ngay trên video tiếng Anh đang phát trên X.com. Chạy được cả trên trang khác có video, vì extension nghe âm thanh của tab chứ không tải video. Miễn phí, không cần máy chủ mới.

## Cách hoạt động

1. Bấm "Bật phụ đề" trong popup: extension chụp âm thanh của tab hiện tại (`chrome.tabCapture`) trong một offscreen document và phát lại để vẫn nghe được.
2. Nhận dạng tiếng Anh bằng Web Speech API có sẵn của Chrome. Nếu Chrome từ chối hoặc lỗi, tự chuyển sang Whisper qua endpoint `/api/whisper` của Transcript (Cloudflare Workers AI, gói miễn phí khoảng 214 phút âm thanh mỗi ngày, dùng chung với Transcript).
3. Dịch từng câu sang tiếng Việt bằng Translator API có sẵn của Chrome (chạy trên máy). Nếu máy không có bộ dịch này, dùng Gemini gói miễn phí khi đã nhập khoá. Không có cả hai thì tạm hiện tiếng Anh.
4. Phụ đề nổi ở phía dưới video đang phát, theo được khi cuộn trang và khi toàn màn hình; tự ẩn sau 7 giây không có câu mới.

## Cài đặt (dùng riêng, không cần Chrome Web Store)

1. Tải thư mục `Web_Extension/chrome-x-subtitle` về máy (ví dụ tải ZIP của nhánh trên GitHub rồi giải nén).
2. Mở Chrome, gõ `chrome://extensions/` vào thanh địa chỉ.
3. Bật **Developer mode** (góc trên bên phải).
4. Bấm **Load unpacked**, chọn thư mục `chrome-x-subtitle` (thư mục có file `manifest.json`).
5. Bấm biểu tượng mảnh ghép trên thanh công cụ, ghim "Phụ đề Việt" cho dễ bấm.

## Sử dụng

1. Mở một video tiếng Anh trên X, cho video chạy.
2. Bấm biểu tượng "Phụ đề Việt" → **Bật phụ đề cho tab này**.
   - Lần đầu, nếu Chrome báo bộ dịch "Chưa tải", extension sẽ tải bộ dịch Anh → Việt (một lần, cần chờ).
3. Phụ đề hiện sau lời nói khoảng 1 đến 3 giây (Whisper chậm hơn, khoảng 6 đến 10 giây).
4. Bấm lại biểu tượng → **Tắt phụ đề** khi xong. Đóng tab cũng tự tắt.

Mỗi tab phải bấm bật riêng: Chrome chỉ cho chụp âm thanh tab sau khi người dùng bấm vào extension.

## Yêu cầu

- Chrome 138 trở lên trên máy tính (Windows, macOS, Linux). Không chạy trên điện thoại.
- Bộ dịch trên máy của Chrome cần khoảng 16 GB RAM, 4 nhân CPU, 22 GB trống. Máy yếu hơn thì nhập khoá Gemini (tạo miễn phí tại aistudio.google.com) trong popup.

## Giới hạn đã biết

- Web Speech API gửi âm thanh lên máy chủ của Google để nhận dạng; Gemini gói miễn phí dùng nội dung gửi lên để cải thiện sản phẩm.
- Whisper dự phòng dùng chung hạn mức Workers AI miễn phí (khoảng 214 phút/ngày) với Transcript. Extension tự giới hạn 120 phút âm thanh mỗi ngày; chạm mức này thì phụ đề tạm dừng, có thông báo trên video và trong popup, đến 7 giờ sáng hôm sau (giờ Hà Nội). Nhờ vậy không phát sinh tiền kể cả khi tài khoản Cloudflare ở gói trả phí, miễn là trang Transcript không dùng quá khoảng 90 phút còn lại trong ngày. Đổi mức này ở `WHISPER_DAILY_MIN` trong `config.js`.
- Nhiều người nói chồng tiếng hoặc nhạc nền to sẽ làm nhận dạng sai.

## Cấu trúc

```text
chrome-x-subtitle/
├── manifest.json   # Manifest V3
├── config.js       # Cài đặt mặc định, endpoint
├── background.js   # Bật/tắt, chụp âm thanh tab, chuyển phụ đề tới tab
├── offscreen.html  # Trang ẩn giữ luồng âm thanh
├── offscreen.js    # Nhận dạng giọng nói và dịch
├── content.js/.css # Lớp phụ đề trên video
├── popup.html/.js/.css
└── icons/
```
