# Borepix Design System (MASTER)

Source of truth for every page and component. Generated from the ui-ux-pro-max skill
("Modern Dark Cinema" typography, dark-only cinematic style, reduced-motion and a11y rules),
then corrected: the skill's default palette was matrix green, which does not fit the brand.
The palette below is the brand's neon pink, measured for WCAG contrast.

## Brand
- Product: Borepix. The advanced modalities training and education ecosystem for Radiologic Technologists (MRI, IR, CT): free workbooks and self-quizzes, official CE test keys and library passes sold in the store, the registry-prep web app, and a mobile app. Build contract for the landing page and store: `ECOSYSTEM.md`.
- Voice: precise, calm, clinical confidence. Short declarative sentences. No hype words ("revolutionary", "ultimate"), no emoji.
- Never invent statistics, pass rates, user counts, testimonials, awards, or press logos. If a number is not true of this codebase, do not print it.
- Trademark style: first prominent use of ARRT on a page is "ARRT®". Borepix is independent and not affiliated with or endorsed by ARRT or ASRT.
- Do not name competitors (ASRT, MRI Master) in UI copy. Compare against categories ("review books", "lecture-only courses").

## Color tokens (Tailwind v4 `@theme`, use the utility names, never raw hex in components)
Pure-black base since the advanced-modality ecosystem build (see `ECOSYSTEM.md`). Pinks are measured from the logo mark.

| Token | Hex | Use | Contrast |
|---|---|---|---|
| `ink` | #000000 | page background | — |
| `ink-2` | #0A0A0A | elevated / alternating sections | — |
| `card` | #0E0E0F | cards, panels | — |
| `card-2` | #161617 | hover / nested panels | — |
| `line` | #262626 | borders, dividers (neutral-800; or `white/8`) | — |
| `fg` | #FFFFFF | primary text | 21:1 on ink |
| `muted` | #A1A1AA | secondary text | 8.3:1 ink, 7.9:1 card |
| `subtle` | #7C7C85 | tertiary text, ONLY on ink, ≥14px | 4.7:1 ink |
| `silver` | #D4D4D8 | machinery-inspired neutrals, icons | 14.5:1 |
| `pink` | #FF007F | neon accent, glows, focus, text accents on ink | 5.4:1 ink |
| `pink-strong` | #E0006F | primary button background (white text) | white 4.8:1 |
| `pink-deep` | #B8005B | pressed state of primary | — |
| `rose` | #EC4899 | secondary accent, gradients | 5.8:1 ink |
| `blush` | #FF66C4 | logo pink, eyebrow labels, links | 7.7:1 ink |
| `success` | #34D399 | correct answers (always with icon + text) | 9.7:1 card |
| `warning` | #FBBF24 | flagged items | 11.2:1 card |
| `danger` | #F87171 | incorrect answers (always with icon + text) | 6.8:1 card |

