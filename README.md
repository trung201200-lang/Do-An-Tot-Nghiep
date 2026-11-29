# Hệ thống hỗ trợ CNTT nội bộ

Hệ thống hỗ trợ xử lý sự cố CNTT nội bộ: quản lý Ticket và tra cứu hướng dẫn trong Kho kiến thức (Knowledge Base).

Bản hiện tại gồm Authentication/RBAC, Dashboard, Ticket có lịch sử giải pháp và xác nhận của EMPLOYEE, Knowledge Base, thông báo và giao diện quản lý người dùng cho ADMIN. Trợ lý AI dùng pipeline RAG với E5 và provider backend; bản demo đã nghiệm thu dùng Ollama, Gemini vẫn được giữ để đối chứng. AI trả lời từng câu độc lập và không tự tạo/cập nhật Ticket. Stage 4D đạt GO có điều kiện cho demo local; chưa phát hành production.

Lịch sử phát triển: Giai đoạn 1–4 xây dựng Authentication/RBAC, Ticket và KB; GĐ5.2–5.4 bổ sung embedding, vector retrieval và generation bằng Gemini; GĐ5.5 tích hợp giao diện hỏi đáp. Các mục GĐ bên dưới giữ phạm vi và kết quả tại thời điểm đó; xem tổng kết Stage 4D, Stage 5A và Stage 5B trong [báo cáo công khai](docs/release-acceptance-summary.md).

## Công nghệ

- Frontend: React, Vite, CSS; quản lý giao diện bằng React state.
- Backend: Node.js, Express 5, mysql2, dotenv, cors.
- Database: MySQL 8.0.43 đã nghiệm thu; MySQL Workbench là công cụ quản trị tùy chọn.
- Authentication: JWT (HS256), bcrypt (cost 12).
- Môi trường local đã dùng: Node.js 22.17.1, npm 10.9.2. Chạy ứng dụng local không cần XAMPP hoặc Docker; job CI integration dùng Docker trên runner Ubuntu để tạo MySQL kiểm thử riêng.

## Cấu trúc

```text
frontend/src/           Đăng nhập, Ticket, Knowledge Base, API helper
backend/src/config/     Cấu hình môi trường, MySQL, JWT
backend/src/controllers/ Auth, users, Ticket, Knowledge Base, health
backend/src/models/     Truy vấn MySQL sử dụng tham số
backend/src/middleware/  JWT, RBAC, xử lý lỗi
backend/src/routes/      Định tuyến API
backend/src/utils/       Validation, seed users và Knowledge Base
backend/tests/           Kiểm thử API, browser và hồi quy
backend/server.js        Khởi động server
database/               Schema gốc và migration 005–007 qua công cụ có guard
docs/                   Tài liệu, báo cáo và ảnh kiểm thử
```

## Vai trò

| Role | Ticket | Knowledge Base | Users |
| --- | --- | --- | --- |
| EMPLOYEE | Tạo/xem Ticket của mình; xác nhận đã khắc phục hoặc báo còn lỗi khi RESOLVED | Chỉ đọc bài PUBLISHED | Xem thông tin phiên của mình |
| IT | Xem tất cả; tiếp nhận NEW chưa phân công hoặc đã giao cho mình; gửi giải pháp cho Ticket mình phụ trách | Xem tất cả, tạo, sửa, đổi trạng thái | Không quản trị |
| ADMIN | Giám sát, phân công IT ACTIVE, đổi priority và yêu cầu xử lý lại; không tiếp nhận, ghi đè solution hoặc đóng thay EMPLOYEE | Quyền giống IT | Quản lý qua giao diện và API |

Menu Quản lý người dùng chỉ hiện với ADMIN. Backend kiểm tra quyền từ database trên mỗi yêu cầu, không chỉ dựa vào nút hiển thị trên frontend.

## Chức năng đã hoàn thành

### Authentication

- Đăng nhập, JWT, RBAC; chặn tài khoản INACTIVE.
- Mật khẩu lưu bằng bcrypt, không lưu plaintext trong database.
- Frontend giữ token trong sessionStorage theo tab, gọi /api/auth/me khi reload; kiểm tra lại khi quay lại tab và định kỳ một phút.
- Đăng xuất xóa token ở trình duyệt; chưa có cơ chế thu hồi token phía server.

### Ticket Management

- EMPLOYEE tạo yêu cầu ở NEW/LOW, chưa có người phụ trách. ADMIN có thể phân công IT ACTIVE; chỉ IT được phân công hoặc IT nhận yêu cầu chưa phân công được tiếp nhận NEW → RECEIVED.
- IT phụ trách chuyển RECEIVED → IN_PROGRESS → RESOLVED, bắt buộc nhập giải pháp mới. Mỗi lần RESOLVED lưu phiên bản trong `ticket_solutions`, giữ `tickets.solution` để tương thích và ghi history trong cùng transaction.
- Khi RESOLVED với phiên bản IT hợp lệ, chủ Ticket chọn “Đã khắc phục” để CLOSED hoặc “Vẫn còn lỗi” kèm lý do để IN_PROGRESS. Không cần ADMIN duyệt; phản hồi kiểm tra phiên bản và idempotency key.
- ADMIN có thể yêu cầu xử lý lại RESOLVED → IN_PROGRESS kèm lý do nội bộ; lý do này không trả cho EMPLOYEE. ADMIN không được gửi/ghi đè solution hoặc đóng thay EMPLOYEE. Endpoint status hiện vẫn cho ADMIN chuyển RECEIVED → IN_PROGRESS.
- Phân công lại giữ status/solution/priority; IT cũ không được gửi giải pháp sau chuyển giao. Priority LOW/MEDIUM/HIGH được đổi thủ công bởi IT/ADMIN theo kiểm tra người phụ trách của API; phản hồi xử lý lại không tự đổi priority hoặc assignee.
- Ticket cần xử lý lại được ưu tiên trong danh sách IT/ADMIN; thông báo phân công/phản hồi chỉ người nhận IT/ADMIN được xem và đánh dấu đã đọc. CLOSED chỉ xem, không mở lại qua workflow hiện tại.
- Lưu history, phiên bản giải pháp và phản hồi theo quyền; transaction, khóa dòng và kiểm tra xung đột bảo vệ cập nhật. Snapshot legacy không tự suy đoán tác giả hoặc thời gian; dữ liệu cũ được bảo toàn.

### Knowledge Base

- Danh sách, chi tiết, tạo/sửa bài, trạng thái và phân quyền.
- Employee chỉ đọc PUBLISHED; IT/Admin quản lý mọi trạng thái.
- Tìm theo code/title, trim khoảng trắng, không phân biệt hoa/thường. Từ khóa rỗng trả toàn bộ danh sách API cho phép xem.
- Tám bài demo tiếng Việt về Wi-Fi, máy in, mật khẩu, email, máy chậm, thư mục mạng, microphone và website nội bộ.
- Loading, thông báo lỗi, danh sách rỗng, giữ xuống dòng nội dung; hỗ trợ bố cục màn hình nhỏ.

## Knowledge Base workflow

```text
DRAFT → PUBLISHED → ARCHIVED → DRAFT
```

Bài mới luôn DRAFT. Backend tự sinh code dạng KB-000001 từ ID thực tế; không yêu cầu mã bắt đầu từ 1 và có thể nhảy số. PUT chỉ sửa title/content; PATCH status chỉ cho phép chuyển theo workflow trên. Không có API xóa bài.

Keyword Search khác Semantic Search và RAG. Search hiện tại chỉ lọc chuỗi code/title trên danh sách frontend đã lấy từ API; không tìm theo ý nghĩa, không truy xuất vector và không sinh câu trả lời.

## Schema và thiết lập database

