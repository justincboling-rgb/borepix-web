import { CircleCheck } from "lucide-react";
import { cn } from "@/lib/cn";
import type { AnswerItem } from "./answer-banks";

const label = "font-mono text-[0.6875rem] font-semibold tracking-[0.16em] text-muted uppercase";

/**
 * One item of the answer key: id and tags, the stem, every lettered option with its note, the correct
 * answer marked with an icon and the words "Correct answer" (never colour alone), and the rationale.
 * Flashcards show their front and back instead.
 */
export function AnswerItemCard({ item, kind }: { item: AnswerItem; kind: "question" | "card" }) {
  const titleId = `${item.anchor}-title`;
  const noun = kind === "card" ? "Card" : "Question";

  return (
    <article
      id={item.anchor}
      aria-labelledby={titleId}
      className={cn(
        "panel scroll-mt-32 rounded-2xl p-5 sm:p-6 print:rounded-xl print:p-4",
        // A question card is often taller than half a sheet, so on paper it may break between its blocks
        // (stem, options, answer and rationale), never inside one. Flashcards are short and stay whole.
        kind === "card" && "print:break-inside-avoid",
      )}
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 print:break-after-avoid">
        <h4 id={titleId} className="font-mono text-xs font-semibold tracking-[0.16em] text-blush uppercase">
          {noun} {item.number}
        </h4>
        <span className="num text-sm text-silver">{item.id}</span>
        <ul aria-label="Tags" className="flex flex-wrap gap-1.5">
          {item.tags.map((tag) => (
            <li key={tag} className="rounded-full border border-white/10 px-2.5 py-0.5 text-xs text-muted">
              {tag}
            </li>
          ))}
        </ul>
      </header>

      {kind === "card" ? (
        <dl className="mt-4 grid gap-4">
          <div>
            <dt className={label}>Front</dt>
            <dd className="mt-1.5 text-[1.0625rem] leading-relaxed text-fg">{item.prompt}</dd>
          </div>
          <div className="border-t border-white/8 pt-4">
            <dt className={label}>Back, the answer</dt>
            <dd className="mt-1.5 flex gap-2 leading-relaxed text-fg/90">
              <CircleCheck className="mt-1 size-4 shrink-0 text-success" strokeWidth={1.75} aria-hidden />
              <span>{item.answer}</span>
            </dd>
          </div>
        </dl>
      ) : (
        <>
          <p className="mt-4 text-[1.0625rem] leading-relaxed text-fg print:break-after-avoid">{item.prompt}</p>

          <ol role="list" aria-label="Options" className="mt-5 space-y-2 print:mt-3 print:break-inside-avoid print:space-y-1.5">
            {item.options.map((option) => (
              <li
                key={option.letter}
                className={cn(
                  "flex gap-3 rounded-xl border px-3.5 py-3 print:py-2",
                  option.correct ? "border-success/55 bg-success/[0.07]" : "border-white/8",
                )}
              >
                <span
                  className={cn(
                    "num inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-sm font-semibold",
                    option.correct
                      ? "bg-success text-ink print:border-2 print:border-success print:bg-transparent print:text-success"
                      : "border border-white/15 text-muted",
                  )}
                >
                  {option.letter}
                  <span className="sr-only">.</span>
                </span>
                <div className="min-w-0 flex-1 pt-0.5">
                  <p className={cn("text-[0.9375rem] leading-relaxed", option.correct ? "font-medium text-fg" : "text-fg/90")}>
                    {option.text}
                  </p>
                  {option.correct ? (
                    <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-success">
                      <CircleCheck className="size-4" strokeWidth={1.75} aria-hidden />
                      Correct answer
                    </p>
                  ) : null}
                  {option.note ? <p className="mt-1 text-sm leading-relaxed text-muted">{option.note}</p> : null}
                </div>
              </li>
            ))}
          </ol>

          <dl className="mt-5 space-y-4 border-t border-white/8 pt-5 print:mt-3 print:break-inside-avoid print:space-y-2.5 print:pt-3">
            <div>
              <dt className={label}>Correct answer</dt>
              <dd className="mt-1.5 flex gap-2 font-medium text-fg">
                <CircleCheck className="mt-1 size-4 shrink-0 text-success" strokeWidth={1.75} aria-hidden />
                <span>{item.answer}</span>
              </dd>
            </div>
            <div>
              <dt className={label}>Rationale</dt>
              <dd className="mt-1.5 max-w-[75ch] text-[0.9375rem] leading-relaxed text-fg/85">{item.rationale}</dd>
            </div>
            {item.usedIn.length > 0 ? (
              <div>
                <dt className={label}>Also used in</dt>
                <dd className="mt-1.5 text-sm text-muted">
                  <ul className="space-y-1">
                    {item.usedIn.map((use) => (
                      <li key={use}>{use}</li>
                    ))}
                  </ul>
                </dd>
              </div>
            ) : null}
          </dl>
        </>
      )}
    </article>
  );
}
