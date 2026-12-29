import { validateLot } from "../public/calc.js";

const DAY = 86400;
const SESSION_DAYS = 30;
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY, code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, aliases TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS lots(id TEXT PRIMARY KEY, source TEXT NOT NULL DEFAULT 'NK', seq INTEGER NOT NULL, date TEXT NOT NULL DEFAULT '', tax REAL NOT NULL, vat REAL, logistic REAL NOT NULL, alloc TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', deleted_at INTEGER, updated_by TEXT, updated_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, lot_id TEXT NOT NULL REFERENCES lots(id), pos INTEGER NOT NULL, product_id TEXT NOT NULL REFERENCES products(id), qty REAL NOT NULL, price REAL NOT NULL, currency TEXT NOT NULL, fx REAL NOT NULL, orig_name TEXT NOT NULL DEFAULT '', orig_cost REAL, use_sheet INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS items_lot ON items(lot_id)`,
  `CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, code_hash TEXT NOT NULL UNIQUE)`,
  `CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, code_hash TEXT NOT NULL, expires INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS login_fail(ip TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS audit(at INTEGER NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL)`,
];
let ready;

class Fail extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}
const now = () => Math.floor(Date.now() / 1000);
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const hash = async (s) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const text = (x, max = 300) => String(x ?? "").trim().slice(0, max);
// Mã đăng nhập ngẫu nhiên 60 bit, bỏ các ký tự dễ nhầm
const newCode = () => {
  const abc = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const s = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => abc[b % 32]).join("");
  return s.match(/.{4}/g).join("-");
};
const tidyCode = (s) => String(s || "").trim();
const codeHash = (s) => hash(tidyCode(s).toUpperCase().replace(/[\s-]/g, ""));

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      ready ??= env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s))).catch((e) => { ready = null; throw e; });
      await ready;
      return await route(req, env, url);
    } catch (e) {
      if (e instanceof Fail) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Máy chủ gặp lỗi, chưa lưu gì. Thử lại sau ít phút." }, 500);
    }
  },
};

