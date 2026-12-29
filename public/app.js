import { calcLot, buildStats, buildIndex, search, parseNum, validateLot, amount } from "./calc.js";
import { api, isDemo, onClaude, saveFile, watch, keep } from "./api.js";

const $ = (s, el = document) => el.querySelector(s);
const root = $("#app");
let data, stats, bySrc, index, tab = "tra", q = "", src = "", open = null, draft = null, lotFilter = "", lotOnly = "", prodFilter = "", prodOnly = false;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const vnd = (n) => (n == null || !Number.isFinite(n) ? "–" : Math.round(n).toLocaleString("vi-VN") + "đ");
const nf = (n) => (n == null ? "" : n.toLocaleString("vi-VN", { maximumFractionDigits: 4 }));
const pct = (n) => (n * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 }) + "%";
const day = (d) => (d ? d.split("-").reverse().join("/") : "chưa rõ ngày");
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const ALLOC = { value: "Theo giá trị hàng", qty: "Theo số lượng", equal: "Chia đều theo mã" };
const SRC = { NK: "Hàng NK", TQ: "Hàng TQ" };
const CUR = { VND: "VNĐ", CNY: "Tệ", USD: "USD" };
const canEdit = () => data.me.role !== "viewer";
const isAdmin = () => data.me.role === "admin";
const prod = (id) => data.products.find((p) => p.id === id);

// Hộp hỏi lại nằm trong trang, vì một số khung nhúng chặn confirm() của trình duyệt
const ask = (msg, yes = "Đồng ý") => new Promise((done) => {
  const d = document.createElement("dialog");
  d.innerHTML = `<form method="dialog"><p>${esc(msg)}</p><div class="row" style="justify-content:flex-end"><button class="btn" value="">Huỷ</button><button class="btn main" value="1">${yes}</button></div></form>`;
  d.onclose = () => { done(d.returnValue === "1"); d.remove(); };
  document.body.append(d); d.showModal();
});

let tt;
function toast(msg) { $("#toast").textContent = msg; clearTimeout(tt); tt = setTimeout(() => ($("#toast").textContent = ""), 5000); }

async function load() {
  try { data = await api("GET", "data"); }
  catch (e) { return e.status === 401 ? loginView() : fatal(e); }
  prepare();
  render();
}
function prepare() {
  data.products.sort((a, b) => a.name.localeCompare(b.name, "vi"));
  stats = buildStats(data); index = buildIndex(data, stats);
  bySrc = { "": stats };
  for (const k in SRC) bySrc[k] = buildStats({ ...data, lots: data.lots.filter((l) => l.source === k) });
}
const fatal = (e) => {
  root.innerHTML = `<div class="login card"><h1>Chưa tải được dữ liệu</h1><p>${esc(e.message)}</p><button class="btn main" id="again">Thử lại</button></div>`;
  $("#again").onclick = load;
};
// Chạy một thao tác ghi, khoá nút trong lúc chờ, báo lỗi rõ ràng
async function act(btn, fn, ok) {
  if (btn) btn.disabled = true;
  try { const r = await fn(); if (ok) toast(ok); return r ?? true; }
  catch (e) { toast(e.message); return null; }
  finally { if (btn) btn.disabled = false; }
}

function loginView() {
  root.innerHTML = `<form class="login"><div class="card" style="display:grid;gap:14px"><h1>Giá vốn hàng nhập</h1>
    <label class="f">Mã đăng nhập<input name="code" type="password" autocomplete="current-password" required autofocus></label>
    <button class="btn main">Đăng nhập</button><p class="sm mute">Chưa có mã? Hỏi người quản trị web.</p></div></form>`;
  $("form").onsubmit = async (e) => { e.preventDefault(); if (await act(e.submitter, () => api("POST", "login", { code: e.target.code.value }))) load(); };
}

const TABS = [["tra", "Tra giá vốn"], ["nhap", "Nhập lô hàng"], ["lo", "Các lô"], ["sp", "Sản phẩm"], ["cai", "Cài đặt"]];
function render() {
  if (!data.products.length && !data.lots.length && isAdmin()) tab = "cai";
  const tabs = TABS.filter(([k]) => (k === "nhap" || k === "sp" ? canEdit() : true));
  root.innerHTML = `<header class="top">${isDemo ? `<div class="demo">Bản xem thử: thêm, sửa được nhưng tải lại trang là mất.</div>` : ""}
    <nav class="bar">${tabs.map(([k, t]) => `<button data-tab="${k}" ${k === tab ? 'aria-current="page"' : ""}>${t}</button>`).join("")}</nav></header><main id="v"></main>`;
  root.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { tab = b.dataset.tab; render(); scrollTo(0, 0); }));
  ({ tra: viewSearch, nhap: viewForm, lo: viewLots, sp: viewProducts, cai: viewSettings })[tab]($("#v"));
}

