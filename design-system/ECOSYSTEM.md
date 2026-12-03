# Borepix Ecosystem Build Contract

Read this before touching any file under `src/`. It is the shared agreement between every component in the
advanced-modality landing page and store. `design-system/MASTER.md` still governs typography, motion limits
and accessibility; where the two differ, this file wins.

## 1. Positioning and voice

- **Product:** Borepix, the advanced modalities training and education ecosystem for Radiologic Technologists
  mastering **MRI, Interventional Radiology (IR) and CT**. Free workbooks and self-quizzes; money changes hands only
  for official **CE test keys**, **CE Library passes** and the **mobile app license**.
- **Voice:** high-ticket, confident, precise. Short declarative sentences. Authority without hype adjectives.
  No emoji. No exclamation marks in body copy.
- **Hero copy is fixed, verbatim.** The copy in §6c is current; it replaced the original H1 ("Most Rad Techs Stop at X-Ray…") and its sub:
  - Eyebrow: `Advanced modalities · XR · IR · CT · MR`
  - H1: `Your pathway to mastery of modalities` (the last three words carry `text-gradient`)
  - Sub: `The definitive intelligence and advanced modality ecosystem for Radiologic Technologists in X-Ray, IR, CT and mastering MRI. Stop guessing. Start leading.`
  - Primary CTA: `Access CE Library & Store` → `/store`
  - Secondary CTA: `Download iOS / Android App` → `/#app`
- **Community statement is fixed, verbatim** (`community.statement` in `src/data/community.ts`).
- **Footer must print:** `Privacy Policies`, `Terms of Service`, `Contact` (from `footerLegalLinks`) and
  `© 2026 Borepix. Co-founded for Radiologic Technologists.` (from `site.copyrightYear`, `site.name`, `site.copyrightTag`).
- Never invent testimonials, press logos, pass rates or user counts. Product ratings come from `src/data/products.ts` only.
- ARRT® on first prominent use per page. Borepix is independent of ARRT and ASRT.

## 2. Visual system (pure black, logo pink)

Tokens are Tailwind v4 utilities from `src/app/globals.css`. Never write raw hex in components.

| Utility | Value | Use |
|---|---|---|
| `bg-ink` | `#000000` | page background |
| `bg-ink-2` | `#0A0A0A` | alternating sections |
| `bg-card` / `bg-card-2` | `#0E0E0F` / `#161617` | panels, hover |
| `border-line` | `#262626` (neutral-800) | **the** border. Use `hairline` class or `border-line`. `border-white/8` is allowed for dividers. |
| `text-fg` | `#FFFFFF` | primary text |
| `text-muted` | `#A1A1AA` | secondary text |
| `text-subtle` | `#7C7C85` | tertiary, ≥14px only |
| `text-silver` | `#D4D4D8` | icons |
| `pink` | `#FF007F` | neon accent, glows |
| `pink-strong` / `pink-deep` | button bg / pressed |
| `blush` | `#FF66C4` | the logo pink: eyebrows, links, text accents |
| `rose` | `#EC4899` | gradient partner |
| `success` / `warning` / `danger` | states (always with icon + text) |

Classes available: `container-x`, `eyebrow`, `text-gradient`, `text-neon`, `glass`, `panel`, `hairline`, `glow-pink`,
`bg-grid`, `haze-top`, `num`, `reveal` (CSS scroll reveal), `enter` / `enter-1`…`enter-4` (hero load-in), `card-lift`, `mask-fade-x`, `scrollbar-thin`.
Animations: `animate-marquee`, `animate-ring`, `animate-float`. Hover: the button circle fill (`data-circle-fill`, §6f).

