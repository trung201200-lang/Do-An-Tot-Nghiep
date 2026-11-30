# Giai đoạn 4A — Nghiệm thu website thật trên database riêng

Ngày kiểm tra: 13/11/2026. Nhánh `feature/local-rag`.

Kết luận: **PASS 28/28 nhóm kiểm tra tích hợp** trong phạm vi A–E, bằng Edge, frontend React build thật, Express app thật, bcrypt/JWT/middleware thật và MySQL riêng. Không inject identity, không mock response API trong bộ nghiệm thu này. Chưa triển khai 4B hoặc migration database chính.

## Môi trường và an toàn

Lượt chạy cuối:

- Database: `it_support_rag_ticket_test_1794564697214_5975b1`.
- Website: `http://127.0.0.1:58232`.
- Backend: `http://127.0.0.1:58231`.
- Backup mới: `backend/.cache/ticket-stage1-backups/1794564697107_714955/`.
- Kết quả chi tiết: `backend/.cache/ticket-stage4a/it_support_rag_ticket_test_1794564697214_5975b1/results.json`.
- Ảnh desktop/390/320 và hộp xác nhận ở cùng thư mục kết quả, chỉ phục vụ local.

Các cổng trên là cổng được cấp riêng lúc kiểm thử; tiến trình website/backend nghiệm thu đã đóng khi hoàn tất. Không thay đổi hoặc khởi động lại dịch vụ chính, không sửa `.env`.

Quy trình thực hiện:

1. Đọc Git/schema/tài liệu; tạo dump mới của database chính, kiểm tra checksum, phục hồi vào database mới và so sánh dữ liệu/metadata schema trước migration.
2. Kiểm tra tên database bằng guard; áp dụng 005 → 006 → 007 vào bản sao. Kiểm tra các tool schema/index/CHECK hiện có và số khóa ngoại của bốn bảng mới, kiểm tra snapshot legacy không thay nội dung hoặc suy đoán tác giả.
3. Chỉ thêm bốn tài khoản vào database nghiệm thu: EMPLOYEE `employee@stage4a.invalid`, IT A `ita@stage4a.invalid`, IT B `itb@stage4a.invalid`, ADMIN `admin@stage4a.invalid`. ACTIVE, bcrypt cost 12, mật khẩu ngẫu nhiên giữ trong bộ nhớ, không ghi mã nguồn/CLI/report. Không sửa tài khoản có sẵn.
4. Nạp app Express thật, xác minh `SELECT DATABASE()` của chính pool ứng dụng trước listen. DB_NAME và JWT secret dùng riêng trong tiến trình nghiệm thu; secret được tạo ngẫu nhiên, không thay auth module hoặc `.env`.
5. Build frontend vào cache riêng với `VITE_API_URL=/api`. Web server chuyển tiếp HTTP thật tới backend nghiệm thu; giới hạn đường dẫn Ticket/auth và GET Dashboard, không chuyển tiếp RAG hoặc thao tác ghi KB/Users. Không tạo response fixture hoặc thay router/model/middleware.
6. Mở bốn browser context riêng; điền form login thật, nhận token qua endpoint thật, xác nhận `/auth/me` và role từ DB. Token chỉ nằm trong session của ứng dụng; không trả token ra log/report.
7. Cuối lượt: logout/clear session, đóng browser context và server, giữ database/bản backup để đối chiếu. Không xóa Ticket, history hay database kiểm thử.

Đã chạy thêm kiểm tra guard: thiếu opt-in hoặc DB_NAME sai đều dừng trước backup/thao tác ghi. Không có chế độ fallback sang main.

Có hai lượt tích hợp thành công: lượt đầu `it_support_rag_ticket_test_1794564559035_97dc4a`; lượt cuối bổ sung form/hộp xác nhận trên mobile. Mỗi database có đúng 4 Ticket nghiệm thu mới, tổng 8 Ticket trên hai bản sao riêng. Các mã có thể trùng giữa hai database do cùng nguồn restore; không phải Ticket trên main. Không xóa kết quả lượt đầu.

## Kết quả A–E

