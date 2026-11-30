# C6.1.2E.1 — Ollama-only và phạm vi hồi quy

Trạng thái cập nhật: **C6.1.2E.2B COMPLETE trong phạm vi kiểm thử trực tiếp service**. Integration TEST 32/32 PASS; ba kịch bản live RAG trên MAIN chỉ đọc PASS theo report mới. C6.1.2E.2C đang ở bước lập kế hoạch; kiểm chứng ngữ nghĩa và nghiệm thu website phiên bản mới chưa hoàn tất. Không sử dụng kết quả CI của commit cũ để chứng nhận thay đổi chưa commit này.

## Thay đổi hiện hành

- Backend chỉ chấp nhận provider `ollama`; biến không thiết lập dùng Ollama, giá trị rỗng hoặc provider khác bị từ chối với `GENERATION_PROVIDER_CONFIGURATION`.
- Xóa adapter Gemini và dependency `@google/genai`; npm loại 21 package (SDK và 20 dependency gián tiếp). Không nâng cấp package khác.
- Giữ dependency injection với adapter Ollama/mock cùng interface `{text, usage}`. Không chuyển provider khi lỗi.
- Validator dùng mã nội bộ `GENERATION_INVALID_OUTPUT` và `GENERATION_INVALID_EVIDENCE`. Mã lỗi Ollama công khai giữ nguyên. Evidence không hợp lệ trả HTTP 200 với `answered=false`, `sources=[]`; nguồn stale vẫn trả HTTP 503.
- Frontend chỉ bỏ nhánh thông báo riêng của Gemini, giữ payload `{question}`, định dạng, sao chép, nguồn và mở form Ticket theo quyền.
- `.env.example` và README chuyển sang cấu hình Ollama. Không thay đổi `.env` thật.

Không sửa E5, revision/q8/384 chiều, chunking 800/120, cosine, threshold `0.8504602347669256`, top-K 3, context budget 12.000, prompt/schema Ollama, model, decoding, evidence matching, source verification hoặc nghiệp vụ Ticket/KB/auth. Bằng chứng lịch sử được giữ nguyên; việc còn chữ Gemini trong báo cáo cũ không có nghĩa còn đường gọi Gemini hiện hành.

## Kiểm kê test

| Nhóm | Cách xử lý |
|---|---|
| Provider, generation logic, grounding | Chuyển adapter/SDK mock sang Ollama/mock HTTP; giữ fallback, DI, nguồn và validation; thay test tương thích Gemini bằng test từ chối provider không hỗ trợ |
| Printer evidence, source attribution, diagnostics | Giữ assertion, đổi mã lỗi validator nội bộ; diagnostics vẫn kiểm tra cách ly request đồng thời và lọc dữ liệu nhạy cảm |
| Ollama HTTP | Giữ JSON, schema, kết nối, timeout, model, response rỗng và public error; bổ sung recovery sau lỗi trên cùng service |
| `ollama-only.cjs` | Bổ sung startup không SDK, Health, 401, provider mặc định/không hợp lệ, từ chối Gemini trước embedding và nhận diện secret |
| `stage7-2-2-live.cjs` | Cập nhật tương thích provider; không chạy lại thực nghiệm prompt hoặc ghi đè báo cáo lịch sử |
| Runner integration/browser GĐ5–6 | Dừng bằng guard trước import để tránh dùng schema/credential MAIN và ghi đè kết quả cũ; phần assertion cũ vẫn giữ để truy vết |

Các runner đã ngừng: `stage5-4-api.cjs`, `stage5-4-generation.cjs`, `stage5-5-browser.cjs`, `stage5-5-regression.cjs`, `stage6-2-e2e.cjs`, `stage6-3-integration.cjs`, `stage6-4-ui.cjs`. Import Gemini trong phần lịch sử sau guard không còn là đường thực thi. Không gọi các runner này để nghiệm thu phiên bản hiện hành.

Assertion logic/replay GĐ5–6 tiếp tục chạy trong `test:unit`. Hồi quy API nghiệp vụ hiện hành dùng môi trường TEST riêng; UI hiện hành dùng API mock hoặc `frontend/e2e` với Express/MySQL TEST thật. Việc giữ assertion lịch sử không đồng nghĩa đã chạy lại integration lịch sử.

