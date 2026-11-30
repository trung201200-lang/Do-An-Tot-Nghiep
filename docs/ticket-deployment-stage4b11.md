# 4B.1.1 — Công cụ triển khai và phục hồi Ticket

Phạm vi: chuẩn bị và kiểm thử trên MySQL riêng. Không triển khai 4B.2, không thay đổi database chính, migration SQL 005–007 hoặc nghiệp vụ ứng dụng. Không commit/push.

## Công cụ

- `backend/tools/ticket-stage1-database.cjs`: khám phá toàn bộ bảng thuộc schema Ticket đã biết (4 bảng gốc và các bảng mở rộng), hash dữ liệu từng bảng, lưu đầy đủ `SHOW CREATE TABLE`. Chấp nhận schema 4/8 bảng và trạng thái trung gian có các bảng đã biết; từ chối bảng lạ, view, trigger, routine, event để yêu cầu rà soát riêng. Không xóa database.
- `backend/tools/ticket-schema-contract.json`: schema mẫu được lấy từ database phục hồi riêng sau khi chạy các migration gốc; chứa checksum SQL. So sánh đầy đủ cột/default/collation, PK, unique/index, FK và CHECK. Không chứa dữ liệu tài khoản.
- `backend/tools/ticket-deployment.cjs`: engine độc lập với các tool test cũ. Nhận diện trạng thái từng bước, kiểm tra trước/sau từng statement, backfill 005 trong transaction, bảo toàn bản ghi cũ, dùng advisory lock và metadata lock timeout 30 giây. Test riêng dùng timeout 1 giây để tái hiện lock thật.
- `backend/tools/migrate-ticket-main.cjs`: bắt buộc tên database chính rõ ràng; mặc định SELECT/SHOW. Không có `--force`. Đường ghi yêu cầu backup mới đã restore xác minh, gói ứng dụng khớp workspace, đủ dung lượng và xác nhận tương tác tại terminal. Lượt này không kích hoạt đường ghi main.
- `backend/tools/ticket-release.cjs`: gói nguồn/backend/frontend build theo SHA-256, bao gồm cả file chưa theo dõi trong Git. Không copy `.env`, node_modules, cache, log, SQL cá nhân, backup hoặc công cụ mật khẩu demo.

## Backup và AUTO_INCREMENT

Manifest v2 có `AWAITING_RESTORE_VERIFICATION` khi mới dump. Chỉ chuyển thành `RESTORE_VERIFIED` sau khi restore vào database mới có tên kiểm thử, đối chiếu toàn bộ dữ liệu và schema, ghi receipt gắn checksum dump/data/schema. Nếu restore không đạt, không ghi nhận đã xác minh. Mỗi restore dùng tên mới, không ghi đè database có sẵn.

Manifest v1 vẫn đọc được và được giữ nguyên; receipt mới không sửa báo cáo cũ. `verifiedBackup()` dành cho triển khai yêu cầu trạng thái và receipt mới đầy đủ, không tin riêng một boolean hoặc kết quả backup lịch sử.

AUTO_INCREMENT lấy từ `SHOW CREATE TABLE`, không từ thống kê `information_schema.TABLES` có cache. Không có lệnh sửa AUTO_INCREMENT để làm cho kiểm tra PASS. Chuẩn hóa phần khai báo charset utf8mb4 dư trước collation cùng charset do mysqldump/restore xuất khác nhau; giữ nguyên các ràng buộc và bộ đếm. Hash dữ liệu không in nội dung hàng hoặc credential.

Backup phải chạy khi đã ngừng các nguồn ghi/DDL. Kiểm tra trước/sau giúp phát hiện biến động nhưng không thay thế cửa sổ bảo trì. Dump, manifest và database test có bản sao dữ liệu riêng, chỉ lưu local trong `.cache` và MySQL, không đưa vào Git. Restore dựa vào manifest của backup, không yêu cầu nguồn hiện hành vẫn giống backup; do đó có thể kiểm chứng backup sau khi nguồn đã đổi. Triển khai main thì phải kiểm tra thêm nguồn vẫn khớp backup mới.

## Nhận diện migration dang dở

1. 005: nếu thiếu bảng thì tạo; bảng có nhưng sai contract thì dừng. Nếu còn solution chưa được snapshot thì chỉ backfill phần thiếu trong transaction. Không thay phiên bản cũ hoặc tự đoán tác giả/thời gian.
2. 006: chỉ tạo nếu chưa tồn tại, sau khi 005 đủ. Nếu feedback đã là schema 007 thì bỏ qua 006.
3. 007: nâng enum/CHECK chỉ khi còn schema 006; sau đó tạo từng bảng còn thiếu. Schema trung gian hợp lệ được nhận diện. Bảng có nhưng thiếu/sai FK, CHECK, index hoặc cột thì dừng, không tự sửa.
4. Chạy lại schema hoàn chỉnh không chạy lại DDL/backfill. Không dùng DROP hoặc restore đè làm rollback.
5. Sau lỗi main phải giữ bảo trì. Backup trước migration được giữ nguyên; nếu cần tiếp tục từ trạng thái một phần, tạo và restore xác minh backup mới của trạng thái hiện tại trước khi xin xác nhận tiếp tục. Không tự retry khi chưa biết câu lệnh trước đã hoàn tất hay chưa.

