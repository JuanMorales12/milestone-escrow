import type { Metadata } from "next";
import { Suspense } from "react";
import { EscrowDetail } from "@/components/escrow/escrow-detail";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Escrow" };

async function EscrowContent({ params }: { params: PageProps<"/escrow/[id]">["params"] }) {
  const { id } = await params;
  return <EscrowDetail rawId={id} />;
}

export default function EscrowPage({ params }: PageProps<"/escrow/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <EscrowContent params={params} />
    </Suspense>
  );
}
