#!/usr/bin/env bash
# Start Pool Control without Docker (Linux, macOS).
# Needs Node.js 18 or newer. Open http://localhost:18091 afterwards.
# Settings are environment variables - all optional, change them here or set them before the call.
cd "$(dirname "$0")/.." || exit 1   # project root (folder that contains app/)

command -v node >/dev/null 2>&1 || { echo "Node.js 18 or newer is required: https://nodejs.org"; exit 1; }

export WEB_PORT="${WEB_PORT:-18091}"
export DATA_DIR="${DATA_DIR:-$PWD/data}"        # pools, miners, password

echo "Pool Control: http://localhost:$WEB_PORT   (data in $DATA_DIR)"
exec node app/server.js
