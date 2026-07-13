// Factory Dashboard — local tracking app for this AI Factory project.
// Zero runtime dependencies: built-in http + fs only (same ethos as the factory itself).
// Default (self-serve) mode: serves the project this file lives in (walks up to the
// repo root containing `.factory/`). Set FACTORY_BASE=<folder> to instead discover and
// switch between every project under that folder that contains a `.factory/` — a
// "control tower" over multiple factory clones. Watches files and pushes updates via SSE.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const BASE_DIR = process.env.FACTORY_BASE ? path.resolve(process.env.FACTORY_BASE) : null;
const PORT = Number(process.env.PORT || 4700);

const IGNORE_DIRS = new Set(["node_modules", ".git", ".DS_Store"]);

// ---------------------------------------------------------------- discovery

function findSelfRoot() {
  // Walk up from tools/dashboard/ to the repo root that owns a .factory/.
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, ".factory"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function discoverProjects() {
  if (!BASE_DIR) {
    const root = findSelfRoot();
    return root ? [{ id: path.basename(root), root }] : [];
  }
  const projects = [];
  let entries = [];
  try { entries = fs.readdirSync(BASE_DIR, { withFileTypes: true }); } catch { return projects; }
  for (const e of entries) {
    if (!e.isDirectory() || IGNORE_DIRS.has(e.name) || e.name.startsWith(".")) continue;
    const root = path.join(BASE_DIR, e.name);
    if (fs.existsSync(path.join(root, ".factory"))) {
      projects.push({ id: e.name, root });
    }
  }
  return projects;
}

function projectRoot(id) {
  const p = discoverProjects().find((p) => p.id === id);
  return p ? p.root : null;
}

// ---------------------------------------------------------------- helpers

function readFileSafe(p) {
  try { return fs.readFileSync(p, "utf8"); } catch { return null; }
}

function listDirSafe(p) {
  try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; }
}