async function route(req, env, url) {
  const db = env.DB, m = req.method, path = url.pathname.slice(5);
  if (m !== "GET" && req.headers.get("origin") !== url.origin) throw new Fail(403, "Yêu cầu không hợp lệ");
  const body = m === "GET" || m === "DELETE" ? null : await req.json().catch(() => { throw new Fail(400, "Dữ liệu gửi lên không hợp lệ"); });
  if (path === "login" && m === "POST") return login(req, env, url, body);

  const token = /(?:^|;\s*)gv=([\w-]+)/.exec(req.headers.get("cookie") || "")?.[1];
  const user = token && (await whoami(env, token));
  if (!user) throw new Fail(401, "Cần đăng nhập");
  const need = (role) => {
    if (user.role !== "admin" && user.role !== role) throw new Fail(403, "Tài khoản này không có quyền thực hiện");
  };
  const log = (action, detail) =>
    db.prepare("INSERT INTO audit VALUES(?,?,?,?)").bind(now(), user.name, action, JSON.stringify(detail));
  const seg = path.split("/");

  if (path === "logout" && m === "POST") {
    await db.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await hash(token)).run();
    return json({ ok: true }, 200, { "set-cookie": cookie(url, "", 0) });
  }
  if (path === "data" && m === "GET") return json({ ...(await readAll(db)), me: { name: user.name, role: user.role } });

  if (seg[0] === "lots") {
    need("editor");
    if (m === "POST" && !seg[1]) return json(await saveLot(db, null, body, user, log));
    if (m === "PUT" && seg[1]) return json(await saveLot(db, seg[1], body, user, log));
    if (m === "DELETE" && seg[1]) {
      const [r] = await db.batch([
        db.prepare("UPDATE lots SET deleted_at=?, updated_by=?, updated_at=? WHERE id=? AND deleted_at IS NULL").bind(now(), user.name, now(), seg[1]),
        log("xoá lô", { id: seg[1] }),
      ]);
      if (!r.meta.changes) throw new Fail(404, "Lô này không còn tồn tại");
      return json({ ok: true });
    }
  }

  if (seg[0] === "products") {
    need("editor");
    if (seg[2] === "merge" && m === "POST") {
      const from = seg[1], into = text(body.into);
      if (from === into) throw new Fail(400, "Chọn một sản phẩm khác để gộp vào");
      const { results } = await db.prepare("SELECT * FROM products WHERE id IN (?,?)").bind(from, into).all();
      const a = results.find((p) => p.id === from), b = results.find((p) => p.id === into);
      if (!a || !b) throw new Fail(404, "Không tìm thấy sản phẩm");
      const aliases = [b.aliases, a.name, a.code, a.aliases].filter(Boolean).join(", ").slice(0, 1000);
      await db.batch([
        db.prepare("UPDATE items SET product_id=? WHERE product_id=?").bind(into, from),
        db.prepare("UPDATE products SET aliases=?, code=? WHERE id=?").bind(aliases, b.code || a.code, into),
        db.prepare("DELETE FROM products WHERE id=?").bind(from),
        log("gộp sản phẩm", { from: a, into: b }),
      ]);
      return json({ ok: true });
    }
    if ((m === "POST" && !seg[1]) || (m === "PUT" && seg[1])) {
      const p = { id: seg[1] || crypto.randomUUID(), code: text(body.code, 60), name: text(body.name, 200), aliases: text(body.aliases, 1000), note: text(body.note, 500) };
      if (!p.name) throw new Fail(400, "Chưa nhập tên sản phẩm");
      const dup = await db.prepare("SELECT name FROM products WHERE id<>? AND (lower(name)=lower(?) OR (code<>'' AND lower(code)=lower(?)))").bind(p.id, p.name, p.code).first();
      if (dup) throw new Fail(409, `Trùng tên hoặc mã với “${dup.name}”`);
      const st = seg[1]
        ? db.prepare("UPDATE products SET code=?, name=?, aliases=?, note=? WHERE id=?").bind(p.code, p.name, p.aliases, p.note, p.id)
        : db.prepare("INSERT INTO products(code,name,aliases,note,id) VALUES(?,?,?,?,?)").bind(p.code, p.name, p.aliases, p.note, p.id);
      const [r] = await db.batch([st, log(seg[1] ? "sửa sản phẩm" : "thêm sản phẩm", p)]);
      if (!r.meta.changes) throw new Fail(404, "Không tìm thấy sản phẩm");
      return json(p);
    }
  }

  if (path === "settings" && m === "PUT") {
    need("admin");
    const s = { includeVat: body.includeVat !== false, headline: body.headline === "avg" ? "avg" : "latest" };
    await db.batch([putSettings(db, s), log("đổi cài đặt", s)]);
    return json(s);
  }

  if (path === "import" && m === "POST") {
    need("admin");
    return json(await importAll(db, body, log));
  }

  if (seg[0] === "users") {
    need("admin");
    if (m === "GET") return json((await db.prepare("SELECT id,name,role FROM users ORDER BY name").all()).results);
    if (m === "POST") {
      const name = text(body.name, 60), role = ["admin", "editor", "viewer"].includes(body.role) ? body.role : null;
      if (!name || !role) throw new Fail(400, "Nhập tên và chọn quyền");
      const code = newCode();
      await db.batch([
        db.prepare("INSERT INTO users VALUES(?,?,?,?)").bind(crypto.randomUUID(), name, role, await codeHash(code)),
        log("thêm người dùng", { name, role }),
      ]);
      return json({ name, code });
    }
    if (m === "DELETE" && seg[1]) {
      await db.batch([
        db.prepare("DELETE FROM sessions WHERE user_id=?").bind(seg[1]),
        db.prepare("DELETE FROM users WHERE id=?").bind(seg[1]),
        log("xoá người dùng", { id: seg[1] }),
      ]);
      return json({ ok: true });
    }
  }
  throw new Fail(404, "Không có chức năng này");
}

/* ---------- Đăng nhập ---------- */
const cookie = (url, v, age) =>
  `gv=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${url.protocol === "https:" ? "; Secure" : ""}`;

