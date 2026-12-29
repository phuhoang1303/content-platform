# Hướng dẫn cài đặt và vận hành

Content Platform là app chạy trên máy của bạn (localhost). App giúp lên kế hoạch nội dung theo tuần, research, viết bài SEO tiếng Việt và bài Facebook, chọn ảnh từ kho ảnh, rồi đăng hoặc nhắc bạn đăng. Mỗi thương hiệu là một **workspace** riêng. AI chạy bằng **tài khoản Claude của chính bạn**, qua Claude Code CLI.

## Nhờ Claude Code cài giúp
Sau khi có thư mục app (mục 2), mở Claude Code trong thư mục đó và nhắn: **"Cài app này theo docs/SETUP.md"**.

| Claude làm được | Bạn tự làm |
| --- | --- |
| Kiểm tra Node 22, chạy `npm install`, `npm run db:migrate`, xử lý lỗi cài đặt | Đăng nhập Claude (`claude auth login`) và GitHub nếu được hỏi |
| Giải thích từng bước, kiểm tra app đã chạy chưa | Tạo và điền `.env.local` (mục 4). **Không dán khóa vào chat.** Claude Code được đặt sẵn để không đọc file `.env*` trong thư mục này |
| | Bấm đúp `start-app.cmd` để chạy app. Đừng để Claude chạy app hộ: tắt Claude là app dừng |
| | Tạo workspace và nhập thông tin thương hiệu trong app (mục 6) |

## 1. Cần chuẩn bị

| Thứ | Ghi chú |
| --- | --- |
| Windows 10/11 | App và các file `.cmd` viết cho Windows. Đường dẫn có dấu cách vẫn được. |
| Node.js 22 LTS qua **nvm-windows** | Tải nvm-windows từ trang GitHub `coreybutler/nvm-windows`. Mở PowerShell mới rồi chạy `nvm install 22` và `nvm use 22`. Module `better-sqlite3` được build cho Node 22: đổi phiên bản Node thì chạy lại `npm install`. |
| **Claude Code CLI** và một gói Claude (Pro hoặc Max) **của bạn** | Cài theo hướng dẫn chính thức của Anthropic. Chạy `claude` một lần trong terminal để đăng nhập. Phiên đăng nhập có hạn: khi app báo hết hạn, chạy `claude auth login`. App gọi `claude -p` với mọi công cụ bị tắt, nên dùng gói Claude của bạn và không tốn thêm phí API. |
| Khoảng 2 GB trống | Cho thư viện (`node_modules`), dữ liệu và bản sao lưu. |
| Không bắt buộc | Khóa Tavily (research web; gói miễn phí 1.000 credit mỗi tháng); website dùng Sanity; fanpage Facebook và token (có thể đăng thủ công thay thế); thư mục ảnh Google Drive đồng bộ về máy. |

## 2. Lấy code
Chọn một trong hai cách, và để app trong một thư mục riêng, ví dụ `D:\Content Platform`.

**Cách A: từ link GitHub** (cần cài Git; dễ cập nhật về sau). Repo riêng tư thì nhận lời mời trong email GitHub trước. Thay `<link repo>` bằng link bạn nhận được:

```powershell
git clone <link repo> "D:\Content Platform"
```

**Cách B: từ file zip.** Giải nén `content-platform.zip` vào thư mục đó.

Mọi lệnh dưới đây chạy trong thư mục app:

```powershell
cd "D:\Content Platform"
```

## 3. Cài thư viện

```powershell
npm install
```

## 4. Tạo file cấu hình `.env.local`
1. Chép `.env.example` thành `.env.local`.
2. Tạo khóa mã hóa (khóa này mã hóa token Sanity và Facebook trong database):
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
3. Mở `.env.local` bằng Notepad, điền chuỗi vừa in ra vào sau `APP_ENCRYPTION_KEY=` (chưa có dòng này thì thêm). Nếu có khóa Tavily thì điền `TAVILY_API_KEY=`. Các dòng `SANITY_*` và `META_*` (nếu có) để trống: hai mục này nhập trong app theo từng workspace.
4. **Cất khóa mã hóa ở nơi an toàn**, tách khỏi máy (trình quản lý mật khẩu). Bản sao lưu không chứa khóa này; xem mục "Khóa mã hóa" bên dưới.

