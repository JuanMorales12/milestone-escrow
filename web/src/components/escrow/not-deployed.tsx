import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Info } from "lucide-react";

export function NotDeployed() {
  return (
    <Alert className="max-w-2xl">
      <Info />
      <AlertTitle>Contract not deployed yet</AlertTitle>
      <AlertDescription className="space-y-2">
        <p>
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">NEXT_PUBLIC_ESCROW_ADDRESS</code> is empty, so
          there is nothing to talk to. The Base Sepolia deployment comes in a later step.
        </p>
        <p>
          To try the app now, run the local setup (anvil + mock USDC): see <strong>Run it locally</strong> in the README, or{" "}
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">npm run local:setup</code> from <code className="font-mono text-xs">web/</code>.
        </p>
      </AlertDescription>
    </Alert>
  );
}