async function login(req, env, url, body) {
  const db = env.DB, ip = req.headers.get("cf-connecting-ip") || "local", t = now();
  await db.prepare("DELETE FROM login_fail WHERE at<?").bind(t - 900).run();
  const { n } = await db.prepare("SELECT count(*) n FROM login_fail WHERE ip=?").bind(ip).first();
  if (n >= 10) throw new Fail(429, "Nhập sai quá nhiều lần. Đợi 15 phút rồi thử lại.");
  const adminCode = tidyCode(env.ADMIN_CODE);
  if (adminCode.length < 12) throw new Fail(503, "Chưa đặt ADMIN_CODE (ít nhất 12 ký tự) trên Cloudflare.");
  const h = await codeHash(body.code);
  const user = h === (await codeHash(adminCode)) ? { id: "admin" } : await db.prepare("SELECT id FROM users WHERE code_hash=?").bind(h).first();
  if (!user) {
    await db.prepare("INSERT INTO login_fail VALUES(?,?)").bind(ip, t).run();
    throw new Fail(401, "Mã đăng nhập không đúng");
  }
  const token = crypto.randomUUID() + crypto.randomUUID();
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires<?").bind(t),
    db.prepare("INSERT INTO sessions VALUES(?,?,?,?)").bind(await hash(token), user.id, h, t + SESSION_DAYS * DAY),
  ]);
  return json({ ok: true }, 200, { "set-cookie": cookie(url, token, SESSION_DAYS * DAY) });
}

async function whoami(env, token) {
  const s = await env.DB.prepare("SELECT s.user_id, s.code_hash, u.name, u.role FROM sessions s LEFT JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>?")
    .bind(await hash(token), now()).first();
  if (!s) return null;
  // Đổi ADMIN_CODE thì mọi phiên quản trị cũ hết hiệu lực
  if (s.user_id === "admin") return s.code_hash === (await codeHash(env.ADMIN_CODE)) ? { name: "Quản trị", role: "admin" } : null;
  return s.role ? { name: s.name, role: s.role } : null;
}

/* ---------- Dữ liệu ---------- */
async function readAll(db) {
  const [p, l, i, s] = await db.batch([
    db.prepare("SELECT * FROM products ORDER BY name"),
    db.prepare("SELECT id,source,seq,date,tax,vat,logistic,alloc,note,updated_by,updated_at FROM lots WHERE deleted_at IS NULL"),
    db.prepare("SELECT i.* FROM items i JOIN lots l ON l.id=i.lot_id WHERE l.deleted_at IS NULL ORDER BY i.pos"),
    db.prepare("SELECT * FROM settings"),
  ]);
  const lots = new Map(l.results.map((x) => [x.id, { ...x, items: [] }]));
  for (const { lot_id, pos, ...it } of i.results) lots.get(lot_id)?.items.push(it);
  const settings = { includeVat: true, headline: "latest" };
  for (const r of s.results) settings[r.key] = JSON.parse(r.value);
  return { version: 1, products: p.results, lots: [...lots.values()], settings };
}

const putSettings = (db, s) =>
  db.prepare("INSERT OR REPLACE INTO settings SELECT key, CASE type WHEN 'text' THEN json_quote(value) WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' ELSE value END FROM json_each(?)").bind(JSON.stringify(s));

// Ghi cả danh sách bằng một câu lệnh để không vượt giới hạn số truy vấn của D1
const putItems = (db, rows) =>
  db.prepare(`INSERT INTO items(id,lot_id,pos,product_id,qty,price,currency,fx,orig_name,orig_cost,use_sheet)
    SELECT value->>'id',value->>'lot_id',value->>'pos',value->>'product_id',value->>'qty',value->>'price',value->>'currency',value->>'fx',value->>'orig_name',value->>'orig_cost',value->>'use_sheet' FROM json_each(?)`)
    .bind(JSON.stringify(rows));

const cleanLot = (b) => ({
  source: b?.source === "TQ" ? "TQ" : "NK", date: text(b?.date, 10), tax: b?.tax, vat: b?.vat ?? null, logistic: b?.logistic, alloc: b?.alloc, note: text(b?.note, 500),
  items: (Array.isArray(b?.items) ? b.items : []).map((it) => ({
    product_id: text(it?.product_id), qty: it?.qty, price: it?.price, currency: it?.currency, fx: it?.fx,
    orig_name: text(it?.orig_name), orig_cost: typeof it?.orig_cost === "number" ? it.orig_cost : null, use_sheet: it?.use_sheet ? 1 : 0,
  })),
});
const check = (lot) => {
  const errs = validateLot(lot);
  if (errs.length) throw new Fail(400, errs.join(". "));
};