Rules:
- Generous whitespace: landing sections `py-24 sm:py-32`. Section headings via `SectionHeading` (`@/components/ui/section-heading`).
- Radii: cards `rounded-2xl`, controls `rounded-xl`, pills `rounded-full`. Borders are 1px, razor sharp. No drop shadows except `shadow-panel` and the pink glows.
- One neon glow element per view. Neon is an accent, not a fill.
- Buttons: `Button` / `ButtonLink` from `@/components/ui/button` (`primary | secondary | ghost`, `sm | md | lg`). Min 44px tall. One primary per view. Both carry the circle-fill hover by default (`circleFill={false}` opts out); other elements opt in with `{...circleFill(variant)}` (§6f).
- Icons: `lucide-react`, `strokeWidth={1.75}`, `aria-hidden` when decorative. Icon-only buttons need `aria-label`.
- Badges: `Badge` from `@/components/ui/badge` (`neon | neutral | success | warning | outline`).
- Ratings: `RatingStars` from `@/components/ui/rating-stars`.
- Entrance motion: `Reveal`, `RevealGroup`, `RevealItem` from `@/components/ui/reveal` (Framer Motion, reduced-motion and hydration safe: anything that changes a server-rendered `initial` style reads `usePrefersReducedMotion()` from `@/lib/hooks/use-prefers-reduced-motion`, which stays false until hydration ends, never Framer's `useReducedMotion()`) or the CSS `reveal` class. Animate only `transform` and `opacity`. Max 1–2 animated elements per viewport outside the hero.
- Typography: **Geist** is the single display and text family (`font-display` and `font-sans` both map to it; variable 100–900 via `next/font`, self-hosted). `font-mono` (JetBrains Mono) stays for readouts, SKUs, keys, prices in tables (`num`) and the `.eyebrow` class. Studio scale: huge, tight display type (weight 650–750, tracking −0.045em to −0.055em, line-height ~0.98) against tiny tracked uppercase labels (10–11px, weight 600, tracking 0.14–0.18em), hairline dividers and numbered rails. Details in `MASTER.md` → Typography.
- Mobile first. No horizontal scroll at 375px. Tap targets ≥ 44px.

## 3. Stack and Next.js 16 rules

- Next.js 16.4 App Router with `cacheComponents: true`, React 19.3, Tailwind v4, Framer Motion 12, Zustand 5, Three 0.180 (vanilla, no React wrapper), Lenis 1.3.27 (marketing pages, §6e), GSAP 3.15.1 (the circle fill only, imported on first hover, §6f), lucide-react.
- Server Components by default. Add `"use client"` only to interactive leaves. Pages and sections that merely compose data are server components.
- **Never call `Date.now()`, `new Date()` or `Math.random()` during render of a Server Component.** Use `useNow()` from `@/lib/hooks/use-now` (returns `null` until mounted) in client components for anything date-dependent. Render a neutral state while it is null.
- Dynamic routes need `generateStaticParams()` and must `notFound()` on unknown slugs. Type params as `{ params: Promise<{ slug: string }> }`. The default export is a **static shell** (`<main>` plus backgrounds) that renders an `async` body component inside `<Suspense fallback={<PageSkeleton />}>`; only the body awaits `params`. Awaiting `params` at the top of the page trips the dev overlay's `instant-shell-url-data` error under `cacheComponents` + `partialPrefetching` (see `src/app/(marketing)/store/[slug]/page.tsx`).
- Never call `new Date()` / `Date.now()` while rendering a Client Component that is mounted on every route (the cart drawer, checkout, toast): use `usePricingClock()` from `@/lib/store/cart` or `useNow()` and pass the date in. Event handlers may call `new Date()` freely.
- Metadata: export `metadata` (or `generateMetadata`) from every page with `title`, `description`, `alternates.canonical`.
- Links: `next/link`. Images: `next/image` for raster, inline SVG for generated art. The logo is `/logo.png` via `Logo` from `@/components/site/logo`.
- `next/dynamic` with `ssr: false` is only allowed inside a client component.
- Hydration safety: persisted stores skip hydration until `<StoreHydrator />` mounts (already in the marketing layout). Any UI that depends on stored state must look correct in the empty state for the first paint.
- Every page's `<main>` has `id="main"`. One `h1` per page. Sequential headings.
- Run from `borepix-web/`: `npx tsc --noEmit` and `npx eslint <your files>` must be clean for your files before you finish.

## 4. Data (`src/data`)

- `types.ts`: all shared types (`Product`, `Workbook`, `QuizQuestion`, `Order`, `Pledge`, labels).
- `products.ts`: catalogue, `getProduct(slug)`, `getProductById(id)`, `featuredProducts` (the three landing keys).
- `community.ts`: Kearny shelter copy, drive items, pledge tiers.
- Owned by builders: `workbooks.ts` (anatomy builder), `quizzes.ts` + `quiz-questions.ts` (quiz builder), `faq.ts` and `about.ts` (content builder).
- `about.ts`: `about` (the About page copy, only facts the founders supplied) and the `Founder` / `FounderId` types. `about.founders` (Aida Boling, Co-Founder & Clinical Lead; Justin Boling, Co-Founder & Creative/Technical Lead) feeds both the founder cards on `/about` (anchors `#aida-boling`, `#justin-boling`) and the Organization's `founder` entries in `src/components/site/json-ld.tsx`, so the two never disagree. Never print clinical credentials for Justin, or years, employers or certifications for either founder.

## 5. Stores (`src/lib/store`)

`useCart` (`@/lib/store/cart`):
```ts
const add = useCart((s) => s.add);            // add(productId, qty?, { openDrawer?: boolean })
const buyNow = useCart((s) => s.buyNow);      // buyNow(productId) → opens checkout for that line only
const openDrawer = useCart((s) => s.openDrawer);
const openCheckout = useCart((s) => s.openCheckout);
const lines = useCart((s) => s.lines);        // { productId, qty }[]
const count = useCartCount();                 // units in cart
const totals = useCartTotals();               // { subtotal, discount, total, itemCount, promo, promoError }
const checkoutLines = useCheckoutLines();     // ResolvedLine[] = { product, qty }[] for the checkout
applyPromo(code) → PromoResult; removePromo(); setQty(id, n); remove(id); clear();
drawerOpen / closeDrawer; checkoutOpen / closeCheckout; completeCheckout(); lastAdded / clearLastAdded()
```
`useOrders` (`@/lib/store/orders`):
```ts
placeOrder({ lines, totals, email, name, payment: { brand, last4 } }) → Order (keys generated per unit)
redeemKey(raw) → { ok, productId, alreadyRedeemed } | { ok: false, reason }
addPledge(amount, "one-time" | "monthly", name | null) → Pledge; removePledge(id)
orders, redeemed, pledges; useLicenseKeys(); pledgeSummary(pledges)
```
Promo codes: `promoCodes` in `src/lib/schemas/commerce.ts` (`PromoDefinition`: `code`, `percent`, `startsAt`, `endsAt`; `findPromo(code)`) is the only list, and server actions must check the same one. It is empty, so `promoCodeSchema` answers every code with "That code is not recognised." `validatePromo` checks a listed code's dates and eligible lines (test keys and suites). The cart's persist `merge` drops a stored code that is no longer listed.
Pricing helpers (`@/lib/pricing`): `formatPrice(n)`, `computeTotals`, `validatePromo`. Card helpers (`@/lib/keys`):
`detectCardBrand`, `luhnValid`, `formatCardNumber`, `formatExpiry`, `expiryValid`, `cvcValid`, `CARD_BRAND_LABEL`.
Learner profile (sign-in) is the existing `@/lib/store/progress` (`useProgress().profile`, `/login`, `/signup`).

## 6. Routes and file ownership

| Route / file | Owner | Notes |
|---|---|---|
| `src/app/(marketing)/layout.tsx`, `page.tsx` | lead | Composes the sections below in this order: `ModalityHero3D`, `ModalityStrip`, `DomeBlueprint`, `WorkbooksSection`, `QuizSection`, `StoreSection`, `CommunitySection`, `AffiliateCta`, `AppSection`, `Faq`, `FinalCta`. The layout also mounts `<SmoothScroll />` (§6e). |
| `src/components/site/nav.tsx`, `floating-navbar.tsx`, `auth-menu.tsx`, `release-banner.tsx`, `cart-trigger.tsx`, `footer.tsx`, `json-ld.tsx` | site shell | Sticky header (not fixed; it sits below the release banner in flow) whose glass bar docks into a floating pill on scroll (§6c), links from `marketingNav`, `ceLibraryCta` button, cart trigger with badge. |
| `src/components/landing/modality-hero/**`, `modality-strip.tsx`, `app-section.tsx`, `app-badges.tsx` | hero | The scroll-driven 3D modality hero, `ModalityHero3D` (§6d). `AppSection` has `id="app"`. |
| `src/components/landing/dome/*`, `lazy-dome.tsx`, `dome-blueprint.tsx` | dome | The interactive MRI dome: the hero's MRI (`buildMri` from `modality-hero/scene/machines/mri.ts`, unchanged, lit by the hero's `scene/studio.ts`) split into five layers (cover and table from the hero builder; magnet, gradient and RF coils from `dome/dome-internals.ts`) with the dome's own interactions: drag or arrow keys to turn, pins 1–5 to isolate a layer, exploded view (toggle or scroll), run scan, table slider. `<MriDome />` from `@/components/landing/dome/mri-dome` (client, self-contained, fills its parent; give it a container ≥ 440px tall) is rendered by `DomeBlueprint` through `LazyDome`. The dome imports the hero's `scene/kit`, `scene/studio`, `scene/types` and `machines/mri`, and never edits them. |
| `src/data/workbooks.ts`, `src/components/landing/workbooks-section.tsx`, `src/components/anatomy/**`, `src/app/(marketing)/anatomy/page.tsx`, `anatomy/[slug]/page.tsx` | anatomy | Three workbooks with interactive SVG diagrams, free review guides, link to the certifying test key. |
| `src/data/quizzes.ts`, `src/data/quiz-questions.ts`, `src/components/landing/quiz-section.tsx`, `src/components/quiz/**`, `src/app/(marketing)/quizzes/page.tsx`, `quizzes/[slug]/page.tsx` | quizzes | Three quizzes, ≥ 12 original questions each, full quiz engine with navigation, scoring, rationales. |
| `src/components/landing/store-section.tsx`, `src/components/store/**`, `src/app/(marketing)/store/page.tsx`, `store/[slug]/page.tsx` | store | Amazon-style grid: search, category filter, sort, stock badges, ratings, Add to Cart, Buy Now. Product art is generated SVG per `product.art`. |
| `src/components/commerce/cart-drawer.tsx`, `checkout-modal.tsx`, `cart-toast.tsx`, `order-receipt.tsx`, `src/components/ui/sheet.tsx`, `src/components/ui/dialog.tsx`, `src/components/account/**`, `src/app/(marketing)/account/page.tsx` | commerce | Slide-over cart, promo input (matched against `promoCodes`, §5; none configured), simulated Stripe checkout, receipt with license keys, My Account (profile, orders, keys, redeem, pledges). |
| `src/data/faq.ts`, `src/data/about.ts`, `src/components/landing/community-section.tsx`, `src/components/community/pledge-widget.tsx`, `src/components/landing/faq.tsx`, `final-cta.tsx`, `src/app/(marketing)/faq/page.tsx`, `about/page.tsx` | content | Kearny community section with one-click pledge widget, FAQ (native details), About Us (the two founders, mission, values, the six parts of the ecosystem), final CTA. |
| `src/app/(marketing)/admin/answers/page.tsx`, `src/components/admin/answers/**`, `scripts/export-answer-key.mjs` | answers | Founder answer key at `/admin/answers`: gated with `/admin` by `src/proxy.ts` (matcher `/admin/:path*`), `noindex`, not in the sitemap, linked only from the founder dashboard. Every self-quiz, registry-prep and flashcard item with its correct answer and rationale, a per-letter summary, integrity checks, a text filter and a print layout. `answer-banks.ts` is the one builder for the page and for `npm run answer-key`, which writes the git-ignored `QUIZ_ANSWER_KEY.md`. Client chunks hold no bank text. |
| `src/app/dev/machine-lab/page.tsx`, `src/components/landing/modality-hero/lab/**` | hero | Dev-only machine lab: `/dev/machine-lab?m=mri`, `ct` or `xray`, `&view=grid`, `hero` or `single` (all options in `lab/machine-lab.tsx`). Production builds answer 404. |

