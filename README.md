# RigLine Pro

**API RP 9B Drilling Line Ton-Mile & Slip-and-Cut Manager for Windows & Android**

> **ريج لاين برو (RigLine Pro)** — تطبيق هندسي احترافي لحساب وإدارة **الطن-ميل (Ton-Miles)** وبرامج **السحب والقص (Slip & Cut)** لحبال الحفر طبقاً لمعيار **API RP 9B**، يعمل دون اتصال بالإنترنت مع مزامنة فورية لفرق العمل عبر السحابة، ويدعم اللغتين العربية والإنجليزية والوحدات الأمريكية (API) والمترية (SI) وتقارير PDF وExcel الرسمية.

---

## Direct Downloads | التحميل المباشر

Download the latest signed installers directly from GitHub Releases:

👉 **[Download Latest Release (`v2.0.0+`)](https://github.com/aliazizdbab/rigline-pro/releases/latest)**

- **Windows (64-bit Installer + Bundled MCP & CLI)**: `RigLine-Pro-Setup-<version>.exe`
- **Android (Signed Release APK)**: `RigLine-Pro-<version>.apk`
- **Standalone Multi-OS MCP & CLI Bundle (Linux / macOS / Windows)**: `rigline-agent-<version>.tgz`

---

## Key Features

### Engineering Engine (API RP 9B)
- **Complete Operation Coverage**: Round Trip (full & one-way `0.5×`), Drilling (`3×` / `2×`), Coring (`2×`), Casing (`0.5×`), Short / Wiper Trips, Jarring & Fishing Stroke Cycles, and Custom/Manual entries.
- **Multi-Section BHA Builder & Presets**: Drill Pipe, HWDP, Drill Collars, and fixed-weight tools with automatic shallow-depth bottom-up pro-rating so excess buoyed BHA weight ($C$) is never overestimated.
- **API RP 9B Slip & Cut Program Configurator**: Standard wire rope specifications (`1"` to `2"`, EIPS & EEIPS IWRC), safety factor curves (`3.0`–`5.0`), derrick-height cut-off guidelines, drum-lap circumference crossover warning (`±0.15` laps), reserve line alerts, and deterministic chronological log replay.
- **Dual Unit System**: Canonical API RP 9B imperial storage (`ft`, `lb/ft`, `lbs`, `ppg`, `Ton-Miles`) with instant lossless conversion to Metric SI (`m`, `kg/m`, `kg`/`t`, `SG`, `Tonne-km`).

### Offline-First Rig Operations & Team Sync
- **Works 100% Offline**: Local IndexedDB persistence in Guest Mode plus persistent multi-tab Firestore offline cache when signed into a Cloud Team Workspace.
- **Role-Based Team Workspaces**: Create rig workspaces, invite crew members via invite codes, and manage `Admin`, `Editor`, and `Viewer` permissions with Email/Password or Google Sign-In.
- **Bilingual UI & Official Reports**: Full English (LTR) and Arabic (RTL) interface, Dark/Light industrial themes, printable A4 vector PDF Reports (via headless Chromium on Windows Desktop or standalone CLI), Multi-Sheet Excel (`.xlsx`) exports, and JSON backup/restore.

### v2.0.0 AI Agent Control (MCP Server & CLI), 80+ DDR Ingestion & Alerts
- **Dual MCP (`rigline-mcp`) & CLI (`rigline`)**: 31 Zod-validated MCP tools, 6 resources, 4 workflow prompts, and full CLI parity supporting `stdio`, Streamable HTTP (Bearer-secured), Direct Cloud Firestore REST, Local Electron Bridge (`127.0.0.1:17892` with `X-RigLine-Token`), and Offline Local Mirror.
- **80+ Daily Drilling Report (DDR) Bulk Ingestion**: Parses `.pdf` (with scanned-page OCR flagging), `.xlsx`/`.xls`, `.docx`, and `.csv` in 10-file chunks, recalculates API RP 9B Ton-Miles independently, deduplicates entries, and flags date gaps, depth regressions, missing cuts, and reel length mismatches.
- **3 Safety Modes & 1-Click Rollback**: `smart_safe` (stages bulk/DDR changes in a Staging Review Queue), `autopilot`, and `read_only`, with full `AgentAuditEntry` snapshots for instant rollback.
- **Alerts, Scheduled Reminders & External Webhooks**: Configurable API RP 9B cutoff thresholds, low reserve warnings, inactivity reminders, native Windows/Android OS notifications, and SSRF-safe Telegram, Slack, Microsoft Teams, and custom HTTPS webhooks.
- **RFC 8252 Native Google Sign-In**: System browser loopback OAuth on Windows Electron and native AndroidX Credential Manager (`RiglineGoogleAuth`) on Android.

### AI Quick Start
```bash
# Bundled automatically into user PATH by the Windows installer, or run from rigline-agent-<version>.tgz:
rigline login
rigline calc --type round_trip --to 10000 --json
rigline ddr inspect ./daily_reports
rigline-mcp          # Connect Antigravity / Claude Desktop / Cursor / VS Code / Gemini CLI via stdio
```

---

## Direct Auto-Updates (Windows & Android)

RigLine Pro updates directly from [GitHub Releases](https://github.com/aliazizdbab/rigline-pro/releases) with zero app-store delay:

- **Windows (Electron + `electron-updater`)**: Automatically checks `latest.yml` on GitHub Releases (silently when online, safe no-op when offline at the rig). Downloads the verified NSIS update in-app with live progress and installs cleanly on restart.
- **Android (Capacitor + native `RiglineUpdater` plugin)**: Queries `android-latest.json` from GitHub Releases, streams the signed APK with live progress, verifies its **SHA-256 checksum**, guides through Android's "Install unknown apps" permission if needed, and launches the system PackageInstaller seamlessly — signed with a persistent release keystore so updates preserve all local data.

---

## Local Development & Build Commands

### Prerequisites
- **Node.js 24+** (`npm 10+`)
- **Android builds**: Android Studio / Android SDK + JDK 21 (auto-provisioned via Gradle Foojay toolchain if absent)

### Run & Test
```bash
npm install
npm run dev          # Start Vite dev server
npm run typecheck    # TypeScript strict check (tsc --noEmit)
npm test             # Run Vitest API RP 9B & service test suite
npm run build        # Build production web bundle into dist/
```

### Build Windows Desktop Installer
```bash
npm run electron:build
# Outputs:
#   release/RigLine-Pro-Setup-<version>.exe
#   release/RigLine-Pro-Setup-<version>.exe.blockmap
#   release/latest.yml
```

### Build Signed Android Release APK
```bash
npm run android:sync
cd android
# PowerShell:
.\gradlew.bat assembleRelease "-PversionName=1.0.0" "-PversionCode=10000" --no-daemon
# Outputs:
#   android/app/build/outputs/apk/release/app-release.apk
```

---

## Publishing a New Release (CI/CD)

The GitHub Actions workflow [`.github/workflows/release.yml`](.github/workflows/release.yml) automatically builds and signs both the Windows NSIS installer and the Android Release APK and publishes them to GitHub Releases whenever a semantic version tag (`v*`) is pushed:

1. Bump `"version"` in `package.json` (and `APP_VERSION` in `src/services/updater.ts`).
2. Commit your changes to `main`.
3. Tag and push:
   ```bash
   git tag v1.0.1
   git push origin main --tags
   # or push the tag directly:
   git push origin v1.0.1
   ```
4. GitHub Actions runs `build-windows` and `build-android` in parallel, then publishes `RigLine-Pro-Setup-<version>.exe`, `latest.yml`, `*.blockmap`, `RigLine-Pro-<version>.apk`, and `android-latest.json` to the new GitHub Release.
