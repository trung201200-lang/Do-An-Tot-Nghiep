# Giai đoạn 2 — EMPLOYEE xác nhận kết quả Ticket

## Phạm vi và tương thích

Giữ nguyên 5 trạng thái, migration 005 và toàn bộ dữ liệu/lịch sử cũ.
Migration 006 chỉ thêm `ticket_feedback`, không ALTER/UPDATE bảng cũ.
Không thay auth, dữ liệu người dùng, RAG, KB hoặc provider. Không có thông báo/phân công mới.

Thay đổi nghiệp vụ có chủ đích so với giai đoạn 1: `/status` không còn cho IT/ADMIN chuyển
RESOLVED sang CLOSED/IN_PROGRESS, hoặc gửi CLOSED từ trạng thái khác. Chủ Ticket phải dùng
hai endpoint phản hồi. Test bảo toàn giai đoạn 1 được chuyển sang bước phản hồi EMPLOYEE,
vẫn kiểm tra 19 nhóm về version, quyền gửi solution, transaction và dữ liệu cũ.
ADMIN vẫn đổi priority theo quyền hiện có; không được gửi solution. API accept hiện có giữ nguyên.

## API

| Endpoint | Body | Quyền |
| --- | --- | --- |
| POST `/api/tickets/:id/confirm` | `{solutionId: number}` | EMPLOYEE, chủ Ticket |
| POST `/api/tickets/:id/rework` | `{solutionId: number, reason: string}` | EMPLOYEE, chủ Ticket |

Cả hai bắt buộc header `Idempotency-Key`: 16–80 ký tự ASCII chữ/số/`_`/`-`.
Frontend sử dụng `crypto.randomUUID()`, chỉ giữ key và nội dung pending trong memory.
Lý do REWORK phải có nội dung sau trim, tối đa 4.000 ký tự theo validation JS hiện tại.
Không nhận actor, trạng thái, priority hoặc assignee từ client.

Response thành công: `{success:true, feedback:{id,ticket_id,solution_id,actor_id,type,reason,
created_at,resulting_status}, replayed:boolean}`. Frontend GET lại chi tiết sau thành công.
Không trả request key trong response hoặc history.

400: dữ liệu/key thiếu hoặc sai. 401: chưa xác thực. 403: sai role/chủ Ticket. 404: không có Ticket.
409: trạng thái không phù hợp, version cũ, key đã dùng cho nội dung khác hoặc xung đột đồng thời.
Mã lỗi Ticket an toàn có thể có trong `code`; không trả SQL, stack hoặc dữ liệu nội bộ.

GET chi tiết bổ sung `current_resolution`, `needs_rework`, và thông tin phản hồi trong history:
`feedback_type`, `feedback_reason`, `solution_version`. GET danh sách bổ sung `needs_rework`.
Các field cũ vẫn có; chưa thêm API xem toàn bộ phiên bản giải pháp.

## Transaction và chống gửi trùng

1. Khóa Ticket bằng `SELECT ... FOR UPDATE`.
2. Kiểm tra EMPLOYEE/chủ Ticket và solution mới nhất phải là IT_SUBMISSION, đúng ID,
   đồng nhất với `tickets.solution`.
3. Tra key lưu bền vững. Cùng key/nội dung/vòng xử lý chỉ trả receipt, không ghi lại.
4. Request mới chỉ được thực hiện ở RESOLVED, chưa có phản hồi cho solution đó.
5. Cập nhật trạng thái, INSERT history và INSERT feedback trong cùng transaction.
6. Rollback tất cả khi lỗi. Unique `(solution_id)`, `(actor_id,request_key)` và `(history_id)`
   bảo vệ không ghi trùng. Deadlock/lock timeout được báo xung đột 409.

Retry đúng key của confirm đã thành công có thể trả 200/replayed dù Ticket CLOSED;
đây chỉ là xác nhận receipt, không phải phản hồi mới. Request dùng key mới khi CLOSED trả 409.
Khi IT đã nộp version mới, request của version cũ (kể cả key từng thành công) trả 409.

`needs_rework` được suy ra từ dữ liệu bền vững: Ticket IN_PROGRESS và phản hồi REWORK
trỏ tới solution mới nhất. Không cần thêm cột có nguy cơ lệch với history.
IT nộp version tiếp theo thì cờ này tự hết; không thay assignee hoặc priority.
Giai đoạn 3 có thể dùng cờ và thời gian phản hồi để sắp xếp/thông báo; giai đoạn 2 chưa đổi thứ tự.

## Bảo vệ nội dung lịch sử

EMPLOYEE không nhận raw free-text `note` cũ vì schema trước đây chưa phân loại công khai/nội bộ.
Backend thay bằng diễn biến công khai sinh từ trạng thái, kèm phản hồi EMPLOYEE có cấu trúc.
Tên/id actor hiện là ADMIN được thay bằng thông tin bộ phận hỗ trợ trong response EMPLOYEE.
IT/ADMIN vẫn nhận lịch sử gốc. Không sửa bất kỳ note cũ nào trong database.
Không lưu hoặc trả lý do quản trị mới trong giai đoạn này.

Snapshot LEGACY_SNAPSHOT chưa xác minh tác giả không được tự coi là giải pháp IT có thể xác nhận.
Frontend hiển thị thông báo nếu RESOLVED nhưng thiếu phiên bản IT hợp lệ. Không tự sửa Ticket legacy.

## Frontend

- EMPLOYEE chủ Ticket RESOLVED thấy “Đã xử lý — Vui lòng xác nhận”, solution mới nhất,
  “Đã khắc phục” và “Vẫn còn lỗi”. Cả hai thao tác có hộp xác nhận trước gửi.