## Kết quả đã chạy trong lượt thay đổi

| Phép kiểm tra | Kết quả | Phạm vi |
|---|---|---|
| Backend `npm run test:unit` | PASS: 9 suite, 101 kiểm tra cấp ngoài và 58 kiểm tra logic lồng bên trong, tổng 159 | Unit/mock; không kết nối DB hoặc LLM thật |
| Startup/Health/401 không SDK Gemini | PASS, nằm trong 4 kiểm tra `ollama-only.cjs` | Express HTTP loopback thật; DB bị chặn, không phải DB Health |
| Frontend `test:rag-format` | 7/7 PASS | Unit formatting/XSS |
| UI RAG mock | 19/19 PASS | Browser với API mock, gồm quyền/fallback/nguồn/timeout/clipboard/responsive; lần chạy sandbox đầu bị CDP timeout, lần chạy lại thành công |
| Frontend build | PASS | Vite production build |
| npm audit backend/frontend | 0 lỗ hổng ở cả hai | Audit tại thời điểm chạy, không bảo đảm không có lỗ hổng mới về sau |
| Integration TEST, DB Health, bcrypt/JWT, Ticket, KB, notification | 32/32 PASS | Express/MySQL/bcrypt/JWT thật trên TEST; mainPreserved=true; report nội bộ ollama-only-integration-result-1796009878730.json |
| E5/Ollama thật, Wi-Fi, máy in, ngoài phạm vi | 3/3 PASS trực tiếp service MAIN chỉ đọc | Report mới live-main-readonly-result-1796011070613.json; không phải HTTP/browser acceptance |
| Offline/timeout/recovery thật | SKIPPED | Mock đã PASS; chưa chứng minh phục hồi dịch vụ thật |
| GitHub Actions cho thay đổi này | NOT VERIFIED | Chưa commit/push/chạy CI |

Kết quả mock về evidence chỉ xác minh quy tắc kiểm tra trích dẫn, không chứng minh mọi câu trả lời chính xác về ngữ nghĩa. GO có điều kiện để chuyển sang nghiệm thu website MAIN chỉ đọc; chưa đủ bằng chứng tuyên bố website phiên bản mới đã PASS.

## Integration TEST bằng credential nhập ẩn

Công cụ nội bộ ignored `backend/.cache/ollama-only-integration.cjs` tái sử dụng luồng kiểm thử least privilege đã có. Đây là công cụ vận hành local, không phải dependency của CI hoặc release public.

Người vận hành đóng các client/nguồn ghi, chạy công cụ trong terminal Windows tương tác và nhập mật khẩu quản trị bằng prompt ẩn. Công cụ xác minh root/local/schema/transaction/lock/logging rồi yêu cầu xác nhận `CREATE TEST ONLY`. Không nhập mật khẩu vào dòng lệnh hoặc chat.

Công cụ tạo database và tài khoản TEST mới tên duy nhất; schema 8 bảng theo contract và một bảng probe riêng để kiểm tra từ chối DDL. Dữ liệu fixture hoàn toàn giả lập. Quyền tài khoản TEST chỉ có SELECT/INSERT/UPDATE trên 4 bảng có cập nhật và SELECT/INSERT trên 4 bảng append-only, không quyền MAIN, DDL, DELETE hoặc cấp quyền. Credential TEST được sinh ngẫu nhiên trong bộ nhớ và truyền trực tiếp cho tiến trình API.

Chỉ root chuẩn bị fixture TEST; mọi request nghiệp vụ dùng pool TEST quyền hạn chế. MAIN chỉ được đọc để so sánh schema/checksum trước/sau trong bộ nhớ. Báo cáo mới chỉ ghi trạng thái, tên tài nguyên TEST và kết quả kiểm tra; không ghi credential, token, hash hoặc dữ liệu MAIN. Không tự xóa tài nguyên TEST mới/cũ, không sửa `.env`, không reset mật khẩu hay chuyển cấu hình MAIN. Nếu thất bại, dừng và giữ tài nguyên để kiểm tra.