/* ---------- Tra giá ---------- */
function viewSearch(v) {
  v.innerHTML = `<h1 hidden>Tra giá vốn</h1><input class="q" type="search" aria-label="Tên sản phẩm" placeholder="Gõ tên hàng, ví dụ: nexus đen" value="${esc(q)}" autocomplete="off">
    <div class="seg" role="group" aria-label="Loại hàng">${[["", "Tất cả"], ...Object.entries(SRC)].map(([k, t]) => `<button data-s="${k}" aria-pressed="${k === src}">${t}</button>`).join("")}</div><div id="out"></div>`;
  $(".seg", v).onclick = (e) => {
    if (e.target.dataset.s == null) return;
    src = e.target.dataset.s; open = null;
    v.querySelectorAll("[data-s]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.s === src));
    results();
  };
  const inp = $(".q", v);
  inp.oninput = () => { q = inp.value; open = null; results(); };
  if (matchMedia("(hover:hover)").matches) inp.focus();
  $("#out").onclick = (e) => {
    const b = e.target.closest("[data-p]"); if (!b) return;
    open = open === b.dataset.p ? null : b.dataset.p; results();
  };
  results();
}
function results() {
  const typed = q.trim(), st = bySrc[src];
  let ids = search(index, q).filter((id) => !src || st.get(id).latest);
  const at = (id) => st.get(id).latest?.lot;
  if (!typed) ids = [...ids].sort((a, b) => (at(b)?.date || "").localeCompare(at(a)?.date || "") || (at(b)?.seq || 0) - (at(a)?.seq || 0));
  if (!ids.length) { $("#out").innerHTML = `<div class="card"><b>Không thấy “${esc(typed)}”${src ? ` trong ${SRC[src]}` : ""}</b><p class="mute">Thử gõ ngắn hơn, hoặc thêm tên gọi này cho sản phẩm ở mục Sản phẩm.</p></div>`; return; }
  $("#out").innerHTML = `<p class="sm mute" style="margin-bottom:8px">${typed ? `${ids.length} sản phẩm` : src ? `${ids.length} sản phẩm ${SRC[src]}, mới nhất trước` : "Hàng về gần đây"}</p><div class="res">${ids.slice(0, typed || src ? 100 : 15).map((id, i) => hit(id, typed && i === 0)).join("")}</div>`;
}
function hit(id, first) {
  const p = prod(id), s = bySrc[src].get(id), l = s.latest, isOpen = open === id;
  if (!l) return `<div><div class="hit"><span class="n">${esc(p.name)}</span><span class="d">Chưa có lô nào</span></div></div>`;
  const avg = data.settings.headline === "avg";
  return `<div class="${first ? "top1" : ""}"><button class="hit" data-p="${id}" aria-expanded="${isOpen}">
    <span class="n">${esc(p.name)}</span><span class="p">${vnd(avg ? s.avg : l.unit)}</span>
    <span class="d">${esc(p.code)}${p.code ? " · " : ""}${avg ? `bình quân ${s.rows.length} lô · lô mới nhất ${vnd(l.unit)}` : `${SRC[l.lot.source]} · lô ${day(l.lot.date)} · trước phí ${vnd(l.before)} · thuế phí ${pct(l.pct)}`}</span></button>${src ? "" : both(id)}${isOpen || first ? detail(p, s, isOpen) : ""}</div>`;
}
// Sản phẩm có ở cả hai loại hàng: hiện giá vốn mới nhất của từng bên
function both(id) {
  const rows = Object.keys(SRC).map((k) => [k, bySrc[k].get(id).latest]);
  return rows.every(([, r]) => r) ? `<p class="both">${rows.map(([k, r]) => `<span>${SRC[k]} <b>${vnd(r.unit)}</b> <span class="mute">${r.lot.date ? "lô " + day(r.lot.date) : "lô cuối trong sheet"}</span></span>`).join("")}</p>` : "";
}
function detail(p, s, full) {
  const u = s.rows.map((r) => r.unit);
  const warn = [];
  if (s.undated && s.latest.lot.date) warn.push(`${s.undated} lô chưa có ngày nhập, có thể mới hơn lô ${day(s.latest.lot.date)}.`);
  for (const r of s.rows) if (r.use_sheet) warn.push(`Lô ${day(r.lot.date)} đang theo số của sheet (${vnd(r.unit)}), sheet có thể tính nhầm. Tính lại theo thuế phí của lô: ${vnd(r.calc)}.`);
  if (/^Cần xác nhận/.test(p.note)) warn.push(p.note);
  if (/^Cần xác nhận/.test(s.latest.lot.note)) warn.push("Lô mới nhất: " + s.latest.lot.note);
  return `<div class="more"><div class="facts"><div><span>Bình quân ${s.rows.length} lô</span><b>${vnd(s.avg)}</b></div><div><span>Thấp nhất</span><b>${vnd(Math.min(...u))}</b></div><div><span>Cao nhất</span><b>${vnd(Math.max(...u))}</b></div></div>
    ${warn.map((w) => `<p class="note">${esc(w)}</p>`).join("")}
    ${full ? `<div class="scroll"><table><thead><tr><th>Loại</th><th>Ngày nhập</th><th class="r">SL</th><th class="r">Trước phí</th><th class="r">Thuế phí</th><th class="r">Giá vốn</th><th>Ghi trong lô</th></tr></thead><tbody>
    ${s.rows.map((r) => `<tr><td>${SRC[r.lot.source]}</td><td>${day(r.lot.date)}</td><td class="r">${nf(r.qty)}</td><td class="r">${vnd(r.before)}</td><td class="r">${pct(r.pct)}</td><td class="r"><b>${vnd(r.unit)}</b></td><td>${esc(r.orig_name)}${r.lot.note ? `<div class="mute">${esc(r.lot.note)}</div>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="sm mute">Bấm vào tên để xem từng lô.</p>`}</div>`;
}

/* ---------- Nhập / sửa lô ---------- */
const blankItem = () => ({ product_id: "", qty: null, price: null, currency: draft?.items.at(-1)?.currency || "VND", fx: draft?.items.at(-1)?.fx || 1, orig_name: "", orig_cost: null, use_sheet: 0 });
function newDraft() { draft = null; draft = { id: null, source: "NK", date: today(), tax: null, vat: null, logistic: null, alloc: "value", note: "", items: [blankItem()] }; }
function viewForm(v) {
  if (!draft) newDraft();
  v.innerHTML = `<h1>${draft.id ? "Sửa lô " + day(draft.date) : "Nhập lô hàng"}</h1>
  <section class="card" style="display:grid;gap:12px"><div class="grid">
    <label class="f">Loại hàng<select data-l="source">${Object.entries(SRC).map(([k, t]) => `<option value="${k}" ${k === draft.source ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <label class="f">Ngày nhập<input type="date" data-l="date" value="${draft.date}"></label>
    <label class="f">Tổng thuế cả lô (VNĐ)<input inputmode="text" data-n="tax" value="${nf(draft.tax)}" placeholder="0"></label>
    <label class="f">Trong đó VAT (nếu biết)<input inputmode="text" data-n="vat" value="${nf(draft.vat)}" placeholder="bỏ trống được"></label>
    <label class="f">Tổng phí logistics (VNĐ)<input inputmode="text" data-n="logistic" value="${nf(draft.logistic)}" placeholder="0"></label>
    <label class="f">Chia thuế phí<select data-l="alloc">${Object.entries(ALLOC).map(([k, t]) => `<option value="${k}" ${k === draft.alloc ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <label class="f">Ghi chú<input data-l="note" value="${esc(draft.note)}" maxlength="500"></label></div>
    <p class="sm mute">Ô số gõ được phép cộng, ví dụ 1.500.000+250.000.</p></section>
  <section class="card"><h2>Hàng trong lô</h2><div id="lines"></div><button class="btn" id="add">Thêm sản phẩm</button></section>
  <section class="sum" id="sum"></section>`;
  v.oninput = (e) => {
    const t = e.target;
    if (t.dataset.l) draft[t.dataset.l] = t.value;
    if (t.dataset.l === "source") {
      const cur = t.value === "TQ" ? "CNY" : "VND";
      for (const it of draft.items) if (it.price == null) Object.assign(it, { currency: cur, fx: cur === "VND" ? 1 : lastFx(cur) });
      return lines();
    }
    if (t.dataset.n) readNum(t, (n) => (draft[t.dataset.n] = n));
    else if (!t.dataset.l) return;
    recalc();
  };
  v.addEventListener("focusout", (e) => {
    const t = e.target, i = t.closest(".line")?.dataset.i;
    const val = t.dataset.n ? draft[t.dataset.n] : t.dataset.k && t.dataset.k !== "currency" ? draft.items[i]?.[t.dataset.k] : undefined;
    if (typeof val === "number" && Number.isFinite(val)) t.value = nf(val);
  });
  $("#add").onclick = () => { draft.items.push(blankItem()); lines(); $(`.line[data-i="${draft.items.length - 1}"] input`).focus(); };
  lines();
}
function readNum(t, set) {
  const n = parseNum(t.value), bad = Number.isNaN(n);
  t.setAttribute("aria-invalid", bad); set(n);
}
function lines() {
  const box = $("#lines");
  box.innerHTML = draft.items.map((it, i) => `<div class="line" data-i="${i}">
    <div class="pick"><label class="f">Sản phẩm<input data-pick title="${esc(prod(it.product_id)?.name || "")}" value="${esc(prod(it.product_id)?.name || "")}" placeholder="Gõ để tìm" autocomplete="off"></label><div class="menu" hidden></div></div>
    <label class="f">Số lượng<input data-k="qty" value="${nf(it.qty)}"></label>
    <label class="f">Đơn giá<input data-k="price" value="${nf(it.price)}"></label>
    <label class="f">Tiền<select data-k="currency">${Object.entries(CUR).map(([k, t]) => `<option value="${k}" ${k === it.currency ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <label class="f">Tỷ giá<input data-k="fx" value="${nf(it.fx)}" ${it.currency === "VND" ? "disabled" : ""}></label>
    <div class="out"></div><button class="btn x" data-del aria-label="Bỏ dòng ${i + 1}">Bỏ</button>${it.use_sheet ? `<div class="note" data-hold>Đang giữ giá vốn của sheet cũ (${vnd(it.orig_cost)}). <button type="button" class="btn s" data-free>Tính lại theo công thức</button></div>` : ""}<div class="note" data-odd hidden></div></div>`).join("");
  box.oninput = (e) => {
    const row = e.target.closest(".line"), it = draft.items[row.dataset.i], k = e.target.dataset.k;
    if (k === "currency") {
      it.currency = e.target.value; it.fx = it.currency === "VND" ? 1 : lastFx(it.currency);
      const fx = $("[data-k=fx]", row); fx.disabled = it.currency === "VND"; fx.value = nf(it.fx);
    } else if (k) readNum(e.target, (n) => (it[k] = n));
    else if ("pick" in e.target.dataset) { it.product_id = ""; menu(row); }
    recalc();
  };
  box.querySelectorAll("[data-pick]").forEach((inp) => {
    const row = inp.closest(".line");
    inp.onfocus = () => { inp.select(); menu(row, true); };
    inp.onblur = () => setTimeout(() => {
      $(".menu", row).hidden = true;
      inp.value = prod(draft.items[row.dataset.i]?.product_id)?.name || inp.value;
    }, 150);
    inp.onkeydown = (e) => {
      const m = $(".menu", row), all = [...m.children]; let k = all.findIndex((b) => b.classList.contains("on"));
      if (e.key === "Escape") m.hidden = true;
      if (m.hidden || !all.length) return;
      if (e.key === "Enter") { e.preventDefault(); (all[k] || all[0]).onclick(); }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); all[k]?.classList.remove("on");
        k = (k + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length; all[k].classList.add("on"); all[k].scrollIntoView({ block: "nearest" });
      }
    };
  });
  box.onclick = (e) => {
    if ("free" in e.target.dataset) { draft.items[e.target.closest(".line").dataset.i].use_sheet = 0; return lines(); }
    if (!("del" in e.target.dataset)) return;
    draft.items.splice(e.target.closest(".line").dataset.i, 1);
    if (!draft.items.length) draft.items.push(blankItem());
    lines();
  };
  recalc();
}
const lastFx = (cur) => {
  const hits = data.lots.flatMap((l) => l.items.filter((i) => i.currency === cur).map((i) => ({ fx: i.fx, d: l.updated_at || 0, s: l.seq })));
  return hits.sort((a, b) => b.d - a.d || b.s - a.s)[0]?.fx ?? null;
};
function menu(row, all) {
  const m = $(".menu", row), inp = $("[data-pick]", row), text = inp.value.trim();
  const ids = search(index, all && draft.items[row.dataset.i].product_id ? "" : text).slice(0, 30);
  m.innerHTML = ids.map((id) => `<button type="button" data-id="${id}">${esc(prod(id).name)} <span class="mute sm">${esc(prod(id).code)}</span></button>`).join("") + `<button type="button" data-id="+"><b>Tạo sản phẩm mới${text ? ` “${esc(text)}”` : ""}</b></button>`;
  m.hidden = false;
  [...m.children].forEach((b) => {
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => (b.dataset.id === "+" ? productDialog({ name: text }, (p) => choose(row, p.id)) : choose(row, b.dataset.id));
  });
}
function choose(row, id) {
  const i = +row.dataset.i, it = draft.items[i], last = (bySrc[draft.source] || stats).get(id)?.latest;
  it.product_id = id; it.orig_name = ""; it.orig_cost = null; it.use_sheet = 0;
  // Gợi ý đơn giá lần trước để đỡ gõ lại
  if (last && it.price == null) Object.assign(it, { price: last.price, currency: last.currency, fx: last.fx });
  lines(); $(`.line[data-i="${i}"] [data-k=qty]`).focus();
}
function recalc() {
  const ok = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;
  const full = draft.items.every((it) => ok(it.qty) && ok(it.price) && ok(it.fx));
  const lot = { ...draft, tax: draft.tax ?? 0, logistic: draft.logistic ?? 0 };
  const numsOk = [lot.tax, lot.logistic, lot.vat ?? 0].every(Number.isFinite);
  const c = full && numsOk ? calcLot(lot, data.settings) : null;
  let odd = 0;
  root.querySelectorAll(".line").forEach((row, i) => {
    const it = draft.items[i], out = $(".out", row), note = $("[data-odd]", row);
    const x = c?.items[i];
    out.innerHTML = x ? `<span class="sm mute">Giá vốn/sp</span><b>${vnd(x.unit)}</b>` : `<span class="sm mute">Giá vốn/sp</span><b class="mute">–</b>`;
    const other = (r) => r.lot.id !== draft.id;
    const prev = bySrc[draft.source].get(it.product_id)?.rows.find(other) || stats.get(it.product_id)?.rows.find(other);
    const d = x && prev ? x.unit / prev.unit - 1 : 0;
    note.hidden = Math.abs(d) < 0.15; note.className = "note" + (Math.abs(d) >= 0.4 ? " bad" : "");
    if (Math.abs(d) >= 0.4) odd++;
    note.textContent = note.hidden ? "" : `${d > 0 ? "Cao" : "Thấp"} hơn ${pct(Math.abs(d))} so với lô ${day(prev.lot.date)} (${vnd(prev.unit)}). Kiểm tra lại số lượng, đơn giá, thuế phí.`;
  });
  const noFee = !lot.tax && !lot.logistic;
  $("#sum").innerHTML = `<div class="row sp"><div class="facts"><div><span>Tiền hàng</span><b>${vnd(c?.goods)}</b></div><div><span>Thuế phí</span><b>${vnd(c?.fee)}</b></div><div><span>% thuế phí</span><b>${c ? pct(c.pct) : "–"}</b></div><div><span>Tổng giá vốn</span><b>${vnd(c?.total)}</b></div></div>
    <div class="row">${draft.id ? `<button class="btn" id="cancel">Huỷ sửa</button>` : ""}<button class="btn main" id="save">${draft.id ? "Lưu thay đổi" : "Lưu lô hàng"}</button></div></div>`;
  $("#cancel")?.addEventListener("click", () => { newDraft(); tab = "lo"; render(); });
  $("#save").onclick = async (e) => {
    const errs = validateLot(lot);
    if (!lot.date && !lot.id) errs.unshift("Chưa chọn ngày nhập");
    if (errs.length) return toast(errs.join(". "));
    if (odd && !(await ask(`${odd} dòng có giá vốn lệch trên 40% so với lô trước. Vẫn lưu?`, "Vẫn lưu"))) return;
    if (noFee && !(await ask("Lô chưa có thuế và phí logistics nào. Vẫn lưu?", "Vẫn lưu"))) return;
    const { id, ...body } = lot;
    if (await act(e.target, () => api(id ? "PUT" : "POST", "lots" + (id ? "/" + id : ""), body), "Đã lưu lô hàng")) { newDraft(); tab = "lo"; load(); }
  };
}

/* ---------- Danh sách lô ---------- */
const differs = (it) => it.use_sheet && it.orig_cost != null;
function viewLots(v) {
  v.innerHTML = `<div class="row sp"><h1>Các lô</h1><button class="btn" id="csv">Tải bảng có công thức (CSV)</button></div>
    <div class="grid"><input type="search" aria-label="Lọc theo sản phẩm" id="lf" placeholder="Lọc theo sản phẩm" value="${esc(lotFilter)}">
    <select id="lo" aria-label="Loại lô">${[["", "Tất cả lô"], ["NK", "Hàng NK"], ["TQ", "Hàng TQ"], ["diff", "Sheet có thể tính nhầm"], ["date", "Chưa có ngày nhập"], ["note", "Cần xác nhận"]].map(([k, t]) => `<option value="${k}" ${k === lotOnly ? "selected" : ""}>${t}</option>`).join("")}</select></div><div id="ll" style="display:grid;gap:12px"></div>`;
  $("#lf").oninput = (e) => { lotFilter = e.target.value; list(); };
  $("#lo").onchange = (e) => { lotOnly = e.target.value; list(); };
  $("#csv").onclick = () => act(null, () => saveFile("gia-von.csv", csv(), "text/csv"));
  const list = () => {
    const ids = lotFilter.trim() ? new Set(search(index, lotFilter)) : null;
    const lots = data.lots.map((l) => ({ l, c: calcLot(l, data.settings) }))
      .filter(({ l, c }) => (!ids || l.items.some((i) => ids.has(i.product_id))) && (!lotOnly || { NK: () => l.source === "NK", TQ: () => l.source === "TQ", diff: () => c.items.some(differs), date: () => !l.date, note: () => /^Cần xác nhận/.test(l.note) }[lotOnly]()))
      .sort((a, b) => (b.l.date || "").localeCompare(a.l.date || "") || b.l.seq - a.l.seq);
    $("#ll").innerHTML = `<p class="sm mute">${lots.length} lô</p>` + lots.map(({ l, c }) => `<article class="card" style="display:grid;gap:10px"><div class="row sp"><h2>${l.date ? day(l.date) : "Chưa rõ ngày"} <span class="sm mute">${SRC[l.source]}</span></h2>
      ${canEdit() ? `<div class="row"><button class="btn s" data-e="${l.id}">Sửa</button><button class="btn s bad" data-d="${l.id}">Xoá</button></div>` : ""}</div>
      ${l.note ? `<p class="${/^Cần/.test(l.note) ? "note" : "sm mute"}">${esc(l.note)}</p>` : ""}
      <p class="sm mute">Tiền hàng ${vnd(c.goods)} · Thuế ${vnd(l.tax)} · Logistics ${vnd(l.logistic)} · Thuế phí chiếm ${pct(c.pct)} · ${ALLOC[l.alloc]}</p>
      <div class="scroll"><table><thead><tr><th>Sản phẩm</th><th class="r">SL</th><th class="r">Đơn giá</th><th class="r">Trước phí</th><th class="r">Giá vốn/sp</th></tr></thead><tbody>${c.items.map((it) => `<tr><td>${esc(prod(it.product_id)?.name)}</td><td class="r">${nf(it.qty)}</td><td class="r">${it.currency === "VND" ? "" : `${nf(it.price)} ${CUR[it.currency].toLowerCase()} × ${nf(it.fx)}`}</td><td class="r">${vnd(it.before)}</td><td class="r"><b>${vnd(it.unit)}</b>${differs(it) ? `<div class="mute">tính lại: ${vnd(it.calc)}</div>` : ""}</td></tr>`).join("")}</tbody></table></div></article>`).join("");
  };
  $("#ll").onclick = async (e) => {
    const ed = e.target.dataset.e, de = e.target.dataset.d;
    if (ed) { draft = structuredClone(data.lots.find((l) => l.id === ed)); tab = "nhap"; render(); scrollTo(0, 0); }
    if (de && (await ask("Xoá lô này? Giá vốn của các sản phẩm trong lô sẽ tính lại theo lô còn lại.", "Xoá lô")) && (await act(e.target, () => api("DELETE", "lots/" + de), "Đã xoá lô"))) load();
  };
  list();
}
// CSV mở bằng Google Sheets/Excel vẫn thấy công thức như sheet cũ
function csv() {
  const cell = (x) => { const s = String(x ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const safe = (s) => (/^[=+\-@\t]/.test(s) ? "'" + s : s);
  const out = [["Ngày nhập", "Tên hàng hoá", "Mã", "Số lượng", "Đơn giá VNĐ", "Tiền hàng", "Thuế cả lô", "Logistics cả lô", "Giá vốn đã gồm thuế phí", "% thuế phí", "Giá vốn 1 sp", "Cách chia", "Ghi chú", "Loại hàng"]];
  const lots = [...data.lots].sort((a, b) => (a.date || "").localeCompare(b.date || "") || a.seq - b.seq);
  for (const l of lots) {
    const s = out.length + 1, e = s + l.items.length - 1;
    const feeBase = data.settings.includeVat === false && l.vat ? `($G$${s}+$H$${s}-${Math.round(l.vat)})` : `($G$${s}+$H$${s})`;
    l.items.forEach((it, i) => {
      const r = s + i, p = prod(it.product_id);
      const share = l.alloc === "qty" ? `D${r}/SUM($D$${s}:$D$${e})` : l.alloc === "equal" ? `1/${l.items.length}` : `F${r}/SUM($F$${s}:$F$${e})`;
      out.push([l.date, safe(p.name), safe(p.code), it.qty, `=F${r}/D${r}`, Math.round(amount(it)), i ? "" : Math.round(l.tax), i ? "" : Math.round(l.logistic), `=F${r}+${feeBase}*${share}`, i ? "" : `=${feeBase}/SUM(I${s}:I${e})`, differs(it) ? it.orig_cost : `=I${r}/D${r}`, i ? "" : ALLOC[l.alloc], i ? "" : safe(l.note), SRC[l.source]]);
    });
  }
  return "\ufeff" + out.map((r) => r.map(cell).join(",")).join("\r\n");
}

/* ---------- Sản phẩm ---------- */
function viewProducts(v) {
  const need = data.products.filter((p) => /^Cần xác nhận/.test(p.note)).length;
  v.innerHTML = `<div class="row sp"><h1>Sản phẩm</h1><button class="btn main" id="np">Thêm sản phẩm</button></div>
    <div class="row"><input type="search" aria-label="Tìm sản phẩm" id="pf" placeholder="Tìm sản phẩm" value="${esc(prodFilter)}" style="flex:1 1 220px;width:auto">
    <label class="row" style="gap:8px"><input type="checkbox" id="po" ${prodOnly ? "checked" : ""}>Chỉ hiện ${need} mục cần xác nhận</label></div><div class="card scroll" id="pl"></div>`;
  const list = () => {
    const ids = search(index, prodFilter).filter((id) => !prodOnly || /^Cần xác nhận/.test(prod(id).note));
    $("#pl").innerHTML = ids.length ? `<table><thead><tr><th>Tên chuẩn</th><th>Mã</th><th>Tên gọi khác</th><th class="r">Số lô</th><th></th></tr></thead><tbody>${ids.map((id) => { const p = prod(id); return `<tr><td><b>${esc(p.name)}</b>${p.note ? `<div class="mute">${esc(p.note)}</div>` : ""}</td><td>${esc(p.code)}</td><td>${esc(p.aliases)}</td><td class="r">${stats.get(id).rows.length}</td><td class="r"><button class="btn s" data-e="${id}">Sửa</button></td></tr>`; }).join("")}</tbody></table>` : `<p class="mute">Không có sản phẩm nào khớp.</p>`;
  };
  $("#pf").oninput = (e) => { prodFilter = e.target.value; list(); };
  $("#po").onchange = (e) => { prodOnly = e.target.checked; list(); };
  $("#np").onclick = () => productDialog({}, () => {});
  $("#pl").onclick = (e) => { if (e.target.dataset.e) productDialog(prod(e.target.dataset.e), () => {}); };
  list();
}
async function reload() { const d = await api("GET", "data"); data = d; prepare(); }
function productDialog(p, done) {
  const d = document.createElement("dialog");
  d.innerHTML = `<form><h2>${p.id ? "Sửa sản phẩm" : "Thêm sản phẩm"}</h2>
    <label class="f">Tên chuẩn<input name="name" required maxlength="200" value="${esc(p.name)}"></label>
    <label class="f">Mã sản phẩm<input name="code" maxlength="60" value="${esc(p.code)}"></label>
    <label class="f">Tên gọi khác, cách nhau bằng dấu phẩy<input name="aliases" maxlength="1000" value="${esc(p.aliases)}"></label>
    <label class="f">Ghi chú<input name="note" maxlength="500" value="${esc(p.note)}"></label>
    ${p.id ? `<label class="f">Trùng với sản phẩm khác? Gộp vào<select name="into"><option value="">Không gộp</option>${data.products.filter((x) => x.id !== p.id).map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select></label>` : ""}
    <div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-c>Huỷ</button><button class="btn main">Lưu</button></div></form>`;
  document.body.append(d); d.showModal();
  d.onclose = () => d.remove(); $("[data-c]", d).onclick = () => d.close();
  $("form", d).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target.elements, into = f.into?.value;
    if (into && !(await ask(`Gộp “${p.name}” vào “${prod(into).name}”? Các lô cũ sẽ chuyển sang sản phẩm này và không tách lại tự động được.`, "Gộp"))) return;
    const body = Object.fromEntries(["name", "code", "aliases", "note"].map((k) => [k, f[k].value]));
    const r = await act(e.submitter, async () => {
      const x = into ? await api("POST", `products/${p.id}/merge`, { into }) : await api(p.id ? "PUT" : "POST", "products" + (p.id ? "/" + p.id : ""), body);
      await reload(); return x;
    }, into ? "Đã gộp sản phẩm" : "Đã lưu sản phẩm");
    if (!r) return;
    d.close(); if (tab !== "nhap") render();
    done(r);
  };
}

/* ---------- Cài đặt ---------- */
async function viewSettings(v) {
  const s = data.settings, empty = !data.products.length && !data.lots.length;
  v.innerHTML = `<h1>Cài đặt</h1>
  ${isAdmin() && empty ? `<section class="card" style="display:grid;gap:12px"><h2>Nạp dữ liệu ban đầu</h2><p>Web đang trống. Chọn file <b>du-lieu-ban-dau.json</b> để đưa toàn bộ lô cũ vào.</p><input type="file" id="imp" accept=".json,application/json"></section>` : ""}
  ${isAdmin() ? `<section class="card" style="display:grid;gap:12px"><h2>Cách hiện giá vốn</h2><div class="grid">
    <label class="f">Số hiện to nhất khi tra<select id="hl"><option value="latest">Giá vốn lô mới nhất</option><option value="avg" ${s.headline === "avg" ? "selected" : ""}>Giá vốn bình quân các lô</option></select></label>
    <label class="f">VAT nhập khẩu<select id="vat"><option value="1">Tính vào giá vốn</option><option value="0" ${s.includeVat === false ? "selected" : ""}>Không tính (được khấu trừ)</option></select></label></div>
    <p class="sm mute">Bỏ VAT chỉ có tác dụng với lô đã điền ô “Trong đó VAT”. Hiện ${data.lots.filter((l) => l.vat != null).length}/${data.lots.length} lô có số này.</p></section>
  ${onClaude ? `<section class="card" style="display:grid;gap:8px"><h2>Cho người khác dùng</h2><p>Bấm <b>Chia sẻ</b> (Share) ở góc trên trang rồi mời từng người. Chọn <b>Viewer</b> cho người chỉ xem giá, <b>Contributor</b> cho người nhập lô. Người nhập lô không cùng tổ chức Claude với bạn thì phải mời quyền <b>Editor</b>.</p><p class="sm mute">Đừng bật chia sẻ công khai: trang chứa toàn bộ giá nhập.</p></section>` : `<section class="card" style="display:grid;gap:12px"><h2>Người dùng</h2><div id="ul" class="scroll mute">Đang tải</div>
    <form id="uf" class="row"><input name="name" aria-label="Tên người dùng" placeholder="Tên người dùng" required maxlength="60" style="flex:1 1 180px;width:auto"><select name="role" aria-label="Quyền" style="flex:0 1 220px;width:auto"><option value="viewer">Chỉ xem giá</option><option value="editor">Xem và nhập lô</option><option value="admin">Quản trị</option></select><button class="btn main">Tạo mã đăng nhập</button></form><div id="nc"></div></section>`}` : ""}
  <section class="card row sp"><div><h2>${esc(data.me.name)}</h2><p class="sm mute">${{ admin: "Quản trị", editor: "Xem và nhập lô", viewer: "Chỉ xem giá" }[data.me.role]}</p></div><div class="row">${isAdmin() ? `<button class="btn" id="bk">Tải bản sao lưu</button>` : ""}${onClaude ? "" : `<button class="btn" id="out">Đăng xuất</button>`}</div></section>`;
  if (!onClaude) $("#out").onclick = async (e) => { if (await act(e.target, () => api("POST", "logout", {}))) load(); };
  if (!isAdmin()) return;
  $("#bk").onclick = () => { const { me, ...d } = data; act(null, () => saveFile(`gia-von-${today()}.json`, JSON.stringify(d, null, 1), "application/json")); };
  const save = async () => { if (await act(null, () => api("PUT", "settings", { headline: $("#hl").value, includeVat: $("#vat").value === "1" }), "Đã lưu cài đặt")) load(); };
  $("#hl").onchange = save; $("#vat").onchange = save;
  if (empty) $("#imp").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = await act(null, async () => { let d; try { d = JSON.parse(await f.text()); } catch { throw new Error("File này không đọc được"); } return api("POST", "import", d); });
    if (r) { toast(`Đã nạp ${r.products} sản phẩm, ${r.lots} lô`); tab = "tra"; load(); }
  };
  if (onClaude) return;
  const users = async () => {
    const u = await act(null, () => api("GET", "users")); if (!u || !$("#ul")) return;
    $("#ul").innerHTML = u.length ? `<table><tbody>${u.map((x) => `<tr><td><b>${esc(x.name)}</b></td><td>${{ admin: "Quản trị", editor: "Xem và nhập lô", viewer: "Chỉ xem giá" }[x.role]}</td><td class="r"><button class="btn s bad" data-u="${x.id}">Xoá</button></td></tr>`).join("")}</tbody></table>` : "Chưa có ai ngoài quản trị.";
  };
  $("#ul").onclick = async (e) => { const id = e.target.dataset.u; if (id && (await ask("Xoá người này? Họ sẽ bị đăng xuất ngay.", "Xoá")) && (await act(e.target, () => api("DELETE", "users/" + id)))) users(); };
  $("#uf").onsubmit = async (e) => {
    e.preventDefault(); const f = e.target.elements;
    const r = await act(e.submitter, () => api("POST", "users", { name: f.name.value, role: f.role.value })); if (!r) return;
    $("#nc").innerHTML = `<p>Mã của ${esc(r.name)}, chỉ hiện một lần nên hãy gửi ngay:</p><code class="big">${esc(r.code)}</code>`; e.target.reset(); users();
  };
  users();
}

// Người khác vừa lưu: cập nhật kết quả tra, không vẽ lại khi đang gõ ở mục khác
watch(async () => { if (data) { await reload(); if (tab === "tra" && $("#out")) results(); } });
// Giữ phần đang nhập dở khi trang tự cập nhật phiên bản
keep(() => ({ tab, q, src, draft }), (old) => { if (old?.tab) ({ tab, q, src = "", draft } = old); load(); });