## 5. Tạo database

```powershell
npm run db:migrate
```

## 6. Tạo workspace đầu tiên
1. Chạy app (bước 7). Lần đầu chưa có workspace nào, app tự mở màn hình **"Bắt đầu"**.
2. Nhập tên thương hiệu, **lĩnh vực** (chọn sau cũng được), website và một câu mô tả (hai ô này không bắt buộc), rồi bấm **Tạo workspace**. App tạo workspace với bộ quy tắc viết khởi đầu trung tính, dùng được cho mọi lĩnh vực (thư mục `docs/workspaces/_template/`), thay sẵn tên thương hiệu và lĩnh vực của bạn. Workspace mới không có bài mẫu và không có dữ liệu của ai khác.
3. App mở **Thiết lập workspace**: 4 bước ngắn.
   - Các bước: khách hàng và phạm vi (kèm địa điểm); giọng văn; chủ đề và từ khoá; số bài mỗi tuần.
   - Khối **"Hoàn thiện sau"** (thu gọn, không bắt buộc): mô hình hoạt động, mục tiêu nội dung, ngôn ngữ, website đối thủ.
   - Bước nào cũng **Bỏ qua** được và sửa lại sau. Mở lại từ Tổng quan › "Bộ câu hỏi thiết lập".
   - Khách hàng và địa điểm được lưu thẳng vào Brand Profile; các câu trả lời khác thành **hồ sơ workspace**. Khi nghiên cứu, viết bài SEO, viết bài social và gợi ý ảnh, AI đều đọc cả hai.
   - Lĩnh vực sửa ở Cài đặt › Lĩnh vực, nhóm ảnh ở Cài đặt › Ảnh.
   - App hiện chỉ viết tiếng Việt.
4. Sau bước 4, app mở **Gợi ý thiết lập**. Bấm **"Tạo gợi ý"**:
   - Claude đề xuất chủ đề, từ khóa, một đoạn giọng văn, cụm từ cấm, nhóm ảnh, bật/tắt quy tắc địa phương và chế độ chặt;
   - **nguồn không lấy từ trí nhớ của AI**: AI chỉ viết truy vấn, Tavily tìm trang thật (khoảng 3-5 credit), app kiểm tra từng site (còn truy cập được, robots.txt cho phép, có sitemap hoặc RSS, đúng ngôn ngữ);
   - mỗi mục có **Thêm** (sửa chữ trước nếu muốn) hoặc **Bỏ qua**. **Không có gì được thêm khi bạn chưa bấm.** Site nguồn: tích chọn rồi "Thêm ... site đã chọn vào thư viện" (có thể đánh dấu "tin cậy").
   - Mở lại từ Cài đặt › Lĩnh vực hoặc thẻ Việc cần làm.
