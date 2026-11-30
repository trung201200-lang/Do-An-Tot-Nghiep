# Tóm tắt nghiệm thu công khai — IT Helpdesk AI RAG

Tài liệu này tổng hợp checkpoint Stage 4D, Stage 5A và Stage 5B phục vụ duyệt
release candidate. Đây là bản tóm tắt, không phải log kiểm thử mới hoặc bộ artifact
đầy đủ. Báo cáo nghiệm thu gốc và công cụ bảo trì tài khoản được giữ nguyên nội bộ,
không thuộc release public. Không công khai thông tin xác thực, dữ liệu bản ghi,
đường dẫn profile, vị trí backup hoặc định danh môi trường kiểm thử riêng.

**Stage 4D: GO có điều kiện cho demo local.** Chưa tuyên bố production-ready,
chưa có kết quả GitHub Actions thật và chưa tạo release/tag. Việc cập nhật tài liệu
không cấp quyền ghi database MAIN hoặc thực hiện Git staging/commit/push.

## 1. Bằng chứng Stage 4D

Các kết quả dưới đây đã được ghi nhận ở những lượt nghiệm thu trước. Không chạy lại
các nhóm đã PASS để tạo tài liệu này và không cộng các suite chồng lặp thành một
tổng PASS mới.

| Hạng mục | Trạng thái | Bằng chứng và giới hạn |
|---|---|---|
| ADMIN, IT, EMPLOYEE trên MAIN | PASS — thủ công | Người dùng đăng nhập bằng Chrome thông thường, kiểm tra Dashboard, Ticket, chi tiết/lịch sử và các màn hình theo quyền; xác nhận từ ảnh trong hội thoại |
| Quản lý người dùng và KB | PASS — thủ công | ADMIN xem danh sách tài khoản; IT/EMPLOYEE xem KB; các menu quản trị được kiểm tra theo vai trò |
| Wi-Fi và máy in trên MAIN | PASS — thủ công | Có câu trả lời, nguồn KB tương ứng; người dùng mở bài tham chiếu để đối chiếu nội dung |
| Câu hỏi ngoài phạm vi KB trên MAIN | PASS — thủ công | Fallback, không trả hướng dẫn thiếu căn cứ; có lựa chọn tạo Ticket nhưng không gửi Ticket |
| Health, DB Health, schema contract | PASS — kiểm tra chỉ đọc lịch sử | GET và truy vấn metadata xác nhận schema tám bảng hoàn chỉnh |
| Dashboard so với database | PASS — đối chiếu lịch sử | Số liệu người dùng quan sát khớp truy vấn chỉ đọc được ghi nhận tại Stage 4D |
| Bảo toàn dữ liệu MAIN | PASS — đối chiếu lịch sử | Snapshot/checksum dữ liệu và schema trước/sau khớp; Ticket, lịch sử và giải pháp legacy cần bảo toàn không đổi |
| Backup/restore kiểm chứng | PASS — bằng chứng lịch sử | Có manifest, checksum và phục hồi xác minh trên database riêng; không tạo backup mới trong lượt tổng hợp |
| Build và hồi quy đăng nhập sau thay đổi UI | PASS — kết quả lịch sử | Build PASS; 21/21 kiểm thử thật trên môi trường test riêng, không phải automation MAIN |
| Backend/UI/RAG regression đã nghiệm thu | PASS trong phạm vi từng suite | Giữ phân biệt test mock, kiểm thử tích hợp và model thật; không suy ra mọi tình huống đều đạt |
| Automation MAIN cho ba vai trò | BLOCKED | Harness không thu được phiên; nghiệm thu thủ công được dùng thay thế nhưng không đổi kết quả automation thành PASS |
| Trace/timing pipeline của đúng các lượt RAG MAIN thủ công | BLOCKED | Không có telemetry tương ứng; không suy ra từ ảnh hoặc từ số đo môi trường test |
| JSON chi tiết của một suite lịch sử bị ghi đè | BLOCKED | Không tái tạo log hoặc chứng cứ hồi tố; bản tổng hợp không thay thế artifact đã mất |
| Workflow ghi và negative API trên MAIN | SKIPPED | Nghiệm thu MAIN chỉ đọc; các nghiệp vụ ghi/phân quyền đã có kiểm thử trên database test riêng |
| UI thông báo, timeout và mất kết nối model trên MAIN trong lượt thủ công | SKIPPED | Không nằm trong kết quả người dùng xác nhận; không gán PASS từ môi trường test |
| GitHub Actions thật, tag và deploy | SKIPPED | Chưa thực hiện; chỉ có rà soát cấu hình CI |
| Lỗi mới được chứng minh trong lượt tổng kết Stage 4D | Không có FAIL mới được ghi nhận | Không đồng nghĩa không còn rủi ro hoặc mọi kiểm thử lịch sử đều PASS |