## CI và rollback

Workflow hiện tại vẫn build frontend trước test cần dist, chạy unit/format/audit rồi integration trên database CI riêng. Runner CI không cần Gemini SDK; thay đổi này chưa được GitHub thực thi. Không thêm model hoặc dùng mock để tuyên bố live AI PASS.

Checkpoint trước thay đổi: `4fe741d512c7ea5fc15bd27df69a840e0b736046`. Nếu không đạt hồi quy, giữ ứng dụng MAIN dừng và xem xét phục hồi riêng mã/package/lock từ checkpoint sau khi được duyệt. Không tự reset working tree, khôi phục credential cũ hoặc rollback database; lượt này không thay đổi schema MAIN.

## C6.1.2E.2B — Bằng chứng live mới nhất

Nguồn: file nội bộ ignored `backend/.cache/live-main-readonly-result-1796011070613.json`, do người dùng chạy launcher tại PowerShell sau khi đóng ứng dụng. Đã đọc và đối chiếu report; không chạy lại. Các mẫu thời gian 03:57:28–03:57:50 UTC ngày 30/11/2026 tương ứng 22:57:28–22:57:50 ngày 29/11/2026 tại UTC−5. Report preflight BLOCKED cũ được giữ nguyên như lịch sử, không đại diện lần chạy mới.

| Kịch bản | Kết quả | Query embedding / retrieval / generation | Wall time gồm preparation | Nguồn trả về |
|---|---|---|---|---|
| Ngoài phạm vi | PASS, answered=false, sources=[], providerCalled=false | 4,18 / 1,44 / 0 ms | 2.543,05 ms | Không có |
| Wi-Fi | PASS, answered=true, providerCalled=true | 5,05 / 0,63 / 5.500,24 ms | 6.743,33 ms | KB-000008 |
| Máy in | PASS, answered=true, providerCalled=true | 5,76 / 0,77 / 4.257,44 ms | 4.937,77 ms | KB-000009 |

Preparation lần lượt 2.533,66 / 1.227,58 / 669,06 ms; gồm công việc chuẩn bị corpus/embedding của service, không gọi toàn bộ là thời gian embedding. Đây là một lần đo mỗi câu hỏi, không phải p95 hay benchmark tải. Việc lấy mẫu tài nguyên đồng bộ của launcher có thể ảnh hưởng latency.

Top similarity: ngoài phạm vi 0,804260, Wi-Fi 0,904826, máy in 0,916791; threshold vẫn 0,8504602347669256. Wi-Fi retrieval còn có KB-000013 và KB-000012 nhưng chỉ KB-000008 được trả về. Máy in retrieval còn có KB-000013 và KB-000011 nhưng chỉ KB-000009 được trả về. Retrieval hit không tự động trở thành nguồn trích dẫn.

Evidence: Wi-Fi 3/3, máy in 3/3 exactMatch=true; tổng 6/6. Mỗi nguồn trả về có evidence khớp context theo phép kiểm tra launcher; service gọi source verification trước/sau generation. Report không có nguyên văn answer, quote hoặc context. Vì vậy không thể đối chiếu ngữ nghĩa từng hướng dẫn từ report này; semanticReview và semanticEntailment vẫn **NOT_VERIFIED**. Trường supported chỉ phản ánh liên kết source–evidence, không chứng minh mọi khẳng định của answer đúng.

### Tài nguyên và bảo toàn

