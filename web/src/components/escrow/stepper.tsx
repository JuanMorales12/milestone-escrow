import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface StepItem {
  title: string;
  hint?: string;
  state: "done" | "current" | "todo";
}

export function Stepper({ steps }: { steps: StepItem[] }) {
  return (
    <ol className="flex flex-col gap-3" aria-label="Progress">
      {steps.map((s, i) => (
        <li key={s.title} aria-current={s.state === "current" ? "step" : undefined} className="flex items-start gap-3">
          <span
            className={cn(
              "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs font-medium",
              s.state === "done" && "border-emerald-600 bg-emerald-600 text-white",
              s.state === "current" && "border-primary bg-primary text-primary-foreground",
              s.state === "todo" && "text-muted-foreground",
            )}
          >
            {s.state === "done" ? <Check className="size-3.5" /> : i + 1}
          </span>
          <span>
            <span className={cn("block text-sm font-medium", s.state === "todo" && "text-muted-foreground")}>{s.title}</span>
            {s.hint && <span className="block text-xs text-muted-foreground">{s.hint}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
