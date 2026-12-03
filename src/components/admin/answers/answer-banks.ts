/**
 * The founder answer key: every question bank in the codebase, in bank order, with the correct answer,
 * the option notes and the rationale for each item, plus integrity checks over the raw data.
 *
 * Two readers, one source of truth:
 * - `/admin/answers` (server components only, behind the `/admin` gate in `src/proxy.ts`);
 * - `scripts/export-answer-key.mjs`, which loads this file through Node's built-in type stripping and
 *   writes `QUIZ_ANSWER_KEY.md`.
 *
 * Keep this file to erasable TypeScript (no enums, namespaces or parameter properties), import types with
 * `import type` or inline `type`, and never import it from a client component: the banks must not reach a
 * public JavaScript chunk through this route.
 */
import { quizQuestions } from "@/data/quiz-questions";
import { questionsFor as quizItemsFor, quizzes } from "@/data/quizzes";
import { MODALITY_SHORT } from "@/data/types";
import { flashcards } from "@/lib/content/flashcards";
import { lessons } from "@/lib/content/lessons";
import { allQuestions, questionsFor as bankItemsFor } from "@/lib/content/questions";
import { CATEGORY_LABEL, TRACK_LABEL, type ExamTrack } from "@/lib/content/types";

export const ANSWER_LETTERS = ["A", "B", "C", "D"] as const;

export type AnswerOption = {
  letter: string;
  text: string;
  /** The bank's one-line note for this option, when the item has option notes. */
  note: string | null;
  correct: boolean;
};

export type AnswerItem = {
  id: string;
  /** DOM id of the item on /admin/answers. */
  anchor: string;
  /** 1-based position in its section, in bank order. */
  number: number;
  /** The stem of a question, or the front of a flashcard. */
  prompt: string;
  /** Four lettered options for a question; empty for a flashcard. */
  options: AnswerOption[];
  /** "B. Lentiform nucleus" for a question; the back of the card for a flashcard. */
  answer: string;
  answerLetter: string | null;
  /** Why the answer is correct (questions only). */
  rationale: string | null;
  /** Modality or category, topic and difficulty, in that order. */
  tags: string[];
  /** Other places the item is shown, such as MRI lesson checks. */
  usedIn: string[];
};

export type AnswerSection = {
  anchor: string;
  title: string;
  kind: "question" | "card";
  /** Repository path of the data file. */
  source: string;
  /** Where learners meet these items. */
  route: string;
  items: AnswerItem[];
  /** How many correct answers fall on A, B, C and D (questions only). */
  distribution: number[] | null;
};

export type AnswerGroup = {
  anchor: string;
  title: string;
  description: string;
  sections: AnswerSection[];
};

export type IntegrityCheck = { label: string; ok: boolean; detail: string };

export type AnswerNote = { title: string; body: string };

/** A section whose correct answers lean on one letter, so a learner could guess the pattern. */
export type AnswerAdvisory = { anchor: string; title: string; body: string };

export type AnswerKey = {
  groups: AnswerGroup[];
  checks: IntegrityCheck[];
  advisories: AnswerAdvisory[];
  totals: { items: number; questions: number; cards: number; sections: number };
  /** Places that look like question banks but hold no auditable items, or hold fixed samples. */
  outsideBanks: AnswerNote[];
};

type ChoiceSource = {
  id: string;
  stem: string;
  choices: readonly string[];
  answer: number;
  rationale: string;
  choiceNotes?: readonly string[];
};

const TRACKS: ExamTrack[] = ["radiography", "mri"];

function difficultyTag(level: number): string {
  return `Difficulty ${level} of 3`;
}

function questionItem(source: ChoiceSource, index: number, tags: string[], usedIn: string[]): AnswerItem {
  const options = source.choices.map((text, i) => ({
    letter: ANSWER_LETTERS[i] ?? String(i + 1),
    text,
    note: source.choiceNotes?.[i] ?? null,
    correct: i === source.answer,
  }));
  const correct = options.find((option) => option.correct);
  return {
    id: source.id,
    anchor: `q-${source.id}`,
    number: index + 1,
    prompt: source.stem,
    options,
    answer: correct ? `${correct.letter}. ${correct.text}` : "No option is marked correct",
    answerLetter: correct ? correct.letter : null,
    rationale: source.rationale,
    tags,
    usedIn,
  };
}

function distributionOf(items: AnswerItem[]): number[] {
  return ANSWER_LETTERS.map((letter) => items.filter((item) => item.answerLetter === letter).length);
}