Ứng dụng hiện yêu cầu **8 bảng**: `users`, `tickets`, `ticket_history`, `knowledge_articles`, `ticket_solutions`, `ticket_feedback`, `ticket_assignments`, `ticket_notifications`. Theo nghiệm thu Stage 4D, MAIN `it_support_rag` đã có schema complete=true và migration 005–007; **không chạy lại seed, SQL tạo bảng hoặc migration trên MAIN này**.

**Cài mới:** chỉ trên MySQL local mới, chưa có database/dữ liệu cần bảo toàn. Các file sau tạo bốn bảng nền tảng, chưa đủ để chạy workflow Ticket hiện tại:

1. database/01_create_database.sql
2. database/02_create_users.sql
3. database/03_create_tickets.sql
4. database/04_create_knowledge_base.sql

Sau đó chuẩn bị 005 → 006 → 007 bằng công cụ triển khai có guard theo [hướng dẫn deployment](docs/ticket-deployment-stage4b11.md), xác minh schema contract đầy đủ trước khi mở ứng dụng hoặc seed dữ liệu demo lần đầu. Chỉ thực thi đường ghi khi đúng database đích, đủ điều kiện an toàn và được phê duyệt; không chạy SQL thủ công để bỏ qua guard. `CREATE IF NOT EXISTS` của schema gốc không nâng cấp bảng cũ.

**Nâng cấp database có sẵn:** dùng kế hoạch bảo trì, backup đã restore kiểm chứng và công cụ deployment; không làm theo hướng dẫn cài mới. **TEST:** dùng database riêng với guard của runner, backend 5001/frontend 5174; không trỏ test ghi dữ liệu vào MAIN 5000/5173. CI tự tạo MySQL/schema/fixture riêng, không dùng database MAIN local.

## Cấu hình local

Giữ cấu hình MySQL đang hoạt động trong backend/.env. Khi thiết lập mới, sao chép backend/.env.example thành backend/.env rồi điền cấu hình MySQL, JWT_SECRET ngẫu nhiên dài ít nhất 32 ký tự và SEED_USER_PASSWORD. Không đưa file .env hoặc secret thật vào Git.

SEED_USER_PASSWORD chỉ dùng tạo tài khoản local/demo lần đầu, ít nhất 8 ký tự và tối đa 72 byte UTF-8. Seed bỏ qua tài khoản có sẵn, không đổi mật khẩu hoặc quyền. Khởi động lại backend sau khi sửa cấu hình môi trường. Frontend mặc định gọi http://127.0.0.1:5000/api; có thể cấu hình VITE_API_URL theo API helper hiện tại.

## Cài đặt và chạy

Trên máy mới, cài dependency theo lockfile bằng `npm.cmd ci` trong từng thư mục backend/frontend. Với MAIN đang chạy, không cài lại dependency trong lúc nghiệm thu; dùng cấu hình và dependency đã xác minh. Chỉ khởi chạy khi schema tám bảng sẵn sàng và cổng chưa có tiến trình.

Terminal thứ nhất, từ thư mục gốc:

```powershell
cd backend
npm.cmd run dev
```

Có thể dùng npm.cmd start để chạy backend không có nodemon. Seed `seed:users` và `seed:knowledge` chỉ dành cho lần chuẩn bị demo trên môi trường mới đã được cho phép ghi, sau khi schema đầy đủ; không phải bước khởi động MAIN đã nghiệm thu.

Terminal thứ hai, từ thư mục gốc:

```powershell
cd frontend
npm.cmd run dev
```

Trên PowerShell, npm.cmd tương đương npm và tránh lỗi ExecutionPolicy của npm.ps1. Các lệnh tương ứng là npm ci, npm run dev và npm run build.

- Frontend: http://127.0.0.1:5173
- Backend: http://127.0.0.1:5000
- Health: http://127.0.0.1:5000/api/health
- MySQL health: http://127.0.0.1:5000/api/health/db

Trong frontend, dùng npm.cmd run build để build và npm.cmd run preview để xem bản build. Dùng Ctrl+C dừng server. Origin frontend mặc định được backend cho phép là http://127.0.0.1:5173.

## Tài khoản demo

| Email | Role |
| --- | --- |
| employee@test.local | EMPLOYEE |
| it@test.local | IT |
| admin@test.local | ADMIN |

Chỉ dùng local/demo. Mật khẩu là SEED_USER_PASSWORD tại thời điểm tạo tài khoản; không công bố mật khẩu thật trong tài liệu. Ba tài khoản demo hiện ACTIVE.

Sau đăng nhập, hệ thống mở trang Tổng quan. Dùng menu bên để truy cập Yêu cầu hỗ trợ, Kho kiến thức hoặc Trợ lý AI; Quản lý người dùng chỉ dành cho ADMIN. Tải lại trang giữ phiên đăng nhập và trở về Tổng quan. Frontend không lưu mật khẩu vào sessionStorage/localStorage.

## Seed Knowledge Base

Chỉ chạy npm.cmd run seed:knowledge trong backend khi chuẩn bị môi trường demo mới đã được cho phép ghi; không chạy lại trên MAIN đã nghiệm thu. Script yêu cầu MySQL local, bảng knowledge_articles và tài khoản it@test.local có role IT, status ACTIVE; từ chối production.

Mỗi bài mới được tạo rồi xuất bản bằng model hiện có. Seed nhận diện bài qua tiêu đề gốc hoặc marker [DEMO-KB:...] trong nội dung. Bài đã tồn tại được bỏ qua hoàn toàn: không đổi code, nội dung, trạng thái hoặc timestamp. Kết quả lịch sử GĐ4.5 ghi nhận lần chạy lại tạo 0, bỏ qua 8; đây không phải yêu cầu chạy lại trên MAIN hiện tại.

Nếu mất cả tiêu đề gốc và marker hoặc nhận diện bị trùng, script dừng để kiểm tra thủ công. Seed không tự xuất bản lại bài đã tồn tại ở DRAFT/ARCHIVED. Không xóa dữ liệu để seed lại. Nội dung seed là dữ liệu đồ án, không phải quy trình chính thức của doanh nghiệp.

## API

Các API nghiệp vụ yêu cầu `Authorization: Bearer <token>`.

| Method | API | Quyền / chức năng |
| --- | --- | --- |
| GET | /api/health, /api/health/db | Công khai |
| POST | /api/auth/login | Công khai, nhận email/password |
| GET | /api/auth/me | User ACTIVE có JWT hợp lệ |
| GET | /api/test/employee | EMPLOYEE, IT, ADMIN |
| GET | /api/test/it | IT, ADMIN |
| GET | /api/test/admin | ADMIN |
| GET, POST | /api/users | ADMIN: danh sách/tạo user |
| PATCH | /api/users/:id/status, /api/users/:id/role | ADMIN |
| POST | /api/tickets | EMPLOYEE tạo Ticket |
| GET | /api/tickets, /api/tickets/:id | Danh sách/chi tiết và history theo quyền |
| PATCH | /api/tickets/:id/accept | Chỉ IT; NEW chưa phân công hoặc được phân công cho chính mình |
| PATCH | /api/tickets/:id/priority | IT/ADMIN, kiểm tra người được giao |
| PATCH | /api/tickets/:id/status | IT phụ trách: RECEIVED → IN_PROGRESS → RESOLVED; ADMIN chỉ RECEIVED → IN_PROGRESS; không đóng hoặc trả lại RESOLVED qua endpoint này |
| GET | /api/tickets/assignees | ADMIN: danh sách IT ACTIVE có thể phân công |
| PATCH | /api/tickets/:id/assignment | ADMIN phân công/chuyển giao IT; kiểm tra người phụ trách kỳ vọng và idempotency key |
| POST | /api/tickets/:id/confirm, /api/tickets/:id/rework | EMPLOYEE là chủ Ticket; RESOLVED, đúng phiên bản IT; confirm → CLOSED, rework kèm lý do → IN_PROGRESS |
| POST | /api/tickets/:id/admin-rework | ADMIN yêu cầu xử lý lại RESOLVED, đúng phiên bản IT; lý do nội bộ bắt buộc |
| GET | /api/notifications | IT/ADMIN chỉ xem thông báo của chính mình |
| PATCH | /api/notifications/:id/read | IT/ADMIN là người nhận; đánh dấu đã đọc là thao tác ghi |
| GET | /api/knowledge, /api/knowledge/:id | Employee chỉ PUBLISHED; IT/Admin mọi trạng thái |
| POST | /api/knowledge | IT/ADMIN; title, content |
| PUT | /api/knowledge/:id | IT/ADMIN; title, content |
| PATCH | /api/knowledge/:id/status | IT/ADMIN; status |
| POST | /api/rag/ask | EMPLOYEE/IT/ADMIN ACTIVE; question → answer/sources hoặc fallback |

