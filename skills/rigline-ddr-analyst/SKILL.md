---
name: rigline-ddr-analyst
description: Analyzes Daily Drilling Reports (DDRs) in PDF, Excel, Word, and CSV formats to extract drilling operations, calculate API RP 9B ton-miles, track drilling line slip & cut events, monitor cut-off thresholds, and manage RigLine Pro securely via MCP or CLI.
---

# RigLine Pro DDR Analyst & Control Workflow

You are connected to **RigLine Pro** via its MCP server (`rigline-mcp`) or CLI (`rigline`). Follow this safe, chunked workflow whenever ingesting reports (e.g., 50–80+ Daily Drilling Reports), auditing logbooks, configuring alerts, or generating reports.

## 1. Safety First & Mode Awareness
- Inspect the workspace first using `list_workspaces` and `list_rigs_reels`. If multiple rigs/reels exist, confirm or select the active workspace/rig/reel with `select_context`.
- **Default Safety Mode is `smart_safe`**: any bulk batch (> 5 items) or DDR import (`ddr_reconcile_and_stage`) is automatically written to a **Staged Batch** (`stagedBatches`), NOT directly into production logbooks, until reviewed or committed.
- Never bypass safety checks unless the user explicitly runs in `autopilot` mode.
- Every committed agent batch produces an `AgentAuditEntry` supporting 1-click full rollback (`rollback_agent_batch`).

## 2. Standard 80-DDR Bulk Ingestion Protocol
When the user provides a folder or large list of DDR files (e.g., 80 PDF/Excel/Word/CSV files):

1. **Discover & Inspect (`ddr_inspect_files`)**:
   - Scan the directory or file list to check format, file size, and whether PDFs contain extractable text or scanned images (`requiresVision`).
   - Do **not** try to extract all 80 files in a single tool call.

2. **Chunked Extraction (`ddr_extract_chunk`)**:
   - Process files in chunks of **`10`** files (`offset: 0, limit: 10`, then `10, 10`, ...).
   - For files flagged `isScannedPdf: true`, inspect original scanned pages explicitly before feeding structured rows into reconciliation.
   - Look for:
     - **Operations**: Round Trip (`round_trip`), Short Trip (`short_trip`), Drilling (`drilling`), Coring (`coring`), Casing (`casing`), Jarring/Fishing (`jarring_fishing`), Custom (`custom`). Extract Date/Time, Tour (`day`/`night`), Depth From (`depthFrom`), Depth To (`depthTo`), Mud Weight (`mudWeight`), Block Weight (`travelingBlockWeight`), Pipe Weight (`drillPipeWeight`), Excess BHA Weight (`excessBhaWeight`), or BHA sections (`bhaSections`).
     - **Slip & Cut Events**: Slipped length (`slippedLength`), Cut length (`cutLength`), Action (`slip` vs `slip_and_cut`), Notes.
     - **Drill Line / Reel Inventory Checks**: Stated remaining line length (`reportedRemainingLength`) or daily/cumulative Ton-Miles in the DDR summary.

3. **Reconcile & Stage (`ddr_reconcile_and_stage`)**:
   - Feed all extracted days plus `rigId` and `reelId` into `ddr_reconcile_and_stage`.
   - The reconciler automatically:
     - Computes independent **API RP 9B Ton-Miles** (`calculateOperationTonMiles`) and flags discrepancies (`TON_MILE_DELTA`).
     - Deduplicates against existing logbook records (`dedupeHash`).
     - Detects **DDR Date Gaps** (`DDR_GAP`), **Depth Regressions** (`DEPTH_REGRESSION`), **Missing Mud Weight** (`MISSING_MUD_WEIGHT`), **Suspected Missing Cut** (`MISSING_CUT_SUSPECTED`), **Reel Remaining Length Mismatch** (`REEL_LENGTH_MISMATCH`), and **Low Safety Design Factor** (`LOW_DESIGN_FACTOR`).
   - Always present the reconciliation summary to the user:
     - Clean operations & slip/cut counts
     - Skipped duplicates
     - List of anomalies with severity and suggested fixes
     - Before/After reel cumulative Ton-Miles and Remaining Length

4. **Commit or Rollback (`commit_staged_batch` / `rollback_agent_batch`)**:
   - Ask the user for confirmation before calling `commit_staged_batch` (or let them review inside RigLine Pro's Staging Review modal).
   - After commit, use `analyze_reel_performance` and `list_alerts` to check if any cut-off threshold or burn-rate warning was crossed.

## 3. Alerts, Analytics & Official Reports
- **Analytics**: Call `analyze_reel_performance` for 7-day / 30-day average daily TM burn rate, days-to-next-cut forecast, and tour breakdown; call `audit_logbook_integrity` for API RP 9B integrity audit.
- **Alerts & Webhooks**: Use `upsert_alert_rule` to set cutoff % thresholds (`cut_threshold`), slip % (`slip_threshold`), inactivity reminders (`inactivity_reminder`), low reserve (`reserve_low`), or forecast alerts (`forecast_days`), and `list_alerts` / `manage_alert` to inspect or resolve active alerts.
- **Official Reports**: Call `generate_official_report` with format `'pdf'` (vector Chromium/Electron PDF), `'excel'` (4-sheet `.xlsx`), or `'markdown'`.
- **Desktop App Control**: When RigLine Pro Desktop is running on the same PC, use `app_control` (`navigate`, `select_rig`, `select_reel`, `open_staging_review`, `show_toast`) to focus the relevant view and notify the user.
