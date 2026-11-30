# UI/UX final upgrade — 30/11/2026

## Bổ sung final release

Người dùng đã duyệt UI và đóng băng tính năng. Workflow bổ sung test quick filters qua `test:ticket-filters` và chạy tuần tự bảy suite browser qua `test:ui:final`, trước integration MySQL hiện có. Runner tái sử dụng Chromium do Playwright cài trên Linux và Chrome/Edge sẵn có trên Windows. Không đổi assertion hoặc API nghiệp vụ. Đây là cập nhật CI sau kết quả local dưới đây; trạng thái GitHub phải xác minh bằng run trên SHA mới.

## Phạm vi

Nâng cấp frontend dựa trên API hiện có. Không đổi backend, database, authentication, model, prompt, threshold hoặc workflow Ticket. Các thay đổi Ollama-only có trước lượt này được giữ nguyên; phần xóa thông báo lỗi Gemini trong RagAssistant.jsx không phải thay đổi của đợt UI này.

## Thay đổi

- Dashboard: thống kê theo vai trò, thẻ thống kê mở danh sách được lọc, mở đúng Ticket, EMPLOYEE mở trực tiếp form tạo yêu cầu. ADMIN có phân bố priority và số Ticket chưa đóng theo người phụ trách; không diễn giải thành hiệu suất IT. Danh sách cần chú ý loại Ticket CLOSED và ưu tiên rework.
- Ticket: bộ lọc nhanh theo vai trò, chỉ báo trạng thái hiện tại trong năm trạng thái, hướng dẫn bước tiếp theo, làm nổi bật rework. Lịch sử dài và phiên bản giải pháp có thể thu gọn. Giải pháp cũ khi IN_PROGRESS không được trình bày như kết quả đã khắc phục.
- RAG: cải thiện vùng hội thoại, card nguồn, fallback; thêm số giây chờ thực tế trên frontend. Không giả lập telemetry backend. Giữ payload question-only, copy, kiểm tra quyền và chuyển câu hỏi sang form Ticket để người dùng tự gửi.
- Knowledge Base: chỉnh CSS card và vùng đọc, không đổi nội dung hoặc thao tác quản lý.

## File trong lượt UI

- `src/App.jsx`
- `src/Tickets.jsx`
- `src/RagAssistant.jsx`
- `src/pages/OverviewPage.jsx`
- `src/components/dashboard/dashboardData.js`
- `src/components/tickets/TicketViews.jsx`
- `src/components/tickets/TicketSolutionHistory.jsx`
- `src/components/tickets/ticketOrder.js`
- `src/components/rag/RagViews.jsx`
- `src/styles/dashboard.css`
- `src/styles/tickets.css`
- `src/styles/rag.css`
- `src/styles/knowledge.css`
- `scripts/check-ui1.mjs`
- `scripts/dashboard-ui-checks.mjs`
- `scripts/ticket-operations-ui-checks.mjs`
- `scripts/ticket-final.test.mjs` (mới)
- `UI-FINAL.md` (báo cáo này)

## Kết quả kiểm thử

Các browser suite dưới đây sử dụng runner headless hiện có, chạy tuần tự, mọi API bị intercept bằng fixture. Không truy cập MySQL hoặc model thật. Không thay thế bằng chứng nghiệm thu MAIN hoặc live AI.

| Bộ kiểm thử | PASS | FAIL | BLOCKED/SKIPPED |
|---|---:|---:|---:|
| UI1 — Login/AppShell/vai trò | 22 | 0 | 0 |
| UI2 — Ticket | 17 | 0 | 0 |
| Ticket operations | 12 | 0 | 0 |
| Ticket feedback | 13 | 0 | 0 |
| UI3 — Knowledge Base | 23 | 0 | 0 |
| UI4 — RAG UI | 19 | 0 | 0 |
| UI5 — Dashboard | 18 | 0 | 0 |
| Node unit — quick filters | 6 | 0 | 0 |
| Node unit — answer formatting | 7 | 0 | 0 |

Tổng 137 kiểm tra PASS. Browser suites kiểm tra responsive 390px/320px, quyền hiển thị, lỗi API, loading/empty và điều hướng. Assertions workflow/idempotency hiện có được giữ lại. Build frontend và `git diff --check` PASS.

## Ảnh sau nâng cấp

Ảnh chỉ dùng dữ liệu mock, nằm trong thư mục cache được ignore, không phải ảnh MAIN:

- Dashboard desktop/mobile: `node_modules/.cache/ui5-check/1796034465167/`
- Ticket: `node_modules/.cache/ui2-check/1796034561302/`
- Workflow/rework: `node_modules/.cache/ticketoperations-check/1796034477425/`
- RAG: `node_modules/.cache/ui4-check/1796034505810/`
- KB: `node_modules/.cache/ui3-check/1796034515322/`

Đã xem ảnh Dashboard ADMIN desktop/mobile sau build cuối. Không cung cấp bộ ảnh trước/sau tương đương vì không có ảnh trước được chụp thành công trong lượt này.

## Giới hạn và bàn giao

- Không thêm feed hoạt động tổng hợp vì chưa có API tương ứng; không suy diễn lịch sử từ ngày cập nhật Ticket.
- Thống kê dựa trên danh sách API đang trả trong phạm vi quyền. Nếu backend thêm phân trang, phải điều chỉnh hợp đồng thống kê trước khi dùng số liệu như toàn bộ tập dữ liệu.
- Không chạy lại RAG thật, integration ghi dữ liệu hoặc credential rotation; phần backend không được thay đổi trong lượt UI.
- GitHub Actions chưa chạy trên các thay đổi này. Unit test mới có thể chạy bằng `node --test scripts/ticket-final.test.mjs`; workflow CI hiện tại chưa gọi trực tiếp file mới này.
- GO cho bước duyệt giao diện và chuẩn bị commit/CI; chưa phải chứng nhận production. Cần người dùng duyệt hình thức cuối và rà soát chung với thay đổi Ollama-only trước commit.
- Không commit/push. Đóng băng tính năng sau đợt này; bước tiếp theo là review diff, phê duyệt commit và chạy CI, không mở rộng thêm nghiệp vụ.

## Kiểm tra thủ công

1. Đăng nhập từng vai trò; kiểm tra các số liệu và thẻ thống kê mở đúng bộ lọc.
2. Mở một Ticket từ Dashboard; kiểm tra chỉ báo trạng thái, bước tiếp theo, lịch sử thu gọn và nhãn giải pháp cũ.
3. EMPLOYEE mở form tạo yêu cầu rồi hủy; không cần gửi dữ liệu MAIN để duyệt UI.
4. Kiểm tra RAG: bố cục câu trả lời, nguồn, sao chép và thời gian chờ; fallback chỉ mở form cho EMPLOYEE.
5. Kiểm tra KB vùng đọc và màn hình 390px/320px. Chỉ duyệt hiển thị, không cần chạy lại các nghiệp vụ ghi đã nghiệm thu.