| Kịch bản | Kết quả kiểm tra thực tế |
|---|---|
| A — Giải quyết thành công | PASS: EMPLOYEE tạo NEW/LOW/unassigned; ADMIN giao IT A; IT B bị từ chối tiếp nhận; IT A RECEIVED → IN_PROGRESS → RESOLVED; EMPLOYEE đọc giải pháp và CLOSED |
| B — EMPLOYEE trả lại | PASS: lý do công khai được lưu; IN_PROGRESS; giữ assignee/priority/solution; IT và tất cả ADMIN ACTIVE nhận notification; list/Dashboard ưu tiên; phiên bản 2 không thay phiên bản 1; chủ Ticket đóng |
| C — ADMIN trả lại | PASS: lý do nội bộ và phiên bản được giữ; chỉ IT phụ trách nhận thông báo sự kiện; EMPLOYEE không thấy reason/ADMIN_REWORK/solutions/metadata nội bộ trong list/detail/UI; IT nộp bản mới, EMPLOYEE đóng |
| D — Chuyển giao | PASS: ADMIN chuyển IT A → IT B khi IN_PROGRESS; solution hiện hữu và MEDIUM giữ nguyên; history có hai lần phân công; IT A gửi solution bị 403; IT B ghi bản 2, EMPLOYEE đóng |
| E — Quyền/lỗi/retry | PASS trong các ca đã chạy: 400 thiếu dữ liệu, 401 không token, 403 truy cập Ticket người khác/nhận Ticket trái quyền/ghi solution trái quyền, 404 đọc notification người khác, 409 CLOSED/version cũ/xung đột; replay không tăng bản ghi; lỗi mạng/409 giữ form |

Các kiểm tra E dùng fetch từ browser với token của phiên đăng nhập thật cho request trái quyền/stale/retry. Các đường thành công A–D thực hiện bằng UI. Không dùng tài khoản demo chính hoặc đoán mật khẩu.

Retry đúng key sau khi confirm thành công có thể trả 200/replayed, chỉ là receipt cũ. Confirm CLOSED bằng key mới trả 409. Retry bản solution cũ sau khi IT nộp phiên bản mới trả 409.

Notification polling thật được quan sát sau **24.859 ms (~24,9 giây)** từ lúc bắt đầu chờ trên UI. Chỉ người nhận đánh dấu đọc thành công; click mở đúng Ticket và read_at được lưu MySQL. Đây là thời gian chờ polling trong một lần đo, không phải cam kết latency mọi request.

## Ticket của lượt cuối

| Kịch bản | Mã | Trạng thái | Người phụ trách | Phiên bản solution | History | Notification |
|---|---|---|---|---:|---:|---:|
| A | TKT-000150 | CLOSED | IT A | 1 | 6 | 1 |
| B | TKT-000151 | CLOSED | IT A | 2 | 8 | 4 |
| C | TKT-000152 | CLOSED | IT A | 2 | 8 | 2 |
| D | TKT-000153 | CLOSED | IT B | 2 | 9 | 5 |

Solution cuối là hướng xử lý nghiệm thu do IT A hoặc IT B nhập qua form thật. Nội dung API và MySQL khớp; phiên bản trước giữ nguyên. History có actor và thời gian thực; timeline đối chiếu với các dòng được phép xem theo role. Không giả định một số history cố định.

Số thông báo B/D bao gồm ADMIN ACTIVE được phục hồi từ nguồn và ADMIN nghiệm thu mới: mỗi phản hồi EMPLOYEE gửi IT + hai ADMIN. Notification phân công được tính riêng; confirm không tạo thông báo.

Dashboard của bốn phiên đã đối chiếu số lượng theo từng trạng thái, tổng số Ticket và số được giao với MySQL; hàng đợi IT/ADMIN xếp Ticket B được trả lại trước khi giải quyết lại. Danh sách EMPLOYEE chỉ chứa Ticket do tài khoản đó tạo.

## Giao diện và lỗi

- Desktop 1440px, 390px, 320px: list, detail, Dashboard, notifications và phiên bản giải pháp đúng quyền, không tràn ngang trang.
- Form rework EMPLOYEE và ADMIN cùng modal đã kiểm tra ở 390/320; hủy không ghi DB, focus đặt vào Hủy, nội dung nhập giữ nguyên.
- Escape đóng thông báo và trả focus; vào chi tiết chuyển focus về tiêu đề.
- Session reload gọi xác thực thật và giữ đúng người dùng; logout xóa session. Bốn vai trò/session được tách bằng browser context.
- Dùng CDP mô phỏng ngắt/chậm mạng ở tầng trình duyệt. Backend/API vẫn thật, không thay response. Ghi khi offline không đến DB; khôi phục mạng rồi retry chỉ tạo một phản hồi. Đây không phải thử ngắt mạng vật lý hoặc tắt MySQL.
- Thử 409 thật: chủ Ticket xác nhận trước khi ADMIN gửi form đang mở; lỗi hiển thị, reason còn nguyên, thao tác bị khóa tới khi refresh.
- Không có exception JavaScript hoặc request sang backend chính/API ngoài môi trường nghiệm thu.

