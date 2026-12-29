export const isDemo = false;
export async function api(method, path, body) {
  let r;
  try {
    r = await fetch("/api/" + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error("Mất kết nối mạng, chưa lưu gì."); }
  const d = await r.json().catch(() => ({ error: "Máy chủ trả lời không đúng" }));
  if (!r.ok) throw Object.assign(new Error(d.error), { status: r.status });
  return d;
}
