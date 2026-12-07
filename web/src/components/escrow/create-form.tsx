"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { parseEventLogs, type Address } from "viem";
import { useAccount } from "wagmi";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ChainGate, ConnectPrompt } from "@/components/escrow/wallet-gate";
import { Stepper } from "@/components/escrow/stepper";
import { TxPanel } from "@/components/escrow/tx-panel";
import { useChainTime, useUsdc } from "@/hooks/use-escrow-data";
import { useNetwork } from "@/hooks/use-network";
import { useTx } from "@/hooks/use-tx";
import { amountErrorText, formatUsdc, parseUsdcInput, sumAmounts } from "@/lib/amount";
import { escrowAddress, MAX_MILESTONES, usdcAddress, usdcMintable } from "@/lib/config";
import { escrowAbi } from "@/lib/contracts/escrow-abi";
import { calls } from "@/lib/calls";
import { isAddressLike, sameAddress } from "@/lib/format";

let rowId = 0;
const newRow = (value = "") => ({ id: ++rowId, value });
const DAY = 86_400;

function toLocalInput(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Field({ label, htmlFor, hint, error, children }: { label: string; htmlFor: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? <p className="text-xs text-destructive" role="alert">{error}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function CreateEscrowForm() {
  const router = useRouter();
  const { address } = useAccount();
  const net = useNetwork();
  const tx = useTx();
  const usdc = useUsdc();
  const chainNow = useChainTime();

  const [freelancer, setFreelancer] = useState("");
  const [arbiter, setArbiter] = useState("");
  const [metadataURI, setMetadataURI] = useState("");
  const [rows, setRows] = useState(() => [newRow(), newRow()]);
  const [deadlineEdit, setDeadlineEdit] = useState<string>();
  const [touched, setTouched] = useState(false);
  const [createdId, setCreatedId] = useState<bigint>();

  const amounts = rows.map((r) => ({ id: r.id, parsed: parseUsdcInput(r.value), raw: r.value }));
  const validAmounts = amounts.every((a) => a.parsed.ok);
  const total = useMemo(
    () => sumAmounts(amounts.flatMap((a) => (a.parsed.ok ? [a.parsed.value] : []))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows],
  );

  const nowTs = Number(chainNow);
  // Default deadline: two weeks from chain time, until the user picks one.
  const deadlineInput = deadlineEdit ?? toLocalInput(nowTs + 14 * DAY);
  const deadlineTs = Math.floor(new Date(deadlineInput).getTime() / 1000);

  const errors = {
    freelancer: !isAddressLike(freelancer) ? "Enter a valid 0x address" : sameAddress(freelancer, address) ? "The freelancer can't be you" : undefined,
    arbiter: !isAddressLike(arbiter)
      ? "Enter a valid 0x address"
      : sameAddress(arbiter, address) || sameAddress(arbiter, freelancer)
        ? "The arbiter must be a third party"
        : undefined,
    deadline: !Number.isFinite(deadlineTs) || deadlineTs <= nowTs ? "Pick a date in the future" : undefined,
  };
  const formValid = !errors.freelancer && !errors.arbiter && !errors.deadline && validAmounts && total > BigInt(0);

  const balance = usdc.balance;
  const allowance = usdc.allowance;
  const hasBalance = balance !== undefined && balance >= total;
  const allowanceOk = allowance !== undefined && total > BigInt(0) && allowance >= total;

  const disabledReason = net.blockReason ?? (!formValid ? "Complete the form" : !hasBalance && total > BigInt(0) ? "Not enough USDC" : undefined);

  const steps = [
    { title: "Approve USDC", hint: allowanceOk ? "Allowance covers the total" : "Lets the escrow pull the total", state: allowanceOk ? ("done" as const) : ("current" as const) },
    { title: "Create escrow", hint: "Locks the funds in the contract", state: createdId !== undefined ? ("done" as const) : allowanceOk ? ("current" as const) : ("todo" as const) },
  ];

  async function approve() {
    await tx.run({
      label: `Approve ${formatUsdc(total)} USDC`,
      call: calls.approveUsdc(usdcAddress, escrowAddress!, total),
    });
  }

  async function create() {
    const milestoneAmounts = amounts.map((a) => (a.parsed.ok ? a.parsed.value : BigInt(0)));
    await tx.run({
      label: "Create escrow",
      call: calls.createEscrow(escrowAddress!, {
        freelancer: freelancer.trim() as Address,
        arbiter: arbiter.trim() as Address,
        token: usdcAddress,
        amounts: milestoneAmounts,
        deadline: BigInt(deadlineTs),
        metadataURI: metadataURI.trim(),
      }),
      onConfirmed: (receipt) => {
        const [log] = parseEventLogs({ abi: escrowAbi, eventName: "EscrowCreated", logs: receipt.logs });
        if (log) {
          setCreatedId(log.args.escrowId);
          setTimeout(() => router.push(`/escrow/${log.args.escrowId}`), 1200);
        }
      },
    });
  }

  async function mint() {
    await tx.run({
      label: "Mint test USDC",
      call: calls.mintTestUsdc(usdcAddress, address!, BigInt(10_000) * BigInt(1_000_000)),
    });
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (disabledReason || tx.busy) return;
    return allowanceOk ? create() : approve();
  }

  const show = (msg?: string) => (touched ? msg : undefined);

  return (
    <ChainGate>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold">New escrow</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Lock the full budget now and release it milestone by milestone as you approve each delivery.
        </p>
      </div>

      {!net.isConnected ? (
        <ConnectPrompt body="Connect the wallet that will fund the escrow. You will be the client." />
      ) : (
        <form onSubmit={onSubmit} className="grid gap-6 lg:grid-cols-[1fr_320px]" noValidate>
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Parties</CardTitle>
                <CardDescription>You are the client. The arbiter can only act if a milestone is disputed.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Field label="Freelancer address" htmlFor="freelancer" error={show(errors.freelancer)}>
                  <Input id="freelancer" value={freelancer} onChange={(e) => setFreelancer(e.target.value)} placeholder="0x…" className="font-mono" autoComplete="off" spellCheck={false} aria-invalid={!!show(errors.freelancer)} />
                </Field>
                <Field label="Arbiter address" htmlFor="arbiter" hint="A neutral third party that resolves disputes." error={show(errors.arbiter)}>
                  <Input id="arbiter" value={arbiter} onChange={(e) => setArbiter(e.target.value)} placeholder="0x…" className="font-mono" autoComplete="off" spellCheck={false} aria-invalid={!!show(errors.arbiter)} />
                </Field>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Milestones</CardTitle>
                <CardDescription>Amounts in USDC (up to 6 decimals). Up to {MAX_MILESTONES} milestones.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {rows.map((row, i) => {
                  const parsed = amounts[i].parsed;
                  const err = !parsed.ok && (touched || row.value !== "") ? amountErrorText[parsed.reason] : undefined;
                  return (
                    <div key={row.id} className="flex items-start gap-3">
                      <span className="mt-2 w-6 text-right text-sm tabular text-muted-foreground">{i + 1}</span>
                      <div className="flex-1 space-y-1">
                        <div className="relative">
                          <Input
                            aria-label={`Milestone ${i + 1} amount in USDC`}
                            inputMode="decimal"
                            value={row.value}
                            onChange={(e) => setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r)))}
                            placeholder="0.00"
                            className="pr-14 tabular"
                            aria-invalid={!!err}
                          />
                          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">USDC</span>
                        </div>
                        {err && <p className="text-xs text-destructive" role="alert">{err}</p>}
                      </div>
                      <Button type="button" variant="ghost" size="icon" aria-label={`Remove milestone ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((r) => r.id !== row.id))}>
                        <Trash2 />
                      </Button>
                    </div>
                  );
                })}
                <Button type="button" variant="outline" size="sm" disabled={rows.length >= MAX_MILESTONES} onClick={() => setRows((rs) => [...rs, newRow()])}>
                  <Plus data-icon="inline-start" /> Add milestone
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Terms</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <Field label="Deadline" htmlFor="deadline" hint="After this moment you can refund anything not yet released. Deliveries and new disputes close." error={show(errors.deadline)}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input id="deadline" type="datetime-local" value={deadlineInput} onChange={(e) => setDeadlineEdit(e.target.value)} className="w-auto" aria-invalid={!!show(errors.deadline)} />
                    {[7, 14, 30].map((d) => (
                      <Button key={d} type="button" variant="secondary" size="sm" onClick={() => setDeadlineEdit(toLocalInput(nowTs + d * DAY))}>
                        +{d} days
                      </Button>
                    ))}
                  </div>
                </Field>
                <Field label="Agreement link (optional)" htmlFor="meta" hint="IPFS or https link to the scope of work. Stored on-chain.">
                  <Input id="meta" value={metadataURI} onChange={(e) => setMetadataURI(e.target.value)} placeholder="ipfs://… or https://…" autoComplete="off" />
                </Field>
              </CardContent>
            </Card>
          </div>

          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Card>
              <CardHeader>
                <CardTitle>Summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <dl className="space-y-2">
                  <div className="flex justify-between"><dt className="text-muted-foreground">Milestones</dt><dd className="tabular">{rows.length}</dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Total to lock</dt><dd className="tabular text-base font-semibold" data-testid="total">{formatUsdc(total, { symbol: true })}</dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Your USDC</dt><dd className="tabular">{balance !== undefined ? formatUsdc(balance) : "…"}</dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Allowance</dt><dd className="tabular">{allowance !== undefined ? formatUsdc(allowance) : "…"}</dd></div>
                </dl>

                {balance !== undefined && total > BigInt(0) && !hasBalance && (
                  <div className="rounded-md bg-amber-50 p-3 text-xs text-amber-950" role="alert">
                    You need {formatUsdc(total - balance)} more USDC.{" "}
                    {usdcMintable ? (
                      <button type="button" className="font-medium underline underline-offset-2 disabled:opacity-50" disabled={tx.busy || !!net.blockReason} onClick={mint}>
                        Mint 10,000 test USDC
                      </button>
                    ) : (
                      <a className="font-medium underline underline-offset-2" href="https://faucet.circle.com/" target="_blank" rel="noreferrer">
                        Get free testnet USDC
                      </a>
                    )}
                  </div>
                )}

                <Stepper steps={steps} />

                <Button type="submit" className="h-9 w-full" disabled={!!net.blockReason || tx.busy || createdId !== undefined}>
                  {tx.busy ? "Working…" : createdId !== undefined ? "Created" : allowanceOk ? "Create escrow" : `Approve ${formatUsdc(total)} USDC`}
                </Button>
                {disabledReason && touched && !net.blockReason && <p className="text-xs text-muted-foreground" role="note">{disabledReason}</p>}
                {net.blockReason && <p className="text-xs text-muted-foreground" role="note">{net.blockReason}</p>}
                {!allowanceOk && <p className="text-xs text-muted-foreground">Step 1 approves exactly this amount, not unlimited spending.</p>}
              </CardContent>
            </Card>

            <TxPanel />
            {createdId !== undefined && (
              <p className="text-sm">
                Escrow #{createdId.toString()} created.{" "}
                <Link className="text-primary underline underline-offset-2" href={`/escrow/${createdId}`}>Open it</Link>
              </p>
            )}
          </aside>
        </form>
      )}
    </ChainGate>
  );
}
