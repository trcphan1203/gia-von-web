// Bản chạy trên Claude: thay public/api.js, dữ liệu nằm trong database của trang.
// base/data là dữ liệu gốc, lots/* và products/* là phần thêm sửa đè lên, config/main là cài đặt.
import { validateLot } from "./calc.js";
export const isDemo = false, onClaude = true;

const store = {}; // bản mới nhất của từng phần
let db, role, onChange = () => {}, timer;
const fail = (m) => { throw new Error(m); };
const plain = (x) => JSON.parse(JSON.stringify(x));
const text = (x, n = 300) => String(x ?? "").trim().slice(0, n);
const MSG = { quota_exceeded: "Kho dữ liệu đã đầy, chưa lưu.", resource_exhausted: "Thao tác quá nhanh, đợi vài giây rồi thử lại.", revoked: "Trang mất quyền truy cập dữ liệu. Tải lại trang." };
const write = (p) => p.catch((e) => fail(MSG[e.code] || (e.code === "invalid_argument" ? "Chưa lưu: tài khoản này chỉ được xem." : "Chưa lưu được, thử lại sau ít giây.")));

const start = (async () => {
  db = await claude.use("db");
  if (!db) fail("Trang chưa mở được dữ liệu. Đăng nhập Claude rồi tải lại trang.");
  const user = await claude.use("user");
  const canEdit = await user?.canEdit(), canWrite = await user?.can("data.write");
  role = canEdit ? "admin" : canWrite === false ? "viewer" : "editor";
  const sources = { base: db.doc("base/data"), config: db.doc("config/main"), lots: db.collection("lots"), products: db.collection("products") };
  await new Promise((ok, no) => {
    const late = setTimeout(() => no(new Error("Dữ liệu tải quá lâu. Kiểm tra mạng rồi thử lại.")), 15000);
    const seen = new Set();
    for (const [k, ref] of Object.entries(sources))
      ref.onSnapshot((s) => {
        store[k] = s.docs ? new Map(s.docs.map((d) => [d.id, d.data()])) : s.exists ? s.data() : null;
        if (!s.metadata.fromCache) seen.add(k);
        if (seen.size < 4) return;
        clearTimeout(late); ok();
        clearTimeout(timer); timer = setTimeout(() => onChange(), 200);
      }, (e) => { clearTimeout(late); no(new Error(MSG[e.code] || "Không đọc được dữ liệu. Tải lại trang.")); });
  });
})();
start.catch(() => {});

function read() {
  const all = new Map((store.base?.products || []).map((p) => [p.id, p]));
  for (const [id, p] of store.products) all.set(id, { ...all.get(id), ...p, id });
  const target = (id) => { for (let i = 0; i < 20 && all.get(id)?.merged_into; i++) id = all.get(id).merged_into; return id; };
  const products = new Map([...all.values()].filter((p) => !p.merged_into).map((p) => [p.id, plain(p)]));
  for (const p of all.values()) {
    const t = p.merged_into && products.get(target(p.id));
    if (t) { t.aliases = [t.aliases, p.name, p.code, p.aliases].filter(Boolean).join(", "); t.code ||= p.code; }
  }
  const lots = new Map((store.base?.lots || []).map((l) => [l.id, l]));
  for (const [id, l] of store.lots) l.deleted ? lots.delete(id) : lots.set(id, { ...l, id });
  return plain({
    version: 1, products: [...products.values()], settings: { includeVat: true, headline: "latest", ...store.config },
    lots: [...lots.values()].map((l) => ({ ...l, items: l.items.map((i) => ({ ...i, product_id: target(i.product_id) })) })),
    me: { name: "Quyền của bạn", role },
  });
}

export async function api(method, path, body) {
  await start;
  const [kind, id, sub] = path.split("/"), cur = read();
  if (kind === "data") return cur;
  if (role === "viewer") fail("Tài khoản này chỉ được xem.");
  if (kind === "lots") {
    const old = cur.lots.find((l) => l.id === id);
    if (id && !old) fail("Lô này không còn tồn tại.");
    if (method === "DELETE") return write(db.doc("lots/" + id).set({ deleted: true, updated_at: Date.now() }));
    const errs = validateLot(body);
    if (errs.length) fail(errs.join(". "));
    if (old && (old.updated_at ?? null) !== (body.updated_at ?? null)) fail("Người khác vừa sửa lô này. Bấm Huỷ sửa rồi mở lại để xem bản mới.");
    const key = id || crypto.randomUUID();
    const lot = {
      source: body.source === "TQ" ? "TQ" : "NK", seq: old?.seq ?? Math.max(0, ...cur.lots.map((l) => l.seq)) + 1, date: body.date, tax: body.tax, vat: body.vat ?? null,
      logistic: body.logistic, alloc: body.alloc, note: text(body.note, 500), updated_at: Date.now(),
      items: body.items.map((i) => ({ product_id: i.product_id, qty: i.qty, price: i.price, currency: i.currency, fx: i.fx, orig_name: text(i.orig_name), orig_cost: i.orig_cost ?? null, use_sheet: i.use_sheet ? 1 : 0 })),
    };
    await write(db.doc("lots/" + key).set(lot));
    return { id: key };
  }
  if (kind === "products") {
    const old = cur.products.find((p) => p.id === id);
    if (sub === "merge") {
      if (!old || id === body.into || !cur.products.some((p) => p.id === body.into)) fail("Không tìm thấy sản phẩm để gộp.");
      const { id: _, ...rest } = old;
      return write(db.doc("products/" + id).set({ ...rest, merged_into: body.into }));
    }
    const p = { name: text(body.name, 200), code: text(body.code, 60), aliases: text(body.aliases, 1000), note: text(body.note, 500) };
    if (!p.name) fail("Chưa nhập tên sản phẩm.");
    const same = (a, b) => a && a.toLowerCase() === b.toLowerCase();
    const dup = cur.products.find((x) => x.id !== id && (same(x.name, p.name) || same(x.code, p.code)));
    if (dup) fail(`Trùng tên hoặc mã với “${dup.name}”.`);
    const key = id || crypto.randomUUID();
    await write(db.doc("products/" + key).set(p));
    return { id: key, ...p };
  }
  if (role !== "admin") fail("Chỉ người quản trị mới đổi được mục này.");
  if (kind === "settings") return write(db.doc("config/main").set({ includeVat: body.includeVat !== false, headline: body.headline === "avg" ? "avg" : "latest" }));
  if (kind === "import") {
    if (cur.products.length || cur.lots.length) fail("Trang đã có dữ liệu nên không nạp đè.");
    if (body?.version !== 1 || !Array.isArray(body.products) || !Array.isArray(body.lots) || body.lots.some((l) => validateLot(l).length)) fail("Không đúng file dữ liệu của trang này.");
    await write(db.doc("base/data").set({ products: body.products, lots: body.lots }));
    return { products: body.products.length, lots: body.lots.length };
  }
  fail("Không có chức năng này.");
}
export const watch = (fn) => { onChange = fn; };
export function keep(save, begin) {
  const hot = window.claude?.hot;
  hot?.snapshot?.(save);
  hot?.ready ? hot.ready(begin) : begin(hot?.data);
}
export async function saveFile(filename, data) {
  const d = await claude.use("downloads");
  if (!d) fail("Không tải được file ở chế độ xem này. Mở trang trong trình duyệt rồi thử lại.");
  await d.save({ filename, data }).catch(() => fail("Chưa tải file. Bấm lại và chọn đồng ý."));
}
