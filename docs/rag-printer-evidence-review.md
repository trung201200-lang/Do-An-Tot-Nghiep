# RAG máy in: kiểm chứng evidence và xử lý an toàn

## Bằng chứng và giới hạn

- Người dùng cung cấp lỗi thật của `/api/rag/ask`: `OLLAMA_INVALID_EVIDENCE`.
- Theo code, lỗi này được chuyển từ `GEMINI_INVALID_EVIDENCE` tại `generationService.answerQuestion`, sau khi adapter Ollama trả dữ liệu và `normalizeOutput` kiểm tra cấu trúc output. Nhánh này yêu cầu `answered=true`; không phải nhánh thiếu context hoặc lỗi kết nối Ollama.
- Chưa có output/context của chính request lỗi, nên chưa xác định được điều kiện evidence cụ thể. Không kết luận lỗi do retrieval, E5 hoặc model chỉ từ mã lỗi chung.
- Một lần gọi **Ollama thật** với `qwen2.5:1.5b`, prompt/adapter hiện có, câu hỏi máy in của người dùng và bài máy in từ `knowledgeSeedData.js`: HTTP 200, khoảng **8.013 giây**, `answered=true`, 3 evidence đều qua validation. Đây là context seed, không phải corpus MySQL hiện hành; không chạy E5/retrieval thật, không có phiên xác thực website. Không tái hiện được lỗi gốc bằng lần gọi này. Model được chọn tường minh cho phép thử này, không chứng minh cấu hình của tiến trình website.
- Không đọc `.env`, không gọi Gemini, không thay đổi MySQL. Không khởi động lại backend trong lượt sửa.

## Bản sửa

- Giữ nguyên điều kiện chấp nhận evidence. Thêm mã lý do cố định: `MISSING_EVIDENCE`, `ANSWER_CONTAINS_KB_CODE`, `EVIDENCE_NOT_STRING`, `EVIDENCE_TOO_SHORT`, `EVIDENCE_NOT_IN_CONTEXT`.
- Riêng evidence không hợp lệ từ Ollama: bỏ toàn bộ answer/evidence/sources của model, trả HTTP 200 với `answered=false`, thông báo cố định và `sources=[]`. Không thử lại model, không đổi provider, không chấp nhận một phần evidence hợp lệ khi phần khác sai.
- Vẫn kiểm tra nguồn PUBLISHED/hash sau generation; nguồn thay đổi vẫn báo `STALE_SOURCE`.
- Lỗi JSON/schema, kết nối, timeout và hành vi Gemini giữ nguyên. Không sửa prompt, model, threshold, retrieval hoặc nội dung KB.
- Chẩn đoán chỉ bật khi `NODE_ENV=development` và `RAG_DIAGNOSTICS=true`. Log có stage, mã lỗi, provider/providerCalled và `validationReason` theo allowlist; không log question, prompt, quote, answer, token hoặc dữ liệu KB. Mã lý do không đưa ra response frontend.
- Frontend dùng tiêu đề fallback trung tính, tránh khẳng định thiếu KB khi thực tế không xác minh được output. EMPLOYEE có thể mở form Ticket điền sẵn rồi tự quyết định gửi; IT/ADMIN không có hành động tạo Ticket.

## Kiểm thử

Test máy in mới thất bại trước bản sửa và PASS sau bản sửa.

| Kiểm thử | Kết quả | Loại |
| --- | --- | --- |
| `npm run test:stage7-2` | 18 adapter + 11 provider + 58 hồi quy PASS | Mock/logic, không DB/API thật |
| `npm run test:stage7-2-2` | 13 PASS | Mock grounding |
| `npm run test:rag-diagnostics` | 18 PASS | Mock, kiểm tra dữ liệu log |
| `npm run test:rag-printer-evidence` | 14 PASS | Mock PUBLISHED/E5/provider/route |
| `npm run test:ui4` | 18 PASS | Trình duyệt, toàn bộ API bị intercept |
| `npm run build` (frontend) | PASS | Build |

Backend có tổng 132 ca PASS. UI kiểm tra payload chỉ `{question}`, nguồn, quyền, fallback, mở/hủy form Ticket không ghi dữ liệu, lỗi/timeout, keyboard và responsive 390/320px. Bản sửa không chứng minh model luôn tạo answer có căn cứ: quote tồn tại trong context chưa bảo đảm từng khẳng định của answer được quote hỗ trợ về ngữ nghĩa.

## Nghiệm thu còn lại

1. Nạp bản backend mới trong môi trường local; nếu cần chẩn đoán, bật hai cờ development ở trên bằng quy trình cấu hình hiện có, không công khai secret.
2. Đăng nhập bằng tài khoản kiểm thử được phép; hỏi lại đúng câu máy in. Chỉ quan sát request, không gửi Ticket.
3. Nếu có answer: đối chiếu từng hướng dẫn và mã nguồn với bài PUBLISHED thật. Không coi HTTP 200 là đủ để nghiệm thu.
4. Nếu fallback do evidence: lấy duy nhất metadata `[rag-diagnostic]`, đặc biệt `validationReason`; không gửi raw output/context hoặc thông tin đăng nhập.
5. Kiểm tra câu ngoài KB và Wi-Fi hồi quy trên website. Bản sửa hiện tại bảo đảm xử lý từ chối an toàn, chưa bảo đảm câu máy in trên corpus thật sẽ trả lời thành công.