Ảnh MAIN được người dùng cung cấp trong hội thoại; chưa xác nhận các ảnh đó được
lưu trong workspace. Không coi xác nhận UI là log API/backend hoặc bằng chứng
automation. Hồ sơ nội bộ và artifacts local không được đóng gói vào bản công khai.

## 2. AI RAG thật trên môi trường test riêng

Hồ sơ kiểm thử đã ghi nhận pipeline E5 → retrieval từ MySQL KB PUBLISHED → chọn
context → Ollama Qwen2.5:1.5b → validation evidence và nguồn. Các ca thật không dùng
mock để thay thế generation. Ca TC34 trước đây BLOCKED đã được chạy lại và PASS
trên môi trường test; điều này không thay đổi các BLOCKED riêng của MAIN ở trên.

| Ca đã chạy trên test riêng | Kết quả đã ghi nhận |
|---|---|
| Wi-Fi và máy in | PASS: trả lời bằng Ollama, evidence được validator chấp nhận, nguồn KB tương ứng |
| Ngoài phạm vi KB | PASS: dưới threshold, fallback trước generation, không gọi LLM |
| Mở nguồn và payload hỏi đáp | PASS: mở nguồn bằng API thật; POST hỏi đáp chỉ gửi trường `question` |
| Fallback sang form Ticket | PASS: điền sẵn câu hỏi, không tự gửi hoặc tạo Ticket |
| Desktop, 390px và 320px | PASS trong các ca browser thật đã chạy |
| Ollama mất kết nối và phục hồi | PASS trên test riêng: lỗi an toàn, có retry; phục hồi trả lời được |
| Timeout model thật | SKIPPED: không chủ động gây timeout thật; test timeout mock không được đổi nhãn thành nghiệm thu thật |

Số đo pipeline/browser của môi trường test có trong hồ sơ nội bộ, không phải timing
MAIN hay benchmark tổng quát. Nguồn được hiển thị phải qua validation, không chỉ
vì được retrieval. Trích dẫn nguyên văn khớp context **chưa chứng minh từng khẳng
định trong câu trả lời được hỗ trợ về ngữ nghĩa**; không tuyên bố đã loại bỏ
hallucination. Hệ thống là trợ lý RAG theo luồng cố định, không tự tạo/cập nhật Ticket.

## 3. Stage 5A — sửa điều kiện preflight

Preflight ban đầu NOT READY vì CI chạy backend unit trước frontend build, trong
khi một unit test kiểm inventory yêu cầu artifact build. README cũng cần đồng bộ
schema và quyền workflow. Thứ tự đã được sửa thành build trước unit, README đã
được đối chiếu code. Không làm yếu assertion hoặc đưa build artifact vào Git.

| Kiểm tra Stage 5A | Kết quả đã ghi nhận |
|---|---|
| Parse YAML và thứ tự build/test | PASS — kiểm tra tĩnh local |
| `node --test backend/tests/ticket-deployment-unit.cjs` | 7/7 PASS, không kết nối database hoặc model |
| README, phạm vi thay đổi và `git diff --check` | PASS |
| 23 ảnh lịch sử đã tracked | PASS trong phạm vi rà soát: 19 nội dung khác nhau và 4 bản sao cùng checksum; không thấy credential trong phần hiển thị |
| GitHub Actions trên runner thật | SKIPPED / chưa chạy |

Ảnh lịch sử vẫn mang nhãn mock/demo và phạm vi cũ; không dùng làm bằng chứng
E5/Ollama thật trên MAIN. Rà ảnh và quét secret không phải bảo đảm pháp chứng về
mọi dữ liệu ẩn. Stage 5A kết luận READY để xin phê duyệt commit, không tự cấp phép Git.

## 4. Stage 5B — danh sách public sau xử lý REVIEW

Rà soát ban đầu có 105 file trong sáu nhóm, index trống, không thiếu/trùng đường
dẫn và `git diff --check` PASS. Có 102 đề xuất INCLUDE và ba mục REVIEW. Quyết định
của người dùng được áp dụng như sau:

- Đưa `frontend/src/api.js` vào nhóm Ticket để cùng thay đổi gửi `Idempotency-Key`.
- Loại công cụ bảo trì mật khẩu khỏi release public, giữ nguyên file nội bộ.
- Giữ nguyên báo cáo nghiệm thu đầy đủ nội bộ; dùng tài liệu này thay vị trí của nó
  trong danh sách commit. README dẫn tới tài liệu công khai, không tới file bị loại.

Danh sách mới nằm tại [manifest dự kiến commit](stage4d-release-files.json):

| Nhóm | Số file |
|---|---:|
| Ticket | 38 |
| RAG | 20 |
| Backup/deployment tools | 13 |
| Test/CI/dependency | 28 |
| Login UI | 2 |
| Tài liệu | 3 |
| **Tổng** | **104** |