/** Question id → where an MRI lesson reuses it as a lesson check. */
function lessonUsage(): Map<string, string[]> {
  const usage = new Map<string, string[]>();
  for (const lesson of lessons) {
    for (const id of lesson.checkQuestionIds ?? []) {
      const list = usage.get(id) ?? [];
      list.push(`Lesson check in "${lesson.title}" (/app/mri/${lesson.slug})`);
      usage.set(id, list);
    }
  }
  return usage;
}

function buildGroups(): AnswerGroup[] {
  const lessonChecks = lessonUsage();

  const selfQuizzes: AnswerGroup = {
    anchor: "self-quizzes",
    title: "Self-quizzes",
    description:
      "The three free self-quizzes at /quizzes, one per workbook. The landing page quiz section previews the first items of each quiz.",
    sections: quizzes.map((quiz) => {
      const items = quizItemsFor(quiz.slug).map((q, i) =>
        questionItem(q, i, [MODALITY_SHORT[q.modality], q.topic, difficultyTag(q.difficulty)], []),
      );
      return {
        anchor: `quiz-${quiz.slug}`,
        title: quiz.title,
        kind: "question",
        source: "src/data/quiz-questions.ts",
        route: `/quizzes/${quiz.slug}`,
        items,
        distribution: distributionOf(items),
      };
    }),
  };

  const registryBank: AnswerGroup = {
    anchor: "registry-bank",
    title: "Registry prep bank",
    description:
      "Original practice items written to the ARRT® Radiography and MRI content categories; they are not ARRT® exam items. Practice and Mock exam in /app draw from this bank, and the MRI lessons reuse some items as lesson checks (noted on the item).",
    sections: TRACKS.map((track) => {
      const items = bankItemsFor(track).map((q, i) =>
        questionItem(q, i, [CATEGORY_LABEL[q.category], q.topic, difficultyTag(q.difficulty)], lessonChecks.get(q.id) ?? []),
      );
      return {
        anchor: `bank-${track}`,
        title: `${TRACK_LABEL[track]} practice bank`,
        kind: "question",
        source: `src/lib/content/questions/${track}.ts`,
        route: `/app/practice?track=${track}`,
        items,
        distribution: distributionOf(items),
      };
    }),
  };

  const cards: AnswerGroup = {
    anchor: "flashcards",
    title: "Flashcards",
    description: "Every study card at /app/flashcards. Cards have no options: the back of the card is the answer.",
    sections: TRACKS.map((track) => ({
      anchor: `cards-${track}`,
      title: `${TRACK_LABEL[track]} flashcards`,
      kind: "card",
      source: "src/lib/content/flashcards.ts",
      route: "/app/flashcards",
      items: flashcards
        .filter((card) => card.track === track)
        .map((card, i) => ({
          id: card.id,
          anchor: `q-${card.id}`,
          number: i + 1,
          prompt: card.front,
          options: [],
          answer: card.back,
          answerLetter: null,
          rationale: null,
          tags: [card.topic],
          usedIn: [],
        })),
      distribution: null,
    })),
  };

  return [selfQuizzes, registryBank, cards];
}

function listIds(ids: string[]): string {
  const shown = ids.slice(0, 8).join(", ");
  return ids.length > 8 ? `${shown} and ${ids.length - 8} more` : shown;
}

function check(label: string, failures: string[], pass: string, fail: string): IntegrityCheck {
  return failures.length === 0
    ? { label, ok: true, detail: pass }
    : { label, ok: false, detail: `${fail}: ${listIds(failures)}` };
}