- REWORK bắt buộc lý do; lỗi API giữ nội dung form. Reason/model text render bằng React text.
- Chống nhấn đúp bằng khóa đồng bộ; retry cùng nội dung dùng cùng key trong phiên màn hình.
- Thành công thì làm mới detail/timeline. 409 hoặc thành công nhưng GET thất bại khóa các thao tác
  cho đến khi làm mới. Không lưu nội dung phản hồi vào localStorage/sessionStorage.
- CLOSED không có nút phản hồi; nhãn “Đã khắc phục — Hoàn tất”.
- IT/ADMIN không có nút owner hoặc đóng/mở lại cũ; ADMIN không còn form nhập solution.

## Kiểm thử đã chạy

| Bộ kiểm thử | Kết quả | Môi trường |
| --- | --- | --- |
| ticket-feedback-stage2.cjs | 16/16 PASS | MySQL riêng + HTTP route/controller/model thật, identity inject trong tiến trình test |
| ticket-solutions-stage1.cjs | 19/19 PASS | MySQL riêng; hai bước reopen/close cập nhật theo workflow EMPLOYEE được duyệt |
| test:ticket-feedback | 13/13 PASS | Edge, mọi API mock |
| test:ui2 | 17/17 PASS | Edge, mọi API mock |
| test:ui1 | 22/22 PASS | Edge, mọi API mock |
| test:ui4 | 19/19 PASS | Edge, mọi API mock; không gọi LLM |
| npm run build | PASS | Vite build |
| git diff --check | PASS | Không stage/commit |

Backend bao phủ ownership, invalid input, CLOSED/trạng thái khác, key trùng/khác nội dung,
hai request đồng thời, stale version, giữ solution/assignee/priority, rollback, reload model
vẫn nhận key cũ, chặn `/status`, lọc note nội bộ và bảo toàn dữ liệu gốc.
UI bao phủ cancel/focus, nhấn đúp, mạng mất response sau khi server đã lưu, 409, GET lỗi sau POST,
XSS, quyền và 390/320px. Runtime.enable timeout trong sandbox đã được xử lý bằng chạy Edge
ngoài giới hạn sandbox; không thay kết nối API thật. Chưa nghiệm thu đăng nhập/website với DB chính.

Các DB mới chỉ phục vụ test, không dọn/xóa tự động:

- `it_support_rag_ticket_test_1794560580059_e2969d`: giai đoạn 2.
- `it_support_rag_ticket_test_1794560628021_ca6e8b`: hồi quy giai đoạn 1.

Lệnh chạy lại (tạo DB test mới, không ghi đè DB trước):

```powershell
cd D:\DOANTOTNGHIEP\backend
npm run test:ticket-feedback:isolated -- --backup-dir "D:\DOANTOTNGHIEP\backend\.cache\ticket-stage1-backups\20261112095205534_f1ce03"
npm run test:ticket-solutions:isolated -- --backup-dir "D:\DOANTOTNGHIEP\backend\.cache\ticket-stage1-backups\20261112095205534_f1ce03"
cd D:\DOANTOTNGHIEP\frontend
npm run build
npm run test:ticket-feedback
npm run test:ui2
```

Nếu dữ liệu nguồn đã khác backup, công cụ dừng trước restore; cần backup/xác minh mới.
Không chạy các test integration legacy có thể ghi database chính.

## Database chính và triển khai

Đã đối chiếu checksum/schema với backup: không đổi 4 bảng gốc, chưa có ticket_solutions/ticket_feedback.
`TKT-000149` vẫn IN_PROGRESS, LOW, assigned_to=2, solution giữ nguyên và 9 dòng history.
Không chạy website nghiệm thu, không restart backend, không migration DB chính.

Code mới cần cả 005 và 006, bao gồm các truy vấn GET list/detail. Nếu chạy code mới trên DB chưa
migration, API Ticket có thể trả 503 thiếu bảng. Phải có lượt phê duyệt triển khai riêng,
backup mới và cửa sổ dừng ghi trước khi áp dụng trên DB chính. Không tự fallback bằng dữ liệu giả.
Rollback ứng dụng cần dừng ghi Ticket; không DROP ticket_feedback/ticket_solutions hay restore đè
backup cũ, vì sẽ mất phiên bản hoặc phản hồi phát sinh. Giữ các bảng bổ sung nguyên trạng.

## File thay đổi trong giai đoạn 2

Mới:
- database/migrations/006_ticket_feedback.sql
- backend/tools/migrate-ticket-feedback.cjs
- backend/src/models/ticketFeedbackModel.js
- backend/tests/ticket-feedback-stage2.cjs
- frontend/src/components/tickets/TicketFeedback.jsx
- frontend/scripts/ticket-feedback-ui-checks.mjs
- docs/ticket-feedback-stage2.md

Cập nhật:
- backend/src/models/ticketModel.js
- backend/src/controllers/ticketController.js
- backend/src/routes/ticketRoutes.js
- backend/src/middleware/errorMiddleware.js (chỉ bổ sung code lỗi Ticket an toàn)
- backend/tests/ticket-solutions-stage1.cjs
- backend/package.json
- frontend/src/Tickets.jsx
- frontend/src/api.js
- frontend/src/components/tickets/TicketViews.jsx
- frontend/src/styles/tickets.css
- frontend/scripts/check-ui1.mjs
- frontend/scripts/ticket-ui-checks.mjs
- frontend/package.json

## Giai đoạn 3

Thông báo cho IT/ADMIN, sắp xếp hàng đợi xử lý lại, ADMIN yêu cầu xử lý lại có lý do nội bộ,
phân công IT theo nghiệp vụ đã duyệt và giao diện lịch sử nhiều phiên bản theo quyền.
Chưa triển khai những phần này, chưa commit/push.