// Resolve a client-supplied relative path inside a project root; null if it escapes.
function safeResolve(root, rel) {
  const abs = path.resolve(root, rel || ".");
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

function splitTableRow(line) {
  // "| a | b |" -> ["a","b"]
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((c) => c.trim());
}

function stripComments(s) {
  return s.replace(/<!--[\s\S]*?-->/g, "");
}

function stripMd(s) {
  return s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*([^*]*)\*\*/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

// ---------------------------------------------------------------- pipeline stages

const STAGES = [
  { id: "kickoff", label: "Kickoff", files: ["00-feature.md"], conditional: false },
  { id: "prod-ba", label: "Stories & PRD", files: ["20-stories-acs.md", "20-prd.md"], conditional: false },
  { id: "architecture", label: "Architecture", files: ["30-design.md", "30-options.md"], conditional: true },
  { id: "ux-design", label: "UX design", files: ["40-design-changes.md"], conditional: true },
  { id: "engineering", label: "Engineering", files: ["50-build-notes.md"], conditional: false },
  { id: "reviewer", label: "Review", files: ["55-review.md"], conditional: false },
  { id: "qa", label: "QA", files: ["60-test-cases.md"], conditional: false },
  { id: "threat-model", label: "Threat model", files: ["70-threats.md"], conditional: true },
  { id: "delivery-pm", label: "Wrap", files: ["99-status.md"], conditional: false },
];

function featureStages(featureDir, delivered) {
  const present = new Set(listDirSafe(featureDir).map((e) => e.name));
  let newestMtime = 0;
  for (const name of present) {
    try {
      const m = fs.statSync(path.join(featureDir, name)).mtimeMs;
      if (m > newestMtime) newestMtime = m;
    } catch {}
  }
  const stages = STAGES.map((s) => ({
    id: s.id,
    label: s.label,
    conditional: s.conditional,
    done: s.files.some((f) => present.has(f)),
  }));
  // current stage = first required (or started-conditional) stage that isn't done
  let current = null;
  if (!delivered) {
    for (const s of stages) {
      if (!s.done && !s.conditional) { current = s.id; break; }
    }
  }
  return { stages, current, newestMtime };
}

// ---------------------------------------------------------------- parsers

function parseRoadmap(root) {
  const text = readFileSafe(path.join(root, ".factory", "roadmap.md"));
  const features = [];
  if (!text) return features;
  const lines = text.split("\n");
  let inMain = true; // stop at "## GitHub Issues" or "## Parked"
  for (const line of lines) {
    if (/^##\s/.test(line)) inMain = /roadmap/i.test(line);
    if (!inMain || !line.trim().startsWith("|")) continue;
    const cells = splitTableRow(line);
    if (cells.length < 5 || !/^\d+$/.test(cells[0])) continue;
    features.push({
      id: cells[0],
      name: stripMd(cells[1]),
      oneLiner: stripMd(cells[2] || ""),
      size: cells[3] || "",
      status: (cells[4] || "").toLowerCase().replace(/\*/g, "").trim(),
      blockedBy: stripMd(cells[5] || "").replace(/^[—-]$/, ""),
    });
  }
  return features;
}

function findFeatureDir(root, id) {
  const featuresDir = path.join(root, ".factory", "features");
  const entry = listDirSafe(featuresDir).find(
    (e) => e.isDirectory() && e.name.startsWith(id + "-")
  );
  return entry ? path.join(featuresDir, entry.name) : null;
}

function parseManifest(root) {
  const text = readFileSafe(path.join(root, ".factory", "manifest.md")) || "";
  const version = (text.match(/\*\*Current version:\*\*\s*(.+)/) || [])[1] || "";
  const updated = (text.match(/\*\*Last updated:\*\*\s*(.+)/) || [])[1] || "";
  return { version: version.trim(), updated: updated.trim() };
}

function parseProjectMd(root) {
  const text = readFileSafe(path.join(root, "PROJECT.md")) || "";
  const title = (text.match(/^#\s+(.+)/m) || [])[1] || "";
  const what = (text.match(/\*\*What it is:\*\*\s*([\s\S]*?)(?:\n\n|\n\*\*)/) || [])[1] || "";
  return { title: stripMd(title).trim(), what: stripMd(what).replace(/\s+/g, " ").trim() };
}

function parseDevCost(root) {
  const text = readFileSafe(path.join(root, ".factory", "dev-cost.md"));
  const rows = [];
  if (!text) return { rows, totalTokens: 0 };
  let totalTokens = 0;
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("|")) continue;
    const cells = splitTableRow(line);
    if (cells.length < 5 || !/^\d{4}-\d{2}-\d{2}$/.test(cells[0])) continue;
    const step = stripMd(cells[2]);
    const tokens = Number((cells[4] || "").replace(/[^\d]/g, "")) || 0;
    if (/total/i.test(step)) continue;
    rows.push({ date: cells[0], feature: cells[1], step, model: cells[3], tokens, notes: stripMd(cells[5] || "") });
    totalTokens += tokens;
  }
  return { rows, totalTokens };
}

function parseBugs(root) {
  const text = stripComments(readFileSafe(path.join(root, ".factory", "bugs.md")) || "");
  const bugs = [];
  const re = /^##\s+(BUG-\d+)\s*[—-]\s*(.+)$/gm;
  let m;
  while ((m = re.exec(text))) {
    const tail = text.slice(m.index, m.index + 500);
    const status = (tail.match(/\*\*Status:\*\*\s*(\w+)/) || [])[1] || "open";
    bugs.push({ id: m[1], title: stripMd(m[2]), status: status.toLowerCase() });
  }
  return bugs;
}

function parseDecisions(root) {
  const dir = path.join(root, ".factory", "decisions");
  const decisions = [];
  for (const e of listDirSafe(dir)) {
    if (!e.isFile() || !/^\d+-.*\.md$/.test(e.name)) continue;
    const text = readFileSafe(path.join(dir, e.name)) || "";
    const title = (text.match(/^#\s+(.+)/m) || [])[1] || e.name;
    const status =
      (text.match(/\*\*Status:?\*\*:?\s*([A-Za-z ]+)/i) || text.match(/^Status:?\s*([A-Za-z ]+)/im) || [])[1] ||
      (/(accepted)/i.test(title) ? "accepted" : "");
    decisions.push({
      file: `.factory/decisions/${e.name}`,
      name: e.name,
      title: stripMd(title).trim(),
      status: status.trim().toLowerCase().split(/\s{2,}|·/)[0],
    });
  }
  return decisions.sort((a, b) => a.name.localeCompare(b.name));
}

function parseBuildLog(root) {
  const text = stripComments(readFileSafe(path.join(root, ".factory", "build-log.md")) || "");
  const entries = [];
  const re = /^##\s+(.+)$/gm;
  const matches = [...text.matchAll(re)];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const body = text
      .slice(start, end)
      .split("\n")
      .filter((l) => l.trim().startsWith("-"))
      .map((l) => stripMd(l.trim().replace(/^-\s*/, "")));
    entries.push({ heading: stripMd(matches[i][1]), bullets: body });
  }
  return entries;
}

function parseRuns(root) {
  const dir = path.join(root, ".factory", "runs");
  const runs = [];
  for (const e of listDirSafe(dir)) {
    if (!e.isFile() || !/^\d+-.*\.md$/.test(e.name)) continue;
    const text = readFileSafe(path.join(dir, e.name)) || "";
    const title = (text.match(/^#\s+(.+)/m) || [])[1] || e.name;
    const outcome = (text.match(/^-\s+\*\*(delivered|aborted|paused)\*\*/im) || [])[1] || "";
    const total = (text.match(/\*\*Total\*\*[^|]*\|[^|]*\|\s*\*\*([\d,]+)\*\*/) || [])[1] || "";
    runs.push({ file: `.factory/runs/${e.name}`, name: e.name, title: stripMd(title), outcome, totalTokens: total });
  }
  return runs.sort((a, b) => b.name.localeCompare(a.name));
}

// ---------------------------------------------------------------- activity

function walkRecent(root, out, dir, depth) {
  if (depth > 6) return;
  for (const e of listDirSafe(dir)) {
    if (IGNORE_DIRS.has(e.name) || e.name === ".DS_Store") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === ".git") continue;
      walkRecent(root, out, p, depth + 1);
    } else if (e.isFile()) {
      try {
        const st = fs.statSync(p);
        out.push({ path: path.relative(root, p), mtime: st.mtimeMs });
      } catch {}
    }
  }
}

function recentActivity(root) {
  const out = [];
  walkRecent(root, out, root, 0);
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, 25);
}

// ---------------------------------------------------------------- state

function buildState(id) {
  const root = projectRoot(id);
  if (!root) return null;
  const roadmap = parseRoadmap(root);
  const features = roadmap.map((f) => {
    const dir = findFeatureDir(root, f.id);
    const delivered = f.status === "delivered";
    const prog = dir ? featureStages(dir, delivered) : { stages: null, current: null, newestMtime: 0 };
    return {
      ...f,
      specDir: dir ? path.relative(root, dir) : null,
      stages: prog.stages,
      currentStage: f.status === "in progress" ? prog.current : null,
      lastTouched: prog.newestMtime || null,
    };
  });
  const activity = recentActivity(root);
  const now = Date.now();
  const ACTIVE_WINDOW_MS = 10 * 60 * 1000;
  const activeFiles = activity.filter((a) => now - a.mtime < ACTIVE_WINDOW_MS);
  return {
    id,
    generatedAt: now,
    project: parseProjectMd(root),
    manifest: parseManifest(root),
    features,
    costs: parseDevCost(root),
    bugs: parseBugs(root),
    decisions: parseDecisions(root),
    buildLog: parseBuildLog(root),
    runs: parseRuns(root),
    activity,
    live: { activeNow: activeFiles.length > 0, activeFiles: activeFiles.slice(0, 8) },
  };
}

// ---------------------------------------------------------------- file tree & file API

function buildTree(root, dir, depth) {
  if (depth > 8) return [];
  const nodes = [];
  for (const e of listDirSafe(dir)) {
    if (e.name === ".DS_Store" || e.name === ".git" || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      nodes.push({ name: e.name, type: "dir", path: path.relative(root, p), children: buildTree(root, p, depth + 1) });
    } else if (e.isFile()) {
      let size = 0;
      try { size = fs.statSync(p).size; } catch {}
      nodes.push({ name: e.name, type: "file", path: path.relative(root, p), size });
    }
  }
  nodes.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1));
  return nodes;
}

// ---------------------------------------------------------------- roadmap write-back (kanban drag & drop)

const VALID_STATUSES = new Set(["queued", "in progress", "delivered"]);

function updateRoadmapStatus(root, featureId, newStatus) {
  if (!VALID_STATUSES.has(newStatus)) return { ok: false, error: "invalid status" };
  const file = path.join(root, ".factory", "roadmap.md");
  const text = readFileSafe(file);
  if (!text) return { ok: false, error: "roadmap.md not found" };
  const lines = text.split("\n");
  let changed = false;
  let inMain = true;
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) inMain = /roadmap/i.test(lines[i]);
    if (!inMain || !lines[i].trim().startsWith("|")) continue;
    const cells = splitTableRow(lines[i]);
    if (cells.length < 5 || cells[0] !== featureId) continue;
    // Replace the 5th cell (Status) in the raw line, preserving other cells verbatim.
    const rawCells = lines[i].trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
    rawCells[4] = ` ${newStatus} `;
    lines[i] = "|" + rawCells.join("|") + "|";
    changed = true;
    break;
  }
  if (!changed) return { ok: false, error: `feature ${featureId} not found in roadmap` };
  fs.writeFileSync(file, lines.join("\n"));
  return { ok: true };
}