5. Ở **Cài đặt**, nhập và sửa:
  - **Lĩnh vực & quy tắc:** lĩnh vực (Lưu trú dùng từ ngữ về phòng; lĩnh vực khác dùng từ ngữ trung tính); **quy tắc địa phương** (bật nếu bạn phục vụ khách tại một khu vực: đề tài và research gắn với khu vực, tìm nguồn ưu tiên bài cùng quận, thành phố); kiểm tra độ dài bài SEO và số chữ theo loại bài. Kiểm tra "giá, giờ, địa chỉ, số điện thoại có nguồn" luôn bật.
    - **Chế độ chặt**, bật sẵn cho Sức khỏe, Tài chính, Pháp lý; tắt hoặc chỉnh ở đây. Khi bật:
      - AI được dặn: mọi khẳng định chuyên môn phải có thẻ dữ kiện, không hứa kết quả, không thay lời khuyên chuyên gia;
      - dữ kiện từ site chưa đánh dấu "tin cậy" trong thư viện nguồn phải xác nhận;
      - app tự thêm **dòng miễn trừ** cuối bài SEO;
      - bài có **cụm từ hứa hẹn** (danh sách sửa được) không duyệt được;
      - nếu bật "Cần chuyên gia xem lại": bài SEO chỉ duyệt được sau khi bấm **"Chuyên gia đã xem"** ở tab Kiểm tra. Sửa bài thì phải xem lại;
  - **Brand Profile:** tên, địa chỉ, mô tả, sản phẩm / dịch vụ, quy tắc viết SEO và social, cụm từ cấm;
  - **Chủ đề** (pillar);
  - **Bài mẫu:** vài bài Facebook bạn thích, để AI học giọng văn. Chỉ dùng bài của chính bạn, hoặc bài được phép dùng làm tham khảo riêng;
  - **Website:** địa chỉ website, các link nội bộ;
  - **Ảnh:** thư mục ảnh đã đồng bộ và các **nhóm ảnh**. Mỗi nhóm là một thư mục con với một vai trò:
    - **Ảnh thật** của thương hiệu (phòng, sản phẩm, không gian): AI không bao giờ tạo hay sửa ảnh này;
    - **Bối cảnh:** ảnh minh họa chủ đề;
    - **Stock:** ảnh Pexels/Unsplash, cần `nguon.csv` hoặc tên file có tác giả.
    - Nhiều nhóm có thể cùng vai trò (ví dụ "Món ăn" và "Không gian" đều là ảnh thật). Ghi chú cho AI là không bắt buộc. Đổi nhóm xong, bấm "Quét lại" ở Thư viện ảnh;
  - **Bài Social › Cách đăng bài:** để "Đăng thủ công" cho tới khi có token Facebook.
6. **Tổng quan** có thẻ **"Việc cần làm"**: mục nào xong, mục nào thiếu, bấm vào để mở chỗ cần sửa.
   - Các mục: hồ sơ thương hiệu, ít nhất một chủ đề, ít nhất 3 site đã lập chỉ mục, thư mục ảnh đã quét, kết nối website (hoặc "Chỉ xuất file"), Claude CLI đã đăng nhập. Không bắt buộc: Facebook, bộ câu hỏi.
   - Thẻ tự ẩn khi đủ các mục bắt buộc.
   - Lập kế hoạch tuần **đầu tiên** khi còn thiếu: app liệt kê các mục thiếu; bạn vẫn có thể "Vẫn lập kế hoạch".
7. **Nhập hàng loạt nguồn** (Research › Thư viện nguồn, dưới danh sách site): dán danh sách website, mỗi dòng một địa chỉ, tối đa 50. App kiểm tra từng site như trên (mỗi site cách nhau ít nhất 1 giây) và báo: dùng được, bị chặn (robots.txt, không có sitemap/RSS, sai ngôn ngữ, mạng xã hội, đã có trong thư viện) hoặc lỗi. Chỉ các site bạn tích chọn mới được thêm và lập chỉ mục.
8. Đổi tên workspace bất cứ lúc nào ở Cài đặt › Website › Tên workspace.

### Từ lúc tạo workspace tới bài đầu tiên
1. **Bắt đầu** (hoặc "+ Tạo workspace mới"): tên, lĩnh vực, website, một câu mô tả.
2. **Thiết lập workspace:** 4 bước (bỏ qua được), rồi **Gợi ý thiết lập**: duyệt từng mục và nguồn đề xuất.
3. **Cài đặt**, làm tay:
   - Brand Profile (mô tả, sản phẩm, quy tắc viết đã có sẵn bản trung tính);
   - chủ đề;
   - bài mẫu Facebook (2-3 bài);
   - link nội bộ;
   - thư mục ảnh và nhóm ảnh, rồi bấm "Quét lại" ở Thư viện ảnh;
   - kết nối website: Sanity (token, ánh xạ, "Kiểm tra kết nối") hoặc "Chỉ xuất file";
   - Facebook (không bắt buộc).