Response dùng success, message khi phù hợp và dữ liệu; KB trả articles cho danh sách hoặc article cho một bài. Không trả password/hash. HTTP 400: validation; 401: phiên không hợp lệ; 403: sai quyền; 404: không tồn tại; 409: trùng mã/email, trạng thái/phiên bản cũ hoặc xung đột đồng thời; 413: vượt giới hạn JSON 16 KB; 500/503: lỗi xử lý/database, thông báo an toàn.

## Kiểm thử và tài liệu

Kiểm thử hiện tại không cần MySQL/model: xem mục **Nghiệm thu cuối và CI**, build frontend trước backend `test:unit`. Các unit/mock không chứng minh workflow trên MySQL hoặc câu trả lời AI thật. Test tích hợp có ghi chỉ chạy trên database TEST riêng, với guard và phạm vi đã duyệt; nghiệm thu MAIN giữ phạm vi chỉ đọc của Stage 4D.

**Hồ sơ lịch sử GĐ4.5 — không dùng làm lệnh nghiệm thu MAIN hiện tại.** Runner dưới đây có tạo/dọn dữ liệu và chạy seed, phụ thuộc schema/baseline cũ; chỉ giữ để truy vết kết quả lịch sử:

```powershell
node tests/stage4-5-regression.cjs
```

Ở thời điểm GĐ4.5, script tái sử dụng bộ API/browser, chạy build frontend và seed hai lần; kết quả lưu tại docs/stage4-5-results.json. Runner cũ cần MySQL local, tài khoản demo khớp cấu hình, Microsoft Edge, Playwright tại thư mục tạm it-support-browser-check/node_modules/playwright và cổng 5173 trống. Bản hiện tại đã có Playwright trong devDependencies; không áp dụng cách thiết lập runner cũ cho CI mới hoặc chạy lại để ghi đè báo cáo lịch sử.

Bộ tổng hợp dành cho bộ dữ liệu demo 3 users / 3 tickets / 17 history / 8 bài KB; dừng nếu dữ liệu ban đầu khác. Không chạy đồng thời với người khác sửa dữ liệu. Test tạo và dọn đúng bản ghi tạm, đối chiếu toàn bộ dữ liệu gốc trước/sau; không reset AUTO_INCREMENT. Kiểm thử seed giữ nội dung đã sửa dùng mô phỏng, không biên tập tám bài thật.

Kết quả GĐ4.5: Auth API 23/23, Ticket API 30/30, KB API 30/30, browser đăng nhập 7/7, browser Ticket 5/5, browser KB 39/39 PASS; health, DB health, build và hai lần seed PASS. Dữ liệu cuối: 3 users, 3 tickets, 17 history, 8 bài KB PUBLISHED.

- [GĐ2: Auth và RBAC](docs/giai-doan-2.md)
- [GĐ3: Ticket](docs/giai-doan-3.md)
- [GĐ4.2: KB API](docs/giai-doan-4-2.md)
- [GĐ4.3: Seed](docs/giai-doan-4-3.md)
- [GĐ4.4: Frontend KB](docs/giai-doan-4-4.md)
- [GĐ4.5: Tổng kết và kiểm thử](docs/giai-doan-4-5.md)

Tài liệu từng giai đoạn và các mục GĐ bên dưới mô tả trạng thái tại thời điểm đó. Phần vận hành hiện hành và tổng kết Stage 4D/5A là mốc đọc cho bản chuẩn bị release.

## Trạng thái dự án và giới hạn

Đã hoàn thành Authentication/RBAC, Ticket Management và Knowledge Base. Giai đoạn 4 đã hoàn thành.

Đã có thử nghiệm Chunking, Embedding, Vector Retrieval và RAG Generation tại backend. Đã có giao diện Trợ lý CNTT; chưa có chat memory, Qdrant hoặc triển khai production.

Hiện chưa phân trang, cập nhật thời gian thực, upload hoặc lịch sử phiên bản KB. Search không bỏ dấu tiếng Việt; chuyển tab không lưu form chưa gửi. Review bảo mật ở phạm vi đồ án/local, chưa phải đánh giá bảo mật triển khai production.

GĐ6.4 đã hoàn thành kiểm chứng bản demo cuối. Xem [báo cáo](docs/giai-doan-6-4.md), [kịch bản demo 7–10 phút](docs/giai-doan-6-4-demo-script.md) và [kết quả](docs/stage6-4-results.json). Phạm vi RAG kiểm chứng mới dùng E5 thật/Gemini mock, 0 request Gemini thật; hai P2 vẫn MITIGATED. Dừng sau GĐ6.4.

## GĐ5.4: RAG Generation với Gemini

Dependency mới: @google/genai 2.24.0. Trong backend, chạy npm ci khi cài lại dependency. Chỉ cấu hình GEMINI_API_KEY trong backend/.env local (đã ignore); đặt GEMINI_MODEL=gemini-3.5-flash-lite theo model đã được phê duyệt. Không in key, đưa key vào frontend hoặc commit .env. .env.example chỉ chứa tên biến và giá trị mẫu không bí mật.

POST /api/rag/ask yêu cầu JWT hiện tại của EMPLOYEE/IT/ADMIN ACTIVE, body gồm question (chuỗi 1–1000 ký tự). Response gồm answered, answer, sources; fallback có answered=false và sources=[]. Ví dụ body: {"question":"Không kết nối được Wi-Fi thì làm gì?"}. Lỗi provider/đầu ra trả HTTP 502/503/504 có code và message an toàn; không được coi là câu trả lời thành công.

Chạy trong thư mục backend:

~~~powershell
npm run test:stage5-4:logic
node tests/stage5-4-api.cjs
npm run test:stage5-4
~~~

Hai lệnh đầu dùng Gemini mock; API test đăng nhập MySQL thật. Lệnh cuối gọi Gemini thật cho các câu vượt threshold, ghi kết quả 24 câu và chạy regression GĐ5.2/5.3, Auth, Ticket, KB. Cần MySQL local, cấu hình demo đang hoạt động, model embedding local/cached và key/model hợp lệ; không chạy đồng thời với người sửa dữ liệu. Lượt thực nghiệm đã lưu gọi Gemini 18 lần; chạy lại có thể phát sinh quota/chi phí và kết quả khác. Runner giữ lượt trước trong previousAttempts và đặt đánh giá thủ công lượt mới về PENDING, cần rà soát lại từng câu. Exit code 0/completed=true chỉ xác nhận chạy đủ, không bảo đảm chất lượng mọi câu.

