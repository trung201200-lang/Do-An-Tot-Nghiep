# Khắc phục MISSING_EVIDENCE của Ollama — 2026-11-06

## Nguyên nhân được xác nhận

Log website do người dùng cung cấp có `stage=output_validation`, `provider=ollama`, `providerCalled=true`, `code=OLLAMA_INVALID_EVIDENCE`, `validationReason=MISSING_EVIDENCE`.

Trong code hiện tại, điều này xác định output model đã qua bước parse/schema, có `answered=true` và `evidence=[]`. Nó không có nghĩa trường evidence vắng mặt hoặc null: hai trường hợp đó bị `ollamaClient.generate` chặn bằng `OLLAMA_INVALID_OUTPUT`. `normalizeOutput` không biến evidence thành mảng rỗng trước phép kiểm tra này. `sources=[]` của response là kết quả fallback an toàn, không chứng minh retrieval không tìm thấy nguồn.

Prompt đã yêu cầu ít nhất một trích dẫn khi trả lời, nhưng schema cũ chỉ giới hạn evidence tối đa 3 phần tử và không ràng buộc nó với answered. Vì vậy schema vẫn cho phép model sinh `answered=true` cùng `evidence=[]`.

## Thay đổi cuối cùng

Chỉ thay schema trong `backend/src/rag/ollamaPrompt.js` bằng `anyOf` gồm hai object hoàn chỉnh:

- `answered=true`: evidence có từ 1 đến 3 chuỗi, mỗi chuỗi 20–500 ký tự.
- `answered=false`: evidence rỗng được phép, answer giải thích ngắn gọn.

Giữ nguyên văn bản prompt, thứ tự answered/answer/evidence, Gemini schema, parse, validation evidence, xác minh nguồn trước/sau, threshold, model và fallback. Các thay đổi thử nghiệm về thứ tự trường/prompt/độ dài quote đã được loại bỏ sau khi kiểm thử thực tế phát hiện ảnh hưởng Wi-Fi.

Schema chỉ ràng buộc cấu trúc. Backend không thêm evidence và vẫn từ chối quote sai, quote có phần bịa thêm hoặc output vi phạm schema. Nếu Ollama không tuân thủ schema, validation/fallback hiện hữu tiếp tục bảo vệ response.

## Kiểm thử thật, không dùng context giả lập

Đọc MySQL local `it_support_rag` trong transaction READ ONLY, chỉ SELECT và ROLLBACK. Có 8 bài PUBLISHED; `KB-000009` liên quan máy in. Chạy service với E5 thật, đúng artifact q8/revision hiện có và Ollama thật `qwen2.5:1.5b`; không gọi Gemini.

Để tránh tải mạng/ghi cache khi khởi tạo E5, tiến trình kiểm thử dùng bộ đọc cache trong bộ nhớ, đọc đúng các file đã có ở revision `761b726dd34fb83930e26aab4e9ac3899aa1fa78`. Thư viện có bước dò metadata tokenizer ở main; bộ đọc này phục vụ metadata từ cache cùng revision. Không sửa source embedding, file cache, trọng số hoặc cấu hình server. Đây là service chạy trong tiến trình chẩn đoán riêng, không phải request từ phiên đăng nhập website.

Retrieval câu máy in, threshold **0.8504602347669256**:

| KB | Cosine | Accepted |
| --- | --- | --- |
| KB-000009 | 0.9167908429563123 | true |
| KB-000013 | 0.8832886815709245 | true |
| KB-000011 | 0.8768972438910784 | true |

Cả ba được đưa vào context bởi logic hiện hữu; evidence của câu trả lời cuối khớp KB-000009.

Kết quả với bản sửa cuối:

| Phép kiểm tra | Kết quả | Generation | Toàn bộ service |
| --- | --- | --- | --- |
| Câu hỏi máy in của người dùng | PASS: answered=true, 1 evidence hợp lệ, nguồn KB-000009 | 5.690 s | 7.883 s |
| Wi-Fi hồi quy | PASS: answered=true, 3 evidence hợp lệ, nguồn KB-000008 | 2.685 s | 2.697 s |
| Hỏi năm sản xuất chính xác của máy in | PASS: score 0.8220903131453587 dưới threshold, fallback, không gọi model | 0 | 0.008 s |
| Câu ngoài phạm vi với context máy in thật, gọi trực tiếp generation để kiểm tra nhánh từ chối | PASS: answered=false, evidence=[], nguồn rỗng | 1.838 s | Không đo HTTP website |

Phép kiểm tra cuối cố ý không chạy retrieval, dùng bài PUBLISHED KB-000009 thật để kiểm tra model vẫn có thể từ chối ngay cả khi được đưa context. Không gán đây là một request RAG website.

Tổng cộng **10 lần gọi Ollama thật** trong lượt làm việc: 2 lần đối chứng schema/prompt cũ, 5 lần thử các phương án trung gian, 3 lần với bản cuối. Các phép thử dưới threshold không gọi model. Những lần khởi tạo chẩn đoán bị chặn tải tokenizer từ mạng cũng không gọi Ollama.

Các phương án trung gian có trường hợp tự từ chối và evidence không khớp; validation đã chặn chúng. Hai đối chứng cũ đều trả evidence hợp lệ, nên không tuyên bố tái hiện MISSING_EVIDENCE trong các lần đối chứng này. Bằng chứng của lỗi đó là log website và các test xác nhận đúng nhánh code.

## Regression và build

- `npm run test:stage7-2`: 18 adapter + 11 provider + 58 logic regression PASS.
- `npm run test:stage7-2-2`: 13 PASS.
- `npm run test:rag-diagnostics`: 18 PASS.
- `npm run test:rag-printer-evidence`: 19 PASS; bổ sung kiểm tra absent/null, mảng rỗng giữ nguyên qua adapter, evidence hợp lệ, refusal và không có context.
- Tổng backend: **137/137 PASS**, mock/logic, không ghi database hoặc gọi API thật.
- Frontend `npm run test:ui4`: **18/18 PASS**, toàn bộ API mock.
- Frontend `npm run build`: PASS.

File thay đổi trong riêng lượt này: `backend/src/rag/ollamaPrompt.js`, `backend/tests/stage7-2-2-grounding.cjs`, `backend/tests/rag-printer-evidence.cjs`, tài liệu này. Giữ nguyên các thay đổi chưa commit từ lượt trước.

## Nghiệm thu website còn lại

1. Nạp lại backend để dùng schema mới, đăng nhập bằng tài khoản được phép.
2. Hỏi lại câu máy in; kiểm tra HTTP 200, answered=true và nguồn KB-000009. Đọc đối chiếu từng hướng dẫn với KB.
3. Hỏi lại Wi-Fi; kiểm tra nguồn KB-000008.
4. Hỏi chi tiết không có trong KB; xác nhận fallback và không tự tạo Ticket.
5. Nếu fallback, chỉ lấy metadata chẩn đoán an toàn và HTTP status/answered/mã nguồn; không gửi Headers/token/cookie hoặc output nội bộ.

Chưa nghiệm thu qua browser có xác thực sau bản sửa. Không cam kết model luôn trích dẫn đúng hoặc từng khẳng định đều được chứng minh chỉ nhờ JSON schema. Quote khớp context vẫn cần đánh giá quan hệ ngữ nghĩa với answer. Không sửa MySQL/auth, không commit/push.
