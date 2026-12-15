// Shared helpers: navigation, API calls, in-browser SHA-256 hashing.
const NAV = [
  ["/", "Register"],
  ["/verify", "Verify"],
  ["/blockchain", "Blockchain"],
  ["/evidence", "Evidence"],
  ["/search", "Search"],
];

function renderNav() {
  const here = location.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/";
  const header = document.createElement("header");
  header.className = "topbar";
  header.innerHTML = `<div class="inner">
    <a class="brand" href="/"><span class="mark">⛓</span>Blockchain Evidence System</a>
    <nav class="links">${NAV.map(([href, label]) =>
      `<a href="${href}"${href === here ? ' class="active" aria-current="page"' : ""}>${label}</a>`).join("")}
      <a href="/api/blockchain/download">Download</a></nav></div>`;
  document.body.prepend(header);
  const footer = document.createElement("footer");
  footer.textContent = "Files are hashed in your browser with SHA-256 — only the hash and metadata are stored.";
  document.body.append(footer);
}

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    ...options,
    headers: { "content-type": "application/json", ...(options.headers || {}) },
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
  return data;
}

async function sha256File(file) {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function fmtTime(value) {
  const d = new Date(value);
  return isNaN(d) ? esc(value) : d.toLocaleString();
}

// Wires a .drop element containing a file input; calls onFile(file, hash).
function setupDrop(drop, onFile) {
  const input = drop.querySelector("input[type=file]");
  const label = drop.querySelector(".label");
  const hashEl = drop.querySelector(".hashline");
  let state = { file: null, hash: null, pending: null };
  const handle = async (file) => {
    if (!file) return;
    state = { file, hash: null, pending: null };
    label.innerHTML = `<span class="name">${esc(file.name)}</span> <span class="muted">(${(file.size / 1024).toFixed(1)} KB)</span>`;
    hashEl.textContent = "Computing SHA-256…";
    state.pending = sha256File(file).then((hash) => {
      if (state.file === file) { state.hash = hash; hashEl.textContent = `SHA-256: ${hash}`; }
      onFile && onFile(file, hash);
      return hash;
    }).catch(() => { hashEl.textContent = "Could not read this file."; throw new Error("Could not read file"); });
  };
  drop.addEventListener("click", () => input.click());
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("change", () => handle(input.files[0]));
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); handle(e.dataTransfer.files[0]); });
  return {
    get file() { return state.file; },
    async hash() { return state.pending ? state.pending : null; },
    reset() { state = { file: null, hash: null, pending: null }; input.value = ""; label.textContent = "Click or drop a file here"; hashEl.textContent = ""; },
  };
}

renderNav();
