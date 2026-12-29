# Content Platform

Web app chạy trên máy (localhost): lên kế hoạch nội dung theo tuần, research, viết bài SEO tiếng Việt cho website và bài Facebook của một thương hiệu, chuẩn bị ảnh, đăng hoặc nhắc đăng. Mỗi thương hiệu là một workspace riêng.

**Cài đặt trên máy mới, sao lưu và khôi phục: xem [docs/SETUP.md](docs/SETUP.md).**

**Cách dùng hằng ngày (lập kế hoạch, duyệt bài, đăng, Trợ lý): xem [docs/HUONG-DAN-SU-DUNG.md](docs/HUONG-DAN-SU-DUNG.md).**

Muốn nhờ Claude Code cài giúp: mở Claude Code trong thư mục này và nhắn "Cài app này theo docs/SETUP.md".

## Yêu cầu

- **Node.js 22 LTS** (xem `.nvmrc`). `better-sqlite3` là module native, được build cho đúng phiên bản Node lúc `npm install`. Nếu đổi phiên bản Node, chạy lại `npm install` (hoặc `npm rebuild better-sqlite3`).
  - Dùng nvm-windows: `nvm install 22` rồi `nvm use 22` (lệnh này đổi Node mặc định của cả máy).
- **Claude Code CLI** đã cài và đã đăng nhập: chạy `claude` một lần trong terminal để đăng nhập. App gọi `claude -p` bằng gói Claude sẵn có của bạn.
- Windows: đường dẫn dự án có dấu cách, luôn để đường dẫn trong ngoặc kép khi viết script.

## Cài đặt lần đầu

```bash
npm install
```

```bash
cp .env.example .env.local
```

Mở `.env.local` và điền `APP_ENCRYPTION_KEY` (cách tạo: `docs/SETUP.md`, mục 4) và, nếu có, `TAVILY_API_KEY`.

```bash
npm run db:migrate
```

```bash
npm run dev
```

Mở http://localhost:3000: lần đầu app hiện màn hình **Bắt đầu** để tạo workspace. `npm run dev` chạy cùng lúc web (Next.js) và worker (xử lý job nền).

## Lệnh

