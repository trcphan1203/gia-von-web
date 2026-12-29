// Toàn bộ công thức giá vốn nằm ở file này. Web, máy chủ và bản kiểm thử dùng chung.

export const amount = (it) => it.qty * it.price * it.fx; // tiền hàng, VNĐ

export function lotFee(lot, settings = {}) {
  const vat = settings.includeVat === false ? lot.vat || 0 : 0;
  return (lot.tax || 0) + (lot.logistic || 0) - vat;
}

// Giá vốn/sp = (tiền hàng + thuế phí của lô × tỷ trọng của dòng) ÷ số lượng
export function calcLot(lot, settings) {
  const goods = lot.items.reduce((s, it) => s + amount(it), 0);
  const qty = lot.items.reduce((s, it) => s + it.qty, 0);
  const fee = lotFee(lot, settings);
  const share = (it) =>
    lot.alloc === "qty" ? it.qty / qty : lot.alloc === "equal" ? 1 / lot.items.length : amount(it) / goods;
  const items = lot.items.map((it) => {
    const base = amount(it);
    const f = fee ? fee * share(it) : 0;
    const calc = (base + f) / it.qty;
    // Dòng cũ mà sheet dùng công thức riêng: giữ đúng số của sheet, calc chỉ để cảnh báo
    const unit = it.use_sheet && it.orig_cost != null ? it.orig_cost : calc;
    return { ...it, base, fee: f, calc, unit, total: unit * it.qty, before: base / it.qty, pct: f / (base + f) };
  });
  return { goods, fee, total: goods + fee, pct: goods + fee ? fee / (goods + fee) : 0, items };
}

const newer = (a, b) =>
  a.lot.date === b.lot.date ? b.lot.seq - a.lot.seq : (b.lot.date || "").localeCompare(a.lot.date || "");

// Gom mọi lần nhập theo sản phẩm, mới nhất đứng trước, lô thiếu ngày xếp cuối
export function buildStats(data) {
  const map = new Map(data.products.map((p) => [p.id, []]));
  for (const lot of data.lots) {
    const c = calcLot(lot, data.settings);
    for (const it of c.items) map.get(it.product_id)?.push({ ...it, lot });
  }
  const out = new Map();
  for (const [id, rows] of map) {
    rows.sort(newer);
    const q = rows.reduce((s, r) => s + r.qty, 0);
    const avg = q ? rows.reduce((s, r) => s + r.total, 0) / q : null;
    out.set(id, { rows, latest: rows[0] || null, avg, undated: rows.filter((r) => !r.lot.date).length });
  }
  return out;
}

export const norm = (s) =>
  String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d")
    .replace(/[^a-z0-9.]+/g, " ").replace(/\s+/g, " ").trim();

const FILLER = /\b(gia von|gia nhap|bao nhieu|the nao|san pham|cho hoi|cho minh|la|cua|hoi)\b/g;

export function search(index, query) {
  const q = norm(query).replace(FILLER, " ").trim();
  if (!q) return index.map((x) => x.id);
  const toks = q.split(/\s+/);
  const scored = [];
  for (const x of index) {
    let score = 0, hit = 0;
    for (const t of toks) {
      const s = Math.max(tokenScore(x.name, t) * 3, tokenScore(x.extra, t));
      if (s) hit++;
      score += s;
    }
    if (x.compact.includes(q.replace(/ /g, ""))) { score += 4; hit = toks.length; }
    if (hit) scored.push({ id: x.id, hit, score: score - x.name.length / 100 });
  }
  const best = Math.max(0, ...scored.map((s) => s.hit));
  // Đủ mọi từ mới là khớp; thiếu tối đa 1 từ khi không có kết quả nào đủ
  const need = best === toks.length ? toks.length : Math.max(1, toks.length - 1);
  return scored.filter((s) => s.hit >= need).sort((a, b) => b.score - a.score).map((s) => s.id);
}
function tokenScore(text, t) {
  const p = " " + text + " ";
  if (p.includes(" " + t + " ")) return 2;
  return t.length > 1 && p.includes(" " + t) ? 1 : 0;
}
export function buildIndex(data, stats) {
  return data.products.map((p) => {
    const extra = norm([p.code, p.aliases, ...new Set((stats.get(p.id)?.rows || []).map((r) => r.orig_name))].join(" "));
    const name = norm(p.name);
    return { id: p.id, name, extra, compact: (name + "|" + norm(p.code) + "|" + norm(p.aliases)).replace(/ /g, "") };
  });
}