4. **Research › Thư viện nguồn:** thêm site bằng tay, nhập hàng loạt, hoặc lấy từ nguồn đề xuất; app kiểm tra rồi lập chỉ mục qua sitemap hoặc RSS.
5. **Kế hoạch tuần:** "Lập kế hoạch tuần này", chỉnh cấu hình, "Tạo kế hoạch" (AI đề xuất), sửa, rồi **Chốt tuần**. Research chạy theo từng chủ đề.
6. **Viết bài:** "Viết bài" (brief, bản nháp, kiểm tra SEO, vị trí ảnh). Bạn sửa, xác nhận dữ kiện cần kiểm tra, chọn ảnh, rồi **Duyệt**.
7. **Đăng:** "Gửi bản nháp" rồi "Xuất bản" lên Sanity, hoặc "Xuất file" rồi "Đánh dấu đã đăng". Bài social đi theo đường tương tự.
- **Còn làm tay:** bước 3 (một phần có gợi ý để duyệt) và chọn site ở bước 4.
- **Cần sửa code:** viết nội dung bằng ngôn ngữ khác tiếng Việt; nhận diện quận, phường ngoài TP.HCM; loại ảnh theo lĩnh vực.

Chất lượng bài phụ thuộc nhiều vào giọng văn và bài mẫu bạn nhập: bộ quy tắc khởi đầu chỉ là điểm xuất phát.

Cách dùng từng màn hình và một tuần làm việc mẫu: xem [HUONG-DAN-SU-DUNG.md](HUONG-DAN-SU-DUNG.md).

### Thêm, lưu trữ, xóa workspace
- **Thêm:** menu chọn workspace › **+ Tạo workspace mới** (hoặc Cài đặt › Workspace). Workspace mới dùng bộ mẫu trung tính và tách biệt hoàn toàn với các workspace khác.
- **Lưu trữ** (Cài đặt › Workspace):
  - workspace bị ẩn khỏi menu, và app ngừng mọi việc của nó (research, lịch đăng, quét thư viện); dữ liệu giữ nguyên;
  - **Bỏ lưu trữ** để dùng lại; lịch đăng đã qua trong lúc lưu trữ sẽ hiện ở "Quá giờ chưa đăng";
  - không lưu trữ được workspace cuối cùng đang dùng.
- **Xóa hẳn:** chỉ làm được với workspace đã lưu trữ, và phải gõ đúng tên. App tự sao lưu toàn bộ dữ liệu trước khi xóa ("Trước khi xóa workspace"); khôi phục ở Cài đặt › Sao lưu.
  - Lưu ý: khôi phục bản sao lưu sẽ thay dữ liệu của **mọi** workspace.

## 7. Chạy app
- Bấm đúp **`start-app.cmd`**. File này tìm Node 22 (trong thư mục của nvm-windows, hoặc Node 22 có sẵn trên máy), mở cửa sổ riêng, chạy web và worker, rồi mở trình duyệt tại http://localhost:3000 sau khoảng 40 giây.
- Giữ cửa sổ đó mở: worker chạy research, viết bài, quét ảnh, sao lưu hằng ngày và đăng theo lịch.
- Đóng cửa sổ là dừng app.
- Muốn app tự chạy khi mở máy: đặt shortcut của `start-app.cmd` vào thư mục Startup (gõ `shell:startup` ở hộp Run).
- Kiểm tra AI: Cài đặt › AI › nút chạy thử. Nếu báo lỗi đăng nhập thì chạy `claude auth login`.

### Chạy thử trên bản sao dữ liệu (`start-trial.cmd`)
- Dùng khi muốn thử một quy trình mà không đụng dữ liệu thật: app chạy trên thư mục `.data-trial` (bản sao), menu hiện dải **"BẢN THỬ"**.
- Cần nhờ Claude chuẩn bị bản sao trước. Bản sao được làm như sau:
  1. sao lưu dữ liệu thật;
  2. chép database vào `.data-trial`;
  3. trong bản sao: xóa token, lưu trữ các workspace thật, bỏ lịch đăng và job đang chờ, để bản thử không đăng thật.
