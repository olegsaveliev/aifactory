# 🏭 Factory Dashboard

A local web dashboard for tracking this factory project — live status, an interactive
feature board, a file explorer, and dev-cost metering. **Zero dependencies** (Node built-ins
+ vanilla JS, same "no framework" ethos as the factory), so it works on a fresh clone
before `npm install` has ever run.

## Start it

```bash
npm run factory        # → http://localhost:4700
# or directly:
node tools/dashboard/server.js
```

Requires Node ≥ 20 (for recursive file watching). Binds to `127.0.0.1` only.

## What it shows

| Tab | Contents |
|-----|----------|
| **Factory** | "Now running" hero with a live pipeline stepper (Kickoff → PRD → … → Wrap), stat tiles, and the **interactive kanban board** |
| **Explorer** | Full file tree (`.factory/`, `src/`, `tests/`, …) with rendered markdown |
| **Costs** | Dev cost per pipeline step (from `.factory/dev-cost.md`) — chart + table |
| **Log** | Build log, factory run records, ADRs, and the bug register |

## How it works

- **Live updates** — the server watches the project with `fs.watch` and pushes changes to
  the browser over Server-Sent Events. When a factory run writes a stage file, the page
  updates within a second — no manual refresh.
- **Interactive board** — drag a feature card between *Queued / In progress / Delivered*.
  The drop **writes the new status back into `.factory/roadmap.md`** — the roadmap stays
  the single source of truth; the board never stores state of its own.
- **Pipeline detection** — a feature's stage progress is derived from which output files
  exist in `.factory/features/<id>/` (`00-feature.md` = kickoff done, `50-build-notes.md`
  = engineering done, …). No extra bookkeeping for the pipeline to maintain.

## Modes

| Mode | How | What it serves |
|------|-----|----------------|
| **This project** (default) | `npm run factory` | The repo this file lives in |
| **Control tower** | `FACTORY_BASE=~/projects node tools/dashboard/server.js` | Every folder under `FACTORY_BASE` containing a `.factory/` — with a project switcher |

| Env var | Default | Meaning |
|---------|---------|---------|
| `PORT` | `4700` | HTTP port (localhost only) |
| `FACTORY_BASE` | *(unset)* | Opt into multi-project mode, scanning this folder |
