#!/bin/bash
# macOS: double-click to run ONE shared ledger for several operators.
# Everyone on the same network opens http://<this-computer's-IP>:8080
# and enters the access code you choose below.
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
echo "Choose an access code for the shared ledger (at least 8 characters)."
read -r -s -p "Access code: " LEDGER_PASSCODE
echo
export LEDGER_PASSCODE
IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null)
[ -n "$IP" ] && echo "Other operators on this network open: http://$IP:${PORT:-8080}"
( sleep 1; open "http://localhost:${PORT:-8080}" ) &
node server.js
