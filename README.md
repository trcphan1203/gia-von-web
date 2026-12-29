# Web giá vốn hàng nhập

Tra giá vốn theo tên hàng và nhập lô mới, giá vốn tự tính. Chạy trên Cloudflare Workers + D1.

## Công thức (giữ như Google Sheet)

`Giá vốn/sp = (Tiền hàng + (Thuế + Logistics của lô) × Tiền hàng ÷ Tổng tiền hàng của lô) ÷ Số lượng`

Lô nào trong sheet chia đều theo số mã thì vẫn chia đều. 5 dòng sheet dùng công thức lẻ được giữ nguyên số và gắn cảnh báo.
Toàn bộ công thức nằm ở `public/calc.js`.

## Đưa lên mạng

1. Đưa thư mục này lên một repository GitHub (nên để **riêng tư**). Thư mục `du-lieu/` chứa giá nhập nên đã được chặn, không lên GitHub.
2. Cloudflare > Workers & Pages > Create > nối repository đó. Build command để trống, deploy command: `npx wrangler deploy`. Database tự tạo ở lần deploy đầu.
3. Worker `gia-von-web` > Settings > Variables and Secrets > thêm Secret `ADMIN_CODE`, từ 12 ký tự trở lên, khó đoán.
4. Mở web, đăng nhập bằng mã đó, nạp `du-lieu/du-lieu-ban-dau.json`.
5. Cài đặt > Người dùng: tạo mã riêng cho từng người.

## Chạy thử trên máy

Tạo `.dev.vars` có dòng `ADMIN_CODE=...`, rồi `npm install`, `npm run dev`. Kiểm thử công thức: `npm test`.

## Bản chạy trên Claude

Dùng chung `public/`, chỉ thay `public/api.js` bằng `claude/api.js`. Dữ liệu nằm trong database của trang: `base/data` là dữ liệu gốc, `lots/*` và `products/*` là phần thêm sửa đè lên, `config/main` là cài đặt.
