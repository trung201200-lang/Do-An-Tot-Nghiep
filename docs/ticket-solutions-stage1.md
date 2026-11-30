# Ticket — giai đoạn 1: bảo toàn giải pháp

## Phạm vi

- Thêm lịch sử giải pháp bất biến trong `ticket_solutions`.
- Chỉ IT đang phụ trách được chuyển Ticket sang RESOLVED và gửi solution.
- ADMIN bị chặn tại model qua endpoint hiện có `PATCH /api/tickets/:id/status`.
- Không thêm endpoint, không đổi response, không thay auth, không sửa frontend/RAG/KB.
- Giữ quyền priority/accept/reopen/close cũ trong giai đoạn này, ngoại trừ quyền gửi solution của ADMIN.
- Chưa có API phân công IT tùy ý; chức năng này thuộc giai đoạn tiếp theo.
- Chưa có xác nhận EMPLOYEE, phản hồi, notification hoặc sắp xếp xử lý lại.

## Schema và nguồn dữ liệu

Migration: `database/migrations/005_ticket_solutions.sql`.

| Trường | Ý nghĩa |
| --- | --- |
| ticket_id | Ticket gốc, FK RESTRICT |
| version | 0 cho snapshot legacy; 1, 2… cho các lần IT gửi giải pháp |
| content | Nội dung nguyên bản của phiên bản |
| author_id | IT gửi giải pháp; NULL với legacy không xác định tác giả |
| authored_at | Thời gian gửi giải pháp mới; NULL với legacy |
| recorded_at | Thời gian lưu bản ghi, không giả làm thời gian tác giả viết bản legacy |
| source | LEGACY_SNAPSHOT hoặc IT_SUBMISSION |

Unique `(ticket_id, version)` và CHECK ràng buộc nguồn/tác giả/thời gian.
Migration chỉ CREATE bảng mới và INSERT snapshot; không UPDATE/DELETE bảng cũ.
Snapshot giữ nguyên khoảng trắng, không đoán tác giả từ assignee hoặc history.
Không tự khôi phục các giải pháp đã mất. `TKT-000149` và lịch sử cũ được giữ nguyên.

Chạy lại migration bỏ qua Ticket đã có phiên bản; không tạo snapshot từ một solution mới
để giả thành dữ liệu legacy. Tool kiểm tra schema trước khi backfill.
DDL MySQL tự commit: lỗi ở bước backfill có thể để lại bảng mới rỗng. DML backfill có transaction;
khắc phục nguyên nhân rồi chạy lại, không cần xóa bảng. Không chạy migration khi có writer đang hoạt động.

## Backup và phục hồi

Backup hiện có nằm trong `backend/.cache/ticket-stage1-backups/20261112095205534_f1ce03/`:

- `it_support_rag.sql`: dump dữ liệu và schema, có dữ liệu riêng; không đưa vào Git hoặc báo cáo công khai.
- `manifest.json`: checksum dump, checksum/count từng bảng, schema và kết quả xác minh.
- Các file `.restore.json`/`.tests.json`: kết quả kiểm tra giới hạn trong thư mục local bị ignore.

Đã phục hồi thực tế và so sánh dữ liệu của 4 bảng: 6 Ticket, 32 history, 3 users, 8 KB.
Đã so sánh metadata cột, charset/collation, khóa, index và AUTO_INCREMENT.
SHOW CREATE TABLE có khác biệt biểu diễn `CHARACTER SET utf8mb4` nhưng metadata tương đương.

Tạo backup mới và xác minh bằng phục hồi vào một DB kiểm thử MỚI:

```powershell
cd D:\DOANTOTNGHIEP\backend
node tools/ticket-stage1-database.cjs --backup-and-verify
```

Tool nạp cấu hình backend nội bộ, không in `.env` hoặc credentials. MySQL client nhận thông tin
xác thực qua môi trường tiến trình con, không đưa password vào dòng lệnh. Cần MySQL client đã cài;
mặc định dùng MySQL Server 8.0 trên Windows, có thể chỉ định thư mục executable qua `MYSQL_BIN_DIR`.
Không cài package. Không lưu credentials trong file cấu hình tạm.

Backup và bản sao test vẫn chứa dữ liệu riêng: giữ local, không gửi lên Git/GitHub.
Không xem `.cache` như vị trí lưu backup lâu dài có thể tùy ý dọn; cần lưu trữ riêng trước khi dọn cache.

## Kiểm thử

```powershell
cd D:\DOANTOTNGHIEP\backend
npm run test:ticket-solutions:isolated -- --backup-dir "D:\DOANTOTNGHIEP\backend\.cache\ticket-stage1-backups\20261112095205534_f1ce03"
```

