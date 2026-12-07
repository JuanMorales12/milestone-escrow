import type { Metadata } from "next";
import { CreateEscrowForm } from "@/components/escrow/create-form";

export const metadata: Metadata = { title: "New escrow" };

export default function CreatePage() {
  return <CreateEscrowForm />;
}