Kết quả hiện tại: 14 answer, 8 fallback, 2 lỗi kiểm tra evidence; groundedness thủ công 13 PASS/1 PARTIAL trên 14 answer. Xem [báo cáo GĐ5.4](docs/giai-doan-5-4.md) và [kết quả đầy đủ](docs/stage5-4-results.json), gồm các trường hợp chưa đạt. Không chạy seed hoặc thay threshold để làm đẹp kết quả.

## GĐ5.5: Giao diện Trợ lý CNTT

Đăng nhập bằng EMPLOYEE, IT hoặc ADMIN, chọn **Trợ lý CNTT**, nhập câu hỏi rồi bấm **Gửi câu hỏi** hoặc Enter (Shift+Enter xuống dòng). Giao diện gọi POST /api/rag/ask bằng JWT hiện tại; Gemini chạy ở backend, frontend không chứa API key. Answer được hiển thị dưới dạng text cùng mã/tiêu đề nguồn; fallback và lỗi provider/evidence có thông báo riêng. API hiện không trả nguyên nhân chi tiết cho từng dạng fallback.

Khi fallback, EMPLOYEE có nút **Tạo yêu cầu hỗ trợ** để chuyển sang mục Ticket; người dùng chọn **Tạo yêu cầu** và tự gửi form. Không tự động tạo Ticket. Chỉ giữ kết quả hiện tại trong state; chuyển tab hoặc đăng xuất sẽ xóa.

GĐ5.5 đã kiểm thử 34 browser tests, regression 83 API nghiệp vụ + 51 browser cũ + 23 RAG logic/API, build và giữ dữ liệu gốc PASS; dùng đúng một request Gemini thật. Xem [báo cáo GĐ5.5](docs/giai-doan-5-5.md) và [kết quả kiểm thử](docs/stage5-5-results.json). Trong backend, node tests/stage5-5-regression.cjs chạy bộ tổng hợp; cần MySQL local, tài khoản demo, Edge và Playwright tại thư mục tạm như các bộ browser trước. Lệnh có gọi Gemini thật; không chạy lại nếu chỉ muốn xem kết quả đã lưu. Các hạn chế chất lượng GĐ5.4 vẫn được giữ nguyên trong báo cáo.

## Tổng kết phần RAG – GĐ5.6

Pipeline hiện tại: Knowledge Base PUBLISHED → Chunking → Embedding local bằng Xenova/multilingual-e5-small (384 chiều) → vector trong RAM → Retrieval cosine → context → Gemini gemini-3.5-flash-lite → answer/sources hoặc fallback → React Trợ lý CNTT. Câu hỏi đi qua JWT, validation và query embedding; Gemini chỉ chạy ở backend. EMPLOYEE gửi yêu cầu hỗ trợ bằng cách tạo Ticket, IT tiếp nhận/xử lý; RAG không tự tạo Ticket.

Xem [tổng kết và đánh giá RAG](docs/giai-doan-5-6.md), [kết quả kiểm chứng cuối](docs/stage5-6-results.json) và [checklist 14 hình minh chứng](docs/giai-doan-5-minh-chung.md). GĐ5.6 giữ nguyên code nghiệp vụ/số liệu thực nghiệm cũ và không gọi Gemini thật. Các chỉ số Retrieval, Generation, groundedness, nguồn, latency và UX được phân biệt; những trường hợp chưa đạt vẫn được ghi nhận. Phần RAG hoàn thiện trong phạm vi nghiên cứu/thực nghiệm đồ án, chưa triển khai production.

## Kiểm thử hoàn thiện GĐ6.3

Từ `backend`, `npm run test:stage6-3` chạy logic/replay/mock trong bộ nhớ:
không cần `.env`, MySQL, browser, model cache hoặc Gemini thật. Hai thư mục
backend/frontend có package-lock; cài dependency bằng `npm ci` trong từng thư mục.

`npm run test:stage6-3:integration` chạy API/MySQL, browser Unicode, E2E và regression.
Chỉ dùng database local demo `it_support_rag`, ban đầu 3 users/3 tickets/17 history/8 KB
PUBLISHED, ba demo role ACTIVE; không chạy cùng phiên sửa dữ liệu khác.
Cần cấu hình backend local theo `.env.example`, mật khẩu demo runtime, JWT và MySQL;
không ghi secret vào báo cáo. Không cần Gemini key thật: provider được mock, 0 request thật.
Model E5/cache hiện có cần cho retrieval thật; không xóa cache. Lần tải model đầu cần mạng.

Browser dùng Microsoft Edge và Playwright 1.63.0 hiện có tại
`%TEMP%/it-support-browser-check/node_modules/playwright` (cùng prerequisite các suite cũ).
Nếu thiếu, cài đúng phiên bản vào thư mục test riêng bằng
`npm install --prefix "$env:TEMP/it-support-browser-check" --no-save playwright@1.63.0`
trong PowerShell. Cổng 5173 phải trống; runner tự mở/đóng backend/frontend test.
Không chạy các suite API cũ riêng trên dữ liệu cần bảo toàn; runner tổng dọn fixture
và đối chiếu toàn bộ bản ghi, giữ báo cáo lịch sử nguyên byte.

**NOT VERIFIED ON CLEAN MACHINE.** Các lệnh npm ci ở trên là hướng dẫn chuẩn bị,
không phải tuyên bố đã kiểm chứng cài mới/CI. Kết quả GĐ6.3 tách khỏi lịch sử GĐ5/6.2;
mock/replay không chứng minh chất lượng Gemini live. Chi tiết: [GĐ6.3](docs/giai-doan-6-3.md).

GĐ6.4 dùng lại bộ integration trên, bổ sung `node tests/stage6-4-ui.cjs` trong
backend để kiểm form/detail/editor tại 1280px và 390px, không ghi dữ liệu form.
Chạy tuần tự, không cùng phiên demo. E5 ở môi trường kiểm chứng vẫn cần mạng;
sandbox chặn fetch có thể làm child test dừng trước cleanup. Khi runner lỗi,
kiểm fixture và fingerprint theo báo cáo GĐ6.4 trước khi chạy lại, không reset DB.

## GĐ7.1: lựa chọn generation provider

Backend đọc `RAG_PROVIDER` khi tạo RAG service. Bỏ biến này dùng `gemini` mặc định;
`RAG_PROVIDER=gemini` giữ model, prompt, evidence validator và response hiện tại.
Giá trị rỗng/không hợp lệ trả `GENERATION_PROVIDER_CONFIGURATION` (503).
GĐ7.2 bổ sung adapter hoạt động cho `RAG_PROVIDER=ollama` (hướng dẫn bên dưới),
không tự chuyển sang Gemini. Khởi động lại backend khi đổi provider.

Factory ở `backend/src/rag/generationProvider.js`; Gemini client chỉ khởi tạo khi
thực sự cần generation. Fallback retrieval với Gemini mặc định không cần key.
Provider/cấu hình Ollama không hợp lệ bị từ chối ngay khi tạo service, trước retrieval.
API vẫn chỉ nhận `{ question }`, không nhận provider/model/URL từ frontend.

API JavaScript nội bộ hỗ trợ `createRagService(pool, { provider, loadEmbedding })`.
Provider có `{ name, model, generate(prompt) }`, trả `{ text, usage }`; `loadEmbedding`
dành cho test dùng embedder trong bộ nhớ. Khi không inject, dùng E5 và factory thật.
Prompt vẫn có `systemInstruction/contents` như Gemini; adapter Ollama chuyển thành
messages system/user, giữ nội dung instruction/schema và validator chung.

Trace nội bộ thêm `provider`, `model`, `providerCalled`; giữ `geminiCalled` cho runner
cũ, chỉ true khi gọi generate của provider mang tên Gemini. Các cờ là đánh dấu gọi
adapter, không chứng minh request mạng thành công. Response công khai vẫn chỉ
`answered/answer/sources`; route không trả trace. Provider injection là cấu hình tin cậy
trong code backend, không phải dữ liệu người dùng. Lỗi provider được truyền lên,
không thử provider khác. Mã lỗi validator vẫn giữ `GEMINI_*` để tương thích ở GĐ7.1.

