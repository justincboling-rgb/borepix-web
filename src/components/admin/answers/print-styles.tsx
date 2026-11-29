/**
 * Print layout for /admin/answers. Nothing here applies on screen.
 *
 * - Paper colours: the design tokens are re-pointed inside the page root, so every token utility prints
 *   dark on white without a second set of classes. --color-white is re-pointed too, so `white/8` hairlines
 *   print as faint grey rules. Named colours and color-mix only, no hex.
 * - Paper size: the root font size drops to 12px, which scales every rem-based utility down for print.
 * - No site chrome: everything beside this <main> (release banner, nav, footer, drawers) is hidden.
 *   The `:not([style*="display: none"])` guard keeps the rule off other pages while this route stays
 *   mounted in the background under React Activity, which hides it with an inline `display: none`.
 * - Page breaks (one quiz per page, no item split across pages) are Tailwind `print:` utilities on the
 *   elements themselves.
 *
 * A hoisted <style> (React 19 `href` + `precedence`) rather than a CSS module: the project's turbopack rule
 * for `*.css` hands every stylesheet to Tailwind as plain CSS, so `.module.css` class names are not exported.
 */
/** The page's <main> carries `data-answer-key-root`. */
const ROOT = "[data-answer-key-root]";
const ACTIVE = `${ROOT}:not([style*="display: none"])`;

const css = `
@media print {
  @page { margin: 16mm 14mm; }
  html:has(${ACTIVE}), body:has(${ACTIVE}) { background: white !important; color-scheme: light; }
  html:has(${ACTIVE}) { font-size: 12px; }
  body:has(${ACTIVE}) > :not(main) { display: none !important; }
  ${ROOT} * { box-shadow: none !important; text-shadow: none !important; }
  ${ROOT} {
    --color-ink: white;
    --color-ink-2: white;
    --color-card: white;
    --color-card-2: white;
    --color-white: black;
    --color-line: color-mix(in srgb, black 28%, white);
    --color-fg: black;
    --color-silver: color-mix(in srgb, black 78%, white);
    --color-muted: color-mix(in srgb, black 78%, white);
    --color-subtle: color-mix(in srgb, black 68%, white);
    --color-blush: black;
    --color-pink: black;
    --color-rose: black;
    --color-success: color-mix(in srgb, green 82%, black);
    --color-warning: color-mix(in srgb, darkorange 70%, black);
    --color-danger: color-mix(in srgb, red 72%, black);
    color: black;
  }
}
`;

export function AnswerKeyPrintStyles() {
  return (
    <style href="borepix-answer-key-print" precedence="default">
      {css}
    </style>
  );
}
