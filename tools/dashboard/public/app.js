/* Factory Dashboard frontend — vanilla JS, no dependencies. */

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const state = {
  project: localStorage.getItem("factory.project") || null,
  data: null,
  tree: null,
  view: "factory",
  selectedFile: null,
  drawerFeature: null,
};

// ------------------------------------------------------------ utils

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function fmt(n) { return Number(n).toLocaleString("en-US"); }
function timeAgo(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
function toast(msg, isError) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.toggle("error", !!isError);
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 2600);
}

// ------------------------------------------------------------ tiny markdown renderer

function renderMarkdown(src) {
  const lines = src.split("\n");
  let html = "", i = 0;
  const inline = (s) => {
    s = esc(s);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, u) =>
      /^https?:/.test(u) ? `<a href="${u}" target="_blank" rel="noopener">${t}</a>` : `<span>${t}</span>`);
    return s;
  };
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {                            // code fence
      let buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      html += `<pre><code>${esc(buf.join("\n"))}</code></pre>`;
      continue;
    }
    if (/^\s*\|/.test(line) && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] || "")) {  // table
      const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => inline(c.trim()));
      const head = cells(line);
      i += 2;
      let rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      html += `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>` +
        rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("") + "</tbody></table>";
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)/);
    if (h) { html += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`; i++; continue; }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { html += "<hr>"; i++; continue; }
    if (/^\s*>/.test(line)) {                           // blockquote
      let buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      html += `<blockquote>${buf.map(inline).join("<br>")}</blockquote>`;
      continue;
    }
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {            // list (flat-ish, honors indent by nesting one level)
      const ordered = /^\s*\d+\./.test(line);
      let items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        const indent = lines[i].match(/^\s*/)[0].length;
        items.push({ indent, text: lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, "") });
        i++;
      }
      const tag = ordered ? "ol" : "ul";
      let out = `<${tag}>`, depth = 0;
      const base = items.length ? items[0].indent : 0;
      for (const it of items) {
        const lvl = it.indent > base + 1 ? 1 : 0;
        if (lvl > depth) { out += `<ul>`; depth = 1; }
        else if (lvl < depth) { out += `</ul>`; depth = 0; }
        out += `<li>${inline(it.text)}</li>`;
      }
      if (depth) out += "</ul>";
      out += `</${tag}>`;
      html += out;
      continue;
    }
    if (/^\s*<!--/.test(line)) {                        // skip html comments
      while (i < lines.length && !/-->\s*$/.test(lines[i])) i++;
      i++;
      continue;
    }
    if (line.trim() === "") { i++; continue; }
    let buf = [line];                                    // paragraph
    i++;
    while (i < lines.length && lines[i].trim() !== "" &&
      !/^(#{1,6}\s|```|\s*\||\s*>|\s*([-*+]|\d+\.)\s|\s*(---|\*\*\*)\s*$)/.test(lines[i])) buf.push(lines[i++]);
    html += `<p>${buf.map(inline).join(" ")}</p>`;
  }
  return `<div class="md">${html}</div>`;
}

// ------------------------------------------------------------ data fetching

async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.json();
}

async function loadProjects() {
  const projects = await api("/api/projects");
  const sel = $("#project-select");
  sel.innerHTML = projects.map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("");
  if (!projects.length) return null;
  if (!state.project || !projects.some((p) => p.id === state.project)) state.project = projects[0].id;
  sel.value = state.project;
  return state.project;
}

async function refresh() {
  if (!state.project) return;
  try {
    state.data = await api(`/api/state?project=${encodeURIComponent(state.project)}`);
    renderAll();
    if (state.view === "explorer" && !state.tree) loadTree();
  } catch (e) {
    toast(`Failed to load: ${e.message}`, true);
  }
}

async function loadTree() {
  state.tree = await api(`/api/tree?project=${encodeURIComponent(state.project)}`);
  renderTree();
}

// ------------------------------------------------------------ hero

const STAGE_SHORT = { "kickoff": "Kickoff", "prod-ba": "PRD", "architecture": "Arch", "ux-design": "UX",
  "engineering": "Build", "reviewer": "Review", "qa": "QA", "threat-model": "Threats", "delivery-pm": "Wrap" };