## Dung lượng và điều kiện dừng

Chính sách dự án cho main: dung lượng trống trên từng volume chứa data/temp/binlog phải đạt ít nhất:

`max(5 GiB, 3 × data_and_index_bytes + 2 × largest_table_bytes + 1 GiB)`

Đây là ngưỡng vận hành bảo thủ của dự án, không phải yêu cầu tối thiểu do MySQL công bố. Số liệu data/index là ước lượng từ metadata. Dung lượng thực tế còn phụ thuộc binary log, redo/undo, workload khác, filesystem và cách MySQL thực hiện ALTER. Tính lại ngay trước triển khai. Công cụ thử/backup có mức dừng khẩn cấp 512 MiB; đạt mức này không có nghĩa đủ điều kiện main.

Main hiện chỉ khoảng 208 KiB data/index; dump cũ khoảng 26 KiB và bốn bảng mới ở 4A khoảng 304 KiB data/index. Phần dữ liệu trực tiếp nhỏ, nhưng không dùng các số này để bỏ headroom. Ổ C chứa MySQL đang dưới 5 GiB. D còn nhiều dung lượng cho bundle/dump nhưng không tự làm tăng dung lượng data/temp/binlog trên C.

Phương án cần người dùng thực hiện/phê duyệt: giải phóng hoặc chuyển các file cá nhân không dùng sang D bằng công cụ Windows; tăng dung lượng phân vùng C nếu phù hợp. Nếu chuyển MySQL datadir thì phải có kế hoạch bảo trì/backup/restore và phê duyệt riêng. Không xóa file data, redo, undo, binlog, backup hoặc database test trong lượt này. Không tự PURGE binlog.

## Chốt bản ứng dụng

Danh sách thay đổi giai đoạn 1–4A nằm trong `ticket-workflow-release-inventory.json`. Một số file dùng chung có cả thay đổi trước workflow; không suy diễn có thể tách chính xác từng hunk chỉ từ worktree hiện tại.

Gói nằm tại `backend/.cache/ticket-releases/<SHA-256>/`, gồm `manifest.json` và `source/`. Manifest ghi Git HEAD/nhánh/dirty, Node, version package, schema yêu cầu, từng đường dẫn/kích thước/checksum; nội dung nguồn và frontend build được copy độc lập với Git. `1.0.0` trong package không đủ định danh bản này; dùng release ID và checksum file.

Phục dựng: xác minh bundle; copy `source` sang thư mục mới trống, không ghi đè workspace đang làm việc. Dùng đúng Node ghi trong manifest và `npm ci` từ lockfile khi được phép cài dependency. Cấu hình/secret được cung cấp riêng, không nằm trong bundle. Frontend dist đã được build; nếu đổi URL API thì phải build và tạo release ID mới. Migration main xác minh workspace đang chạy khớp bundle trước khi ghi.

Không quay lại `ceeab37` rồi mở ghi Ticket: bản đó chưa bảo toàn workflow/solution mới. Khi schema chưa tương thích, giữ backend không phục vụ Ticket và chưa chuyển lưu lượng; không khởi chạy app chỉ vì TCP/MySQL health PASS. Có thể dùng `--require-ready` để kiểm tra chỉ đọc và chặn khởi động bằng exit code khác 0. Sau sự cố, dùng bản ứng dụng tương thích đã xác minh hoặc tiếp tục bảo trì; không tự đổi DB connection.

## Lệnh an toàn và lệnh cần phê duyệt

Chỉ đọc main, không migration:

```powershell
Set-Location D:\DOANTOTNGHIEP\backend
node tools/migrate-ticket-main.cjs --database it_support_rag
node tools/migrate-ticket-main.cjs --database it_support_rag --require-ready
```

`--require-ready` phải từ chối main chưa migration. Dry-run có `ok=true` chỉ có nghĩa kiểm tra chạy thành công; cần xem `complete` và `storage.pass`, không coi đó là GO.

Kiểm thử ghi chỉ trên các database mới riêng biệt:

```powershell
node tests/ticket-deployment-stage4b11.cjs --run-isolated --seed-backup '<THU_MUC_BACKUP_4_BANG_DA_XAC_MINH>'
```

