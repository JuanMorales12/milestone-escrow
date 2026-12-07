"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { explorerAddressUrl } from "@/lib/config";
import { shortAddress } from "@/lib/format";

export function AddressChip({ address, label }: { address: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const url = explorerAddressUrl(address);
  return (
    <span className="inline-flex items-center gap-1.5">
      {label && <span className="text-muted-foreground">{label}</span>}
      <span className="font-mono text-[13px]" title={address}>{shortAddress(address)}</span>
      <button
        type="button"
        aria-label="Copy address"
        className="text-muted-foreground hover:text-foreground"
        onClick={async () => {
          await navigator.clipboard?.writeText(address).catch(() => undefined);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </button>
      {url && (
        <a href={url} target="_blank" rel="noreferrer" aria-label="View on explorer" className="text-muted-foreground hover:text-foreground">
          <ExternalLink className="size-3.5" />
        </a>
      )}
    </span>
  );
}
