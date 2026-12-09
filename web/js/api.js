const jsonHeaders = { "Content-Type": "application/json" };

export async function getJSON(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).error || msg; } catch (e) {}
    throw new Error(msg);
  }
  return r.json();
}

export async function postJSON(url, body) {
  const r = await fetch(url, { method: "POST", headers: jsonHeaders, body: JSON.stringify(body || {}) });
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).error || msg; } catch (e) {}
    throw new Error(msg);
  }
  return r.json();
}

export const thumbUrl = (id) => `/api/thumb/${id}`;
export const fullUrl = (id) => `/api/full/${id}`;