- RAM ban đầu 2,283 GiB; thấp nhất quan sát 1,443 GiB; cuối 1,718 GiB.
- VRAM cao nhất quan sát 1.209/4.096 MiB, GPU utilization tối đa 95%, nhiệt độ tối đa 61°C; đây là cực trị trong các mẫu, không bảo đảm bắt được đỉnh tuyệt đối.
- Commit memory 39–49%. PagesInput/sec có một mẫu tăng lên 267.536 khi nạp model; PagesOutput/sec tối đa 59. Không được mô tả là không có paging. Một đỉnh page-in có thể gồm đọc file được ánh xạ; report chưa đủ phân biệt pagefile thrashing với nạp model, nhưng các mẫu sau giảm và ba request hoàn tất.
- mainPreserved=true: launcher so sánh schema và checksum dữ liệu tám bảng trước/sau trong bộ nhớ. Report lưu kết quả boolean và counts, không lưu checksum gốc để bên thứ ba tái tính độc lập.
- Counts trước/sau bằng nhau: tickets 6, ticket_history 32, users 3, knowledge_articles 8, ticket_solutions 5; ticket_assignments, ticket_feedback, ticket_notifications đều 0.
- envUnchanged=true, indexUnchanged=true, trackedUnchanged=true tại thời điểm chạy. Không suy rộng thành bảo đảm dữ liệu không đổi sau lần chạy.

## C6.1.2E.2C — Kế hoạch credential và nghiệm thu website MAIN

**READY để xin phê duyệt nghiệm thu chỉ đọc; chưa thực hiện trong lượt tổng hợp này.** Không có bằng chứng mới yêu cầu tự động rotate lại mọi credential. Chỉ chuẩn bị kế hoạch, không sửa .env hoặc tài khoản.

1. Chốt chính xác credential cần thay và lý do (đã lộ, hết hạn hoặc chính sách); phân biệt root, runtime MySQL, JWT secret, seed password và ba tài khoản demo. Các rotation đã hoàn thành ở giai đoạn trước không bị coi là chưa làm. Không xác nhận Gemini key đã revoke nếu thiếu xác nhận từ chủ tài khoản.
2. Nếu người dùng phê duyệt rotation riêng: giữ quyền quản trị độc lập đã kiểm chứng; nhập ẩn tại terminal/giao diện quản trị, không đưa credential vào chat/lệnh/log. Thực hiện từng loại, không thay đồng loạt; xác minh kết nối mới trước khi bỏ cấu hình cũ. Giữ plugin và quyền least privilege. Seed password không phải mật khẩu đăng nhập hiện hành; JWT rotation yêu cầu đăng nhập lại. Đổi mật khẩu demo/runtime là thao tác ghi cần phạm vi phê duyệt riêng.
3. Không cấp lại credential TEST chỉ để nghiệm thu website chỉ đọc. Dùng tài khoản MAIN hợp lệ do người dùng tự đăng nhập; không reset chỉ vì automation thiếu credential.
4. Trước website: RAM đủ dự phòng, health/DB health, frontend API/CORS đúng MAIN, backend chỉ loopback; lưu snapshot chỉ đọc tám bảng. Không chạy lại migration, integration hoặc suite đã PASS.
5. Nghiệm thu EMPLOYEE/IT/ADMIN: đăng nhập, Dashboard, danh sách/chi tiết Ticket và solution legacy, KB, thông báo chỉ xem, Users theo quyền. Không tạo Ticket, đổi trạng thái, phân công, gửi solution hoặc đánh dấu thông báo đã đọc.
6. Trên website, quan sát ba tình huống RAG như bằng chứng HTTP/UI mới, không gọi đó là chạy lại toàn bộ regression. Thu thập answer cùng đoạn nguồn cần thiết đã che thông tin riêng để đánh giá từng bước; không cần chạy lại launcher. Có thể dùng ảnh/nguyên văn đã lưu từ lần chạy khác nếu ghi rõ đó là câu trả lời khác, không gán ngược cho report E.2B.
7. Đối chiếu snapshot sau nghiệm thu; phân biệt PASS UI, API, DB và đánh giá ngữ nghĩa. Đánh giá ngữ nghĩa không thể hoàn tất nếu không có answer và nguồn của cùng lần trả lời.
8. Sau nghiệm thu mới xin duyệt commit/CI; CI cũ không chứng nhận diff Ollama-only hiện tại. Không triển khai Internet, Tunnel, push hoặc Release ở bước này.

Kết luận: **GO có điều kiện cho bước nghiệm thu website local chỉ đọc**, chưa GO production/Internet. Live service đã PASS; ngữ nghĩa toàn bộ answer, HTTP/browser của phiên bản mới, offline/timeout/recovery thật và CI của diff mới vẫn chưa được chứng minh.
