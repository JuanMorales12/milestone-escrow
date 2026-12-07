"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { ConnectButton } from "@/components/connect-button";
import { networkLabel, isLocal } from "@/lib/config";

const links = [
  { href: "/", label: "My escrows" },
  { href: "/dashboard", label: "Dashboard" },
  { href: "/create", label: "New escrow" },
];

export function SiteHeader() {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-6 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span aria-hidden className="grid size-6 place-items-center rounded-md bg-primary text-[11px] font-bold text-primary-foreground">
            M
          </span>
          MilestoneEscrow
        </Link>
        <nav className="hidden items-center gap-1 sm:flex" aria-label="Main">
          {links.map((l) => {
            const active = l.href === "/" ? pathname === "/" : pathname.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground",
                  active && "bg-secondary font-medium text-foreground",
                )}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <span className="hidden items-center gap-1.5 text-xs text-muted-foreground md:flex">
            <span className={cn("size-1.5 rounded-full", isLocal ? "bg-amber-500" : "bg-emerald-500")} aria-hidden />
            {networkLabel}
          </span>
          <ConnectButton />
        </div>
      </div>
      <nav className="flex gap-1 border-t px-4 py-1.5 sm:hidden" aria-label="Main (mobile)">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className={cn("rounded-md px-3 py-1 text-sm text-muted-foreground", (l.href === "/" ? pathname === "/" : pathname.startsWith(l.href)) && "bg-secondary font-medium text-foreground")}>
            {l.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