Không phát hiện lỗi workflow cần sửa trong các kịch bản đã chạy. Không thay source nghiệp vụ, migration hoặc auth trong giai đoạn 4A.

## Hồi quy chạy lại trong giai đoạn 4A

| Bộ kiểm thử | Kết quả | Loại |
|---|---:|---|
| Nghiệm thu stage4a | 28/28 PASS | Website/API/JWT/MySQL riêng thật |
| Giai đoạn 1 | 19/19 PASS | MySQL riêng, HTTP thật, identity inject chỉ trong test |
| Giai đoạn 2 | 16/16 PASS | MySQL riêng, HTTP thật, identity inject chỉ trong test |
| Giai đoạn 2 + 3 | 31/31 PASS | MySQL riêng, HTTP thật, identity inject chỉ trong test |
| Frontend giai đoạn 3 | 12/12 PASS | Edge + API mock |
| Frontend feedback | 13/13 PASS | Edge + API mock |
| Ticket UI 2 | 17/17 PASS | Edge + API mock |
| Knowledge UI 3 | 23/23 PASS | Edge + API mock |
| RAG UI 4 | 19/19 PASS | Edge + API mock, không gọi LLM |
| Build frontend | PASS | Build thường và build nghiệm thu riêng |
| Syntax | PASS | 53 file backend/test và runner browser; JSX qua Vite |
| git diff --check | PASS | Index trống, không commit/push |

DB hồi quy mới: `it_support_rag_ticket_test_1794564783217_94dd72`, `it_support_rag_ticket_test_1794564785586_89cc63`, `it_support_rag_ticket_test_1794564788285_c2580b`. Không ghi các fixture vào database chính hoặc database nghiệm thu A–D.

## Bảo toàn main và Git

Kiểm tra chỉ đọc cuối: data/schema chính vẫn khớp backup mới; **6 Ticket, 32 history, 3 users, 8 KB**, TKT-000149 giữ solution và **9 history**. Main chưa có bốn bảng của 005/006/007. Những bản ghi nguồn được sao chép sang database nghiệm thu cũng giữ nguyên.

Chỉ tạo thêm ba file:

- `backend/tests/ticket-integration-stage4a.cjs`: backup/restore/migrate có guard, tài khoản riêng, real app/pool, web proxy và báo cáo an toàn.
- `frontend/scripts/ticket-integration-stage4a.mjs`: browser driver với đăng nhập/UI/API thật, các kịch bản và đối chiếu MySQL.
- `docs/ticket-integration-stage4a.md`: báo cáo này.

Các thay đổi chưa commit từ trước vẫn được giữ. Không chỉnh file demo-password-maintenance, SQL005/006/007, frontend nghiệp vụ, backend nghiệp vụ, `.env`, AI RAG/KB/Ollama/Gemini. Artifact/backup/profile/build nằm trong các thư mục ignore; có bản sao dữ liệu riêng nên không đưa lên Git/GitHub.

## Chạy lại và chuẩn bị 4B

Trong terminal Windows, từ `backend`:

```powershell
node tests/ticket-integration-stage4a.cjs --run-isolated
```

Lệnh tạo backup và database mới mỗi lần, tạo mật khẩu ngẫu nhiên cho tài khoản riêng, chạy trình duyệt cài sẵn và dừng server cuối lượt. Không tái sử dụng hoặc xóa database cũ. Nếu guard/backup/restore sai hoặc một kiểm tra thất bại thì dừng các bước tiếp theo và báo lỗi an toàn. Không có tùy chọn chạy lên main.

Đánh giá: đủ bằng chứng để **đề xuất chuẩn bị triển khai có kiểm soát 4B** cho workflow đã duyệt; chưa phải phê duyệt migration chính. Chưa thử tải lớn, nhiều máy/trình duyệt, sự cố MySQL/mất điện hoặc phục hồi dữ liệu phát sinh sau backup. RAG thật không được gọi lại trong lượt này; hồi quy RAG chỉ ở frontend mock và code được giữ nguyên.

Trước 4B cần phê duyệt riêng: backup mới và diễn tập phục hồi, cửa sổ dừng ghi, thứ tự migration 005 → 006 → 007, cấu hình URL/CORS của website triển khai, kế hoạch quay lui giữ lịch sử, tài khoản/kịch bản ghi demo được phép trên main. Môi trường 4A dùng same-origin proxy và JWT secret riêng; không tự chuyển cấu hình nghiệm thu sang main.

Dừng sau báo cáo 4A; không triển khai 4B.
