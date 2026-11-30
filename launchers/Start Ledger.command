#!/bin/bash
# macOS: double-click to start the ledger on this computer (local mode).
cd "$(dirname "$0")" || exit 1
# Find Node even when it is not on the default PATH.
for d in "$HOME/.local/node/bin" /opt/homebrew/bin /usr/local/bin "$HOME/.volta/bin" "$HOME/.nvm/versions/node"/*/bin; do
  [ -x "$d/node" ] && PATH="$d:$PATH"
done
export PATH
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found. Either open \"Open Ledger.html\" instead (no Node needed),"
  echo "or install the LTS version from https://nodejs.org and try again."
  read -r -p "Press Return to close."
  exit 1
fi
( sleep 1; open "http://localhost:${PORT:-8080}" ) &
node server.js