White text on `pink` (#FF007F) is only 3.8:1, so solid pink buttons use `pink-strong`.

## Typography
One family, after the studio template the landing hero emulates: huge, tight display type against tiny tracked uppercase labels.
- Display and text: **Geist** (`font-display` and `font-sans` both map to `--font-geist`), variable weight 100–900, self-hosted by `next/font` (CSP `font-src 'self'`). It replaces Sora (display) and Inter (body). Odd weights such as 650, 720 or 880 are fine (`font-[720]`).
- Hero display (h1): sentence case, weight 650–750, tracking -0.045em to -0.055em, line-height ~0.98, `text-balance`; `clamp(2.5rem, 4.8vw, 4.75rem)` on desktop, about `clamp(2.1rem, 10vw, 2.75rem)` on phones. Hero h2s use the same treatment one step smaller.
- Section headings: weight 600–700, tracking -0.02em (global default) to -0.045em for large display sizes, `text-balance`.
- Labels (hero eyebrows, spec labels, topline, rail): 10–11px (9px only for decorative labels), weight 600, uppercase, tracking 0.12–0.18em, in `text-muted`, `text-silver` or `text-blush` (never `text-subtle` below 14px). Spec labels are plain text separated by a middle dot, not chips. Numbers use `tabular-nums`.
- Body: 400/500, 16px base (15px on phones in the hero), line-height 1.6; measure ~26rem in hero copy, 60–75ch elsewhere.
- Decorative watermark words: weight 880, tracking -0.07em, line-height 0.85, blush at 7–9% opacity, aria-hidden, no glow.
- Mono: JetBrains Mono (`font-mono`) for HUD readouts, scan parameters (TR 500 ms, TE 15 ms, 3.0 T), timers, scores. Use `tabular-nums`.
- Eyebrow labels in sections: `.eyebrow` (mono, 12px, uppercase, 0.18em tracking, blush).
- Scale: 10 / 11 / 12 / 14 / 16 / 18 / 20 / 24 / 30 / 36 / 48 / 60 / 76.

## Layout
- Container: `.container-x` (max-w 80rem, 16px gutters → 24px sm → 32px lg).
- Section rhythm: `py-24 sm:py-32` for landing sections; `py-8` for app pages.
- Breakpoints: 375 / 640 / 768 / 1024 / 1280. Mobile-first. No horizontal scroll at 375px.
- Z-index scale: content 0, sticky 10, nav 40, overlay 50, modal 60, toast 70.
- Radius: cards `rounded-2xl`, controls `rounded-xl`, pills `rounded-full`.

## Surfaces & effects
- `.glass`: translucent card with 1px white/8 border and blur. Use for floating UI over imagery only.
- `.panel`: solid `card` background + `line` border. Default for app UI.
- Glow: `.glow-pink` (box-shadow) on ONE primary element per view. Neon is an accent, not a fill.
- Background texture: `.bg-grid` (faint 48px grid) and radial pink haze at section tops. Subtle.
- No glitch effects, no scanline overlays, no skewed text. This is medical education, not a game.

## Motion
- Tokens: fast 150ms (hover, press), base 250ms (state change), slow 500ms (reveal). Ease `cubic-bezier(.16,1,.3,1)` for arrivals.
- Reveal on scroll: add class `reveal` (CSS scroll-driven, no JS; content is visible when unsupported or reduced motion).
- Animate only `transform` and `opacity`. One documented exception: the header's settled bar ↔ floating pill morph (`FloatingNavbar`) transitions position, size, radius and padding for 0.5s, once per crossing of the dock line, never per scroll frame, and instantly under reduced motion (`ECOSYSTEM.md` §6c).
- `prefers-reduced-motion: reduce`: no scroll scrubbing (show static poster), no auto-advancing anything, instant transitions. The landing hero follows this with a static mode: its track collapses to one screen in CSS and the rail switches machines instantly.
- Max 1–2 animated elements per viewport outside the hero.
- Smooth scrolling: Lenis runs on the marketing pages only, and only for a fine hovering pointer without a reduced-motion preference (`<SmoothScroll />` in the marketing layout; handle in `src/lib/scroll/lenis.ts`). Scroll-linked code reads `getLenis()?.scroll ?? window.scrollY` and must work on native scroll too. Never stack a second smoothing on Lenis values. Scrollable overlays need `data-lenis-prevent` (horizontal strips `data-lenis-prevent-horizontal`), and modal layers call `pausePageScroll()` / `resumePageScroll()`. See `ECOSYSTEM.md` §6e.

## Components
- Buttons: `Button` / `ButtonLink` from `@/components/ui/button` — variants `primary | secondary | ghost`, sizes `sm | md | lg`. Min height 44px. One primary per view.
- Button hover (circle fill): every `Button` / `ButtonLink` carries `data-circle-fill` (its variant). On a mouse hover a circle grows from the cursor's entry point over the button (0.8s, expo.out, GSAP loaded on first hover) and shrinks toward the exit point; the label switches to its high-contrast colour in the same frame, so it holds ≥ 4.5:1 throughout. No effect for touch, pen, disabled buttons or reduced motion (the CSS hover state applies instantly). Write a host's background and border hovers as `not-data-cf-active:hover:*`. Opt out with `circleFill={false}`; opt other elements in with `{...circleFill(variant)}`. Details: `ECOSYSTEM.md` §6f.
- Header: `Nav` inside `FloatingNavbar`, a constant 64px sticky box whose glass bar docks into a floating rounded pill (10px from the top, 52px tall, inset 12px, max 75rem) once the page scrolls 24px past where the header sticks, and settles again within 4px. Nothing below it shifts, and the pill's bottom edge (62px) stays above the hero's 64px pin line. Details: `ECOSYSTEM.md` §6c.
- Icons: `lucide-react`, stroke 1.75, sizes 16 / 20 / 24. Decorative icons get `aria-hidden`. Icon-only buttons need `aria-label`.
- Focus: visible 2px blush outline with 3px offset (global). Never remove it.
- Forms: visible labels, helper text, inline errors under the field linked by `aria-describedby`, `autocomplete` attributes.
- Correct/incorrect states: color + icon + text label. Never color alone.

## Accessibility (must pass)
- Text contrast ≥ 4.5:1 (use the token table). Large text ≥ 3:1.
- One `h1` per page, sequential headings.
- Keyboard: everything reachable and operable; Escape closes overlays; focus returns to trigger.
- Skip link to `#main` is in the root layout. Every page's main element must have `id="main"`.
- Live regions for score/timer changes use `aria-live="polite"` sparingly.

## Next.js 16 rules for this repo
- Read `node_modules/next/dist/docs/` for any API you use; this version differs from older training data.
- `cacheComponents` is on: visited routes stay mounted but hidden (React Activity). Effects run cleanup on hide and re-run on show. Do not use `new Date()`/`Math.random()` in Server Components at render; do it in client components or effects.
- Server Components by default. Add `"use client"` only to interactive leaves.
- Use `next/link` for internal links, `next/image` for content images, `next/font` (already wired).
- Reduced motion in SSR'd client components: Framer's `useReducedMotion()` reads the media query during hydration, so branching an `initial` style on it mismatches the server HTML. Keep `initial` the same and branch the `transition` (or `animate`) instead, or read `usePrefersReducedMotion()` from `@/lib/hooks/use-prefers-reduced-motion`, which is false until hydration ends.
- Client state for the web app lives in `@/lib/store/progress` (localStorage, SSR-safe via useSyncExternalStore).