// ---------------------------------------------------------------- SSE + watching

const sseClients = new Set();
let notifyTimer = null;

function notifyClients() {
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => {
    for (const res of sseClients) {
      try { res.write(`data: ${JSON.stringify({ type: "changed", at: Date.now() })}\n\n`); } catch {}
    }
  }, 400); // debounce bursts of writes
}

const watchers = new Map();

function ensureWatchers() {
  for (const p of discoverProjects()) {
    if (watchers.has(p.root)) continue;
    try {
      const w = fs.watch(p.root, { recursive: true }, (_event, filename) => {
        if (!filename) return notifyClients();
        const parts = String(filename).split(path.sep);
        if (parts.some((seg) => IGNORE_DIRS.has(seg) || seg === ".git" || seg === ".DS_Store")) return;
        notifyClients();
      });
      watchers.set(p.root, w);
    } catch {}
  }
}
ensureWatchers();
setInterval(ensureWatchers, 30_000); // pick up newly created projects

// ---------------------------------------------------------------- http server

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

function serveStatic(res, rel) {
  const abs = safeResolve(PUBLIC_DIR, rel);
  if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    res.writeHead(404); res.end("not found"); return;
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(abs)] || "application/octet-stream" });
  res.end(fs.readFileSync(abs));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const p = url.pathname;

  try {
    if (p === "/" || p === "/index.html") return serveStatic(res, "index.html");
    if (p.startsWith("/public/")) return serveStatic(res, p.slice("/public/".length));
    if (p === "/app.js" || p === "/styles.css") return serveStatic(res, p.slice(1));

    if (p === "/api/projects") {
      return sendJSON(res, 200, discoverProjects().map((x) => ({ id: x.id })));
    }

    if (p === "/api/state") {
      const id = url.searchParams.get("project") || (discoverProjects()[0] || {}).id;
      const state = id ? buildState(id) : null;
      if (!state) return sendJSON(res, 404, { error: "no factory project found" });
      return sendJSON(res, 200, state);
    }

    if (p === "/api/tree") {
      const id = url.searchParams.get("project");
      const root = projectRoot(id);
      if (!root) return sendJSON(res, 404, { error: "unknown project" });
      return sendJSON(res, 200, buildTree(root, root, 0));
    }

    if (p === "/api/file") {
      const id = url.searchParams.get("project");
      const root = projectRoot(id);
      if (!root) return sendJSON(res, 404, { error: "unknown project" });
      const abs = safeResolve(root, url.searchParams.get("path") || "");
      if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isFile())
        return sendJSON(res, 404, { error: "file not found" });
      if (fs.statSync(abs).size > 2_000_000) return sendJSON(res, 413, { error: "file too large" });
      return sendJSON(res, 200, { path: url.searchParams.get("path"), content: readFileSafe(abs) });
    }

    if (p === "/api/roadmap/status" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => { body += c; if (body.length > 10_000) req.destroy(); });
      req.on("end", () => {
        try {
          const { project, id, status } = JSON.parse(body || "{}");
          const root = projectRoot(project);
          if (!root) return sendJSON(res, 404, { error: "unknown project" });
          const result = updateRoadmapStatus(root, String(id), String(status).toLowerCase());
          return sendJSON(res, result.ok ? 200 : 400, result);
        } catch (e) {
          return sendJSON(res, 400, { error: String(e.message || e) });
        }
      });
      return;
    }

    if (p === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify({ type: "hello" })}\n\n`);
      sseClients.add(res);
      const ping = setInterval(() => { try { res.write(": ping\n\n"); } catch {} }, 25_000);
      req.on("close", () => { clearInterval(ping); sseClients.delete(res); });
      return;
    }

    res.writeHead(404); res.end("not found");
  } catch (e) {
    sendJSON(res, 500, { error: String(e.message || e) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  const found = discoverProjects();
  const projects = found.map((x) => x.id).join(", ") || "(none found)";
  console.log(`Factory Dashboard → http://localhost:${PORT}`);
  console.log(BASE_DIR
    ? `Mode: multi-project · watching ${BASE_DIR}`
    : `Mode: this project · ${found[0] ? found[0].root : "no .factory/ found above " + __dirname}`);
  console.log(`Projects: ${projects}`);
});
