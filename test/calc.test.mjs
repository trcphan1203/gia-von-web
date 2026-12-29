import test from "node:test";
import assert from "node:assert/strict";
import { calcLot, buildStats, buildIndex, search, parseNum, validateLot } from "../public/calc.js";

// Số minh hoạ, không phải giá thật
const it = (id, p, qty, price, currency = "VND", fx = 1) => ({ id, product_id: p, qty, price, currency, fx, orig_name: "" });
const lot = (o) => ({ id: "l", date: "2026-01-01", seq: 1, tax: 0, logistic: 0, vat: null, alloc: "value", items: [], ...o });

test("chia phí theo giá trị, cộng lại đúng tổng lô", () => {
  const c = calcLot(lot({ tax: 200, logistic: 100, items: [it("a", "1", 10, 100), it("b", "2", 10, 200)] }), {});
  assert.equal(c.items[0].unit, 110); assert.equal(c.items[1].unit, 220);
  assert.equal(c.items[0].total + c.items[1].total, 3300);
  assert.ok(Math.abs(c.pct - 300 / 3300) < 1e-12);
});
test("ngoại tệ và các cách chia khác", () => {
  const items = [it("a", "1", 2, 10, "CNY", 4000), it("b", "2", 6, 10, "CNY", 4000)];
  assert.equal(calcLot(lot({ tax: 8000, items, alloc: "qty" }), {}).items[0].unit, 41000);
  assert.equal(calcLot(lot({ tax: 8000, items, alloc: "equal" }), {}).items[0].unit, 42000);
});
test("bỏ VAT khỏi giá vốn khi cài đặt tắt", () => {
  const l = lot({ tax: 100, vat: 80, items: [it("a", "1", 1, 1000)] });
  assert.equal(calcLot(l, { includeVat: true }).total, 1100);
  assert.equal(calcLot(l, { includeVat: false }).total, 1020);
});
test("lô mới nhất và bình quân; lô thiếu ngày không thành mới nhất", () => {
  const d = { settings: {}, products: [{ id: "1", name: "Nexus đen" }], lots: [
    lot({ id: "x", date: "", seq: 99, items: [it("a", "1", 1, 500)] }),
    lot({ id: "y", date: "2026-05-01", seq: 2, items: [it("b", "1", 3, 100)] })] };
  const s = buildStats(d).get("1");
  assert.equal(s.latest.unit, 100); assert.equal(s.avg, 200); assert.equal(s.undated, 1);
});
test("tìm không dấu, câu hỏi tự nhiên, viết liền", () => {
  const d = { settings: {}, lots: [], products: [
    { id: "1", name: "Nexus đen", code: "UP-1" }, { id: "2", name: "Nexus xám" }, { id: "3", name: "Kê chân K01", aliases: "k-01" }, { id: "4", name: "Bàn Stand Go đen" }] };
  const ix = buildIndex(d, buildStats(d));
  assert.deepEqual(search(ix, "giá vốn nexus den bao nhiêu"), ["1"]);
  assert.equal(search(ix, "k01")[0], "3"); assert.equal(search(ix, "standgo")[0], "4");
  assert.deepEqual(search(ix, "khongcogi"), []);
});
test("đọc số", () => {
  for (const [s, n] of [["1.500.000+250.000", 1750000], ["12,345,678", 12345678], ["20,6", 20.6], ["20.6", 20.6], ["100+5.49", 105.49],
    ["1.200.000,5", 1200000.5], ["9350/400", 23.375], ["=5*3+1", 16], ["1200", 1200], ["0.125", 0.125], ["", null]]) assert.equal(parseNum(s), n, s);
  for (const s of ["abc", "5+", "1.2.3", "5/0"]) assert.ok(Number.isNaN(parseNum(s)), s);
});
test("chặn lô sai", () => {
  assert.equal(validateLot(lot({ items: [it("a", "1", 1, 1)] })).length, 0);
  assert.ok(validateLot(lot({ items: [it("a", "", 0, 1)] })).length >= 2);
  assert.ok(validateLot(lot({ tax: 5, vat: 9, items: [it("a", "1", 1, 1)] })).length);
});
test("giữ số của sheet khi dòng cũ được đánh dấu", () => {
  const c = calcLot(lot({ tax: 100, items: [{ ...it("a", "1", 2, 100), orig_cost: 75, use_sheet: 1 }] }), {}).items[0];
  assert.equal(c.unit, 75); assert.equal(c.calc, 150); assert.equal(c.total, 150);
});
