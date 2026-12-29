export const isDemo = false, onClaude = false;
export const watch = () => {};
export const keep = (_, start) => start();
export async function saveFile(name, text, type) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}
export async function api(method, path, body) {
  let r;
  try {
    r = await fetch("/api/" + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error("Mất kết nối mạng, chưa lưu gì."); }
  const d = await r.json().catch(() => ({ error: "Máy chủ trả lời không đúng" }));
  if (!r.ok) throw Object.assign(new Error(d.error), { status: r.status });
  return d;
}