Cross-component imports must use only the exports named in this file. If you need something another owner
has not exported, build it locally in your own files rather than editing theirs.

## 6b. Affiliate program and founder dashboard (lead-owned)

- `src/lib/store/affiliates.ts`: `useAffiliates` (join, signIn, signOut, captureReferral, recordPayout), `affiliateStats`,
  `commissionFor`, `referralLink`, `useCurrentAffiliate`. Terms live in `affiliateProgram` in `src/lib/site.ts` (40%, 30-day
  attribution, $50 minimum, monthly Stripe/PayPal payouts).
- `?ref=CODE` is captured by `StoreHydrator`; `placeOrder` stamps `order.referralCode` from the active referral.
- `/affiliates` (`src/components/affiliates/affiliate-program.tsx`): sign-up form, then the partner portal (code, link,
  earned / paid / due, attributed orders). `/admin` (`src/components/admin/founder-dashboard.tsx`): KPIs, partner payout
  table with simulated payouts and CSV export, recent orders, and an Answer key panel linking to `/admin/answers`. `/admin` is `noindex` and must be gated by real auth before launch.
- Landing additions: `DomeBlueprint` after the modality strip (the interactive `MriDome` on a borderless stage `#dome-stage` beside the section heading from lg, stacked under it on phones, then the hardware spec cards from `dome/parts.ts`; `LazyDome` mounts it only when the stage nears the viewport); `AffiliateCta` after the
  community section. Header: see §6c.