Test an toàn từ thư mục backend: `npm run test:stage7-1`. Runner dùng mock SDK,
pool/embedder trong bộ nhớ; chặn mạng, đọc `.env`, driver MySQL và model loader;
không ghi báo cáo lịch sử. Gồm 11 nhóm test provider/service và 58 test logic hồi quy.
Không chạy integration/API/browser thật trong giai đoạn này: các runner đó cần
MySQL, có thể tạo/dọn fixture, ghi artifact hoặc gọi model/API.

## GĐ7.2: Ollama Local

`ollamaClient.js` dùng fetch có sẵn của Node, `POST /api/chat`, `stream: false`,
`format: RESPONSE_SCHEMA`, giới hạn output `num_predict` bằng cấu hình generation
hiện tại. Không thêm dependency. Chuyển prompt tại adapter, không đổi prompt Gemini.
Kết quả `message.content` được kiểm JSON/schema rồi trả `{ text, usage }`;
`prompt_eval_count/eval_count` thành input/output tokens, thiếu số liệu trả null.
Validator chung tiếp tục kiểm toàn evidence và nguồn PUBLISHED trước/sau generation.
Mã lỗi validator của nhánh Ollama đổi thành `OLLAMA_INVALID_OUTPUT/EVIDENCE`;
Gemini giữ nguyên mã lỗi/response. Không log body hoặc raw lỗi provider.

Cấu hình riêng trong `backend/.env` local (người dùng tự điền, không commit):

```dotenv
RAG_PROVIDER=ollama
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=TEN_MODEL_LOCAL_DA_TAI
OLLAMA_TIMEOUT_MS=30000
```

`OLLAMA_MODEL` bắt buộc khi chọn Ollama, không có model mặc định và không tự tải.
Tên trên là placeholder, phải thay bằng tag thật trong `ollama ls`.
URL chỉ chấp nhận HTTP loopback 127.0.0.1/localhost/[::1], có thể đổi port;
không path/query/credential và không theo redirect. Tag chứa `cloud` bị chặn;
người vận hành vẫn phải bảo đảm model/daemon thực sự chạy local, không dùng alias
trỏ cloud hoặc proxy. Frontend không được chọn provider/model/URL.
Timeout 1–300000 ms, mặc định 30000; timer áp dụng cả fetch và đọc response body.

Lỗi phân biệt: `OLLAMA_UNAVAILABLE` (503, không kết nối),
`OLLAMA_MODEL_UNAVAILABLE` (503, HTTP 404: model hoặc endpoint không tồn tại),
`OLLAMA_TIMEOUT` (504), `OLLAMA_HTTP_ERROR` (502),
`OLLAMA_INVALID_RESPONSE`, `OLLAMA_EMPTY`, `OLLAMA_INCOMPLETE`,
`OLLAMA_INVALID_OUTPUT`, `OLLAMA_INVALID_EVIDENCE` (502).
Thông báo cố định, không trả nội dung lỗi upstream. Không retry/chuyển Gemini.

### Cài và tải model thủ công — chưa thực hiện trong GĐ7.2

