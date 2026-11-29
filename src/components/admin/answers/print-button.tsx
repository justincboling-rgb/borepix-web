"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Opens the browser's print dialog. The print layout itself is CSS (print-styles.tsx). */
export function PrintButton() {
  return (
    <Button variant="secondary" onClick={() => window.print()}>
      <Printer className="size-4" strokeWidth={1.75} aria-hidden />
      Print the answer key
    </Button>
  );
}