| Lệnh | Việc |
| --- | --- |
| `npm run dev` | Web (http://localhost:3000, chỉ nghe trên 127.0.0.1) + worker, tự tải lại khi sửa code |
| `npm run dev:web` / `npm run dev:worker` | Chạy riêng từng phần |
| `npm run worker` | Worker không watch |
| `npm run db:generate` | Sinh migration mới từ `src/lib/db/schema.ts` (commit thư mục `drizzle/`) |
| `npm run db:migrate` | Áp migration vào `${DATA_DIR}/app.db` |
| `npm run db:seed` | Seed các workspace có trong `docs/workspaces/<slug>/` (chạy lại an toàn: chỉ thêm phần còn thiếu, không ghi đè chỉnh sửa). Không có thư mục nào thì tạo workspace ở màn hình Bắt đầu |
| `npm run lint` · `npm run typecheck` · `npm test` | Kiểm tra trước khi commit (bản chia sẻ không kèm test, nên `npm test` báo không có file test) |
| `npm run format` | Prettier |

## Dữ liệu và bí mật

- Database SQLite: `${DATA_DIR}/app.db` (mặc định `.data/app.db`, đã gitignore). Muốn làm lại từ đầu: sao lưu (Cài đặt › Sao lưu), xoá thư mục `.data/`, rồi migrate và tạo workspace ở màn hình Bắt đầu.
- Khoá API chỉ nằm trong `.env.local`, chỉ đọc ở server. Trang Cài đặt › Kết nối chỉ hiện "Đã có / Chưa có".
- Biến môi trường tuỳ chọn cho Phase 0: `DATA_DIR`, `MONTHLY_PAID_CAP_USD` (hạn mức mặc định, Cài đặt có thể ghi đè), `CLAUDE_CLI_PATH` (nếu `claude` không nằm trong PATH).
- Phase 1 cần `TAVILY_API_KEY` (research). Sửa `.env.local` xong phải khởi động lại `npm run dev`.

## AI provider

Mọi lệnh gọi AI đi qua `src/lib/ai` (`generateText({ tier, system, prompt, json })`). Mỗi lệnh gọi ghi đúng một dòng `ai_usage`, kể cả khi lỗi.

| Provider | Trạng thái |
| --- | --- |
| `claude-cli` (mặc định) | Hoạt động. Không tính vào hạn mức trả phí (cost = 0). |
| `anthropic-api` | Stub, sẽ hoàn thiện sau. Là provider trả phí, bị chặn khi chạm hạn mức. |
| `manual` | Stub: trả về trạng thái "chờ dán kết quả". |

Lệnh chính xác mà `claude-cli` chạy (đã kiểm tra với Claude Code 2.1.310):

```text
claude -p --output-format json --model <haiku|sonnet> --tools "" --strict-mcp-config \
       --disable-slash-commands --no-session-persistence --system-prompt-file <file tạm>
```

- `fast` → `haiku`, `smart` → `sonnet`. Prompt gửi qua stdin, system prompt ghi vào file tạm (tránh giới hạn độ dài dòng lệnh của Windows).
- `--tools ""` tắt toàn bộ tool. Lệnh chạy trong thư mục trống `%TEMP%\content-platform-claude-cli`, nên không đọc `CLAUDE.md` hay settings của dự án.
- `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` bị loại khỏi môi trường của tiến trình con. Nếu không loại, CLI sẽ tính tiền theo API thay vì theo gói subscription.
- Timeout 180 giây. Thiếu lệnh `claude` → job thất bại ngay (không thử lại) với thông báo tiếng Việt.

## Worker

`scripts/worker.ts`: kiểm tra bảng `job` mỗi 2 giây và nhận job theo kiểu atomic. Có hai làn chạy song song, mỗi làn một job một lúc: làn `library` cho job `library.*` (lập chỉ mục có thể mất vài phút) và làn `main` cho các job còn lại, nên research không phải chờ lập chỉ mục.

- Trạng thái job: `queued → running → done | failed`.
- Lỗi thử lại được thì thử lại tối đa 3 lần, chờ 2 giây rồi 8 giây.
- Khi khởi động, job còn kẹt ở `running` (do lần trước bị dừng đột ngột) được đưa lại vào hàng đợi.
- Ctrl+C: dừng nhận job mới và đợi job đang chạy tối đa 10 giây.
- Khi khởi động: thêm vào thư viện các tên miền của nguồn cũ, rồi xếp hàng lập chỉ mục lại các site tin cậy hoặc chờ duyệt đã cũ hơn 7 ngày (kiểm tra lại mỗi giờ).
- Thêm loại job mới trong `src/lib/jobs/registry.ts`.

| Job | Việc |
| --- | --- |
| `plan.generate` | AI (tier `smart`) đề xuất toàn bộ bài trong tuần, kiểm tra hợp lệ, sai thì thử lại 1 lần kèm danh sách lỗi |
| `plan.regenerate_item` | Đề xuất lại một thẻ, giữ nguyên các thẻ khác |
| `research.pack` | Một gói cho mỗi chủ đề SEO khi chốt tuần: 3-4 query → tìm trong thư viện nguồn trước, thiếu thì Tavily search bù → 10-15 URL → đọc trang (Readability, Tavily extract khi trang không đọc được) → tóm tắt (Haiku) thành fact card |
| `research.source` | Xử lý một URL bạn dán (ưu tiên cao) |
| `research.topup` | 1 query thêm, tối đa 5 trang (thư viện trước), khi một từ khoá có dưới 5 thẻ liên quan |
| `library.index_site` | Lập chỉ mục một site: đọc sitemap/RSS, lưu URL + tiêu đề + ngày |
| `library.reindex_all` | Xếp hàng lập chỉ mục lại các site đã cũ |

## Kế hoạch tuần và research

- **Tuần:** tính từ Thứ Hai đến Chủ Nhật theo giờ Việt Nam (`src/lib/calendar/week.ts`). Ngày lễ và sự kiện nằm trong `src/lib/calendar/vn-events.ts`; chủ có thể tự thêm. Ngày theo âm lịch phải ghi nguồn đã đối chiếu.
- **Chốt tuần:** khoá bảng, tạo một gói research cho mỗi chủ đề có bài SEO, rồi gắn mọi bài (cả social) vào gói cùng chủ đề. Mở khoá rồi chốt lại thì chỉ tạo những gói còn thiếu.
- **Tavily** (`src/lib/research/tavily.ts`): dùng `search` với `search_depth: "basic"` (1 credit) và `extract` (1 credit cho mỗi 5 URL thành công).
  - Mỗi lệnh gọi ghi một dòng `ai_usage` kèm số credit.
  - 1.000 credit đầu mỗi tháng miễn phí; vượt quá thì tính $0,008/credit và áp dụng hạn mức chi phí.
- **Không lưu toàn văn trang:** chỉ giữ tóm tắt, `excerpt` (tối đa 500 ký tự) và fact card. Nội dung trang bị bỏ ngay sau bước tóm tắt.
- **Dữ kiện dễ thay đổi** (giá, giờ mở cửa, số nhà, số điện thoại) được đánh dấu `needs_check`, do model đánh dấu và code kiểm tra thêm.
- **Dùng lại nguồn theo URL** (`src/lib/research/reuse.ts`): URL đã extract trong 30 ngày qua thì được chép nguồn và các thẻ còn hạn sang gói mới, không gọi Tavily hay AI.
- **Hạn của thẻ:** thẻ `needs_check` hết hạn sau 30 ngày, thẻ khác sau 90 ngày, tính từ ngày extract gốc. Thẻ hết hạn không được tính trong `packCoverage`.
- **`packCoverage(packId, keyword)`:** đếm thẻ `fact`/`question` còn hạn, thuộc nguồn active, có chứa ít nhất một nửa số từ của từ khoá (so khớp không phân biệt dấu).

## Thư viện nguồn (Research › Thư viện nguồn)

- **Site:** mỗi workspace có danh sách site với trạng thái *Tin cậy*, *Chờ duyệt* hoặc *Đã chặn*. Tên miền của nguồn Tavily mới được tự thêm ở trạng thái Chờ duyệt; mạng xã hội, video và tên miền của chính mình không bao giờ được thêm. Chọn site tin cậy là quyết định của chủ, code không tự đánh dấu.
- **Lập chỉ mục** (`src/lib/library/`): tìm sitemap qua robots.txt → `/sitemap.xml` → `/sitemap_index.xml` → RSS/Atom. Đọc sitemap index lồng nhau và file `.gz`, ưu tiên sitemap bài viết, bỏ sitemap sản phẩm/tag/tác giả. Giới hạn: sâu 3 cấp, 40 file, 5.000 URL mỗi lần. Chỉ lưu URL, tiêu đề, ngày và chữ tìm kiếm (không dấu); không lưu nội dung bài.
- **Lọc URL:** nếu site có mẫu "Chỉ lấy đường dẫn" thì chỉ giữ URL khớp mẫu; nếu không thì giữ URL trông như bài viết (slug ≥ 3 từ, không phải trang danh mục, không có tiền tố ngôn ngữ khác tiếng Việt như `/en/`). Mẫu "Bỏ qua" luôn áp dụng. Đổi quy tắc rồi lập chỉ mục lại thì các bài không còn khớp bị gỡ.
- **Lịch sự với site** (`src/lib/web/fetcher.ts`): tuân thủ robots.txt (cả trang chuyển hướng tới), Crawl-delay, tối thiểu 1 giây giữa hai request tới cùng một host, timeout 15 giây, tối đa 2 MB. User-Agent lấy từ cài đặt của workspace, ví dụ `TenThuongHieuBot/0.1 (+https://ten-thuong-hieu.vn)`.
- **Tìm kiếm** (`searchLibrary`): SQLite FTS5 không dấu, xếp hạng bm25, ưu tiên site tin cậy (×1,5) và bài mới; tối đa 3 bài mỗi site. Bài phải chứa ít nhất một cặp từ liền nhau của truy vấn (vì bỏ dấu thì "cà" = "cá"). Khi từ khoá có địa danh ("Quận 3"), bài nói về quận khác hay thành phố khác không được dùng, bài nêu đúng quận được ưu tiên; bài không nêu địa điểm vẫn được dùng.
- **Research thư viện trước:** nếu thư viện có ≥ 10 ứng viên phù hợp thì chỉ dùng thư viện (0 credit). Nếu thiếu, Tavily search bù từng query một cho tới khi đủ 12. Trang bị robots.txt chặn không được đọc bằng Tavily thay thế. Đổi sang "Chỉ dùng Tavily" trong Cài đặt › AI.

## Cấu trúc

```text
scripts/            worker.ts, migrate.ts, seed.ts
drizzle/            migration đã commit
src/app/(admin)/    các trang (sidebar tiếng Việt)
src/app/api/        trạng thái job và trạng thái gói research cho UI polling
src/features/       settings, dashboard, workspace, week-plan, research, library, jobs (UI + server actions + queries)
src/lib/ai/         provider layer (claude-cli, stubs, fake)
src/lib/calendar/   tuần theo giờ Việt Nam, ngày lễ
src/lib/research/   Tavily client + fake, pipeline, extractor (Readability/Tavily), dùng lại nguồn, coverage
src/lib/library/    thư viện nguồn: site, sitemap/RSS, indexer, tìm kiếm FTS, địa danh
src/lib/web/        fetcher tuân thủ robots.txt
src/lib/jobs/       hàng đợi, runner, handlers
src/lib/db/         schema, client, seed
src/lib/cost/       hạn mức chi phí trả phí
tests/              Vitest
```