Đây là danh sách đề xuất, không phải manifest của artifact release đã phát hành.
Công cụ bảo trì mật khẩu không phải dependency runtime/build/CI; assertion loại
nó khỏi bundle được giữ nguyên. Hai file nội bộ được ignore theo đúng đường dẫn.
Các tham chiếu lịch sử không được diễn giải thành yêu cầu chạy công cụ bị loại.

Kiểm tra tập trung sau điều chỉnh danh sách public:

| Kiểm tra | Kết quả |
|---|---|
| Manifest so với Git working tree | PASS: 104 đường dẫn duy nhất, đúng sáu nhóm, không thiếu/thừa |
| Liên kết Markdown trong README và tài liệu thuộc manifest | PASS: đích liên kết nội bộ thuộc cây file public dự kiến |
| Công cụ bảo trì bị loại | PASS: không có dependency runtime/npm/CI; chỉ còn ghi chú lịch sử và assertion loại trừ |
| Checksum migration 005–007 | PASS: khớp schema contract, không thực thi SQL |
| Unit guard/contract/inventory chạy lại có mục tiêu | 7/7 PASS, không kết nối database hoặc model |
| Quét secret 104 file và rà bản tóm tắt | Không phát hiện credential thật; hai mẫu cảnh báo thuộc test từ chối cấu hình/guard đã được giải thích, không công khai giá trị |
| `git diff --check` và index | PASS; index trống, chưa stage/commit |

Chuyển API helper về nhóm Ticket chỉ giải quyết một phụ thuộc. Test Ticket vẫn
cần công cụ vận hành; CI/package scripts cần test của các nhóm trước. Không coi
mọi commit trung gian có thể triển khai độc lập. Không dùng checksum bundle cũ
cho phiên bản source/UI hiện tại.

## 5. Giới hạn và điều kiện release

- Legacy solution được giữ để bảo toàn dữ liệu, chưa phải hướng dẫn đã được xác
  nhận cho sự cố hiện tại. Cần giải thích khi demo, không tự sửa dữ liệu cũ.
- Ẩn thao tác trên UI không chứng minh quyền backend. Bằng chứng API/phân quyền
  từ code và test riêng được tách khỏi quan sát thủ công MAIN.
- Automation MAIN, trace MAIN và JSON lịch sử thiếu vẫn BLOCKED. Nếu yêu cầu một
  bộ evidence hoàn toàn tự chứa, các thiếu hụt này chưa được giải quyết.
- CI mới được rà soát tĩnh. Cần kiểm runner, native dependency, Docker MySQL,
  Chromium và timeout sau push được duyệt. CI không provision E5/Ollama/GPU nên
  ca cần model thật có thể BLOCKED/SKIPPED; job xanh không thay thế nghiệm thu AI thật.
- Chưa có production deployment/CD. `v1.0.0-rc.1` chỉ là tag đề xuất, chưa được tạo.

Stage 4D giữ **GO có điều kiện cho demo local**. Stage 5B sau xử lý REVIEW:
**READY để xin phê duyệt staging 104 file**, không phải phê duyệt thực thi.
Trước commit phải rà staged diff; trước push phải kiểm remote/divergence
và có phê duyệt riêng; trước tag phải kiểm CI thật và chốt đúng commit/artifact.
Ngoài bảy unit guard/contract/inventory nêu trên, không chạy lại build, suite nghiệp
vụ, test tích hợp, audit dependency hoặc nghiệm thu MAIN trong lượt chỉnh hồ sơ.

## 6. Checklist nghiệm thu thủ công chỉ đọc

1. Đăng nhập bằng tài khoản hợp lệ trong trình duyệt thường, lần lượt từng vai trò;
   không gửi mật khẩu/token qua chat hoặc báo cáo.
2. Kiểm tra Dashboard, danh sách/chi tiết Ticket, lịch sử, KB và menu theo quyền;
   ADMIN kiểm tra màn hình người dùng bằng thao tác đọc.
3. Hỏi Wi-Fi, máy in và câu ngoài KB; mở nguồn để đối chiếu. Không gửi Ticket.
4. Không phân công, gửi solution, xác nhận/rework, thay đổi tài khoản/KB hoặc đánh
   dấu thông báo đã đọc trong nghiệm thu MAIN chỉ đọc.
5. Ghi PASS/FAIL/chưa kiểm chứng theo quan sát thực tế. Nếu lưu ảnh, loại thông tin
   riêng; không thu HAR, token hoặc ảnh chứa thông tin xác thực.
6. Chỉ đối chiếu dữ liệu trước/sau khi có baseline đáng tin cậy và được phép kiểm
   tra. Nếu thiếu baseline, ghi BLOCKED; không tạo evidence lịch sử thay thế.
