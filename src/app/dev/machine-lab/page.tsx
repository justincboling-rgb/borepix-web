import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MachineLab } from "@/components/landing/modality-hero/lab/machine-lab";

/**
 * Dev tool, never shipped: the machine lab renders one modality-hero machine with the hero's exact studio
 * look so the people modelling the machines can judge them (see lab/machine-lab.tsx for the query
 * parameters). Production builds answer 404.
 */
export const metadata: Metadata = {
  title: "Machine lab",
  robots: { index: false, follow: false },
};

export default function MachineLabPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <MachineLab />;
}
