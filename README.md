# AI Competitive Analysis V2

Bản V2 sử dụng PostgreSQL 17, n8n 2.44.6, YouTube Data API v3, Google Gemini API, cảnh báo tự động qua Gmail (WF05) và giao diện quản lý tiếng Việt. Thư mục `workflows/` chỉ giữ đúng **10 file JSON V2 đang dùng** (`WF01`–`WF10`). Trình khởi động trong `tools/v2-demo` tự động dựng đầy đủ dịch vụ, import & publish sẵn cả 10 workflow — không cần import JSON thủ công.

## Chạy thử nhanh trên máy mới

Yêu cầu: Linux có **Docker Engine**, **Docker Compose v2** và **Python 3**.

### Cách 1: Chạy thử DEMO (không cần API key YouTube/Gemini)
```bash
git clone https://github.com/LeVanTri2006/lowcode_nocode.git
cd lowcode_nocode
python3 -B tools/v2-demo/demo.py start
```

### Cách 2: Chạy LIVE thật với YouTube API + Gemini API + Gmail (WF05)
```bash
git clone https://github.com/LeVanTri2006/lowcode_nocode.git
cd lowcode_nocode
python3 -B tools/v2-demo/live.py start
# (Tùy chọn) Mở chế độ web demo cục bộ và cấu hình Gmail cảnh báo WF05:
python3 -B tools/v2-demo/live.py web-demo
python3 -B tools/v2-demo/live.py gmail
```
Sau khi `start` hoàn tất, Terminal sẽ in URL Website và URL n8n kèm đường dẫn file mật khẩu riêng tư trong `~/.local/state/lowcode-v2-live/` (hoặc `lowcode-v2-demo/`).

## Bản chính trên máy đã cài LIVE V2

Chạy từ thư mục gốc có sẵn node_modules của backend và frontend. Cần Docker cục bộ đang chạy và đủ dung lượng cho hai bản sao lưu.

```bash
python3 -B tools/v2-demo/promote-local.py
```

Lệnh dùng lại tài khoản, cổng và dữ liệu LIVE V2. Lệnh sao lưu hai DB V2, cập nhật dịch vụ và kiểm tra trước khi dừng backend Compose cũ của dự án lowcode-nodecode nếu đang chạy. Không xóa volume, không nhập dữ liệu từ DB cũ và không dừng n8n dùng chung. Các bản sao lưu trong thư mục trạng thái riêng cũng phải được xử lý khi hết hạn lưu trữ. Để kiểm tra lại, chạy `python3 -B tools/v2-demo/live.py audit`.

## Kiểm tra trước khi chạy

Trên Linux có Docker Engine, Docker Compose v2 và Python 3, chạy từ thư mục gốc:

```bash
python3 -B tools/v2-demo/vps.py plan
```

## Khởi tạo V2 trên máy chủ riêng

```bash
python3 -B tools/v2-demo/vps.py start
python3 -B tools/v2-demo/vps.py audit
```

Lệnh start tạo dự án Docker riêng, DB trống và tài khoản mới trong lần chạy đầu. Nhập mã kênh, thời hạn lưu trữ, tham chiếu cấp quyền hợp lệ và khóa API khi được hỏi. Chỉ chạy với dữ liệu đã có quyền sử dụng. Không đưa thư mục trạng thái, mật khẩu hay khóa vào Git.

Dùng đường hầm SSH và các cổng mà trình khởi động in ra. Tài khoản web là `demo`, tài khoản n8n là `owner@example.com`. Mật khẩu ở `~/.local/state/lowcode-v2-vps/operator.password` và `owner.password` trên máy chủ. Giữ thư mục này ở chế độ riêng tư. Thêm kênh ở WF01 sẽ cho phép các lần chạy tự động dùng quota.

- WF01–05 kiểm tra mỗi 3 giờ. WF03 dùng nội dung mới hoặc thay đổi. Mỗi kênh theo dõi tối đa 5 video trong đợt ban đầu.
- WF06–09 chạy theo các mốc 00:30, 06:30, 12:30, 18:30 giờ Việt Nam. Khi khởi động muộn hệ thống kiểm tra đợt gần nhất.
- Từ 07:00 WF10 dùng kế hoạch tất cả kênh đã hoàn thành trong ngày. Xem cảnh báo ở WF05 và tải PDF đã lưu ở WF10.
- Hạn mức nội bộ đặt lại lúc 00:00 giờ Việt Nam. Dùng nhật ký để kiểm tra từng lượt. Các yêu cầu đã gửi có thể phát sinh chi phí.
- Hết thời hạn, hệ thống dừng cấp quyền. Người vận hành phải thực hiện kế hoạch xóa dữ liệu, nhật ký, PDF và bản sao lưu đúng hạn.

## Chuyển dịch vụ và quay lại

Giữ hệ thống cũ và bản sao lưu độc lập cho đến khi đã kiểm tra đăng nhập, kênh, số đo, execution, cảnh báo và PDF. Trình khởi động không chuyển dữ liệu cũ hay đổi tên miền. Chỉ chuyển đường truy cập sau khi kiểm tra thành công và tắt lịch cũ để tránh gọi trùng. Để quay lại, chuyển đường truy cập về hệ thống cũ và dừng riêng V2 bằng `python3 -B tools/v2-demo/vps.py stop`. Không xóa volume.

## Phát triển

Bản cục bộ dùng `python3 -B tools/v2-demo/live.py start` với trạng thái riêng. Lệnh `fix` chỉ áp dụng cho bản LIVE cục bộ đã cài đặt. Để kiểm thử ngoại tuyến, cài phụ thuộc từ lockfile của backend và frontend, tạo Prisma Client, rồi chạy `bash tools/v2-demo/offline-live.sh`.