async function saveLot(db, id, body, user, log) {
  const lot = cleanLot(body);
  check(lot);
  if (!lot.date && !id) throw new Fail(400, "Chưa chọn ngày nhập");
  const ids = [...new Set(lot.items.map((x) => x.product_id))];
  const { n } = await db.prepare("SELECT count(*) n FROM products WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)).first();
  if (n !== ids.length) throw new Fail(409, "Có sản phẩm đã bị gộp hoặc xoá. Tải lại trang rồi chọn lại.");
  const isNew = !id, t = now();
  if (isNew) id = crypto.randomUUID();
  else {
    const old = await db.prepare("SELECT updated_at FROM lots WHERE id=? AND deleted_at IS NULL").bind(id).first();
    if (!old) throw new Fail(404, "Lô này không còn tồn tại");
    if ((old.updated_at ?? null) !== (body.updated_at ?? null)) throw new Fail(409, "Người khác vừa sửa lô này. Tải lại trang để xem bản mới.");
  }
  const head = isNew
    ? db.prepare("INSERT INTO lots(source,date,tax,vat,logistic,alloc,note,updated_by,updated_at,id,seq) SELECT ?,?,?,?,?,?,?,?,?,?,coalesce(max(seq),0)+1 FROM lots")
    : db.prepare("UPDATE lots SET source=?,date=?,tax=?,vat=?,logistic=?,alloc=?,note=?,updated_by=?,updated_at=? WHERE id=?");
  await db.batch([
    head.bind(lot.source, lot.date, lot.tax, lot.vat, lot.logistic, lot.alloc, lot.note, user.name, t, id),
    db.prepare("DELETE FROM items WHERE lot_id=?").bind(id),
    putItems(db, lot.items.map((x, pos) => ({ ...x, id: crypto.randomUUID(), lot_id: id, pos }))),
    log(isNew ? "thêm lô" : "sửa lô", { id, ...lot }),
  ]);
  return { id };
}

async function importAll(db, d, log) {
  const { n } = await db.prepare("SELECT (SELECT count(*) FROM products)+(SELECT count(*) FROM lots) n").first();
  if (n) throw new Fail(409, "Web đã có dữ liệu nên không nạp đè.");
  if (d?.version !== 1 || !Array.isArray(d.products) || !Array.isArray(d.lots)) throw new Fail(400, "Không đúng file dữ liệu của web này");
  const products = d.products.map((p) => ({ id: text(p.id), code: text(p.code, 60), name: text(p.name, 200), aliases: text(p.aliases, 1000), note: text(p.note, 500) }));
  const known = new Set(products.map((p) => p.id));
  const items = [];
  const lots = d.lots.map((x, i) => {
    const lot = { ...cleanLot(x), id: text(x.id), seq: Number(x.seq) || i + 1 };
    check(lot);
    lot.items.forEach((it, pos) => {
      if (!known.has(it.product_id)) throw new Fail(400, `Lô ${lot.id} trỏ tới sản phẩm không có`);
      items.push({ ...it, id: crypto.randomUUID(), lot_id: lot.id, pos });
    });
    delete lot.items;
    return lot;
  });
  await db.batch([
    db.prepare("INSERT INTO products(id,code,name,aliases,note) SELECT value->>'id',value->>'code',value->>'name',value->>'aliases',value->>'note' FROM json_each(?)").bind(JSON.stringify(products)),
    db.prepare("INSERT INTO lots(id,source,seq,date,tax,vat,logistic,alloc,note) SELECT value->>'id',value->>'source',value->>'seq',value->>'date',value->>'tax',value->>'vat',value->>'logistic',value->>'alloc',value->>'note' FROM json_each(?)").bind(JSON.stringify(lots)),
    putItems(db, items),
    putSettings(db, { includeVat: d.settings?.includeVat !== false, headline: d.settings?.headline === "avg" ? "avg" : "latest" }),
    log("nạp dữ liệu ban đầu", { products: products.length, lots: lots.length, items: items.length }),
  ]);
  return { products: products.length, lots: lots.length, items: items.length };
}