Mỗi lần chạy phục hồi sang DB mới có tên `it_support_rag_ticket_test_<timestamp>_<random>`.
Không ghi đè/reuse DB khác, không xóa DB/fixtures khi kết thúc. Tool từ chối nếu checksum hỏng
hoặc dữ liệu nguồn đã khác backup; khi đó phải tạo/xác minh backup mới.

Test dùng MySQL thật và route/controller/model thật trong HTTP server kiểm thử riêng.
Identity xác thực được inject riêng trong tiến trình test; không dùng JWT/mật khẩu thật,
không phải nghiệm thu đăng nhập hoặc website thật. Tài khoản fixture chỉ ở DB test.
Không import/chạy backend server hiện hữu.

Kết quả lần triển khai: **19/19 PASS**, bao gồm:

- Guard từ chối migration trên database chính.
- Snapshot legacy, migration lặp, dữ liệu cũ nguyên vẹn.
- IT lưu phiên bản 1 và 2; bản trước không đổi.
- ADMIN, IT khác, EMPLOYEE và request thiếu identity bị từ chối.
- Chặn truyền lén solution qua priority hoặc trạng thái khác.
- Gửi lặp tức thời và hai request đồng thời không thêm phiên bản/lịch sử trùng.
- Lỗi INSERT history sau khi đã lưu solution/update Ticket: rollback cả ba.
- Lỗi INSERT solution: không đổi Ticket/history.
- Legacy chưa được snapshot vẫn được lưu trước khi ghi giải pháp mới.
- Unique/CHECK của database hoạt động.
- Quyền priority, reopen và CLOSED cũ không đổi ngoài phạm vi đã duyệt.
- Các bản ghi gốc trong DB test và toàn bộ database chính khớp backup.

Không chạy các test legacy `stage3-api.cjs`, `stage3-browser.cjs` hoặc test integration khác:
có thể ghi database thật; một số kỳ vọng/cleanup của chúng còn theo workflow/schema cũ.
Không chạy frontend build vì lượt này không thay frontend. UI vẫn có thể hiện form solution
cho ADMIN; backend mới trả 403. Việc cập nhật nút thuộc giai đoạn giao diện sau.

## Chưa áp dụng vào database chính

Migration tool giai đoạn 1 chủ động chỉ chấp nhận tên DB test; không có tùy chọn force/primary.
Database chính chưa có bảng `ticket_solutions`. Không khởi động lại dịch vụ trong lượt triển khai.
Khi backend tải code mới mà database chưa migration, IT chuyển RESOLVED sẽ thất bại an toàn
(503 thiếu bảng, transaction rollback). Không thử ghi Ticket chính trước khi duyệt triển khai
migration và kiểm tra backup mới. GET/list/response hiện hữu không phụ thuộc bảng mới.

Không tuyên bố chống replay xuyên nhiều vòng xử lý: chưa có idempotency key/workflow version.
Chưa có API/UI xem mọi phiên bản; dữ liệu đã lưu để giai đoạn sau cung cấp theo quyền.

## Rollback không làm mất lịch sử

1. Dừng thao tác ghi Ticket trước khi đổi phiên bản backend; không chạy công cụ rollback trên DB chính tự động.
2. Nếu migration chưa chạy trên DB chính (trạng thái hiện tại): không cần rollback DB chính.
3. Nếu chỉ mới tạo schema trên DB test: có thể giữ bảng mới nguyên trạng; không cần DROP hoặc DELETE.
4. Nếu đã có phiên bản giải pháp: luôn giữ `ticket_solutions`; rollback code không được xóa bảng/dữ liệu này.
5. Code cũ không ghi phiên bản và cho ADMIN sửa solution; vì vậy không mở lại thao tác ghi bằng code cũ
   trong lúc rollback. Phục hồi backup vào DB mới và kiểm tra trước khi đề xuất chuyển kết nối.
6. Phục hồi backup cũ có thể bỏ sót dữ liệu phát sinh sau backup; không restore đè DB hiện hành.

Không cung cấp down migration phá hủy dữ liệu. Mọi dọn DB kiểm thử hoặc đổi kết nối cần thao tác
riêng, không nằm trong các script hiện tại.

## Giai đoạn tiếp theo

Chốt/triển khai phân công ADMIN, lịch sử giải pháp theo quyền, xác nhận/phản hồi EMPLOYEE,
yêu cầu xử lý lại của ADMIN, idempotency theo vòng giải pháp, thông báo và UI tương ứng.
Migration vào database chính cần một lượt phê duyệt riêng sau khi kiểm tra backup và dữ liệu mới.
