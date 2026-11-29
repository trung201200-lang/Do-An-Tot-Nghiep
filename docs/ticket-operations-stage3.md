# Giai đoạn 3 — ADMIN, thông báo và Ticket cần xử lý lại

Trạng thái: đã triển khai và kiểm thử trên database riêng, chưa triển khai trên database chính. Nhánh `feature/local-rag`. Không commit/push.

## Phạm vi và quyết định nghiệp vụ

- ADMIN phân công/đổi người phụ trách là IT ACTIVE, trên Ticket chưa CLOSED. Thao tác chỉ đổi `assigned_to`, không đổi status, solution hoặc priority.
- Ticket NEW chưa phân công cho phép IT tiếp nhận; nếu đã phân công thì chỉ IT đó được tiếp nhận. ADMIN dùng chức năng phân công, không tự tiếp nhận vào tài khoản ADMIN.
- IT cũ mất quyền ghi giải pháp sau khi chuyển giao. Kiểm tra trong transaction backend, không phụ thuộc việc ẩn nút frontend.
- EMPLOYEE báo còn lỗi: thông báo cho IT đang phụ trách và toàn bộ ADMIN ACTIVE tại thời điểm ghi nhận. ADMIN yêu cầu xử lý lại: thông báo cho IT phụ trách, giữ lý do nội bộ.
- Một phiên bản giải pháp chỉ được phản hồi một lần. EMPLOYEE xác nhận đồng thời ADMIN trả lại: khóa Ticket và unique key bảo đảm chỉ một quyết định thành công, bên còn lại nhận 409.
- ADMIN không ghi solution và không đóng thay chủ Ticket; `/status` không mở lại RESOLVED hoặc đóng Ticket. EMPLOYEE xác nhận vẫn đóng trực tiếp, không cần duyệt.
- IT/ADMIN: IN_PROGRESS có phản hồi cho phiên bản mới nhất được xếp trước, theo thời gian phản hồi giảm dần; tiếp theo ngày tạo/ID giảm dần. Khi có giải pháp mới hoặc CLOSED, không còn ưu tiên xử lý lại. Priority không thay đổi.

## Migration 007

`database/migrations/007_ticket_operations.sql`, chạy sau 005 và 006:

1. Mở rộng `ticket_feedback.type` thêm `ADMIN_REWORK`, cập nhật CHECK yêu cầu lý do. Giữ các hàng feedback/history đã có; không thay đổi hai file SQL 005/006.
2. Tạo `ticket_assignments`: Ticket, ADMIN thực hiện, IT trước/sau, liên kết history, khóa idempotency, thời gian. Unique `(actor_id, request_key)` và `history_id`.
3. Tạo `ticket_notifications`: người nhận, Ticket, loại, tham chiếu feedback hoặc assignment, thời gian tạo/đọc. Unique theo sự kiện nguồn + người nhận; CHECK đúng một nguồn; FK RESTRICT giữ liên kết lịch sử.

Không backfill thông báo cho phản hồi xảy ra trước migration. Không sửa Ticket/solution cũ. Script `backend/tools/migrate-ticket-operations.cjs` chỉ chấp nhận database kiểm thử có tên được guard; từ chối `it_support_rag` trước DDL/DML.

Đã kiểm thử chạy lại 007, so sánh nguyên vẹn solution/feedback/assignment/notification. MySQL DDL có implicit commit: migration không phải một transaction có thể ROLLBACK toàn bộ. Nếu migration bị gián đoạn, dừng ghi và kiểm tra schema trước khi chạy lại 007; không chạy lại tool 006 trên schema đã mở rộng bởi 007 (tool 006 kiểm tra enum của riêng giai đoạn 2).

## API

| Endpoint | Quyền | Payload / kết quả |
|---|---|---|
| `GET /api/tickets/assignees` | ADMIN | `{success, assignees:[{id,name,email}]}`; chỉ IT ACTIVE |
| `PATCH /api/tickets/:id/assignment` | ADMIN | `{assigneeId, expectedAssigneeId}`; expected là ID hiện tại hoặc null; `Idempotency-Key` bắt buộc |
| `POST /api/tickets/:id/admin-rework` | ADMIN | `{solutionId, reason}`; `Idempotency-Key` bắt buộc; chỉ RESOLVED, đúng phiên bản IT hiện tại |
| `GET /api/notifications?limit=20&before=<id>` | IT/ADMIN | `{success, notifications, unreadCount, nextCursor}`; tối đa 100 mỗi trang; chỉ người nhận |
| `PATCH /api/notifications/:id/read` | IT/ADMIN là người nhận | `{}`; `{success, notification:{id,ticket_id,read_at}}`; retry giữ thời gian đọc lần đầu |

Hai API ghi ADMIN trả receipt và cờ `replayed`, frontend tải lại GET chi tiết. Khóa idempotency 16–80 ký tự `[A-Za-z0-9_-]`; frontend sinh UUID trong bộ nhớ, giữ lại khi retry sau lỗi không chắc kết quả. Assignment kiểm tra `expectedAssigneeId` trong khóa dòng chống ghi đè thay đổi đồng thời. Không tự retry tạo bản ghi mới.

