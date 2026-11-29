import Link from "next/link";
import { CircleCheck, FileText, ListChecks, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import { ANSWER_LETTERS, buildAnswerKey, type AnswerGroup, type AnswerSection } from "./answer-banks";
import { AnswerItemCard } from "./answer-item-card";
import { AnswerFilterBar, AnswerFilterProvider, FilterCount, FilterEmpty, FilterGate, FilterItem } from "./answer-filter";

const label = "font-mono text-[0.6875rem] font-semibold tracking-[0.16em] text-muted uppercase";

function distributionText(distribution: number[] | null): string {
  return distribution ? ANSWER_LETTERS.map((letter, i) => `${letter} ${distribution[i]}`).join(" · ") : "Not applicable";
}

function noun(section: AnswerSection): string {
  return section.kind === "card" ? "cards" : "questions";
}

/**
 * The body of /admin/answers. A server component: the banks are read and rendered here, and only the
 * filter controls are client components (they receive no question data).
 */
export function AnswerKey() {
  const key = buildAnswerKey();
  const failed = key.checks.filter((c) => !c.ok).length;

  return (
    <>
      <Summary groups={key.groups} total={key.totals.items} />

      <div className="mt-6 grid gap-6 lg:grid-cols-2 print:block print:space-y-6">
        <section aria-labelledby="checks-heading" className="panel rounded-2xl p-6 sm:p-8 print:break-inside-avoid">
          <h2 id="checks-heading" className="flex items-center gap-2 text-lg font-semibold text-fg">
            <ListChecks className="size-5 text-silver" strokeWidth={1.75} aria-hidden />
            Integrity checks
          </h2>
          <p className="mt-1 text-sm text-muted">
            Run on the raw bank data each time the page renders. {key.checks.length - failed} of {key.checks.length} pass.
          </p>
          <ul className="mt-5 divide-y divide-white/8">
            {key.checks.map((c) => (
              <li key={c.label} className="flex gap-3 py-3 first:pt-0 last:pb-0">
                {c.ok ? (
                  <CircleCheck className="mt-0.5 size-5 shrink-0 text-success" strokeWidth={1.75} aria-hidden />
                ) : (
                  <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warning" strokeWidth={1.75} aria-hidden />
                )}
                <div className="min-w-0">
                  <p className="text-sm font-medium text-fg">
                    <span className={c.ok ? "text-success" : "text-warning"}>{c.ok ? "Pass" : "Check"}:</span> {c.label}
                  </p>
                  <p className="num mt-0.5 text-sm text-muted">{c.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <div className="grid content-start gap-6 print:block print:space-y-6">
          {key.advisories.length > 0 ? (
            <section aria-labelledby="position-heading" className="panel rounded-2xl p-6 sm:p-8 print:break-inside-avoid">
              <h2 id="position-heading" className="flex items-center gap-2 text-lg font-semibold text-fg">
                <TriangleAlert className="size-5 text-warning" strokeWidth={1.75} aria-hidden />
                Answer position
              </h2>
              <p className="mt-1 text-sm text-muted">
                Sections where one letter is the correct answer on more than half of the items, so a learner could guess
                the pattern. Reordering the options in the bank evens this out; move each option note with its option.
              </p>
              <ul className="mt-5 space-y-3">
                {key.advisories.map((a) => (
                  <li key={a.anchor} className="flex gap-3 text-sm">
                    <span className="mt-0.5 inline-flex shrink-0 rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 font-mono text-[0.6875rem] font-medium tracking-[0.14em] text-warning uppercase">
                      Review
                    </span>
                    <p className="min-w-0 text-muted">
                      <a href={`#${a.anchor}`} className="font-medium text-fg underline decoration-white/25 underline-offset-4 hover:decoration-blush">
                        {a.title}
                      </a>
                      : {a.body}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="outside-heading" className="panel rounded-2xl p-6 sm:p-8 print:break-inside-avoid">
            <h2 id="outside-heading" className="flex items-center gap-2 text-lg font-semibold text-fg">
              <FileText className="size-5 text-silver" strokeWidth={1.75} aria-hidden />
              Not in a bank
            </h2>
            <ul className="mt-4 space-y-4">
              {key.outsideBanks.map((note) => (
                <li key={note.title}>
                  <p className="text-sm font-medium text-fg">{note.title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-muted">{note.body}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      <AnswerFilterProvider total={key.totals.items}>
        <AnswerFilterBar className="relative z-10 -mx-4 mt-12 border-b border-white/8 sm:sticky sm:top-16 bg-ink/90 px-4 py-4 backdrop-blur-md sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 print:hidden" />

        <div className="mt-10 grid gap-12 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[17rem_minmax(0,1fr)] print:mt-0 print:block">
          <Contents groups={key.groups} />

          <div className="min-w-0">
            <FilterEmpty className="panel rounded-2xl p-8 text-center" />
            <div className="space-y-20 print:space-y-0">
              {key.groups.map((group, index) => (
                <Group key={group.anchor} group={group} index={index} count={key.groups.length} />
              ))}
            </div>
          </div>
        </div>
      </AnswerFilterProvider>
    </>
  );
}

function Summary({ groups, total }: { groups: AnswerGroup[]; total: number }) {
  return (
    <section aria-labelledby="summary-heading" className="panel mt-10 rounded-2xl p-6 sm:p-8 print:break-inside-avoid">
      <h2 id="summary-heading" className="text-lg font-semibold text-fg">
        Summary
      </h2>
      <p className="mt-1 text-sm text-muted">Every section below, its item count and how its correct answers fall across the letters.</p>
      <div data-lenis-prevent-horizontal className="scrollbar-thin mt-6 overflow-x-auto">
        <table className="w-full min-w-[46rem] text-left text-sm">
          <caption className="sr-only">Answer key sections with item counts</caption>
          <thead className="font-mono text-[0.6875rem] tracking-[0.14em] text-muted uppercase">
            <tr className="border-b border-white/8">
              <th scope="col" className="py-3 pr-4 font-medium">Section</th>
              <th scope="col" className="py-3 pr-4 text-right font-medium">Items</th>
              <th scope="col" className="py-3 pr-4 font-medium">Correct answers by letter</th>
              <th scope="col" className="py-3 pr-4 font-medium">Learner route</th>
              <th scope="col" className="py-3 font-medium">Source</th>
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.anchor} className="divide-y divide-white/8">
              <tr>
                <th scope="rowgroup" colSpan={5} className="pt-5 pb-2 font-mono text-[0.6875rem] font-semibold tracking-[0.16em] text-blush uppercase">
                  {group.title}
                </th>
              </tr>
              {group.sections.map((section) => (
                <tr key={section.anchor}>
                  <th scope="row" className="py-2 pr-4 font-normal">
                    <a
                      href={`#${section.anchor}`}
                      className="inline-flex min-h-11 items-center font-medium text-fg underline decoration-white/25 underline-offset-4 transition-colors duration-150 hover:decoration-blush print:min-h-0 print:no-underline"
                    >
                      {section.title}
                    </a>
                  </th>
                  <td className="num py-2 pr-4 text-right text-fg">{section.items.length}</td>
                  <td className="num py-2 pr-4 whitespace-nowrap text-muted">{distributionText(section.distribution)}</td>
                  <td className="py-2 pr-4">
                    <Link
                      href={section.route}
                      className="num inline-flex min-h-11 items-center text-blush transition-colors duration-150 hover:text-fg print:min-h-0"
                    >
                      {section.route}
                    </Link>
                  </td>
                  <td className="num py-2 text-xs text-muted">{section.source}</td>
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot>
            <tr className="border-t border-line">
              <th scope="row" className="pt-3 pr-4 font-semibold text-fg">
                Total
              </th>
              <td className="num pt-3 pr-4 text-right font-semibold text-fg">{total}</td>
              <td colSpan={3} className="pt-3 text-muted" />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function Contents({ groups }: { groups: AnswerGroup[] }) {
  return (
    <nav
      aria-label="Answer key contents"
      data-lenis-prevent-overflow
      className="scrollbar-thin lg:sticky lg:top-48 lg:max-h-[calc(100svh-13rem)] lg:self-start lg:overflow-y-auto print:hidden"
    >
      <p className={label}>Contents</p>
      <ol role="list" className="mt-3 space-y-5">
        {groups.map((group) => (
          <FilterGate as="li" key={group.anchor} group={group.anchor}>
            <a
              href={`#${group.anchor}`}
              className="inline-flex min-h-11 items-center text-sm font-semibold text-fg transition-colors duration-150 hover:text-blush"
            >
              {group.title}
            </a>
            <ol role="list" className="border-l border-white/8">
              {group.sections.map((section) => (
                <FilterGate as="li" key={section.anchor} section={section.anchor}>
                  <a
                    href={`#${section.anchor}`}
                    className="-ml-px flex min-h-11 items-center justify-between gap-3 border-l border-transparent py-1.5 pl-4 text-sm text-muted transition-colors duration-150 hover:border-blush hover:text-fg"
                  >
                    <span className="min-w-0">{section.title}</span>
                    <span className="num shrink-0 text-xs text-muted">
                      <FilterCount section={section.anchor} total={section.items.length} />
                    </span>
                  </a>
                </FilterGate>
              ))}
            </ol>
          </FilterGate>
        ))}
      </ol>
    </nav>
  );
}

function Group({ group, index, count }: { group: AnswerGroup; index: number; count: number }) {
  const titleId = `${group.anchor}-title`;
  return (
    <FilterGate as="section" group={group.anchor} id={group.anchor} aria-labelledby={titleId} className="scroll-mt-32 print:break-before-page">
      <header className="max-w-3xl">
        <p className="eyebrow">
          Bank {index + 1} of {count}
        </p>
        <h2 id={titleId} className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-fg sm:text-4xl">
          {group.title}
        </h2>
        <p className="mt-3 leading-relaxed text-muted">{group.description}</p>
      </header>
      <div className="mt-10 space-y-16 print:mt-6 print:space-y-0">
        {group.sections.map((section, i) => (
          <Section key={section.anchor} group={group} section={section} breakBefore={i > 0} />
        ))}
      </div>
    </FilterGate>
  );
}

function Section({ group, section, breakBefore }: { group: AnswerGroup; section: AnswerSection; breakBefore: boolean }) {
  const titleId = `${section.anchor}-title`;
  const kindLabel = section.kind === "card" ? "Card" : "Question";

  return (
    <FilterGate
      as="section"
      section={section.anchor}
      id={section.anchor}
      aria-labelledby={titleId}
      className={cn("scroll-mt-32", breakBefore && "print:break-before-page")}
    >
      <header className="border-b border-white/8 pb-6">
        <p className={cn(label, "text-blush")}>
          {group.title} · <FilterCount section={section.anchor} total={section.items.length} /> {noun(section)}
        </p>
        <h3 id={titleId} className="mt-2 text-2xl font-semibold text-fg sm:text-[1.75rem]">
          {section.title}
        </h3>
        <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-3 text-sm">
          <div>
            <dt className={label}>Source</dt>
            <dd className="num mt-1 text-silver">{section.source}</dd>
          </div>
          <div>
            <dt className={label}>Learner route</dt>
            <dd className="mt-1">
              <Link href={section.route} className="num text-blush underline-offset-4 transition-colors duration-150 hover:text-fg hover:underline">
                {section.route}
              </Link>
            </dd>
          </div>
          {section.distribution ? (
            <div>
              <dt className={label}>Correct answers by letter</dt>
              <dd className="num mt-1 text-silver">{distributionText(section.distribution)}</dd>
            </div>
          ) : null}
        </dl>

        <nav aria-label={`Jump to a ${kindLabel.toLowerCase()} in ${section.title}`} className="mt-5 print:hidden">
          <ol role="list" className="flex flex-wrap gap-1.5">
            {section.items.map((item) => (
              <FilterGate as="li" key={item.id} item={item.id}>
                <a
                  href={`#${item.anchor}`}
                  aria-label={`${kindLabel} ${item.number}, ${item.id}`}
                  className="num inline-flex size-11 items-center justify-center rounded-xl border border-white/10 text-sm text-muted transition-colors duration-150 hover:border-white/25 hover:text-fg"
                >
                  {item.number}
                </a>
              </FilterGate>
            ))}
          </ol>
        </nav>
      </header>

      <ol role="list" className="mt-6 space-y-4">
        {section.items.map((item) => (
          <FilterItem key={item.id} id={item.id} section={section.anchor} group={group.anchor}>
            <AnswerItemCard item={item} kind={section.kind} />
          </FilterItem>
        ))}
      </ol>
    </FilterGate>
  );
}
