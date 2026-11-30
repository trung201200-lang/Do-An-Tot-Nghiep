# Trình bày câu trả lời và rà soát nguồn RAG

## Giao diện trước/sau

Trước đây câu trả lời nằm trong một thẻ p, giữ xuống dòng nhưng không có cấu trúc danh sách. Sau thay đổi, các mục có sẵn như `1.`, `2)`, `Bước 1:` và dấu đầu dòng được trình bày bằng ol/ul/li. Chuỗi đánh số liên tiếp trên cùng dòng cũng được tách thành từng mục khi có dấu hiệu danh sách rõ ràng. Đoạn văn, dòng trống và nội dung nhiều dòng được giữ lại.

Không tạo số thứ tự mới, không viết lại câu hoặc chia văn xuôi thành các bước suy đoán. Ký tự gốc, dấu đánh số, khoảng trắng và thứ tự nội dung được giữ nguyên; test xác nhận textContent và nội dung sao chép bằng chuỗi API. Không xử lý Markdown/HTML thành nội dung thực thi; không tạo link từ nội dung model. Code fence được hiển thị nguyên văn.

CSS chỉ tác động `.rag-answer` và `.rag-answer-list`, dùng design tokens hiện có. Đã kiểm tra bố cục desktop, 390px và 320px, bao gồm chuỗi dài không có khoảng trắng và tiếng Việt/emoji. Có thể xem ảnh mock trong thư mục ignored `frontend/node_modules/.cache/ui4-check/1793953284082/`.

## Cách nguồn được chọn trong backend

1. `retrieval.retrieve` xếp hạng các chunk E5, tổng hợp điểm cao nhất theo bài.
2. `generationContext.selectContext` chỉ nhận bài PUBLISHED đạt threshold `0.8504602347669256`, đúng metadata và trong giới hạn context.
3. `generationService.answerQuestion` kiểm tra nguồn trước generation và sau normalize bằng `verifySources`.
4. `generationOutput.normalizeOutput` kiểm chứng toàn bộ từng evidence sau normalizeText bằng phép chứa chuỗi trong context. Nếu một evidence sai thì từ chối cả output.
5. Chỉ articleId khớp evidence mới được dùng để tạo sources. Code/title/score lấy từ context backend. Mã KB do model viết trong answer bị từ chối; trường sources do model tự thêm cũng bị từ chối.

Không thay đổi thuật toán hoặc quy tắc nguồn trong lượt này. Bổ sung regression chứng minh bài có trong retrieval/context nhưng không khớp evidence sẽ không xuất hiện trong sources, nguồn nhiều bài cần evidence khớp, quote ghép/bịa bị chặn và fallback không có nguồn.

## MySQL + Ollama thật trong lượt này

Đọc database local `it_support_rag` bằng transaction READ ONLY, chỉ SELECT và ROLLBACK. Chạy service RAG trong tiến trình chẩn đoán riêng với E5 thật, các file cache đúng revision hiện có và Ollama `qwen2.5:1.5b`. Bộ đọc cache chỉ tồn tại trong bộ nhớ để tránh tải/ghi file khi thư viện dò metadata tokenizer; không thay trọng số hay cấu hình server. Đây không phải API mock, nhưng cũng không phải phiên browser có xác thực.

| Câu hỏi | Kết quả đo | Generation | Tổng service |
| --- | --- | --- | --- |
| Máy in theo câu hỏi đã cung cấp | answered=true; 1 evidence khớp KB-000009; nguồn KB-000009; score 0.9167908429563123 | 9.797 s | 11.774 s |
| Wi-Fi theo câu hỏi đã cung cấp | answered=true; 3 evidence đều khớp riêng KB-000008; nguồn chỉ KB-000008 | 2.940 s | 2.952 s |
| Hỏi năm sản xuất chính xác của máy in, không có thông tin phù hợp | score cao nhất 0.8220903131453587; BELOW_THRESHOLD; answered=false, nguồn rỗng; không gọi model | 0 | 0.010 s |

Tổng **2 lần gọi Ollama thật**; không gọi Gemini. Không in raw answer, evidence hoặc nội dung bài KB. Không tạo/cập nhật Ticket, KB hoặc tài khoản.