Lỗi: 400 dữ liệu/IT không hợp lệ; 401 chưa xác thực; 403 sai quyền; 404 Ticket hoặc thông báo không thuộc người nhận; 409 phiên bản/người phụ trách cũ, trạng thái không phù hợp, xung đột hoặc khóa trùng khác nội dung. Thiếu bảng trả 503 theo middleware hiện có.

`/assignees` được đăng ký trước `/:id`. Router thông báo được mount tại `/api/notifications` trong `app.js`.

## Dữ liệu công khai và nội bộ

- GET chi tiết cho IT/ADMIN có `solutions`: phiên bản, nội dung, tác giả/thời gian, loại phản hồi, lý do, người phản hồi/thời gian.
- Snapshot legacy hiển thị chưa xác định tác giả/thời gian viết, không suy đoán từ người thao tác hiện tại.
- EMPLOYEE không nhận `solutions`, dòng history ADMIN_REWORK, lịch sử phân công hoặc lý do nội bộ. Metadata `needs_rework`/`rework_requested_at` của EMPLOYEE chỉ phản ánh phản hồi công khai của chính EMPLOYEE.
- GET danh sách và GET chi tiết EMPLOYEE đều được kiểm tra không chứa dấu hiệu lý do nội bộ; API ADMIN và thông báo bị từ chối cho EMPLOYEE. Các chuỗi model/lý do vẫn render bằng văn bản React, không HTML trực tiếp.
- IT/ADMIN hiện vẫn được xem toàn bộ Ticket theo quyền sẵn có. Thông báo chỉ của người nhận; không giới hạn quyền đọc Ticket của IT thành chỉ Ticket được giao. Quyền ghi giải pháp luôn yêu cầu đúng IT phụ trách.

## Giao diện

- Header IT/ADMIN có thông báo, số chưa đọc, polling 30 giây, làm mới, read/unread, lỗi/rỗng/loading; click đánh dấu đọc và mở đúng Ticket.
- Giao diện hiển thị tối đa 20 thông báo mới nhất. API có cursor nhưng chưa có UI xem thêm. Không triển khai email/WebSocket/push notification.
- ADMIN có chọn IT ACTIVE và xác nhận phân công; lý do xử lý lại bắt buộc, tối đa 4000 ký tự, xác nhận trước gửi. Lỗi API giữ dữ liệu nhập; 409 hoặc ghi thành công nhưng GET lỗi khóa thao tác cho tới khi tải lại.
- IT/ADMIN xem lịch sử phiên bản và phản hồi tương ứng, timeline phân công. Lý do ADMIN trong timeline có nhãn nội bộ riêng.
- Dashboard và danh sách dùng chung comparator. EMPLOYEE không thấy công cụ nội bộ. Responsive 390/320px, Escape/focus, nội dung XSS dạng text đã được kiểm tra.

## File giai đoạn 3

Tạo mới:

- `database/migrations/007_ticket_operations.sql`
- `backend/tools/migrate-ticket-operations.cjs`
- `backend/src/models/ticketAssignmentModel.js`
- `backend/src/models/notificationModel.js`
- `backend/src/routes/notificationRoutes.js`
- `backend/tests/ticket-operations-stage3.cjs`
- `frontend/src/components/layout/Notifications.jsx`
- `frontend/src/components/tickets/TicketAdministration.jsx`
- `frontend/src/components/tickets/TicketSolutionHistory.jsx`
- `frontend/src/components/tickets/ticketOrder.js`
- `frontend/src/styles/notifications.css`
- `frontend/scripts/ticket-operations-ui-checks.mjs`
- `docs/ticket-operations-stage3.md`

Sửa trên nền giai đoạn trước:

- `backend/src/app.js`
- `backend/src/controllers/ticketController.js`
- `backend/src/routes/ticketRoutes.js`
- `backend/src/models/ticketModel.js`
- `backend/src/models/ticketFeedbackModel.js`
- `backend/tests/ticket-solutions-stage1.cjs`
- `backend/tests/ticket-feedback-stage2.cjs`
- `backend/package.json`
- `frontend/src/App.jsx`
- `frontend/src/Tickets.jsx`
- `frontend/src/components/layout/AppShell.jsx`
- `frontend/src/components/tickets/TicketViews.jsx`
- `frontend/src/components/dashboard/dashboardData.js`
- `frontend/src/pages/OverviewPage.jsx`
- `frontend/src/styles/tickets.css`
- `frontend/scripts/check-ui1.mjs`
- `frontend/scripts/ticket-ui-checks.mjs`
- `frontend/package.json`

Một số file giai đoạn 1/2 vẫn untracked, nên Git báo `??` mặc dù giai đoạn này chỉ mở rộng chúng. Các thay đổi RAG, middleware, auth client, tài liệu cũ, công cụ mật khẩu đã có trong worktree không thuộc phần sửa giai đoạn 3; giữ nguyên. Không stage file nào.

## Kiểm thử cuối

Backend dùng MySQL thật trên ba database riêng, phục hồi từ backup đã xác minh. HTTP đi qua routes/controllers/models thật; danh tính được inject trong riêng tiến trình test. Đây không phải nghiệm thu đăng nhập/JWT trên website chính.