function renderHero() {
  const d = state.data;
  const running = d.features.filter((f) => f.status === "in progress");
  const el = $("#hero");

  if (!running.length) {
    const next = d.features.find((f) => f.status === "queued" && !isBlocked(f));
    const anyQueued = d.features.find((f) => f.status === "queued");
    const up = next || anyQueued;
    el.innerHTML = `
      <div class="hero">
        <div class="hero-label">Factory status</div>
        <div class="hero-title">${d.live.activeNow ? "⚡ Files changing now" : "🛌 Factory idle"} — ${esc(d.project.title || state.project)}</div>
        <div class="hero-sub">${esc(d.project.what || "")}</div>
        <div class="hero-meta">
          <span>version <strong>${esc(d.manifest.version || "—")}</strong></span>
          <span>last delivery ${esc(d.manifest.updated || "—")}</span>
          ${up ? `<span>next up: <strong>${up.id} — ${esc(up.name)}</strong>${isBlocked(up) ? " (blocked)" : ""} · start with <code>/factory-run ${up.id}</code></span>` : ""}
        </div>
        ${activityLine(d)}
      </div>`;
    return;
  }

  el.innerHTML = running.map((f) => {
    const steps = (f.stages || []).map((s) => {
      const isCurrent = f.currentStage === s.id;
      const cls = s.done ? "done" : isCurrent ? "current" : (s.conditional ? "skipped" : "");
      const icon = s.done ? "✓" : isCurrent ? "●" : "";
      return `<div class="step ${cls}" title="${esc(s.label)}${s.conditional ? " (conditional)" : ""}">
        <div class="step-dot">${icon}</div><div class="step-label">${STAGE_SHORT[s.id] || esc(s.label)}</div></div>`;
    }).join("");
    return `
      <div class="hero running">
        <div class="hero-label">Now running</div>
        <div class="hero-title">
          <span class="badge-running"><span class="dot"></span>IN PROGRESS</span>
          ${f.id} — ${esc(f.name)}
        </div>
        <div class="hero-sub">${esc(f.oneLiner)}</div>
        ${f.stages ? `<div class="stepper">${steps}</div>` :
          `<div class="hero-meta"><span>spec folder not created yet — kickoff pending</span></div>`}
        <div class="hero-meta">
          ${f.currentStage ? `<span>current stage: <strong>${esc(STAGE_SHORT[f.currentStage] || f.currentStage)}</strong></span>` : ""}
          ${f.lastTouched ? `<span>last output ${timeAgo(f.lastTouched)}</span>` : ""}
          <span>size ${esc(f.size || "—")}</span>
        </div>
        ${activityLine(d)}
      </div>`;
  }).join("");
}

function activityLine(d) {
  if (!d.live.activeNow) return "";
  const files = d.live.activeFiles.slice(0, 3).map((a) => `<code>${esc(a.path)}</code>`).join(" · ");
  return `<div class="hero-activity">⚡ live: ${files} changed in the last 10 min</div>`;
}

function isBlocked(f) {
  if (!f.blockedBy || f.blockedBy === "—") return false;
  const ids = f.blockedBy.match(/\d+/g) || [];
  return ids.some((id) => {
    const dep = state.data.features.find((x) => Number(x.id) === Number(id));
    return dep && dep.status !== "delivered";
  });
}

// ------------------------------------------------------------ stat tiles

function renderTiles() {
  const d = state.data;
  const delivered = d.features.filter((f) => f.status === "delivered").length;
  const queued = d.features.filter((f) => f.status === "queued").length;
  const openBugs = d.bugs.filter((b) => b.status === "open").length;
  $("#stat-tiles").innerHTML = [
    tile("Version", d.manifest.version || "—", `updated ${d.manifest.updated || "—"}`),
    tile("Delivered", delivered, `${d.features.length} features total`),
    tile("Queued", queued, queued ? "ready to pick" : "backlog empty"),
    tile("Open bugs", openBugs, openBugs ? "needs attention" : "all clear"),
    tile("Dev tokens", d.costs.totalTokens ? fmt(d.costs.totalTokens) : "0", `${d.costs.rows.length} metered steps`),
    tile("Factory runs", d.runs.length, d.runs[0] ? esc(d.runs[0].outcome || "") : "none yet"),
  ].join("");
}
function tile(label, value, sub) {
  return `<div class="tile"><div class="t-label">${label}</div><div class="t-value">${value}</div><div class="t-sub">${sub}</div></div>`;
}