1. Cài Ollama theo [hướng dẫn Windows chính thức](https://docs.ollama.com/windows)
   và mở ứng dụng. API local mặc định ở port 11434.
2. Chọn model local phù hợp RAM/GPU và hỗ trợ structured output. Không có khẳng định
   về tốc độ/chất lượng model cụ thể ở giai đoạn này. Tự chạy các lệnh dưới đây sau
   khi thay placeholder bằng tên/tag model mong muốn:

```powershell
ollama pull <model:tag>
ollama ls
# Chỉ khi chưa có ứng dụng/daemon đang phục vụ:
ollama serve
```

3. Đặt `OLLAMA_MODEL` trùng tag vừa tải, cấu hình backend như trên rồi khởi động lại
   backend. Muốn dùng lại Gemini, đặt `RAG_PROVIDER=gemini` và restart; không tự đổi.

Nguồn giao thức: [Chat API](https://docs.ollama.com/api/chat),
[structured outputs](https://docs.ollama.com/capabilities/structured-outputs),
[CLI](https://docs.ollama.com/cli). Chỉ dùng mô hình local, không cần Ollama API key.

### Kiểm chứng và giới hạn

Trong backend: `npm run test:stage7-2`. Gồm 18 nhóm mock HTTP Ollama, 11 nhóm
provider/service và 58 test logic hồi quy; không mạng thật/MySQL/model download,
không ghi báo cáo lịch sử. Test GĐ7.1 đã cập nhật ca Ollama từ placeholder sang
lựa chọn adapter lazy; không còn kỳ vọng lỗi NOT_IMPLEMENTED.

Chưa kiểm daemon/model Ollama thật, tốc độ/phần cứng, chất lượng tiếng Việt,
hoặc toàn bộ browser/E2E. Giao diện vẫn abort request sau 65 giây; tăng timeout
backend trên mức này không làm UI đợi lâu hơn. Cold start E5 và nạp model local
có thể gây timeout; browser abort không bảo đảm model đã ngừng tính toán.
Ngân sách context hiện tại là ký tự, không phải tokenizer Ollama; cần kiểm context
window của model thực tế trước benchmark, chưa chứng minh không truncation.
E5 vẫn có thể cần mạng lúc nạp: tích hợp Ollama không đồng nghĩa toàn bộ RAG đã offline.
Evidence khớp nguồn không bảo đảm mọi khẳng định trong answer đúng ngữ nghĩa.

### Chẩn đoán lỗi RAG trong development

Mặc định không ghi log chẩn đoán. Để bật, đặt cả hai biến trong `backend/.env`
(hoặc môi trường chạy backend), rồi tự khởi động lại backend trong terminal:

```dotenv
NODE_ENV=development
RAG_DIAGNOSTICS=true
```

Request lỗi sẽ ghi một dòng `[rag-diagnostic]` ra stderr của backend. Response API
giữ nguyên, không thêm debug. Log chỉ chứa `stage`, `error.name`, `error.code`,
`cause.code`, `provider`, `providerCalled`. Tên/mã lỗi dùng danh sách cho phép cố định;
giá trị lạ thành `UNKNOWN`, giá trị thiếu thành `null`. Không ghi message, stack,
câu hỏi, KB, prompt, output model, SQL, credential hoặc cấu hình môi trường.
`provider` là adapter đã chọn (`null` nếu chưa chọn, `unknown` nếu adapter inject
không thuộc Gemini/Ollama); `providerCalled=true` nghĩa là đã bắt đầu gọi adapter,
không khẳng định HTTP request đã tới model. Trạng thái được tách theo request.

Các stage phân biệt nạp E5 (`embedding_import`, `embedding_tokenizer`,
`embedding_model`; `embedding_load` khi chờ loader), đọc KB (`kb_read`), dựng index
(`corpus_*`), `retrieval`, `provider_generate`, `output_validation` và kiểm tra nguồn
(`source_verify_before`, `source_verify_after`). Stage cho biết bước đang thực hiện
khi lỗi, không tự xác nhận nguyên nhân gốc. Mã chưa nằm trong allowlist cần được
kiểm tra riêng; không bật log raw error để tìm thêm thông tin.

Tắt bằng `RAG_DIAGNOSTICS=false` rồi khởi động lại backend. `NODE_ENV=production`
luôn tắt log này dù flag bằng `true`. Biến môi trường có sẵn được ưu tiên hơn `.env`.
Đổi `.env` không tự cập nhật tiến trình đang chạy. Không cần thay cấu hình provider.

Test an toàn: trong `backend`, chạy `npm run test:rag-diagnostics` và
`npm run test:stage7-2`. Suite chẩn đoán dùng handler/service thật với dependency
mock, không mở server, không đọc `.env` thật, không gọi database/model/network
và không ghi báo cáo thực nghiệm. Không dùng suite integration để kiểm tra thay đổi này.

### GĐ7.2.2: hướng dẫn và schema riêng cho Ollama

Ollama dùng prompt riêng, schema giới hạn answer/evidence và `temperature=0`,
`seed=42`. Gemini giữ nguyên prompt/schema. Không tự sửa `answered=false` thành
true; mọi câu trả lời true vẫn phải qua validator evidence chung. Retrieval,
threshold, E5, KB và response API không đổi. Cần restart backend để nạp code mới.

Unit an toàn: `npm run test:stage7-2-2` trong backend. Xem [báo cáo GĐ7.2.2](docs/giai-doan-7-2-2.md)
về 30 lượt Ollama local, các thử nghiệm thất bại, kết quả cuối và hướng dẫn runner
live có opt-in. Evidence khớp không chứng minh mọi khẳng định của answer có căn cứ;
model nhỏ vẫn có thể trả sai trích dẫn hoặc fallback. Chưa kiểm chứng ngữ nghĩa
từng khẳng định hay chất lượng tổng quát trên tập dữ liệu lớn.

### Nghiệm thu cuối và CI (27/11/2026)

Kết quả hiện tại: [tóm tắt nghiệm thu công khai](docs/release-acceptance-summary.md). Báo cáo phân biệt
API/website/MySQL thật, regression mock và nghiệm thu Ollama thật trên database test riêng.

Các lệnh kiểm tra không cần MySQL/model, bắt đầu từ thư mục gốc dự án. Cài dependencies hai bên, **build frontend trước backend unit test**:

```powershell
cd backend
npm ci
cd ..\frontend
npm ci
npm run build
npm run test:rag-format
npm audit
cd ..\backend
npm run test:unit
npm audit
```

`npm ci` cài đúng lockfile; dừng tiến trình dev liên quan trước khi cài lại dependency.
`test:unit` có test gọi `release.collect()`, cần `frontend/dist/index.html` đã build;
thiếu artifact sẽ báo `FRONTEND_BUILD_REQUIRED`. `dist/` vẫn bị ignore, không commit.
Các lệnh cài/build có ghi dependency/artifact local và audit cần mạng; chúng không ghi
database. Đây không phải yêu cầu chạy lại toàn bộ suite đã PASS trong lượt rà soát release.
Các test UI 1–7 và `test:ticket-feedback`, `test:ticket-operations` dùng API mock,
cần build trước và Edge/Chrome trên Windows. Chúng không thay thế nghiệm thu tích hợp.

Nghiệm thu local chỉ dùng database kiểm thử đã có đủ migration và tài khoản riêng.
Không chạy nguyên runner Stage 4A cũ: runner đó có bước backup/restore và giả định schema cũ.
Không chạy seed hoặc migration vào main để chuẩn bị test.

Trong hai terminal riêng, sau khi kiểm tra cổng không bị chiếm:

```powershell
# Terminal backend — thay tên bằng database kiểm thử đã xác minh.
cd D:\DOANTOTNGHIEP\backend
node tools/acceptance-server.cjs --database it_support_rag_ticket_test_1794734813000_c150b5
# Terminal frontend
cd D:\DOANTOTNGHIEP\frontend
npm run dev:test
```

Backend chỉ nghe `127.0.0.1:5001`, kiểm tra database/schema trước khi mở cổng và tạo
JWT secret riêng trong bộ nhớ. Frontend `127.0.0.1:5174` ép API qua proxy `/api` đến
5001, không dùng API main 5000. Không thay đổi `.env`. Mỗi lần restart backend test,
đăng nhập lại vì secret phiên kiểm thử thay đổi. Đăng nhập thành công về **Tổng quan**.

```powershell
cd D:\DOANTOTNGHIEP\frontend
$env:PLAYWRIGHT_BROWSERS_PATH='D:\PlaywrightBrowsers'
npm run test:e2e
```

Suite dùng tài khoản được cấp trong `backend/.cache/playwright-accounts.json`; không
đưa file này vào Git. Tùy chọn `ACCEPTANCE_DATABASE` và `ACCEPTANCE_ACCOUNTS_FILE`
chỉ dành cho môi trường test; guard từ chối main. Mỗi lượt tạo Ticket có nhãn `FINAL-…`
và một bài KB kiểm thử; không xóa dữ liệu cũ. Báo cáo tóm tắt an toàn ở
`frontend/.cache/final-e2e-results.json`, không chứa token/mật khẩu. Không tải model
tự động: thiếu cache E5 hoặc Ollama thì ca liên quan được ghi BLOCKED.

E5 dùng nguyên model/revision/q8 đã chốt. Khi đủ bốn artifact cache, loader đọc trực
tiếp thư mục revision để tránh bước discovery của Transformers 4.3.0 tìm revision
`main`. Test retrieval chặn toàn bộ fetch và xác minh số lần gọi mạng bằng 0.
Nếu thiếu cache, loader ứng dụng vẫn giữ hành vi tải ban đầu; suite nghiệm thu không
kích hoạt đường tải đó. Ollama phải được cài và có model phù hợp trước khi nghiệm thu AI.

Workflow [.github/workflows/ci.yml](.github/workflows/ci.yml) gồm build/unit/audit và
nghiệm thu với MySQL 8.0.43 trong container mới trên runner Ubuntu. Mật khẩu MySQL,
tài khoản test và JWT secret được sinh lúc chạy; không dùng `.env`/credential local
hay production. Chỉ schema CI được tạo/migrate. Chỉ upload hai JSON tóm tắt an toàn,
không upload thư mục cache, SQL, trace, screenshot, video hoặc log server.

CI không tải E5/Ollama nên các ca cần model thật có thể BLOCKED/SKIPPED; job xanh
không xác nhận chất lượng AI. Workflow đã kiểm tra cú pháp tại local, chưa được chạy
trên GitHub vì chưa commit/push. Chưa thiết lập CD hoặc tự động migration production.

### Vận hành Ollama portable trên Windows — ổ D

Bản đã chọn: [Ollama 0.40.13 chính thức](https://github.com/ollama/ollama/releases/tag/v0.40.13),
asset `ollama-windows-amd64.zip`, 1.601.969.847 byte. SHA-256 do GitHub công bố và
đã đối chiếu khi tải:

```text
7afa38624fa62ee5d8293422d0ab084c1bb4603134c7f4dafce11a033b57cc19
```

Binary: `D:\Tools\Ollama-0.40.13\ollama.exe`. Model: `D:\OllamaModels`.
Model ứng dụng tiếp tục là `qwen2.5:1.5b`; không sửa `.env`, E5 hay threshold khi
khởi động Ollama. ZIP được giữ riêng tại `D:\Tools\Ollama-0.40.13-download`.
Không đưa binary, model, log hoặc receipt local vào Git.

Sau mỗi lần reboot Windows, mở một terminal PowerShell riêng và chạy:

```powershell
# Nếu cổng đang có listener, kiểm tra tiến trình đó trước; không khởi chạy daemon thứ hai.
Get-NetTCPConnection -State Listen -LocalPort 11434 -ErrorAction SilentlyContinue
$env:OLLAMA_HOST='127.0.0.1:11434'
$env:OLLAMA_MODELS='D:\OllamaModels'
$env:OLLAMA_DEBUG='false'
$env:TEMP='D:\Tools\Ollama-0.40.13\tmp'
$env:TMP=$env:TEMP
& 'D:\Tools\Ollama-0.40.13\ollama.exe' serve
```

Các biến trên chỉ áp dụng cho terminal và tiến trình con, không sửa cấu hình Windows
vĩnh viễn. Giữ terminal này hoạt động; Ctrl+C dừng daemon của terminal đó. Không cần
tải lại model sau reboot. Chưa cài Windows service hoặc tác vụ tự khởi động.
[Tài liệu Windows](https://docs.ollama.com/windows) giải thích model directory;
[tài liệu GPU](https://docs.ollama.com/gpu) liệt kê RTX 3050 được hỗ trợ.

Kiểm tra từ terminal khác:

```powershell
Invoke-RestMethod http://127.0.0.1:11434/api/version
Invoke-RestMethod http://127.0.0.1:11434/api/tags
& 'D:\Tools\Ollama-0.40.13\ollama.exe' ps
& 'C:\Windows\System32\nvidia-smi.exe'
```

`/api/tags` phải có `qwen2.5:1.5b`; `ps` chỉ có model sau khi inference. Xem VRAM,
GPU offload thực tế thay vì suy luận từ việc có GPU. Máy 8 GiB RAM nên đóng bớt
tab/cửa sổ không dùng trước buổi demo, chạy một câu hỏi mỗi lần. Không dừng dịch vụ
hệ thống để giải phóng RAM. Kiểm tra C còn trên 5 GiB trước và trong lượt thử.

Nghiệm thu AI riêng, dùng backend/frontend test 5001/5174 đã khởi chạy theo hướng
dẫn bên trên; không chạy toàn bộ suite có tạo Ticket chỉ để kiểm tra AI:

```powershell
cd D:\DOANTOTNGHIEP\backend
node tools/check-local-rag.cjs --database it_support_rag_ticket_test_1794734813000_c150b5
cd ..\frontend
$env:PLAYWRIGHT_BROWSERS_PATH='D:\PlaywrightBrowsers'
$env:ACCEPTANCE_REPORT='.cache/ollama-live-tc34.json'
node node_modules/@playwright/test/cli.js test acceptance.spec.mjs --grep 'TC34 -'
$env:RUN_LIVE_OLLAMA='true'
$env:ACCEPTANCE_REPORT='.cache/ollama-live-browser.json'
node node_modules/@playwright/test/cli.js test rag-live.spec.mjs --grep 'RAG-LIVE -'
```

Probe đầu tiên chỉ đọc database test, dùng E5/provider thật và xuất timing, mã nguồn,
kết quả kiểm chứng evidence; không xuất câu hỏi, nội dung KB, answer hay credential.
Kiểm tra trích dẫn nguyên văn không chứng minh mọi câu trong answer được nguồn hỗ trợ
về ngữ nghĩa. Browser test đăng nhập thật, đọc nguồn và mở form Ticket khi fallback,
không gửi Ticket. Ca `RAG-LIVE-OFFLINE` cần opt-in riêng
`RUN_LIVE_OLLAMA_UNAVAILABLE=true` khi người vận hành đã chủ động dừng daemon của mình;
test không tự dừng tiến trình. Các kết quả thực tế và giới hạn nằm trong
[tóm tắt nghiệm thu công khai](docs/release-acceptance-summary.md).

### Stage 4D — nghiệm thu main và chuẩn bị nộp đồ án

Main dùng `it_support_rag`, backend `http://127.0.0.1:5000`, frontend
`http://127.0.0.1:5173`. Schema đã có migration 005–007; **không chạy lại migration
hoặc seed để khởi động website**. Test 5001/5174 dùng database riêng và không thay
thế việc xác minh đăng nhập/quyền trên main. **Stage 4D hiện GO có điều kiện cho demo
local**, theo [tóm tắt nghiệm thu công khai](docs/release-acceptance-summary.md): người dùng đã
nghiệm thu thủ công bằng Chrome thường; dữ liệu/schema main sau nghiệm thu khớp baseline.
Các checkpoint chờ đăng nhập được giữ trong hồ sơ nội bộ, không phải kết luận mới nhất.

| Bằng chứng | Kết quả |
|---|---|
| UI main do người dùng xác nhận từ ảnh trong ChatGPT | ADMIN/IT/EMPLOYEE đăng nhập, Dashboard/Ticket/KB và quyền hiển thị đạt; ADMIN xem được quản lý người dùng |
| RAG main thủ công | Wi-Fi có KB-000008; máy in có KB-000009; ngoài KB (nấu phở bò) fallback; không tạo Ticket |
| Kiểm tra chỉ đọc đã ghi nhận tại Stage 4D | Health/DB Health 200; schema 8 bảng complete=true; checksum dữ liệu/schema khớp snapshot trước nghiệm thu |
| Dữ liệu giữ nguyên | Ticket, lịch sử, tài khoản, KB và giải pháp legacy được đối chiếu; không công khai chi tiết bản ghi hoặc artifact nội bộ |

Ảnh main không được xác nhận đã lưu trong workspace; kết quả UI dựa trên bản tổng hợp
người dùng cung cấp, không phải log harness/API. Runtime E5/Ollama và timing đã được
đo trên database test ở lượt trước, không suy ra timing/trace của các lượt main từ ảnh.
Ẩn nút trên UI không chứng minh toàn bộ quyền API; báo cáo phân biệt code, test backend
và quan sát thủ công. Solution legacy là dữ liệu cũ cần bảo toàn, không phải hướng
dẫn đã được xác nhận; khi demo cần nói rõ giới hạn này.

Chưa mở quyền ghi main/production hoặc phát hành GitHub. Còn cần duyệt commit, kiểm
staged diff/secret, kiểm lịch sử remote, chạy CI thật trên GitHub và chốt commit/tag.

Khi khởi động thủ công, dùng hai terminal PowerShell riêng, loại các biến test khỏi
**tiến trình terminal đó** trước khi chạy. Lệnh này không sửa `.env` hoặc biến User/Machine:

```powershell
Get-ChildItem Env: | Where-Object {
  $_.Name -match '^(DB_|JWT_|ACCEPTANCE_|RUN_LIVE_|VITE_)' -or $_.Name -in @('PORT','NODE_ENV')
} | ForEach-Object { [Environment]::SetEnvironmentVariable($_.Name,$null,'Process') }

# Terminal 1: kiểm tra MySQL và database main trước, rồi khởi chạy backend.
cd D:\DOANTOTNGHIEP\backend
npm start

# Terminal 2: thực hiện cùng bước loại biến test ở trên, rồi:
cd D:\DOANTOTNGHIEP\frontend
npm run dev
```

Chỉ chạy khi cổng tương ứng chưa có tiến trình; không mở hai backend cùng lúc.
Đăng nhập dùng tài khoản main hiện có, không tự reset mật khẩu. Trong nghiệm thu
chỉ đọc, không tạo/sửa Ticket, KB, Users hoặc bấm thông báo để đánh dấu đã đọc.
GET chi tiết Ticket có transaction đọc nhất quán nhưng không cập nhật dữ liệu.
POST đăng nhập và RAG đã được rà soát không ghi dữ liệu nghiệp vụ.

Danh sách file dự kiến commit và cách chia commit nằm tại
[stage4d-release-files.json](docs/stage4d-release-files.json). Đây là **kế hoạch chưa stage**,
không phải release đã phát hành. Tag đề xuất `v1.0.0-rc.1` chỉ tạo sau khi nghiệm thu
main hoàn tất và được phê duyệt. Không đưa `.env`, file SQL backup, credential, browser
profile, cache, model, log hoặc `database/tk nv.sql` vào Git.

Kịch bản demo khoảng 8 phút, ưu tiên dữ liệu thật hiện có:

| Thời gian | Nội dung |
|---|---|
| 0:00–0:45 | Giới thiệu React/Express/MySQL; E5 truy xuất và Ollama sinh câu trả lời có kiểm chứng evidence. Đây là pipeline RAG, không phải agent tự điều khiển Ticket. |
| 0:45–2:00 | EMPLOYEE: Dashboard, danh sách Ticket, chi tiết và tiến trình của yêu cầu hiện có. Không sửa dữ liệu legacy để làm đẹp demo. |
| 2:00–4:00 | Trợ lý AI: hỏi Wi-Fi và máy in, đọc hướng dẫn, mở nguồn KB và đối chiếu nội dung. Nêu giới hạn ngữ nghĩa/hallucination. |
| 4:00–4:45 | Hỏi ngoài KB: fallback rõ ràng; giải thích nhân viên tự quyết định gửi Ticket, AI không tự tạo Ticket. |
| 4:45–6:00 | IT: Dashboard, Ticket phụ trách, lịch sử xử lý và phiên bản giải pháp; xem danh sách thông báo. |
| 6:00–7:15 | ADMIN: thống kê, danh sách tài khoản/KB, giám sát Ticket; giải thích quyền phân công/rework đã kiểm thử trên database riêng. |
| 7:15–8:00 | Trình bày kết quả kiểm thử, backup 8 bảng đã restore kiểm chứng và đối chiếu dữ liệu main trước/sau. Workflow có ghi chỉ minh họa bằng môi trường test/bằng chứng đã có. |

Sau phê duyệt commit/push: kiểm staged diff theo danh sách đường dẫn cụ thể, commit
các nhóm đã duyệt, fetch và kiểm tra lịch sử remote trước khi push nhánh. Không force
push hay tự merge vào main. Xem cả hai job CI và artifact kết quả sau push; job xanh
không thay thế test Ollama thật. Chưa thiết lập CD hoặc tự động migration production.

Công cụ harness Stage 4D được giữ làm tài liệu tham khảo, **không cần chạy lại để
thay thế nghiệm thu thủ công đã được người dùng xác nhận**. Khi có một đợt kiểm tra
mới được phê duyệt, công cụ dùng một cửa sổ Playwright headed duy nhất:

```powershell
cd D:\DOANTOTNGHIEP\frontend
$env:PLAYWRIGHT_BROWSERS_PATH='D:\PlaywrightBrowsers'
node scripts/stage4d-manual.mjs
```

Chỉ chạy một lần khi main đã sẵn sàng và có checkpoint
`backend/.cache/stage4d-current.json`. Không chạy thêm nếu cửa sổ `[STAGE 4D]` còn mở.
Người vận hành tự nhập thông tin trên website theo thứ tự EMPLOYEE → IT → ADMIN.
Harness nhận vai trò từ GET `/auth/me`, thực hiện kiểm tra đọc và đăng xuất khi hoàn tất
từng vai trò; không cần bấm “đã đăng nhập” trong chat. Nếu login bị từ chối, kiểm tra
thông báo trên website; không tự reset hoặc thử đoán mật khẩu.

Harness không dùng Win32, không lưu trace/video/screenshot/storageState. Request log
chỉ có method/path/status/role; không ghi query, body, header hoặc token. Chỉ cho phép
các API đọc đã rà soát và POST login/RAG, chặn mutation trước khi ra mạng. Giới hạn này
chỉ áp dụng cho cửa sổ kiểm thử, không biến backend thành server read-only toàn cục.
Kết quả mỗi lượt nằm riêng trong thư mục `manual-*` dưới checkpoint, không ghi đè
bằng chứng cũ. Nếu automation dừng, giữ cửa sổ để kiểm tra thủ công; không tự mở lại.

Kiểm tra tập trung cho harness, không cần chạy lại toàn bộ suite:

```powershell
node --test scripts/stage4d-session.test.mjs
# Chỉ khi test DB/tài khoản test có sẵn và cổng 5001/5174 đang rảnh:
node scripts/stage4d-session-live.mjs
```

Lệnh thứ hai tự chạy/dừng backend và frontend test của riêng nó, dùng xác thực thật
trên database test đã có; không seed/reset/migrate, không dùng tài khoản main.
Nó kiểm tra snapshot test/main không đổi. Cần các cấu hình test và file tài khoản test
cục bộ đã chuẩn bị, không đưa chúng lên Git. Kết quả này không thay thế nghiệm thu main.

Phương án thủ công đã dùng khi harness không nhận được phiên: không mở lại nhiều browser,
dùng Chrome thường
tại `http://127.0.0.1:5173/` và thực hiện checklist chỉ đọc trong
[tóm tắt nghiệm thu công khai](docs/release-acceptance-summary.md). Cung cấp ảnh Dashboard/Ticket/KB/RAG
sau đăng nhập, không ảnh mật khẩu/token hoặc HAR. Ghi rõ bằng chứng thủ công; sau đó
đối chiếu snapshot main. Không bấm thao tác lưu, phân công, xác nhận hoặc đánh dấu
thông báo đã đọc. Kết quả chưa có ảnh/phiên xác minh vẫn là CHƯA KIỂM CHỨNG.

LoginPage đã được tinh chỉnh và duyệt: hai cột trên desktop, form 440px và input/nút
48px; tablet/mobile dùng một cột. Giữ nguyên giao diện đã duyệt. Ảnh trước/sau và phép
đo được giữ trong hồ sơ nội bộ; hồi quy đăng nhập thật trên test sau thay đổi đạt 21/21, build PASS.
Không chạy lại các suite đã PASS chỉ để tổng kết báo cáo.

Danh sách dự kiến commit gồm **104 file, 6 nhóm**, xem
[stage4d-release-files.json](docs/stage4d-release-files.json): workflow Ticket (38), RAG
(20), backup/deployment tools (13), test/CI/dependency (28), Login UI (2), tài liệu (3).
API helper chống gửi trùng thuộc nhóm Ticket. Báo cáo nghiệm thu đầy đủ và công cụ
bảo trì mật khẩu demo chỉ giữ nội bộ, được ignore và không cần để build/chạy CI;
bản tóm tắt công khai thay thế báo cáo nội bộ trong danh sách commit.
Index hiện trống; `.env`, SQL cá nhân/backup, credential, model, log, ảnh/cache, dist và
node_modules không thuộc danh sách. Origin vẫn là
`https://github.com/trung201200-lang/Do-An-Tot-Nghiep.git`.

Tag đề xuất **`v1.0.0-rc.1`** phù hợp cho bản ứng viên demo/nộp bài, chưa được tạo.
Workflow GitHub Actions mới được rà soát tĩnh, **chưa có kết quả CI chạy thật**. Chốt
release cần phê duyệt riêng, kiểm cả job quality/integration sau push và tạo manifest
mới cho đúng commit; không dùng checksum gói release cũ cho phiên bản UI hiện tại.
Không tuyên bố production-ready hoặc CI PASS từ kết quả local. Chi tiết các hạn chế,
artifact và điều kiện GO nằm trong [tóm tắt nghiệm thu công khai](docs/release-acceptance-summary.md).

Stage 5A đã sửa thứ tự build trước unit và đồng bộ các mô tả nghiệp vụ ở trên;
**READY để xin phê duyệt commit**, chưa phải phê duyệt commit/push/release.
Kiểm tra tập trung và rà soát ảnh lịch sử được tóm tắt trong báo cáo công khai; CI GitHub thật vẫn chưa chạy.
Stage 5B đã xử lý ba mục REVIEW theo quyết định của người dùng; vẫn cần phê duyệt
staging/commit riêng. Các nhóm commit còn phụ thuộc migration, công cụ và test của nhau;
không triển khai riêng từng commit trung gian.
