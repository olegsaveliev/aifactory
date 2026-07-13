---
description: Start the local factory dashboard (pipeline view, kanban board, costs) and open it in the browser.
---

Start the factory dashboard for this project.

1. Run the server **in the background** (it is long-running — do not block on it):
   `node tools/dashboard/server.js`
   - If port 4700 is already in use, a dashboard is probably running — skip starting a second one.
   - The dashboard is dependency-free; no `npm install` is needed.
2. Open it for the human: `open http://localhost:4700` (macOS) / `xdg-open` (Linux).
3. Tell them what they're looking at, briefly: the **Factory** tab shows what's running now
   (pipeline stepper) and the drag-and-drop feature board (drops write back to
   `.factory/roadmap.md`); **Explorer** browses all project files; **Costs** shows per-step
   token metering from `dev-cost.md`; **Log** shows build log, runs, ADRs, and bugs.
   It live-updates whenever factory files change — no refresh needed.