- Đóng app thật trước (hai app dùng chung cổng 3000), rồi bấm đúp `start-trial.cmd`.
- Bản thử dùng chung khóa Tavily và Claude: research và gợi ý vẫn tốn credit như thật.
- **Không sửa code khi app (thật hay thử) đang chạy job:** ở chế độ dev, worker tự khởi động lại khi code đổi; job đang chạy bị dừng giữa chừng và có lúc worker không tự lên lại. Khi đó đóng cửa sổ và chạy lại.
- Xóa bản thử: đóng cửa sổ bản thử rồi xóa thư mục `.data-trial`.

### Cập nhật bản mới (khi cài từ GitHub)
1. Trong app: Cài đặt › Sao lưu › **Sao lưu ngay**. Rồi đóng cửa sổ app.
2. Chạy lần lượt trong thư mục app:
   ```powershell
   git pull
   ```
   ```powershell
   npm install
   ```
   ```powershell
   npm run db:migrate
   ```
3. Mở lại bằng `start-app.cmd`. Dữ liệu (`.data`) và `.env.local` của bạn không nằm trong git nên được giữ nguyên.

## 8. Kết nối không bắt buộc
- **Kết nối website** (Cài đặt › Kết nối): chọn **Sanity** hoặc **Chỉ xuất file**.
  - **Chỉ xuất file:** bấm "Xuất file" trong bài SEO, tự đăng lên website, rồi bấm "Đánh dấu đã đăng" và dán link.
  - **Sanity:**
    1. Nhập project ID, dataset, API version, đường dẫn bài (ví dụ `/blog/{slug}`), category mặc định; token ghi (Editor) nhập ở ô token, được mã hóa.
    2. Ở **Ánh xạ trường bài viết**, bấm **"Kiểm tra kết nối (chỉ đọc)"**: app đọc một bài trên website, đề xuất tên trường và báo trường thiếu hoặc khác kiểu. Bấm **"Dùng đề xuất"** hoặc tự sửa rồi **"Lưu ánh xạ"**.
       - Website chỉ có một ngôn ngữ thì để trống "Tiêu đề phụ" và "Mô tả phụ".
       - Thân bài phải là Portable Text.
    3. Trong bài SEO:
       - **"Gửi bản nháp"** tạo bản nháp trên Sanity, không hiện công khai;
       - **"Xuất bản"** mở hộp xác nhận. Hộp này kiểm tra slug và tiêu đề trên website: slug trùng thì không cho xuất bản, tiêu đề trùng thì phải tick xác nhận.
       - Xuất bản sẽ thay bản nháp của bài đó trên Sanity, kể cả bản nháp ai đó sửa trong Studio.
- **Facebook:** cần app Meta, fanpage và Page access token có quyền `pages_manage_posts`, `pages_read_engagement`, `pages_show_list`, `pages_manage_engagement`, `pages_read_user_engagement` (chi tiết ở `docs/meta-graph-api.md`).
  1. Thử với một fanpage thử nghiệm trước.
  2. Nhập Page ID và token ở Cài đặt › Kết nối › Facebook, bấm "Kiểm tra kết nối".
  3. Rồi vào Cài đặt › Bài Social, chọn "Đăng qua Facebook".

## 9. Lỗi hay gặp
| Hiện tượng | Cách sửa |
| --- | --- |
| `start-app.cmd` báo không tìm thấy Node 22 | Chạy `nvm install 22`, rồi `nvm use 22`, rồi mở lại file. |
| `Chưa có workspace nào` | Mở http://localhost:3000/bat-dau và tạo workspace (bước 6). |
| Lỗi `better-sqlite3` / `NODE_MODULE_VERSION` | Đang dùng Node khác bản 22: `nvm use 22`, rồi `npm install`. |
| AI báo hết phiên đăng nhập | Chạy `claude auth login` trong terminal. |
| `start-app.cmd` chỉ mở trình duyệt | App đã chạy rồi (cổng 3000 đang dùng). |
| Bấm nút mà không có gì xảy ra | Cửa sổ app đã bị đóng: chạy lại `start-app.cmd`. |
| Tổng quan báo chưa sao lưu | Cài đặt › Sao lưu › "Sao lưu ngay"; nên đổi thư mục sao lưu sang Google Drive. |

## Dữ liệu app lưu ở đâu

