#!/usr/bin/env bash
# Install Pool Control as a systemd service (Debian, Ubuntu, Raspberry Pi OS, Fedora, ...).
#   sudo bash linux/install.sh              service runs as its own system user "poolcontrol"
# Run it again after unpacking a new version to update. Settings and data are kept.
set -euo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)"   # project root
DEST="${DEST:-/opt/poolcontrol}"
ENV_FILE="${ENV_FILE:-/etc/poolcontrol.env}"
UNIT_DIR="${UNIT_DIR:-/etc/systemd/system}"
SVC_USER="${PC_USER:-poolcontrol}"
SKIP_SYSTEM="${SKIP_SYSTEM:-0}"       # 1 = only copy files (used for testing)

[ "$(id -u)" -eq 0 ] || { echo "Please run with sudo: sudo bash $0"; exit 1; }
command -v node >/dev/null 2>&1 || { echo "Node.js 18 or newer is required (https://nodejs.org or your package manager)."; exit 1; }
node -e 'process.exit(+process.versions.node.split(".")[0] >= 18 ? 0 : 1)' || { echo "Node.js $(node -v) is too old, 18 or newer is required."; exit 1; }
NODE_BIN="$(command -v node)"

if [ "$SKIP_SYSTEM" != "1" ]; then
  if ! id "$SVC_USER" >/dev/null 2>&1; then
    [ "$SVC_USER" = "poolcontrol" ] || { echo "User '$SVC_USER' does not exist."; exit 1; }
    useradd --system --no-create-home --shell /usr/sbin/nologin poolcontrol
  fi
fi

mkdir -p "$DEST" "$UNIT_DIR"
rm -rf "$DEST/app"
cp -r "$SRC/app" "$DEST/app"
cp "$SRC/package.json" "$DEST/package.json"

# settings file: created once, never overwritten
if [ ! -f "$ENV_FILE" ]; then
  cat > "$ENV_FILE" <<ENV
# Pool Control settings. After changing: sudo systemctl restart poolcontrol
WEB_PORT=18091
ENV
  echo "Created $ENV_FILE"
fi

sed -e "s|@NODE@|$NODE_BIN|" -e "s|@USER@|$SVC_USER|" "$SRC/linux/poolcontrol.service" > "$UNIT_DIR/poolcontrol.service"

if [ "$SKIP_SYSTEM" != "1" ]; then
  systemctl daemon-reload
  systemctl enable poolcontrol >/dev/null 2>&1
  systemctl restart poolcontrol
  sleep 1
  systemctl --no-pager --lines=3 status poolcontrol || true
  PORT_SHOWN="$(grep -E '^WEB_PORT=' "$ENV_FILE" | cut -d= -f2)"
  echo
  echo "Pool Control is running: http://$(hostname -I 2>/dev/null | awk '{print $1}'):${PORT_SHOWN:-18091}"
  echo "Settings: $ENV_FILE    Data: /var/lib/poolcontrol    Logs: journalctl -u poolcontrol -f"
fi
