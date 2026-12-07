#!/usr/bin/env bash
# Full local demo capture: anvil + seeded deployment + production build + headless screenshots.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"
[ -f ../contracts/out/MilestoneEscrow.sol/MilestoneEscrow.json ] || (cd ../contracts && forge build)

PIDS=()
cleanup() {
  for p in "${PIDS[@]:-}"; do kill "$p" 2>/dev/null || true; done
  # npx spawns a child server; make sure nothing keeps the ports.
  pkill -f "next start -p 3100" 2>/dev/null || true
  pkill -f "next dev -p 3101" 2>/dev/null || true
  pkill -f "next-server" 2>/dev/null || true
  rm -f .env.local.bak
}
trap cleanup EXIT

anvil --chain-id 31337 --block-time 2 --silent & PIDS+=($!)
for _ in $(seq 1 50); do curl -s -X POST -H 'content-type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' http://127.0.0.1:8545 >/dev/null && break; sleep 0.2; done

[ -f .env.local ] && cp .env.local .env.local.bak
node scripts/local-setup.mjs --seed

npm run build >/dev/null
PORT=3100 npx next start -p 3100 >/tmp/escrow-web.log 2>&1 & PIDS+=($!)

# Second server, built-in dev mode, with an empty escrow address to show the "not deployed" state.
NEXT_PUBLIC_ESCROW_ADDRESS= PORT=3101 npx next dev -p 3101 --turbopack >/tmp/escrow-web-nd.log 2>&1 & PIDS+=($!)

for port in 3100 3101; do
  for _ in $(seq 1 120); do curl -s "http://localhost:$port" >/dev/null && break; sleep 0.5; done
done

BASE_URL=http://localhost:3100 BASE_URL_NOT_DEPLOYED=http://localhost:3101 node scripts/screenshots.mjs

# Dashboard: no indexer is configured in this run, so it reads straight from the chain over RPC.
BASE_URL=http://localhost:3100 SHOT_PREFIX=15-dashboard-rpc EXPECT_SOURCE=rpc node scripts/screenshots-dashboard.mjs
