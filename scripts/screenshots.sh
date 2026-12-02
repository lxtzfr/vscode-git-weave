#!/usr/bin/env bash
# The showcase page's screenshots (docs/), without touching anything: rebuilds the demo workspace (demo-repo.sh),
# opens it in a VS Code of its own (fresh profile, no other extension, this checkout's Git Weave) where
# screenshots/driver plays the scenes and captures them, then quits. Windows only (screenshots/window.ps1). Don't touch
# the mouse while it runs (~30 s).
#   scripts/screenshots.sh [out]    (default: docs/screenshots)
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(dirname "$HERE")"
DEMO="$(cd "$REPO/../.." && pwd)/git-weave-demo"
OUT="${1:-$REPO/docs/screenshots}"
PROFILE="$DEMO/profile"

# A downloaded update waiting for VS Code to restart refuses every new instance ("Code is currently being updated").
if tasklist //FI "IMAGENAME eq CodeSetup*" 2>/dev/null | grep -qi codesetup; then
  echo "[shots] a VS Code update is pending: restart VS Code to install it, then run this again" >&2
  exit 1
fi

"$HERE/demo-repo.sh" "$DEMO"
mkdir -p "$OUT" "$PROFILE/data/User"
cat >"$PROFILE/data/User/settings.json" <<'EOF'
{
  "workbench.colorTheme": "Default Dark Modern",
  "workbench.startupEditor": "none",
  "workbench.tips.enabled": false,
  "workbench.layoutControl.enabled": false,
  "workbench.secondarySideBar.defaultVisibility": "hidden",
  "window.commandCenter": false,
  "window.restoreWindows": "none",
  "security.workspace.trust.enabled": false,
  "update.mode": "none",
  "update.showReleaseNotes": false,
  "extensions.ignoreRecommendations": true,
  "telemetry.telemetryLevel": "off",
  "chat.disableAIFeatures": true,
  "git.autofetch": false,
  "git.openRepositoryInParentFolders": "never",
  "editor.minimap.enabled": false
}
EOF

echo "[shots] VS Code on $DEMO/workspace, screenshots to $OUT"
touch "$PROFILE/started"
win() { cygpath -w "$1"; }
GIT_WEAVE_SHOTS="$(win "$OUT")" code --wait --new-window --skip-welcome --skip-release-notes --disable-workspace-trust \
  --user-data-dir "$(win "$PROFILE/data")" --extensions-dir "$(win "$PROFILE/extensions")" \
  --extensionDevelopmentPath "$(win "$REPO")" --extensionDevelopmentPath "$(win "$HERE/screenshots/driver")" \
  "$(win "$DEMO/workspace")"
# VS Code exits 0 even when the driver never ran: its Output channel "Git Weave Shots" says why. Not compared with
# settings.json: the driver rewrites it (the light theme).
if [ ! "$OUT/overview.png" -nt "$PROFILE/started" ]; then
  echo "[shots] no new screenshot: see $PROFILE/data/logs" >&2
  exit 1
fi
ls -l "$OUT"/*.png