## 6c. Alpha/Beta release mode (Nov 2026)

- `release` and `commerceEnabled` in `src/lib/site.ts`. While `commerceEnabled` is false: no price, dollar amount or purchase control renders anywhere customer-facing; `add`, `buyNow` and `openCheckout` in the cart store are no-ops; `ReleaseBanner` shows the Beta notice (no bar once commerce is live); product cards and the buy box show `LaunchBadge` / `LaunchNotify`; the pledge widget takes in-kind item pledges; the affiliate portal hides money. Flip the flag at launch and everything returns.
- Header: one line at every desktop width, lowercase wordmark `borepix` with the motto "Enter the dome" in bold silver, six links from `marketingNav`, then the cart icon, the person icon (`AuthMenu`: log in / create account, or account / dashboard / settings / sign out) and the CE Library CTA. No "Log in" or "My Account" text links.
- Floating navbar (`FloatingNavbar`, `src/components/site/floating-navbar.tsx`, used by `nav.tsx`): the header keeps one constant 64px box in the page flow (`sticky top-0 z-50 h-16`, below the release banner), so nothing below it ever shifts. Only the glass shell inside changes shape: a full-width bar (`bg-ink/80`, `backdrop-blur-md`, bottom hairline) at the top of the page, and a floating pill (10px from the top, 52px tall so its bottom edge stays above the hero's 64px pin line, inset 12px from the sides or 8px under 360px, at most 75rem wide, `rounded-2xl`, `bg-card/85` so `text-muted` links hold 4.5:1 even over the white MRI, `backdrop-blur-xl`, `shadow-panel`) once the page has scrolled 24px past the point where the header sticks. It settles again within 4px of that point (hysteresis), so the pill never forms while the banner is still on screen. A zero-height marker before the header gives that point.
  - `useHeaderDocked()` is one shared, ref-counted subscription to Lenis and native scroll that re-reads the position on every remount (StrictMode, Activity). The swap is a `data-state="settled|floating"` toggle with 0.5s CSS transitions of position, size, radius and padding on each crossing, never a per-frame scrub (the one exception to MASTER's transform/opacity rule), and it is instant under reduced motion. The open mobile menu holds the settled bar (`settled` prop); the menu panel is `<nav aria-label="Menu">` and starts at the header's bottom edge.
  - The header box ignores the pointer (`pointer-events-none`); the bar and the overlay take it back, so the margin around the pill passes clicks and wheel input to the page. Controls in the bar cancel the root scroll padding (`**:-scroll-mt-20`) and programmatic focus uses `preventScroll`, so focusing them never scrolls the page. Menus close when Activity hides the layout. The cart drawer and dialogs cover the pill.
- Copy rules: "Radiologic Technologists" is always capitalized; the company is in Kearny, New Jersey; support is info@borepix.com; the hero reads "Your pathway to mastery of modalities" with the sub "The definitive intelligence and advanced modality ecosystem for Radiologic Technologists in X-Ray, IR, CT and mastering MRI. Stop guessing. Start leading."
- ARRT trademark rules (ARRT Guidelines for Proper Trademark Use, Nov 2023): the mark is always ARRT® in user-facing copy, used as an adjective before a noun ("ARRT® examinations", "ARRT® content categories") or as "the ARRT®" for the organization; never part of a Borepix product, page, feature or account name, never the ARRT logo, never "approved by the ARRT" for CE. `trademarkNotice` in `src/lib/site.ts` is the required independence disclaimer and must appear on every page that shows the mark (site footer and app shell).
- The interactive MRI dome lives in `DomeBlueprint` (`#dome` section), on a borderless stage `#dome-stage`, right of the section heading from lg and between the heading and the spec cards on phones (transparent canvas, no box). `LazyDome` (`src/components/landing/lazy-dome.tsx`) shows the dome skeleton until the stage is within a screen of the viewport, so three and the second WebGL context are not loaded at hydration. It turns and explodes with page scroll (`inputs.scroll`); after the Exploded view toggle, scroll takes over again once its value agrees with the toggle or the stage leaves the viewport. The aside card's "Back to the dome" link targets `#dome-stage`. The dome shows the landing hero's MRI (§6d, `buildMri` with the hero's seed) split into its five layers, not a second model. It builds once, when the stage first comes within a screen of the viewport (IntersectionObserver, `rootMargin: "100% 0px"`), not on every Activity reveal; each build gets a canvas of its own, shaders are precompiled (`warm()`) before the first frame, and `dispose()` calls `forceContextLoss()` and removes that canvas, so Home → About → Home never adds a WebGL context. On phones the layer sheet opens collapsed (name, line, a Details button with `aria-expanded`, Close).
- Partner shelter: the company is in Kearny; the drives support **The Hoboken Shelter** (`community.partner` in `src/data/community.ts`, rendered by `PartnerShelter` under the community grid). Its mission statement, stats, wish-list and impact-report links, address, phone and contact are the shelter's official messaging; never paraphrase the mission or invent figures.

## 6d. Modality hero (Nov 2026)

The landing hero is a pinned, scroll-driven 3D stage: three procedurally modelled machines hand over to each other as the page scrolls, after the OXVO "Commerce 3D" studio template (huge tight type, tiny tracked labels, hairlines, a numbered rail).

- **Files** (`src/components/landing/modality-hero/`):
  - `modality-hero-3d.tsx` (server): `ModalityHero3D()`. The shell; the h1 and all copy are server-rendered.
  - `modality-hero-controller.tsx` (client): `ModalityHeroController`. Renders the outer `<section id="hero" aria-labelledby="hero-title">` (the scroll track), owns the one progress store, computes progress and paints the copy beats.
  - `modality-watermark.tsx` (client): `ModalityWatermark`. `modality-rail.tsx` (client): `ModalityRail`, `ModalityStageLabel`.
  - `scroll-canvas-scene.tsx` (client): `ScrollCanvasScene`, the transparent WebGL canvas. `scene/*` builds the machines (`scene/machines/mri.ts`, `ct.ts`, `c-arm.ts`; shared helpers in `scene/kit.ts`, lights and renderer in `scene/studio.ts`, the builder contract in `scene/types.ts`); `three` is imported only from modules reached through a dynamic `import()`.
  - `stages.ts` (`STAGES`, `frameAt`, `frameForStage`, `stageTargetProgress`, `beatStyle`) and `progress-store.ts` (`createHeroProgressStore`, `HeroProgressContext`, `useHeroProgress`) are the shared contract between the DOM layer and the scene.
- **Stages** (progress 0–1 through the track), in this order: MRI, closed-bore scanner, holds 0–0.22; CT, gantry scanner, 0.40–0.60; X-ray, mobile C-arm, 0.78–1. There are three stages only: the ultrasound console was removed in Nov 2026 and CT took the middle slot. Transitions fill the gaps (hold:transition about 60:40).
- **Track:** height is pure CSS: `h-[320svh]` on phones, `md:h-[360svh]`, `h-auto` under reduced motion. Never toggle it with JavaScript (cross-route `/#app` scrolls would land in the wrong place). The stage inside is `sticky top-16 h-[calc(100svh-4rem)]`: it pins below the 64px sticky nav, so the nav never covers it (under reduced motion it is `relative` with `min-h-[calc(100svh-4rem)]`). A `<noscript>` style collapses the track to one screen and shows only the MRI copy. Ids that link "to the hero" go on the outer section (`#hero`), never on elements inside the sticky stage.
- **Progress:** `(scroll − (trackTop − pinTop)) / (trackHeight − stageHeight)`, where pinTop is the stage’s computed sticky `top`, stageHeight its offsetHeight, and scroll is `getLenis()?.scroll ?? window.scrollY`, computed in framer-motion's render step. The controller writes one frame per animation frame to the store; the watermark, rail and scene read it imperatively. React re-renders only when the active stage changes.
- **Copy beats:** three blocks stacked in one grid cell (`data-hero-beat="0|1|2"`), cross-faded with `beatStyle` (opacity and translateY only). Beat 0 carries the fixed copy (§1) plus the facts row (`Workbooks and self-quizzes, free` · `Official CE test keys` · `Built in Kearny, New Jersey`). Beat 1 (CT): `02 / Computed Tomography`, h2 `Time the bolus. Read the slice.`, a body that names only what Borepix ships for CT (the free Advanced CT Protocols workbook and self-quiz: contrast phases, bolus tracking, iodine delivery, dose), spec labels `Contrast phases` · `Bolus tracking` · `Dose metrics`, CTA `Open the CT workbook` → `/anatomy/advanced-ct-protocols`. Beat 2 (X-ray): `03 / Radiography`, h2 `The baseline every suite is built on.`, body on registry-style practice, mock exams and flashcards in the web app, spec labels `Patient care` · `Image production` · `Procedures`, CTA `Open registry prep` → `/app`. A hidden beat gets `pointer-events: none` and its `[data-hero-actions]` row goes `inert` (except while it holds focus; the rows are re-checked whenever focus moves, and focus that lands in a faded row brings its beat back); the h1 itself is never inert or aria-hidden. One primary button per view (beat 0 only).
- **Layout:** follows the WebGL framing. Landscape (aspect ≥ 1.05): machine at ~63% of the stage width, copy column on the left (`min(520px, 40vw)`), vertically centred between the nav and the rail. Portrait: machine centred at ~34% of the stage height, copy bottom-anchored over a dark scrim. The pinned stage starts below the nav; at first paint the release banner pushes it down, so the bottom of beat 0 must still fit on a 375×812 screen. A decorative topline (`Advanced modality training` … `01 / MRI`, then `02 / CT Scanner`, `03 / X-Ray`) is aria-hidden.
- **Watermark:** two-line words `MRI / MACHINE`, `CT / SCANNER`, `X-RAY / MACHINE` from `STAGES[i].watermark`, aria-hidden. Geist 880, uppercase, tracking −0.07em, line-height 0.85, `text-blush/[0.07]` on landscape and `/[0.09]` on portrait, no glow. Each word is fitted so its widest line spans the stage minus gutters, capped at 19vw. Cross-fades with the playhead (`smoothstep(0.35, 1, weight)`, slight scale and lift). Pointer parallax (−14px/−8px) on fine pointers only.
- **Rail:** `Explore the modalities`, then `01 MRI — Closed-bore scanner`, `02 CT Scanner — Gantry system`, `03 X-Ray — Mobile C-arm` (`STAGES[i].label` and `.caption`), each over a 2px hairline track whose pink fill follows the playhead. The active button has a soft pink glow, a blush number and `aria-current="step"`; accessible names read "Show the MRI, closed-bore scanner", "Show the CT Scanner, gantry system" and "Show the X-Ray, mobile C-arm". A click glides to the middle of that stage's hold (Lenis, or native smooth scrolling). Tap targets ≥ 44px; numbers and captions hide on phones.
- **Reduced motion:** static mode. The track is one screen and not sticky, nothing follows scroll or auto-advances, the rail and the watermark switch machines instantly, no parallax.
- **Copy truth:** the machines and watermark words are generic equipment, never brands or logos, and nothing in 3D renders text. Don't add scanner specs or numbers to the hero unless they are true.

## 6e. Smooth scrolling (Lenis 1.3.27)

- `<SmoothScroll />` (`src/components/site/smooth-scroll.tsx`) is mounted once, in `src/app/(marketing)/layout.tsx`. Never in the root layout: `/app` and `(auth)` keep native scrolling for their own scroll containers and native dialogs.
- It runs only for `(prefers-reduced-motion: no-preference) and (hover: hover) and (pointer: fine)` (desktop mouse or trackpad). Touch devices and reduced motion keep native scrolling, so every scroll-linked feature must also work on native scroll. Lenis is ticked from framer-motion's frame loop (`autoRaf: false`), with `anchors: true` and `stopInertiaOnNavigate: true`.
- `src/lib/scroll/lenis.ts` is the module-level handle: `getLenis`, `setLenis`, `subscribeLenis`, `useLenisInstance`, `haltScrollInertia`, `pausePageScroll` / `resumePageScroll`, `scrollToTarget`. `window.lenis` is not the instance.
- Every scrollable overlay or panel (drawers, dialogs, the mobile menu, sticky tables of contents, anything `overflow-y-auto` inside a fixed layer) needs `data-lenis-prevent`; horizontal strips need `data-lenis-prevent-horizontal`. Otherwise Lenis swallows the wheel. A panel that only sometimes overflows (the legal TOC) uses `data-lenis-prevent-overflow`, which the provider’s `prevent` callback honours only while the panel actually overflows.
- Modal layers call `pausePageScroll()` on open and `resumePageScroll()` on close (`ui/sheet.tsx` does this inside its scroll lock). `body { overflow: hidden }` alone does not stop Lenis.
- Native CSS smooth scrolling is scoped to `html:not(.lenis)`. Don't stack a second smoothing (`useSpring`, a lerp) on scroll values read from Lenis. The hero scene is the one exception: it follows the frame with a fast damp (λ 24 under Lenis, λ 9 on native touch scroll) through `setInputSmoothed`.

## 6f. Button circle fill (Nov 2026)

- **What it is:** on mouse hover a circle grows from the exact entry point until it covers the host's farthest corner (0.8 s, GSAP `expo.out`) and shrinks toward the exit point on leave; an enter during a leave tweens on from the current circle. One global `<CircleFill />` (`src/components/ui/circle-fill.tsx`, mounted once in the root layout) drives every host with delegated `pointerover` / `pointerout` listeners, so server components, `onClick`, `disabled` and `next/link` stay untouched. GSAP downloads on the first qualifying hover, not in the initial bundle.
- **Hosts:** any element with `data-circle-fill="primary" | "secondary" | "ghost" | "icon"`. `Button` and `ButtonLink` set it from their variant (`circleFill={false}` opts out, for dense lists); other elements spread `circleFill(variant)` from `@/components/ui/button` (the legal pages' contact button does). The host gets injected `<span data-cf-clip aria-hidden><span data-cf-dot>` as its first child, `data-cf-active` while the mouse is over it, and `data-cf-live` from the entry until the dot has fully shrunk.
- **Colours** (the "Circle fill" block of `src/app/globals.css`): fill and label per variant through `--cf-fill` / `--cf-label` (primary `pink-deep`, secondary `pink-strong` covering its border, ghost and icon white at 10%; labels white). The label switches in the same frame the fill starts and holds until the dot is gone, so it is at least 4.5:1 against both the resting background and the fill at every moment of the sweep. The dot is hidden once the clip carries the settled fill, so translucent fills never double.
- **Hover classes on a host:** write background and border hovers as `not-data-cf-active:hover:*`. They give the end state instantly before JavaScript runs and under reduced motion, and stand down while the dot animates.
- **Never:** touch and pen get no effect (plain CSS states apply), nor do disabled hosts; nothing runs under `prefers-reduced-motion: reduce`. Focus rings stay visible at rest and while hovered. Nothing needs `overflow: hidden` on the host, so badges may overhang it.

## 7. Commerce flow (must work end to end)

1. Product card `Add to Cart` → `add(id, 1, { openDrawer: false })`; the toast shows "Added to cart" with a `View cart` action. `Buy now` → `buyNow(id)`.
2. Cart drawer: lines with quantity stepper, remove, promo input, subtotal / discount / total, `Checkout` → `openCheckout()`.
3. Checkout modal (simulated Stripe): email, name on card, card number (Luhn, brand icon), expiry, CVC, country/ZIP; promo already applied shows; `Pay $X` → 1.4 s processing state → `placeOrder` → receipt with order number and one license key per unit, `Copy`, `Go to My Account`. Escape and backdrop close; focus trapped; focus returns to the trigger.
4. Account page: signed-out state offers `/login` and `/signup` but still shows this device's orders; keys list with redeem status; `Redeem a key` input; pledges list.

## 8. Accessibility (must pass)

Contrast ≥ 4.5:1 with the token table; keyboard reachable; Escape closes overlays; `aria-live="polite"` for cart and quiz status changes; forms have visible labels, `autocomplete`, inline errors linked by `aria-describedby`; correct / incorrect states use color + icon + text.

## 9. Security and legal hardening (Nov 2026)

- **Legal routes.** `/terms`, `/privacy`, `/disclaimer` and `/dmca` are the canonical policies (`src/app/(marketing)/<slug>/page.tsx` → `LegalPage`); `/legal/refunds` and `/legal/trademarks` stay under `/legal`. Content lives in `src/lib/content/legal.ts`; paths in `legalPages` (`legalHref(slug)`); the renderer is `src/components/legal/legal-document.tsx`. Old `/legal/terms|privacy|disclaimer` URLs redirect permanently (`next.config.ts`). Copyright and DMCA mail goes to `legalEmail`; the entity is `legalEntity` ("Borepix LLC").
- **Headers.** `next.config.ts` sets X-Frame-Options DENY, nosniff, HSTS (2 years, preload), Referrer-Policy, Permissions-Policy and a baseline CSP (self-hosted scripts/styles/fonts; `data:`/`blob:` images and workers for the dome; no framing; dev adds `unsafe-eval` and WebSockets for HMR). Adding a third-party script or font means extending the CSP first. Vercel Web Analytics (`<Analytics />` in `src/app/layout.tsx`) is same-origin in production; its development debug host `va.vercel-scripts.com` is the one external `script-src` entry, dev only.
- **Secrets.** Only `NEXT_PUBLIC_SITE_URL` may reach the browser. `npm run build` runs `scripts/check-env.mjs` first and fails on secret-looking `NEXT_PUBLIC_` names or credential literals in `src/`. `.env.example` documents every variable.
- **Sessions.** `/admin` is gated by `src/proxy.ts`: `ADMIN_ACCESS_KEY` (server-only) is exchanged once for an HTTP-only, Secure, SameSite cookie; production fails closed without the key. Future account sessions use `src/lib/server/session-cookie.ts` (HTTP-only `borepix_session`), never localStorage.
- **Validation.** Every form parses its input with the Zod schemas in `src/lib/schemas/`; the same schemas are the contract for server actions and route handlers when the backend lands.
- **Clickwrap.** The sign-up checkbox (`src/components/auth/signup-form.tsx`) is unchecked by default and required; its label names the Terms of Service, Privacy Policy and Educational Disclaimer, and the error copy is `TERMS_MESSAGE` from `src/lib/schemas/auth.ts`.
- **Errors.** `src/app/error.tsx` is the generic route error boundary (message plus Next.js digest; no stack traces reach the browser).
- **Specs.** `docs/security/` (`auth.md`, `security.md`, `RLS-policies.md`, `env.md`, `threat-model.md`, `audit-2026-11-13.md`) is binding for every backend addition; `CLAUDE.md` at the project root tells AI sessions to read it first. Server helpers for the backend live in `src/lib/server/` (session cookie, rate limit, CORS allowlist).