| Bộ kiểm thử | Kết quả |
|---|---|
| Backend giai đoạn 1 | 19/19 PASS |
| Backend giai đoạn 2 riêng | 16/16 PASS |
| Backend giai đoạn 2 + 3 | 31/31 PASS (16 hồi quy + 15 mới) |
| Frontend giai đoạn 3, Edge + API mock | 12/12 PASS |
| Frontend EMPLOYEE feedback | 13/13 PASS |
| UI 1 / UI 2 / UI 3 | 22/22, 17/17, 23/23 PASS |
| UI 4 / UI 5 / UI 6 / UI 7 | 19/19, 17/17, 20/20, 6/6 PASS |
| Frontend build | PASS |
| Syntax 16 file JS/CJS/MJS, JSX qua Vite | PASS |
| `git diff --check`, whitespace file mới | PASS |

Các kiểm tra mới bao gồm migration chặn main/rerun, retry không trùng, receiver isolation/phân trang/read retry, ACTIVE IT, chuyển giao quyền, phân công đồng thời tiếp nhận, EMPLOYEE confirm đồng thời ADMIN rework, nguyên vẹn solution/priority, nội bộ không lộ trong JSON, rollback cả employee/admin rework và assignment khi INSERT notification lỗi.

Ba database của lượt chạy backend cuối:

- `it_support_rag_ticket_test_1794562935683_6e659a` — giai đoạn 1.
- `it_support_rag_ticket_test_1794562938090_50fde5` — giai đoạn 2.
- `it_support_rag_ticket_test_1794562940710_4beb53` — giai đoạn 2+3.

Lệnh PowerShell, chạy trong `backend`, thay đường dẫn backup bằng bản đã xác minh. Ưu tiên gọi Node trực tiếp để tham số không bị wrapper npm PowerShell loại bỏ:

```powershell
node tests/ticket-solutions-stage1.cjs --backup-dir '<thu-muc-backup-da-xac-minh>'
node tests/ticket-feedback-stage2.cjs --backup-dir '<thu-muc-backup-da-xac-minh>'
node tests/ticket-operations-stage3.cjs --backup-dir '<thu-muc-backup-da-xac-minh>'
```

Các script npm tương ứng `test:ticket-solutions:isolated`, `test:ticket-feedback:isolated`, `test:ticket-operations:isolated` vẫn có sẵn. Mỗi lần chạy tạo database kiểm thử mới, không ghi đè/xóa database nào. Backup và kết quả test ở `backend/.cache/`, ảnh/Edge profile ở `frontend/node_modules/.cache/`, đều bị ignore; có dữ liệu riêng, không đưa vào Git.

## Database chính, giới hạn và giai đoạn 4

Database chính chưa có `ticket_solutions`, `ticket_feedback`, `ticket_assignments`, `ticket_notifications`; 005/006/007 chưa được áp dụng. Các test và phép đọc cuối so sánh dữ liệu/schema chính với backup xác nhận không đổi: 6 Ticket, TKT-000149 giữ nguyên solution và 9 dòng lịch sử. Không sửa dữ liệu bảo trì tài khoản hoặc RAG/KB/provider. Index Git trống; SQL cá nhân, `.env`, backup/cache, node_modules và dist đang được ignore.

Chưa nghiệm thu trình duyệt + JWT thật + backend thật cùng nhau. Frontend test hoàn toàn mock; không suy ra website chính đã hoạt động với schema mới. Code mới yêu cầu schema 005–007: không tự chạy website chính để nghiệm thu trước khi được duyệt migration. Legacy snapshot chưa có phiên bản IT hợp lệ không được dùng để xác nhận hoặc yêu cầu rework; cần IT gửi giải pháp thật trong workflow được phê duyệt.

Trước giai đoạn 4 cần:

1. Duyệt danh sách file và lịch triển khai; tạo backup mới, xác minh phục hồi, kiểm tra dung lượng/quyền DB và ràng buộc MySQL 8.
2. Thử toàn tuyến bằng tài khoản đăng nhập thật trên database riêng đã migration, gồm nhận thông báo giữa nhiều phiên, polling, truy cập trái quyền, 409 và nội dung JSON EMPLOYEE.
3. Phê duyệt riêng việc chạy 005 → 006 → 007 trên main và dữ liệu demo được phép thay đổi. Hiện chưa có quyền này.
4. Có cửa sổ dừng ghi và phương án quay lui: nếu lỗi DDL thì dừng thao tác, giữ nguyên bảng/sự kiện, sửa tiến hoặc phục hồi backup vào database khác để đối chiếu. Không DROP bảng, hạ enum hoặc phục hồi đè main làm mất phản hồi/giải pháp mới. Quay lui dữ liệu cần phê duyệt riêng.
5. Nghiệm thu EMPLOYEE → IT → ADMIN → IT → EMPLOYEE, đối chiếu Ticket, phiên bản, feedback, assignment, notification, timeline và Dashboard; giữ nguyên TKT-000149.

Chỉ chuẩn bị hướng dẫn; dừng tại giai đoạn 3.
