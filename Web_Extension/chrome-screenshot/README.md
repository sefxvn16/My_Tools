# Chrome Extension: Screen Capture (Chụp Màn Hình)

Tiện ích mở rộng chụp ảnh màn hình vùng chọn (có thể chỉnh sửa & kéo dài nhiều trang) và toàn trang web cho Google Chrome (Manifest V3), viết bằng Vanilla JavaScript & HTML5 Canvas thuần, không sử dụng thư viện ngoài.

---

## 📁 Cấu trúc thư mục

```text
chrome-screenshot/
├── manifest.json       # Tệp cấu hình chuẩn Manifest V3
├── popup.html          # Giao diện điều khiển (chọn định dạng, chọn thư mục lưu)
├── popup.js            # Xử lý lưu cài đặt, File System Access API & IndexedDB
├── background.js       # Service worker: Điều tiết chụp chống lỗi quota Chrome & ghi file
├── content.js          # Vẽ & chỉnh sửa vùng chọn, cuộn ghép ảnh toàn trang
├── README.md           # Hướng dẫn sử dụng
└── icons/              # Biểu tượng extension (16x16, 48x48, 128x128)
```

---

## 🌟 Các tính năng đã được nâng cấp hoàn thiện

### 1. Vùng chọn có thể chỉnh sửa & kéo dài hơn màn hình hiển thị
- Kéo chuột để tạo vùng chọn ban đầu.
- Khi nhả chuột, **chưa tải ngay** mà chuyển sang **chế độ chỉnh sửa (Edit mode)**:
  - Xuất hiện **8 điểm kéo (handles)** xung quanh các cạnh và góc để thu nhỏ, phóng to hoặc kéo dài xuống dưới theo ý muốn.
  - Tự động cuộn trang khi kéo chuột sát mép màn hình trên/dưới.
  - Người dùng có thể lăn chuột để cuộn trang xem trước vùng chọn.
  - Kéo ở giữa khung để di chuyển cả vùng chọn.
  - Thanh công cụ nổi kèm nút **"✅ Chụp & Tải"**, nút **"Hủy"** và hiển thị kích thước thực `W × H px`.
  - Hỗ trợ phím tắt: nhấn `Enter` để chụp ngay, `ESC` để hủy.
- Nếu vùng chọn kéo dài qua nhiều màn hình: Tiện ích sẽ tự động cuộn trang và ghép các phân đoạn thành một bức ảnh duy nhất với độ sắc nét tuyệt đối.

### 2. Chọn thư mục lưu qua nút bấm trực quan
- Không bắt người dùng phải tự gõ chuỗi đường dẫn.
- Có nút bấm **"📁 Chọn thư mục lưu"** mở hộp thoại chọn thư mục của máy tính.
- Sau khi chọn xong, hiển thị tên thư mục rõ ràng và có nút **"Đổi thư mục"** để chọn lại bất cứ lúc nào.
- Tự động lưu thư mục vào bộ nhớ (IndexedDB & Chrome Storage) khi có tích chọn "Nhớ thư mục này".
- Lưu file trực tiếp vào thư mục đã chọn trên máy tính qua File System Access API.

### 3. Khắc phục triệt để lỗi `MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND`
- Trình duyệt Chrome giới hạn API chụp màn hình tối đa 2 lần/giây.
- Đã thiết lập hàng đợi điều tiết (`MIN_CAPTURE_INTERVAL = 850ms`) trong Service Worker.
- Tự động phát hiện lỗi quota và tự động thử lại sau 1.2s nếu gặp sự cố, đảm bảo cuộn chụp trang dài không bao giờ bị đứt quãng.

---

## 🚀 Hướng dẫn nạp tiện ích vào Chrome

1. Mở Chrome và truy cập: `chrome://extensions/`
2. Bật công tắc **"Chế độ dành cho nhà phát triển" (Developer mode)** ở góc trên bên phải.
3. Nếu đã nạp extension trước đó, hãy bấm nút **Làm mới (biểu tượng mũi tên xoay tròn)** tại thẻ của tiện ích, hoặc bấm **"Tải tiện ích đã giải nén" (Load unpacked)** và chọn lại thư mục:
   `d:\OneDrive\AI Relax\1_llm_configs\Extension\chrome-screenshot`
4. Ghim extension lên thanh công cụ và trải nghiệm!
