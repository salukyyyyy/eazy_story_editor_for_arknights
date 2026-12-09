// Shared simple modal helper.
export function showModal(title, bodyHtml, buttons) {
  const root = document.getElementById("modal-root");
  const mask = document.createElement("div");
  mask.className = "modal-mask";
  mask.innerHTML = `<div class="modal"><h3>${escapeHtml(title)}</h3><div class="m-body">${bodyHtml}</div><div class="m-foot"></div></div>`;
  const foot = mask.querySelector(".m-foot");
  for (const b of buttons || []) {
    const btn = document.createElement("button");
    btn.textContent = b.label;
    if (b.cls) btn.className = b.cls;
    btn.onclick = b.onclick;
    foot.appendChild(btn);
  }
  root.appendChild(mask);
  return mask;
}

export function closeModal() {
  const root = document.getElementById("modal-root");
  if (root) root.innerHTML = "";
}

export function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, "&quot;");
}
