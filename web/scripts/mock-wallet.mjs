// A tiny EIP-1193 provider for headless browsers. It forwards JSON-RPC to anvil, which signs for its
// unlocked dev accounts, so the real wagmi connector flow runs without any extension or private key.
// Injected with page.addInitScript(mockWalletInit, { rpc, account, chainId }).
export function mockWalletInit({ rpc, account, chainId }) {
  let currentChain = chainId;
  const listeners = {};
  const emit = (event, payload) => (listeners[event] || []).forEach((fn) => fn(payload));
  const hex = (n) => "0x" + n.toString(16);

  window.__mockWallet = { rejectNext: false, slowSignMs: 0, requests: [] };

  async function forward(method, params) {
    const res = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
    });
    const json = await res.json();
    if (json.error) {
      const err = new Error(json.error.message);
      err.code = json.error.code;
      err.data = json.error.data;
      throw err;
    }
    return json.result;
  }

  window.ethereum = {
    isMetaMask: true,
    async request({ method, params = [] }) {
      window.__mockWallet.requests.push(method);
      switch (method) {
        case "eth_requestAccounts":
        case "eth_accounts":
          return [account];
        case "eth_chainId":
          return hex(currentChain);
        case "net_version":
          return String(currentChain);
        case "wallet_switchEthereumChain":
          currentChain = parseInt(params[0].chainId, 16);
          emit("chainChanged", hex(currentChain));
          return null;
        case "wallet_getPermissions":
        case "wallet_requestPermissions":
          return [{ parentCapability: "eth_accounts" }];
        case "eth_sendTransaction":
          if (window.__mockWallet.rejectNext) {
            window.__mockWallet.rejectNext = false;
            const err = new Error("User rejected the request.");
            err.code = 4001;
            throw err;
          }
          if (window.__mockWallet.slowSignMs) await new Promise((r) => setTimeout(r, window.__mockWallet.slowSignMs));
          return forward(method, params);
        default:
          return forward(method, params);
      }
    },
    on(event, fn) {
      (listeners[event] ||= []).push(fn);
    },
    removeListener(event, fn) {
      listeners[event] = (listeners[event] || []).filter((f) => f !== fn);
    },
  };
}
