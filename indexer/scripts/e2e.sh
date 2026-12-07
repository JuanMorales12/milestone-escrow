#!/usr/bin/env bash
# End-to-end check of the indexer against a real chain, no external services:
#   anvil -> Ponder (embedded PGlite) -> the web app's headless flows (create, submit, approve, dispute,
#   resolve at 0/50/100%, refund, ...) -> compare every indexed escrow/milestone with the contract.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"

[ -f ../contracts/out/MilestoneEscrow.sol/MilestoneEscrow.json ] || (cd ../contracts && forge build)

RPC_PORT="${INDEXER_E2E_RPC_PORT:-8547}"
API_PORT="${INDEXER_E2E_API_PORT:-42071}"
export LOCAL_RPC_URL="http://127.0.0.1:${RPC_PORT}"
export PONDER_NETWORK=local
export PONDER_RPC_URL_31337="$LOCAL_RPC_URL"
export PONDER_PGLITE_DIR="memory://"
# Fresh anvil + deployer #0: MockUSDC is nonce 0, MilestoneEscrow nonce 1 (a well-known deterministic address).
export ESCROW_ADDRESS="0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512"
export ESCROW_START_BLOCK=0
export INDEXER_URL="http://127.0.0.1:${API_PORT}"
unset DATABASE_URL

anvil --port "$RPC_PORT" --chain-id 31337 --silent &
ANVIL_PID=$!
PONDER_PID=""
trap 'kill $ANVIL_PID $PONDER_PID 2>/dev/null || true' EXIT

for _ in $(seq 1 50); do
  curl -s -X POST -H 'content-type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$LOCAL_RPC_URL" >/dev/null && break
  sleep 0.2
done

npx ponder start --schema ponder_e2e --port "$API_PORT" > /tmp/indexer-e2e-ponder.log 2>&1 &
PONDER_PID=$!
for _ in $(seq 1 100); do
  curl -sf "$INDEXER_URL/health" >/dev/null && break
  sleep 0.3
done

echo "== running the web e2e flows against anvil (Ponder is indexing in the background)"
(cd ../web && npx vitest run --config vitest.e2e.config.mts)

echo "== comparing the index with the chain"
for attempt in $(seq 1 30); do
  if node scripts/verify.mjs; then exit 0; fi
  echo "   not caught up yet (attempt $attempt), retrying..."
  sleep 1
done
echo "Index never matched the chain. Ponder log: /tmp/indexer-e2e-ponder.log" >&2
tail -20 /tmp/indexer-e2e-ponder.log >&2
exit 1