Wi-Fi có các bài trong context:

| KB | Cosine | Được trích dẫn trong lần đo này |
| --- | --- | --- |
| KB-000008 | 0.904825778988364 | Có |
| KB-000013 | 0.8895860330673033 | Không |
| KB-000012 | 0.875881337501347 | Không |

MySQL xác nhận KB-000008 là **Không kết nối được Wi-Fi**, KB-000013 là **Không truy cập được thư mục mạng nội bộ**, cả hai PUBLISHED. Kiểm tra overlap tìm được 4 đoạn/câu trùng nguyên văn dài ít nhất 20 ký tự, không in nội dung các đoạn đó.

Điều này giải thích cơ chế có thể khiến cả hai nguồn được hiển thị: model trích các đoạn riêng thuộc hai bài, hoặc một đoạn dùng chung khớp cả hai. Chưa có evidence của chính lượt website mà người dùng thấy hai nguồn, nên không kết luận trường hợp nào đã xảy ra. Không được coi điểm retrieval cao, chủ đề mạng gần nhau hay quote dùng chung là bằng chứng mọi khẳng định đều được nguồn hỗ trợ.

## Kết quả kiểm thử

| Bộ kiểm thử | Kết quả | Phạm vi |
| --- | --- | --- |
| Backend stage7-2 (gồm provider và logic hồi quy), stage7-2-2, diagnostics, printer-evidence | 137 PASS | Mock/logic |
| Backend `test:rag-sources` | 7 PASS | Context/evidence giả lập |
| Frontend `test:rag-format` | 7 PASS | Parser định dạng, bảo toàn ký tự |
| Frontend `test:ui4` | 19 PASS | Browser, toàn bộ API mock |
| Frontend `test:ui1` | 22 PASS | Browser, toàn bộ API mock |
| Frontend `npm run build` | PASS | Build |

Các test giao diện xác nhận XSS không thực thi, không có img/script/svg/link được tạo từ output, copy nguyên văn, nguồn vẫn mở được, fallback và việc mở/hủy form Ticket không tự ghi dữ liệu. EMPLOYEE/IT/ADMIN giữ đúng hành động hiện có.

## File thay đổi trong riêng lượt này

- `frontend/src/components/rag/answerFormatting.js` (mới).
- `frontend/src/components/rag/RagViews.jsx`.
- `frontend/src/styles/rag.css`.
- `frontend/scripts/answer-formatting.test.mjs` (mới).
- `frontend/scripts/rag-ui-checks.mjs`.
- `frontend/package.json`.
- `backend/tests/rag-source-attribution.cjs` (mới).
- `backend/package.json`.
- Tài liệu này (mới).

Giữ nguyên các thay đổi chưa commit từ những lượt trước; không chỉnh sửa hai file bảo trì mật khẩu demo. Không sửa database/auth/model/provider/threshold; không commit/push.

## Giới hạn và nghiệm thu thủ công

- Chưa có kiểm chứng ngữ nghĩa từng mệnh đề của answer với evidence và chưa có mapping từng bước → từng nguồn trong API. Không tuyên bố đã giải quyết hoàn toàn hallucination.
- Chỉ định dạng danh sách có dấu hiệu rõ ràng. Văn xuôi không đánh số không tự được biến thành hướng dẫn có thêm bước; Markdown phức tạp được giữ nguyên như văn bản.
- Kết quả website máy in/Wi-Fi thành công trước lượt này là thông tin người dùng cung cấp. Chưa kiểm tra bằng phiên đăng nhập website thật sau thay đổi giao diện.

Nghiệm thu: tải lại frontend, hỏi máy in và Wi-Fi, kiểm tra bố cục/copy/nguồn; mở từng bài và đối chiếu nội dung hướng dẫn. Nếu có KB-000013, kiểm tra hướng dẫn nào được bài này hỗ trợ, không mặc định đúng chỉ vì có mã nguồn. Thử câu ngoài KB và fallback evidence; với EMPLOYEE mở/hủy form Ticket nhưng không gửi. Kiểm tra thêm ở 390/320px, bằng Tab/Enter và nội dung dài.