| Thứ | Vị trí mặc định | Ghi chú |
| --- | --- | --- |
| Database | `.data\app.db` (cùng `app.db-wal`, `app.db-shm`) trong thư mục app | Đổi được bằng biến `DATA_DIR` trong `.env.local` |
| Ảnh xem trước | `.data\thumbs\` | Tạo khi quét thư viện ảnh |
| Cấu hình sao lưu | `.data\backup-config.json` | Thư mục sao lưu, số bản giữ lại, kết quả lần gần nhất |
| Bản sao lưu | `.data\backups\` (đổi được trong Cài đặt › Sao lưu) | Mỗi bản là một thư mục `sao-luu-…` |
| Khóa và cấu hình bí mật | `.env.local` | **Không nằm trong bản sao lưu** |
| Ảnh gốc | Thư mục Google Drive đã đồng bộ (Cài đặt › Ảnh) | App chỉ đọc, không sao lưu |

Cài đặt › Sao lưu hiện đường dẫn thật trên máy của bạn.

## Khóa mã hóa (APP_ENCRYPTION_KEY): lưu riêng

- Token của từng workspace (Sanity, Facebook) được mã hóa trong database bằng khóa `APP_ENCRYPTION_KEY` trong `.env.local`.
- **Bản sao lưu không chứa khóa này**, app cũng không bao giờ ghi khóa vào log. Vì vậy:
  - Chép khóa vào một nơi an toàn, tách khỏi bản sao lưu (trình quản lý mật khẩu, hoặc giấy cất kỹ). Mở `.env.local` bằng Notepad để chép dòng `APP_ENCRYPTION_KEY=…`.
  - Khôi phục trên cùng máy, hoặc máy mới có cùng khóa: mọi token dùng lại được.
  - Mất khóa: dữ liệu vẫn khôi phục được, nhưng phải nhập lại các token ở Cài đặt › Kết nối.
- Không gửi khóa qua chat, email hay ảnh chụp màn hình.

## Sao lưu

- **Tự động:** khi app đang chạy, worker sao lưu mỗi ngày một lần (kiểm tra mỗi giờ).
- **Thủ công:** Cài đặt › Sao lưu › **Sao lưu ngay**.
- Cách sao lưu: dùng `VACUUM INTO` của SQLite, an toàn khi app đang chạy, không chép file đang mở. Mỗi bản gồm:
  - `app.db`;
  - `thumbs\`;
  - `manifest.json`: thời điểm, số migration, số dòng mỗi bảng, mã SHA-256.
- Giữ 14 bản gần nhất (chỉnh được). Tổng quan cảnh báo khi đã quá 3 ngày chưa có bản mới, hoặc khi lần sao lưu gần nhất bị lỗi.
- **Nên đổi thư mục sao lưu sang một thư mục Google Drive đã đồng bộ**, để còn bản khi máy hỏng.

## Khôi phục

**Cách thường dùng:** Cài đặt › Sao lưu › chọn bản › **Khôi phục**.
1. App kiểm tra bản sao lưu:
   - đúng mã SHA-256;
   - SQLite `integrity_check` không lỗi;
   - không mới hơn phiên bản app.
2. Hộp xác nhận ghi rõ toàn bộ dữ liệu hiện tại sẽ bị thay.
3. App tự lưu một bản "Trước khi khôi phục" của dữ liệu hiện tại.
4. Worker tạm dừng và nhả database. App thay dữ liệu, rồi worker chạy lại.
5. Tải lại trang.

**Khi app không mở được** (ví dụ database hỏng):
1. Đóng cửa sổ app, đợi 30 giây.
2. Bấm đúp **`restore.cmd`** trong thư mục app.
3. Chọn số thứ tự bản cần khôi phục, gõ `dong y` để xác nhận.
4. Mở lại app bằng `start-app.cmd`.

`restore.cmd` từ chối chạy khi app hoặc worker còn chạy. Nếu database cũ không mở được, nó chép nguyên file cũ sang thư mục `ban-loi-truoc-khoi-phuc-…` trong `.data` trước khi thay.
