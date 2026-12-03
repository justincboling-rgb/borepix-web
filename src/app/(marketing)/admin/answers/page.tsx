import { trademarkNotice } from "@/lib/site";
import type { Metadata } from "next";
import { ArrowLeft, LockKeyhole } from "lucide-react";
import { AnswerKey } from "@/components/admin/answers/answer-key";
import { PrintButton } from "@/components/admin/answers/print-button";
import { AnswerKeyPrintStyles } from "@/components/admin/answers/print-styles";
import { ButtonLink } from "@/components/ui/button";

/**
 * Founder answer key. Gated with the rest of /admin by src/proxy.ts (matcher "/admin/:path*"), never in
 * the sitemap, disallowed in robots.txt and linked only from the founder dashboard. A static page: the
 * banks are constant data rendered on the server, with no params, dates or randomness.
 */
export const metadata: Metadata = {
  title: "Answer Key",
  description:
    "Founder answer key: every self-quiz, practice-bank and flashcard item with its correct answer and rationale, for review and audit.",
  alternates: { canonical: "/admin/answers" },
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export default function AnswerKeyPage() {
  return (
    <main id="main" data-answer-key-root="" className="container-x py-16 sm:py-20 print:py-0">
      <AnswerKeyPrintStyles />
      <header className="max-w-3xl">
        <p className="eyebrow">Founder control center</p>
        <h1 className="mt-4 text-3xl font-semibold text-fg sm:text-4xl">Answer key</h1>
        <p className="mt-4 text-muted">
          Every question bank in the codebase, in bank order: the stem, all four options with their notes, the correct
          answer and the rationale. Use it to audit answers before a release or print it for a review session.
        </p>
      </header>

      <p className="mt-6 flex max-w-3xl gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm leading-relaxed text-muted">
        <LockKeyhole className="mt-0.5 size-4 shrink-0 text-silver" strokeWidth={1.75} aria-hidden />
        <span>
          <span className="font-medium text-fg">Restricted.</span> Behind the founder gate with the rest of /admin,
          excluded from search engines and the sitemap, and not linked from public pages. For an offline copy, run{" "}
          <code className="num text-silver">npm run answer-key</code>; it writes QUIZ_ANSWER_KEY.md, which git ignores.
        </span>
      </p>

      <div className="mt-6 flex flex-wrap items-center gap-3 print:hidden">
        <PrintButton />
        <ButtonLink href="/admin" variant="ghost">
          <ArrowLeft className="size-4" strokeWidth={1.75} aria-hidden />
          Back to the dashboard
        </ButtonLink>
        <p className="text-sm text-muted">Printing follows the filter below: clear it to print every item.</p>
      </div>

      <AnswerKey />
      {/* Print only: the site footer (which carries this notice on screen) is hidden by the print stylesheet. */}
      <p className="mt-12 hidden max-w-4xl text-xs leading-relaxed text-muted print:block">{trademarkNotice}</p>
    </main>
  );
}