// ------------------------------------------------------------ kanban board

const COLUMNS = ["queued", "in progress", "delivered"];
const COL_NAMES = { "queued": "Queued", "in progress": "In progress", "delivered": "Delivered" };

function renderBoard() {
  const d = state.data;
  $("#board").innerHTML = COLUMNS.map((status) => {
    const items = d.features.filter((f) => (f.status || "queued") === status);
    return `
      <div class="col" data-status="${status}">
        <div class="col-head"><span class="col-dot"></span><span class="col-name">${COL_NAMES[status]}</span>
          <span class="col-count">${items.length}</span></div>
        ${items.map(cardHTML).join("") || `<div class="empty-note" style="padding:8px 6px">nothing here</div>`}
      </div>`;
  }).join("");

  // drag & drop
  $$(".card", $("#board")).forEach((card) => {
    card.addEventListener("dragstart", (e) => {
      card.classList.add("dragging");
      e.dataTransfer.setData("text/plain", card.dataset.id);
      e.dataTransfer.effectAllowed = "move";
    });
    card.addEventListener("dragend", () => card.classList.remove("dragging"));
    card.addEventListener("click", () => openDrawer(card.dataset.id));
  });
  $$(".col", $("#board")).forEach((col) => {
    col.addEventListener("dragover", (e) => { e.preventDefault(); col.classList.add("drag-over"); });
    col.addEventListener("dragleave", () => col.classList.remove("drag-over"));
    col.addEventListener("drop", async (e) => {
      e.preventDefault();
      col.classList.remove("drag-over");
      const id = e.dataTransfer.getData("text/plain");
      const status = col.dataset.status;
      const f = state.data.features.find((x) => x.id === id);
      if (!f || f.status === status) return;
      const prev = f.status;
      f.status = status;      // optimistic
      renderBoard(); renderHero(); renderTiles();
      try {
        const r = await fetch("/api/roadmap/status", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project: state.project, id, status }),
        });
        const j = await r.json();
        if (!j.ok) throw new Error(j.error || "update failed");
        toast(`${id} → ${COL_NAMES[status]} · roadmap.md updated`);
      } catch (err) {
        f.status = prev;
        renderBoard(); renderHero(); renderTiles();
        toast(`Could not move ${id}: ${err.message}`, true);
      }
    });
  });
}

function cardHTML(f) {
  const blocked = f.status === "queued" && isBlocked(f);
  const mini = f.stages ? `<div class="card-mini-progress">` + f.stages.map((s) =>
    `<span class="mini-seg ${s.done ? "done" : f.currentStage === s.id ? "current" : ""}" title="${esc(s.label)}"></span>`
  ).join("") + `</div>` : "";
  return `
    <div class="card" draggable="true" data-id="${esc(f.id)}">
      <div class="card-top">
        <span class="card-id">${esc(f.id)}</span>
        <span class="card-name">${esc(f.name)}</span>
        <span class="size-chip">${esc(f.size || "?")}</span>
      </div>
      <div class="card-desc">${esc(f.oneLiner)}</div>
      ${blocked ? `<div class="card-blocked">⛔ blocked by ${esc(f.blockedBy)}</div>` : ""}
      ${f.status !== "queued" ? mini : ""}
      <div class="card-foot">
        ${f.specDir ? `<span>📁 ${esc(f.specDir.split("/").pop())}</span>` : `<span>no spec folder yet</span>`}
        ${f.lastTouched ? `<span>· ${timeAgo(f.lastTouched)}</span>` : ""}
      </div>
    </div>`;
}

// ------------------------------------------------------------ feature drawer

const DRAWER_FILES = [
  ["00-feature.md", "Brief"], ["20-stories-acs.md", "Stories"], ["20-prd.md", "PRD"],
  ["30-options.md", "Options"], ["30-design.md", "Design"], ["40-design-changes.md", "UX"],
  ["50-build-notes.md", "Build"], ["55-review.md", "Review"], ["60-test-cases.md", "QA"],
  ["70-threats.md", "Threats"], ["99-status.md", "Status"],
];

