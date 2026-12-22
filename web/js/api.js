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

export async function uploadCustom(cat, file) {
  const fd = new FormData();
  fd.append("cat", cat);
  fd.append("file", file, file.name);
  const r = await fetch("/api/custom/upload", { method: "POST", body: fd });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "导入失败");
  return data;
}

export async function deleteCustom(id) {
  return postJSON("/api/custom/delete", { id });
}

export async function setCustomLength(id, length) {
  try { return await postJSON("/api/custom/meta", { id, length }); } catch (e) { return null; }
}


export async function exportAsset(id, dir) {
  return postJSON("/api/asset/export", { id, dir });
}

export async function pickFolder() {
  return postJSON("/api/pick-folder", {});
}

export async function openFolder(dir) {
  return postJSON("/api/open-folder", { dir });
}


export async function exportPortraits(ids, dir, root) {
  return postJSON("/api/portrait/export", { ids, dir, root });
}


export async function setCustomStage(id, y, scale, x) {
  return postJSON("/api/custom/meta", { id, stage: { y, scale, x } });
}
