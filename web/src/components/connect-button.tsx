"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";
import { LogOut, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shortAddress } from "@/lib/format";

function connectorLabel(name: string) {
  return name === "Injected" ? "Browser wallet" : name;
}

export function ConnectButton() {
  const { address, isConnected, connector } = useAccount();
  const { connectors, connectAsync, isPending, variables } = useConnect();
  const { disconnect } = useDisconnect();
  const [open, setOpen] = useState(false);
  // false during SSR/hydration, true on the client: avoids a hydration mismatch without an effect.
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (panel.current && !panel.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Avoid an SSR/CSR mismatch while wagmi rehydrates the connection.
  if (!mounted) return <Button variant="outline" disabled>Connect wallet</Button>;

  if (isConnected && address) {
    return (
      <div className="flex items-center gap-2">
        <span className="hidden rounded-md border bg-card px-2.5 py-1 font-mono text-xs sm:inline" title={`${address} via ${connector?.name ?? "wallet"}`}>
          {shortAddress(address)}
        </span>
        <Button variant="outline" size="icon" onClick={() => disconnect()} aria-label="Disconnect wallet" title="Disconnect">
          <LogOut />
        </Button>
      </div>
    );
  }

  return (
    <div className="relative" ref={panel}>
      <Button onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="menu">
        <Wallet data-icon="inline-start" /> Connect wallet
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 mt-2 w-60 rounded-lg border bg-popover p-1.5 shadow-lg">
          {connectors.map((c) => {
            const pending = isPending && variables?.connector === c;
            return (
              <button
                key={c.uid}
                role="menuitem"
                disabled={isPending}
                onClick={async () => {
                  try {
                    await connectAsync({ connector: c });
                    setOpen(false);
                  } catch {
                    /* user closed the wallet prompt: stay open so they can pick another one */
                  }
                }}
                className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-60"
              >
                {connectorLabel(c.name)}
                {pending && <span className="text-xs text-muted-foreground">Opening…</span>}
              </button>
            );
          })}
          <p className="px-3 pb-1.5 pt-2 text-xs text-muted-foreground">
            Testnet only. Use a wallet with no real funds.
          </p>
        </div>
      )}
    </div>
  );
}
