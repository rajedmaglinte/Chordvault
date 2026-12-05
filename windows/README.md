# ChordVault on a Windows PC (church hub)

Runs ChordVault in the background on a Windows PC so phones on the same Wi-Fi can use it,
including live leader sync, with no internet needed.

## One-time setup

1. Install **Node.js 24** (the `x64.msi` from https://nodejs.org/dist/latest-v24.x/).
   Not a newer version: nodejs.org's big "LTS" button may now give Node 26, which ChordVault's
   database add-on may not support yet. If Node 26 is installed, uninstall it first (Settings > Apps).
   No Python or build tools are needed: if the database add-on cannot be installed, ChordVault
   uses the SQLite database built into Node.js instead.
2. Double-click **`windows\Setup ChordVault.cmd`** (type "Windows Command Script"; not `ChordVault.ps1`,
   which only opens in Notepad). It needs the internet once, to download ChordVault's packages.
   - Creates `.env` with a random secret (so sign-ins survive restarts), installs packages if needed.
   - Adds desktop icons: **Start ChordVault**, **Stop ChordVault**, **ChordVault Status**.
   - Makes ChordVault start by itself (silently) when you log in to Windows.
   - Asks once for administrator permission to allow port 3100 in Windows Firewall.
3. Set Windows **Sleep** to **Never** while plugged in (Settings > System > Power).

## Every day

Nothing: it starts with Windows. If it did not, double-click **Start ChordVault**
(or `windows\Start ChordVault.cmd`). **ChordVault Status** shows the address phones open.

## Notes

- Logs: `logs\server.log` (previous run: `server.log.previous`).
- Data: `data\chordvault.db`. Copy the `data` folder and `.env` to move or back up.
- Stop starting with Windows: `powershell -ExecutionPolicy Bypass -File windows\ChordVault.ps1 remove-autostart`.
- Over plain `http://` on the LAN, offline downloads, installing as an app and "keep screen on"
  are unavailable (browsers require HTTPS for those). Everything else works.