async function openDrawer(id) {
  const f = state.data.features.find((x) => x.id === id);
  if (!f) return;
  state.drawerFeature = f;
  $("#drawer-title").innerHTML = `${esc(f.id)} — ${esc(f.name)}
    <span class="status-chip ${f.status === "delivered" ? "delivered" : f.status === "in progress" ? "green" : "queued"}">${esc(f.status)}</span>`;
  $("#drawer").classList.add("open");
  $("#drawer-backdrop").classList.add("open");

  if (!f.specDir) {
    $("#drawer-tabs").innerHTML = "";
    $("#drawer-body").innerHTML = `<div class="empty-note">No spec folder yet — this feature hasn't been kicked off.
      Start it with <code>/factory-run ${esc(f.id)}</code>.</div>`;
    return;
  }
  const present = new Set((f.stages || []).flatMap((s) => []));
  // Build tabs by checking which files exist (via tree-less probe: just try to fetch on click; mark known ones from stages)
  const tabs = DRAWER_FILES.map(([file, label]) =>
    `<button class="dtab" data-file="${file}">${label}</button>`).join("");
  $("#drawer-tabs").innerHTML = tabs;
  const tabsEls = $$(".dtab");
  tabsEls.forEach((t) => t.addEventListener("click", () => selectDrawerTab(t)));
  // default tab: 99-status for delivered, otherwise the earliest file
  const preferred = f.status === "delivered" ? "99-status.md" : "00-feature.md";
  const el = tabsEls.find((t) => t.dataset.file === preferred) || tabsEls[0];
  selectDrawerTab(el);
}

async function selectDrawerTab(tabEl) {
  $$(".dtab").forEach((t) => t.classList.remove("active"));
  tabEl.classList.add("active");
  const f = state.drawerFeature;
  const p = `${f.specDir}/${tabEl.dataset.file}`;
  $("#drawer-body").innerHTML = `<div class="empty-note">loading…</div>`;
  try {
    const j = await api(`/api/file?project=${encodeURIComponent(state.project)}&path=${encodeURIComponent(p)}`);
    $("#drawer-body").innerHTML = renderMarkdown(j.content);
  } catch {
    tabEl.classList.add("missing");
    $("#drawer-body").innerHTML = `<div class="empty-note">— this stage has no output yet (${esc(tabEl.dataset.file)}) —</div>`;
  }
}

function closeDrawer() {
  $("#drawer").classList.remove("open");
  $("#drawer-backdrop").classList.remove("open");
}
$("#drawer-close").addEventListener("click", closeDrawer);
$("#drawer-backdrop").addEventListener("click", closeDrawer);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });

// ------------------------------------------------------------ explorer

function renderTree() {
  const el = $("#file-tree");
  el.innerHTML = "";
  const build = (nodes, container) => {
    for (const n of nodes) {
      const div = document.createElement("div");
      div.className = "tree-node" + (n.type === "dir" && (n.path === ".factory" || n.path === "src") ? " open" : "");
      const row = document.createElement("div");
      row.className = "tree-row";
      row.dataset.path = n.path;
      if (n.type === "dir") {
        row.innerHTML = `<span class="tree-caret">▶</span><span>📁</span><span>${esc(n.name)}</span>`;
        const kids = document.createElement("div");
        kids.className = "tree-children";
        kids.style.display = div.classList.contains("open") ? "" : "none";
        build(n.children || [], kids);
        row.addEventListener("click", () => {
          div.classList.toggle("open");
          kids.style.display = div.classList.contains("open") ? "" : "none";
        });
        div.appendChild(row); div.appendChild(kids);
      } else {
        const icon = /\.md$/.test(n.name) ? "📄" : /\.(js|ts|mjs)$/.test(n.name) ? "🟨"
          : /\.(json|yaml|yml)$/.test(n.name) ? "⚙️" : /\.html$/.test(n.name) ? "🌐" : "▫️";
        row.innerHTML = `<span class="tree-caret"></span><span>${icon}</span><span>${esc(n.name)}</span>
          <span class="tree-size">${n.size > 1024 ? Math.round(n.size / 1024) + " kb" : n.size + " b"}</span>`;
        row.addEventListener("click", () => openFile(n.path, row));
        div.appendChild(row);
      }
      container.appendChild(div);
    }
  };
  build(state.tree || [], el);
}

