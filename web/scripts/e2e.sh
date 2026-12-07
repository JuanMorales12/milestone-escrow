#!/usr/bin/env bash
# Starts a throwaway anvil, builds the contracts if needed, runs the headless e2e tests, stops anvil.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"

[ -f ../contracts/out/MilestoneEscrow.sol/MilestoneEscrow.json ] || (cd ../contracts && forge build)

PORT="${E2E_PORT:-8546}"
export LOCAL_RPC_URL="http://127.0.0.1:${PORT}"
anvil --port "$PORT" --chain-id 31337 --silent &
ANVIL_PID=$!
trap 'kill $ANVIL_PID 2>/dev/null || true' EXIT

for _ in $(seq 1 50); do
  curl -s -X POST -H 'content-type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$LOCAL_RPC_URL" >/dev/null && break
  sleep 0.2
done

npx vitest run --config vitest.e2e.config.mts