Tạo gói local (không triển khai, không Git commit): build frontend rồi chạy `node tools/ticket-release.cjs --prepare` từ backend.

Đường main cho giai đoạn sau, CHƯA CHẠY trong 4B.1.1:

```powershell
node tools/migrate-ticket-main.cjs --database it_support_rag --execute --backup-dir '<BACKUP_MAIN_MOI_DA_RESTORE_XAC_MINH>' --release-dir '<GOI_UNG_DUNG_DA_DUYET>'
```

CLI chỉ nhận xác nhận từ TTY, không nhận qua pipe. Sau khi in kế hoạch cụ thể và release ID, người vận hành phải nhập chính xác `DEPLOY it_support_rag 005-007 WRITES_STOPPED`. Backup phải chưa quá 60 phút, khớp nguồn; phải kiểm tra dung lượng đạt ngưỡng. Đây không phải cơ chế thay thế phê duyệt của người dùng hoặc tự dừng writer.

Trước 4B.2 vẫn cần phê duyệt riêng: dung lượng/maintenance, backup main mới và restore thử, bản release cuối, chạy main, kế hoạch smoke test và mở ghi. Chưa thử đường main ghi dữ liệu, mất điện thật, phục hồi binlog/PITR, tải lớn hoặc chống mọi nguồn ghi ngoài công cụ.

## Kết quả thực hiện ngày 15/11/2026

| Kiểm tra | Kết quả | Loại bằng chứng |
|---|---:|---|
| Backup/restore và engine migration 4B.1.1 | 19/19 PASS | MySQL/mysqldump/mysql thật, database riêng; main chỉ SELECT/SHOW |
| Unit guard/CLI/contract/log/release inventory | 7/7 PASS | Unit, không ghi DB |
| Hồi quy Ticket giai đoạn 1 | 19/19 PASS | MySQL riêng, HTTP thật, identity inject trong test |
| Hồi quy Ticket giai đoạn 2 | 16/16 PASS | MySQL riêng, HTTP thật, identity inject trong test |
| Hồi quy giai đoạn 2 + 3 | 31/31 PASS | MySQL riêng, HTTP thật, identity inject trong test |
| Frontend build | PASS | Vite build; không sửa frontend |
| Syntax | 94 file PASS | Backend source/tools/tests |
| Gói release và bản sao cố ý sửa | PASS | Gói gốc khớp 109 checksum; bản sao sai bị từ chối |
| Main `--require-ready` | Từ chối đúng với `SCHEMA_NOT_READY` | Chỉ đọc, chưa có 005–007 |
| Main data/schema trước và sau | Khớp hoàn toàn | 6 Ticket, 32 history, 3 users, 8 KB; TKT-000149 giữ nguyên |

Lượt restore đầu phát hiện khác biệt biểu diễn charset của MySQL; đã chuẩn hóa và chạy lại đạt. Không làm yếu kiểm tra collation, CHECK, FK, index hoặc counter. Các database test, kể cả bản cố ý sai schema dùng cho kiểm thử, được giữ nguyên, không DROP/xóa dữ liệu.

Artifact local, không đưa vào Git:

- Kết quả: `backend/.cache/ticket-stage4b11/results.json`, `final-audit.json`, `release-verification.json`.
- Backup 4 bảng đã restore xác minh: `backend/.cache/ticket-stage1-backups/1794734475414_a96f12/`.
- Backup 8 bảng đã restore xác minh: `backend/.cache/ticket-stage1-backups/1794734477217_bf6a7c/`.
- Release ID: `2ca27ec00a1150b18a915fdb25c66383d843c7665d38f2aa74ed83d5b521b670`.
- Gói: `backend/.cache/ticket-releases/2ca27ec00a1150b18a915fdb25c66383d843c7665d38f2aa74ed83d5b521b670/`.
- Node v22.17.1; backend/frontend package 1.0.0; bản cụ thể được định danh bằng release ID, không chỉ version package.

Lần đo cuối: C còn khoảng **1,23 GiB**, D khoảng **125,14 GiB**. C thiếu khoảng **3,77 GiB** so với ngưỡng main 5 GiB; cần thêm dự phòng vì dung lượng biến động. Không dọn ổ, xóa binlog hoặc chuyển datadir.

**Kết luận: công cụ và gói ứng dụng đã chuẩn bị; main vẫn NO-GO do dung lượng và chưa có phê duyệt triển khai/backup mới trong cửa sổ bảo trì.** 4A 28/28 là bằng chứng lịch sử, không chạy lại website thật trong lượt này. Không chạy main `--execute`, không thay auth/nghiệp vụ/RAG/KB/model, không sửa migration SQL, không sửa file bảo trì mật khẩu. Dừng tại 4B.1.1.