async function openFile(p, rowEl) {
  $$(".tree-row").forEach((r) => r.classList.remove("selected"));
  if (rowEl) rowEl.classList.add("selected");
  state.selectedFile = p;
  const viewer = $("#file-viewer");
  viewer.innerHTML = `<div class="viewer-empty">loading…</div>`;
  try {
    const j = await api(`/api/file?project=${encodeURIComponent(state.project)}&path=${encodeURIComponent(p)}`);
    const isMd = /\.md$/i.test(p);
    viewer.innerHTML = `<div class="viewer-path">${esc(p)}</div>` +
      (isMd ? renderMarkdown(j.content) : `<div class="md"><pre><code>${esc(j.content)}</code></pre></div>`);
  } catch (e) {
    viewer.innerHTML = `<div class="viewer-empty">Could not open ${esc(p)}: ${esc(e.message)}</div>`;
  }
}

// ------------------------------------------------------------ costs

function renderCosts() {
  const d = state.data;
  const rows = d.costs.rows;
  const estDollars = d.runs.length ? null : null;
  const models = [...new Set(rows.map((r) => r.model))];
  $("#cost-tiles").innerHTML = [
    tile("Total dev tokens", fmt(d.costs.totalTokens), "all metered factory steps"),
    tile("Metered steps", rows.length, `${new Set(rows.map((r) => r.feature)).size} feature(s)`),
    tile("Models used", models.length, esc(models.join(" · ") || "—")),
    tile("Costliest step", rows.length ? esc(topStep(rows).step) : "—", rows.length ? `${fmt(topStep(rows).tokens)} tokens` : ""),
  ].join("");

  // horizontal bar chart — single measure (tokens per step), single hue, direct value labels + table below
  const el = $("#cost-chart");
  if (!rows.length) { el.innerHTML = `<div class="empty-note">No metered steps yet — run a feature with /factory-run</div>`; return; }
  const sorted = [...rows].sort((a, b) => b.tokens - a.tokens);
  const max = sorted[0].tokens;
  const niceMax = niceCeil(max);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * niceMax);
  el.innerHTML = sorted.map((r) => `
    <div class="bar-row" title="${esc(r.step)} · ${esc(r.model)} · ${fmt(r.tokens)} tokens — ${esc(r.notes)}">
      <div class="bar-label">${esc(r.feature)} · ${esc(r.step)} <span class="model">(${esc(r.model)})</span></div>
      <div class="bar-track">
        ${ticks.slice(1).map((t) => `<span class="grid-line" style="left:${(t / niceMax) * 100}%"></span>`).join("")}
        <div class="bar-fill" style="width:${(r.tokens / niceMax) * 100}%"></div>
      </div>
      <div class="bar-value">${fmt(r.tokens)}</div>
    </div>`).join("") +
    `<div class="axis-row"><div></div><div class="axis-track">
      ${ticks.map((t) => `<span class="axis-tick" style="left:${(t / niceMax) * 100}%">${t >= 1000 ? Math.round(t / 1000) + "k" : t}</span>`).join("")}
    </div><div></div></div>`;

  // table
  $("#cost-table").innerHTML =
    `<thead><tr><th>Date</th><th>Feature</th><th>Step</th><th>Model</th><th class="num">Tokens</th><th>Notes</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.feature)}</td><td>${esc(r.step)}</td>
      <td>${esc(r.model)}</td><td class="num">${fmt(r.tokens)}</td><td>${esc(r.notes)}</td></tr>`).join("") +
    `<tr><td colspan="4"><strong>Total</strong></td><td class="num"><strong>${fmt(d.costs.totalTokens)}</strong></td><td></td></tr></tbody>`;
}
function topStep(rows) { return [...rows].sort((a, b) => b.tokens - a.tokens)[0]; }
function niceCeil(n) {
  const pow = Math.pow(10, Math.floor(Math.log10(n)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= n) return m * pow;
  return 10 * pow;
}

// ------------------------------------------------------------ log view

function renderLog() {
  const d = state.data;
  $("#build-log").innerHTML = d.buildLog.length
    ? d.buildLog.map((e) => `<div class="log-entry"><div class="le-head">${esc(e.heading)}</div>
        <ul>${e.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul></div>`).join("")
    : `<div class="empty-note">No deliveries yet.</div>`;

  $("#runs-list").innerHTML = d.runs.length
    ? d.runs.map((r) => `<div class="list-row" data-open="${esc(r.file)}">
        <span class="lr-title">${esc(r.title)}</span>
        ${r.totalTokens ? `<span class="hint">${esc(r.totalTokens)} tok</span>` : ""}
        ${r.outcome ? `<span class="status-chip ${r.outcome === "delivered" ? "delivered" : "open"}">${esc(r.outcome)}</span>` : ""}
      </div>`).join("")
    : `<div class="empty-note">No factory runs recorded yet.</div>`;

  $("#decisions-list").innerHTML = d.decisions.length
    ? d.decisions.map((a) => `<div class="list-row" data-open="${esc(a.file)}">
        <span class="lr-title">${esc(a.title)}</span>
        ${a.status ? `<span class="status-chip ${/accept/.test(a.status) ? "accepted" : "proposed"}">${esc(a.status)}</span>` : ""}
      </div>`).join("")
    : `<div class="empty-note">No ADRs yet.</div>`;

  $("#bugs-list").innerHTML = d.bugs.length
    ? d.bugs.map((b) => `<div class="list-row">
        <span class="lr-title">${esc(b.id)} — ${esc(b.title)}</span>
        <span class="status-chip ${b.status === "open" ? "open" : "fixed"}">${esc(b.status)}</span>
      </div>`).join("")
    : `<div class="empty-note">🎉 No bugs logged.</div>`;

  $$("[data-open]").forEach((row) => row.addEventListener("click", async () => {
    switchView("explorer");
    if (!state.tree) await loadTree();
    openFile(row.dataset.open, $(`.tree-row[data-path="${CSS.escape(row.dataset.open)}"]`));
  }));
}

// ------------------------------------------------------------ views & wiring

function renderAll() {
  renderHero();
  renderTiles();
  renderBoard();
  renderCosts();
  renderLog();
  const live = $("#live-pill");
  live.className = "live-pill " + (state.data.live.activeNow ? "active" : "idle");
  $("#live-text").textContent = state.data.live.activeNow ? "factory active" : "watching · idle";
}

function switchView(v) {
  state.view = v;
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === v));
  $$(".view").forEach((s) => s.classList.toggle("active", s.id === `view-${v}`));
  if (v === "explorer" && !state.tree) loadTree();
}
$$(".tab").forEach((t) => t.addEventListener("click", () => switchView(t.dataset.view)));

$("#project-select").addEventListener("change", (e) => {
  state.project = e.target.value;
  localStorage.setItem("factory.project", state.project);
  state.tree = null;
  state.selectedFile = null;
  refresh();
});

// live updates over SSE, with polling fallback
function connectSSE() {
  const es = new EventSource("/api/events");
  es.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === "changed") {
        refresh();
        if (state.view === "explorer") loadTree().then(() => {
          if (state.selectedFile) openFile(state.selectedFile, $(`.tree-row[data-path="${CSS.escape(state.selectedFile)}"]`));
        });
      }
    } catch {}
  };
  es.onerror = () => {
    $("#live-pill").className = "live-pill error";
    $("#live-text").textContent = "reconnecting…";
  };
}
setInterval(refresh, 60_000); // safety net

// boot
(async function boot() {
  try {
    const p = await loadProjects();
    if (!p) {
      $("#hero").innerHTML = `<div class="hero"><div class="hero-title">No factory projects found</div>
        <div class="hero-sub">Put a project with a <code>.factory/</code> folder next to <code>factory-dashboard/</code>.</div></div>`;
      return;
    }
    await refresh();
    connectSSE();
  } catch (e) {
    toast(`Startup failed: ${e.message}`, true);
  }
})();