// Đọc số kiểu Việt Nam và cho phép cộng trừ nhân chia: "1.500.000+250.000", "20,6", "100+5.49"
export function parseNum(input) {
  const s = String(input ?? "").replace(/[\s₫đ¥$]/gi, "").replace(/^=/, "");
  if (!s) return null;
  if (!/^-?[\d.,]+([+\-*/][\d.,]+)*$/.test(s)) return NaN;
  const toks = s.match(/[+\-*/]|[\d.,]+/g);
  let sum = 0, sign = 1, cur = null, op = null;
  for (const t of toks) {
    if (/^[+\-]$/.test(t)) { if (cur !== null) sum += sign * cur; sign = t === "-" ? -1 : 1; cur = null; }
    else if (t === "*" || t === "/") op = t;
    else {
      const n = one(t);
      cur = cur === null ? n : op === "/" ? cur / n : cur * n;
      op = null;
    }
  }
  const r = sum + sign * cur;
  return Number.isFinite(r) ? r : NaN;
}
function one(t) {
  const dots = t.split(".").length - 1, commas = t.split(",").length - 1;
  if (dots && commas) {
    const dec = t.lastIndexOf(",") > t.lastIndexOf(".") ? "," : ".";
    return Number(t.split(dec === "," ? "." : ",").join("").replace(dec, "."));
  }
  const sep = dots ? "." : commas ? "," : null;
  if (!sep) return Number(t);
  const parts = t.split(sep);
  const thousands = parts[0] !== "0" && parts.slice(1).every((x) => x.length === 3);
  if (thousands) return Number(parts.join(""));
  return parts.length === 2 ? Number(parts.join(".")) : NaN;
}

// Kiểm tra lô trước khi lưu. Trả về danh sách lỗi (chặn lưu).
export function validateLot(lot) {
  const e = [];
  const num = (x) => typeof x === "number" && Number.isFinite(x);
  if (!lot || !Array.isArray(lot.items) || !lot.items.length) return ["Lô cần ít nhất một sản phẩm"];
  if (lot.items.length > 200) e.push("Lô có quá nhiều dòng (tối đa 200)");
  if (lot.date && !/^\d{4}-\d\d-\d\d$/.test(lot.date)) e.push("Ngày nhập không hợp lệ");
  if (!num(lot.tax) || lot.tax < 0) e.push("Tiền thuế không hợp lệ");
  if (!num(lot.logistic) || lot.logistic < 0) e.push("Phí logistics không hợp lệ");
  if (lot.vat != null && (!num(lot.vat) || lot.vat < 0 || lot.vat > lot.tax)) e.push("VAT phải nằm trong tổng thuế");
  if (!["value", "qty", "equal"].includes(lot.alloc)) e.push("Cách chia phí không hợp lệ");
  lot.items.forEach((it, i) => {
    const d = `Dòng ${i + 1}: `;
    if (!it.product_id) e.push(d + "chưa chọn sản phẩm");
    if (!num(it.qty) || it.qty <= 0) e.push(d + "số lượng phải lớn hơn 0");
    if (!num(it.price) || it.price <= 0) e.push(d + "đơn giá phải lớn hơn 0");
    if (!["VND", "CNY", "USD"].includes(it.currency) || !num(it.fx) || it.fx <= 0) e.push(d + "thiếu tỷ giá");
    if (it.currency === "VND" && it.fx !== 1) e.push(d + "tỷ giá VNĐ phải là 1");
  });
  return e;
}
