#!/usr/bin/env node
/**
 * Writes QUIZ_ANSWER_KEY.md to the project root: every question bank in the codebase with the correct
 * answer, option notes and rationale for each item, the same content as the gated /admin/answers page.
 *
 *   npm run answer-key
 *
 * The data files are TypeScript. Node 24 strips the types itself; the two hooks below only map the
 * `@/` alias to `src/` and resolve extensionless relative imports to their `.ts` files, so the script
 * needs no build step and no dependency. The output is git-ignored: the answers stay out of the
 * repository, and owners regenerate the file locally.
 */
import { existsSync, writeFileSync } from "node:fs";
import * as nodeModule from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "src");
const outFile = path.join(root, "QUIZ_ANSWER_KEY.md");

if (typeof nodeModule.registerHooks !== "function" || !process.features?.typescript) {
  console.error(`answer-key: needs Node 24 or newer with built-in type stripping (this is Node ${process.version}).`);
  process.exit(1);
}

const TS_EXTENSIONS = [".ts", ".tsx"];

nodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    let base = null;
    if (specifier.startsWith("@/")) {
      base = path.join(src, specifier.slice(2));
    } else if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:") &&
      path.extname(specifier) === ""
    ) {
      base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
    }
    if (base) {
      const candidates = [...TS_EXTENSIONS.map((ext) => base + ext), ...TS_EXTENSIONS.map((ext) => path.join(base, `index${ext}`))];
      const match = candidates.find((file) => existsSync(file));
      if (match) return nextResolve(pathToFileURL(match).href, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    // package.json has no "type" field; tell Node the source files are ES modules written in TypeScript.
    if (url.startsWith("file:") && url.endsWith(".ts") && fileURLToPath(url).startsWith(src)) {
      return nextLoad(url, { ...context, format: "module-typescript" });
    }
    return nextLoad(url, context);
  },
});

const { buildAnswerKey } = await import(pathToFileURL(path.join(src, "components/admin/answers/answer-banks.ts")).href);

/* ───────────────────────── Markdown helpers ───────────────────────── */

/** Escapes inline Markdown so stems such as "T2*" render as written. */
function md(text) {
  return String(text)
    .replace(/([\\`*_[\]<>|])/g, "\\$1")
    .replace(/^(\s*)([#+-]|\d+[.)])(?=\s)/, "$1\\$2");
}

function cell(text) {
  return md(text).replace(/\r?\n/g, " ");
}

function distributionText(distribution) {
  return distribution ? ["A", "B", "C", "D"].map((letter, i) => `${letter} ${distribution[i]}`).join(" · ") : "n/a";
}

/* ───────────────────────── Document ───────────────────────── */

const key = buildAnswerKey();
const sections = key.groups.flatMap((group) => group.sections);
const failed = key.checks.filter((c) => !c.ok);
const today = new Date().toISOString().slice(0, 10);

const out = [];
const line = (text = "") => out.push(text);

line("# Borepix answer key");
line();
line(
  `Generated ${today} by \`npm run answer-key\` from the question banks in \`src/\`. Same content as the founder page \`/admin/answers\`. ` +
    "Keep this file private: it is git-ignored and must not be committed, shared or published.",
);
line();
line(
  `${key.totals.items} items in ${key.totals.sections} sections: ${key.totals.questions} multiple-choice questions and ${key.totals.cards} flashcards.`,
);
line();

line("## Summary");
line();
line("| Section | Bank | Items | Correct answers by letter | Learner route | Source |");
line("| --- | --- | ---: | --- | --- | --- |");
for (const group of key.groups) {
  for (const section of group.sections) {
    line(
      `| ${cell(section.title)} | ${cell(group.title)} | ${section.items.length} | ${distributionText(section.distribution)} | \`${section.route}\` | \`${section.source}\` |`,
    );
  }
}
line(`| **Total** | | **${key.totals.items}** | | | |`);
line();

line("## Integrity checks");
line();
for (const c of key.checks) {
  line(`- ${c.ok ? "Pass" : "**Check**"}: ${md(c.label)}. ${md(c.detail)}.`);
}
line();

if (key.advisories.length > 0) {
  line("## Answer position");
  line();
  line("Sections where one letter is the correct answer on more than half of the items, so a learner could guess the pattern.");
  line();
  for (const a of key.advisories) line(`- **${md(a.title)}.** ${md(a.body)}`);
  line();
}

line("## Not in a bank");
line();
for (const note of key.outsideBanks) {
  line(`- **${md(note.title)}.** ${md(note.body)}`);
}
line();

for (const group of key.groups) {
  line(`## ${md(group.title)}`);
  line();
  line(md(group.description));
  line();

  for (const section of group.sections) {
    const noun = section.kind === "card" ? "cards" : "questions";
    line(`### ${md(section.title)} (${section.items.length} ${noun})`);
    line();
    line(`Source \`${section.source}\` · learner route \`${section.route}\``);
    line();
    if (section.distribution) {
      line(`Correct answers by letter: ${distributionText(section.distribution)}`);
      line();
    }

    for (const item of section.items) {
      line(`#### ${item.number}. \`${item.id}\` · ${item.tags.map(md).join(" · ")}`);
      line();
      if (section.kind === "card") {
        line(`**Front:** ${md(item.prompt)}`);
        line();
        line(`**Back (answer):** ${md(item.answer)}`);
        line();
        continue;
      }

      line(md(item.prompt));
      line();
      for (const option of item.options) {
        const label = `${option.letter}. ${md(option.text)}`;
        const head = option.correct ? `- **${label}** (correct answer)` : `- ${label}`;
        // Two trailing spaces force a line break inside the list item before the note.
        line(option.note ? `${head}  \n  Note: ${md(option.note)}` : head);
      }
      line();
      line(`**Correct answer:** ${md(item.answer)}`);
      line();
      line(`**Rationale:** ${md(item.rationale ?? "")}`);
      line();
      if (item.usedIn.length > 0) {
        line(`**Also used in:** ${item.usedIn.map(md).join("; ")}`);
        line();
      }
    }
  }
}

writeFileSync(outFile, `${out.join("\n").trimEnd()}\n`, "utf8");

console.log(
  `answer-key: wrote ${path.relative(root, outFile)} (${key.totals.items} items in ${sections.length} sections, ${key.checks.length - failed.length}/${key.checks.length} checks passed).`,
);
if (failed.length > 0) {
  for (const c of failed) console.error(`answer-key: check failed: ${c.label}. ${c.detail}.`);
  process.exitCode = 1;
}