/** Checks run on the raw bank data, so a broken item is reported even if the page would render it. */
function runChecks(groups: AnswerGroup[]): IntegrityCheck[] {
  const questions: ChoiceSource[] = [...quizQuestions, ...allQuestions];
  const listed = groups.flatMap((group) => group.sections).flatMap((section) => section.items);
  const listedIds = new Set(listed.map((item) => item.id));

  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const id of [...questions.map((q) => q.id), ...flashcards.map((c) => c.id)]) {
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  }

  const unlisted = [...questions.map((q) => q.id), ...flashcards.map((c) => c.id)].filter((id) => !listedIds.has(id));

  const badShape = questions
    .filter(
      (q) =>
        q.choices.length !== 4 ||
        q.choices.some((choice) => choice.trim() === "") ||
        !Number.isInteger(q.answer) ||
        q.answer < 0 ||
        q.answer > 3,
    )
    .map((q) => q.id);

  const repeatedChoice = questions
    .filter((q) => new Set(q.choices.map((choice) => choice.trim().toLowerCase())).size !== q.choices.length)
    .map((q) => q.id);

  const noRationale = questions.filter((q) => q.rationale.trim() === "").map((q) => q.id);

  const badNotes = questions
    .filter((q) => q.choiceNotes !== undefined && (q.choiceNotes.length !== q.choices.length || q.choiceNotes.some((n) => n.trim() === "")))
    .map((q) => q.id);

  const mriIds = new Set(bankItemsFor("mri").map((q) => q.id));
  const brokenLessonChecks = lessons.flatMap((lesson) =>
    (lesson.checkQuestionIds ?? []).filter((id) => !mriIds.has(id)).map((id) => `${lesson.slug} → ${id}`),
  );

  const shortQuizzes = quizzes
    .filter((quiz) => quizItemsFor(quiz.slug).length < 12)
    .map((quiz) => `${quiz.slug} (${quizItemsFor(quiz.slug).length})`);

  const blankCards = flashcards.filter((c) => c.front.trim() === "" || c.back.trim() === "").map((c) => c.id);

  const total = questions.length + flashcards.length;
  const lessonCheckCount = lessons.reduce((n, lesson) => n + (lesson.checkQuestionIds?.length ?? 0), 0);

  return [
    check("Every bank item is listed", unlisted, `${listed.length} of ${total} items appear below`, "Not listed"),
    check("Ids are unique across all banks", [...repeated], `${seen.size} distinct ids`, "Repeated"),
    check(
      "Four options and one answer per question",
      badShape,
      `${questions.length} questions, answer index A to D`,
      "Malformed",
    ),
    check("No repeated option text within a question", repeatedChoice, "No question repeats an option", "Repeated option"),
    check("Every question has a rationale", noRationale, `${questions.length} rationales`, "Missing rationale"),
    check("Option notes, where present, cover all four options", badNotes, "Complete wherever present", "Incomplete notes"),
    check(
      "MRI lesson checks point at existing items",
      brokenLessonChecks,
      `${lessonCheckCount} lesson-check ids resolve`,
      "Unknown id",
    ),
    check("Each self-quiz has at least 12 items", shortQuizzes, `${quizzes.length} quizzes meet the minimum`, "Too short"),
    check("Every flashcard has a front and a back", blankCards, `${flashcards.length} cards complete`, "Blank side"),
  ];
}

/** Flags a question section when one letter is the correct answer on more than half of its items. */
function positionAdvisories(groups: AnswerGroup[]): AnswerAdvisory[] {
  return groups
    .flatMap((group) => group.sections)
    .flatMap((section) => {
      const counts = section.distribution;
      const total = section.items.length;
      if (!counts || total === 0) return [];
      const top = Math.max(...counts);
      if (top * 2 <= total) return [];
      const letter = ANSWER_LETTERS[counts.indexOf(top)];
      const unused = ANSWER_LETTERS.filter((_, i) => counts[i] === 0);
      const never = unused.length > 0 ? ` ${unused.join(" and ")} ${unused.length === 1 ? "is" : "are"} never correct.` : "";
      return [
        {
          anchor: section.anchor,
          title: section.title,
          body: `${letter} is the correct answer on ${top} of ${total} items.${never}`,
        },
      ];
    });
}

const OUTSIDE_BANKS: AnswerNote[] = [
  {
    title: "Official CE test keys",
    body: "The store lists item counts and pass marks only (src/data/products.ts). The scored test-key items are not stored in this codebase, so there is nothing to audit here yet.",
  },
  {
    title: "Workbooks",
    body: "Workbooks have no check questions of their own (src/data/workbooks.ts). Each one links to the self-quiz of the same name.",
  },
  {
    title: "Fixed sample on the home page",
    body: "The phone screen in src/components/landing/app-section.tsx shows one illustrative CT item, the portal venous scan delay, with option C (60–70 s) marked correct. It lives in component code, not in a bank.",
  },
  {
    title: "Samples in components no page renders",
    body: "src/components/landing/conversion/phone-mockup.tsx (hydrogen precession at 1.5 T, option C, 63.87 MHz) and src/components/landing/core/feature-vignettes.tsx (doubling receptor exposure, option B, increase kVp by 15%) also carry fixed sample answers.",
  },
];

/** Builds the whole answer key. Pure and deterministic: no dates, no randomness, same output every call. */
export function buildAnswerKey(): AnswerKey {
  const groups = buildGroups();
  const sections = groups.flatMap((group) => group.sections);
  const questions = sections.filter((s) => s.kind === "question").reduce((n, s) => n + s.items.length, 0);
  const cards = sections.filter((s) => s.kind === "card").reduce((n, s) => n + s.items.length, 0);
  return {
    groups,
    checks: runChecks(groups),
    advisories: positionAdvisories(groups),
    totals: { items: questions + cards, questions, cards, sections: sections.length },
    outsideBanks: OUTSIDE_BANKS,
  };
}
