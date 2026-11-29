# Borepix web

Landing page, store and web app for **Borepix**, the advanced modalities training and education ecosystem for Radiologic Technologists mastering MRI, Interventional Radiology and CT.

- **Stack:** Next.js 16 (App Router, Turbopack, Cache Components), React 19, TypeScript, Tailwind CSS v4, Framer Motion, Zustand, Three.js, Lenis (smooth scrolling on the marketing pages), lucide-react. Type is Geist, with JetBrains Mono for readouts.
- **Design system:** [`design-system/MASTER.md`](design-system/MASTER.md) (tokens, typography, motion, a11y) and [`design-system/ECOSYSTEM.md`](design-system/ECOSYSTEM.md) (the landing-page and store build contract: copy, routes, stores, file ownership). Tokens live in [`src/app/globals.css`](src/app/globals.css).

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build
npm run start      # serve the production build
npm run lint
npm run answer-key # writes the founder answer key to QUIZ_ANSWER_KEY.md (git-ignored)
npm run check-env  # the secret check that runs before every build
```

Set `NEXT_PUBLIC_SITE_URL` (for example `https://www.borepix.com`) in production so canonical URLs, the sitemap and social cards point at the real domain.

## What's here

| Route | What it is |
|---|---|
| `/` | Landing page: release banner, scroll-driven 3D modality hero (closed-bore MRI scanner, then CT scanner, then mobile X-ray C-arm, modelled procedurally in Three.js), modality strip, hardware blueprint with the interactive MRI dome (the hero's MRI split into five layers: exploded view, layer pins, patient scan simulation), anatomy workbooks, self-quiz preview, test-key marketplace, Kearny community drive with pledge widget, affiliate call to action, mobile app, FAQ, final CTA |
| `/anatomy`, `/anatomy/[slug]` | Free clinical workbooks with interactive SVG diagrams: MRI Cross-Sectional Anatomy, Vascular IR Pathways, Advanced CT Protocols |
| `/quizzes`, `/quizzes/[slug]` | Free self-quizzes with rationales, scoring and topic breakdown |
| `/store`, `/store/[slug]` | Amazon-style storefront for CE test keys, suites, library passes and the app license: search, filters, sort, ratings, Add to Cart, Buy Now |
| `/account` | My Account: profile, orders, license keys, redeem a key, CE summary, community pledges |
| `/faq`, `/about` | FAQ, and About Us (the co-founders Aida and Justin Boling, mission, values) |
| `/affiliates` | Affiliate program sign-up and partner portal |
| `/admin` | Founder dashboard (gated by `src/proxy.ts`, `noindex`) |
| `/admin/answers` | Founder answer key: every self-quiz, registry-prep and flashcard item with its correct answer and rationale, filter and print layout (gated with `/admin`, `noindex`, not in the sitemap) |
| `/signup`, `/login` | Preview sign-up and sign-in (local only, see below) |
| `/app/**` | Registry-prep web app: dashboard, practice, mock exams, MRI Mastery lessons and labs, flashcards, settings |
| `/terms`, `/privacy`, `/disclaimer`, `/dmca` | Terms of Service, Privacy Policy, Educational Disclaimer, DMCA Copyright Notice |
| `/legal/[slug]` | Refund Policy and Trademark Notice |
| `/dev/machine-lab` | Development only (404 in production): one hero machine in the hero's studio, `?m=mri\|ct\|xray&view=grid\|hero\|single` |

Store, workbook, quiz, FAQ, About and community data live in [`src/data`](src/data). The cart and checkout UI state is [`src/lib/store/cart.ts`](src/lib/store/cart.ts); orders, license keys and pledges are [`src/lib/store/orders.ts`](src/lib/store/orders.ts); both persist to `localStorage` and hydrate after mount via `StoreHydrator`. Learner progress for the web app is [`src/lib/store/progress.ts`](src/lib/store/progress.ts).

## Security and legal

- **Legal pages:** `/terms`, `/privacy`, `/disclaimer` and `/dmca` (plus `/legal/refunds` and `/legal/trademarks`). Content is in [`src/lib/content/legal.ts`](src/lib/content/legal.ts); old `/legal/terms`, `/legal/privacy` and `/legal/disclaimer` links redirect permanently. Copyright notices go to `legal@borepix.com`.
- **Headers:** [`next.config.ts`](next.config.ts) sends `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, HSTS with preload, `Referrer-Policy: strict-origin-when-cross-origin`, a `Permissions-Policy`, and a baseline Content-Security-Policy on every response. Extend the CSP before adding any third-party script, font or analytics.
- **Secrets:** only `NEXT_PUBLIC_SITE_URL` is exposed to the browser. `npm run build` runs [`scripts/check-env.mjs`](scripts/check-env.mjs) first and fails if a `NEXT_PUBLIC_` variable looks like a credential or a key literal is found in `src/`. Copy [`.env.example`](.env.example) to `.env.local`; everything matching `.env*` except the example is git-ignored.
- **Admin gate:** [`src/proxy.ts`](src/proxy.ts) protects `/admin`. Set `ADMIN_ACCESS_KEY`, open `/admin?key=<value>` once, and a secure HTTP-only cookie keeps you signed in for 12 hours. Production fails closed when the key is unset.
- **Sessions and validation:** future account sessions use the HTTP-only cookie helpers in [`src/lib/server/session-cookie.ts`](src/lib/server/session-cookie.ts), never browser storage. Every form parses its input with the Zod schemas in [`src/lib/schemas`](src/lib/schemas), which are also the contract for server actions and route handlers. Rate-limit presets and the CORS allowlist for those handlers are in [`src/lib/server`](src/lib/server).
- **Specs and audit:** [`docs/security`](docs/security) holds the binding auth, OWASP, RLS, environment and threat-model standards plus the 36-point audit of 13 Nov 2026; [`CLAUDE.md`](CLAUDE.md) points AI sessions at them. Sign-up requires an unchecked-by-default consent to the Terms, Privacy Policy and Educational Disclaimer.

## Release mode

`release` in [`src/lib/site.ts`](src/lib/site.ts) puts the platform in its Alpha/Beta preview: `commerceEnabled: false` hides every price and purchase control, turns the cart store's add/buy/checkout actions into no-ops, shows the Beta notice banner, and switches the community widget to in-kind item pledges. The workbooks, quizzes, diagrams and accounts stay fully open. Set `commerceEnabled: true` (and update `launch`) for the public launch in March 2027.

The founder dashboard at `/admin` and its answer key at `/admin/answers` are not linked from the public site and are `noindex`; they must sit behind real authentication before launch.

## Promotions

Promo codes are listed in `promoCodes` in [`src/lib/schemas/commerce.ts`](src/lib/schemas/commerce.ts) (code, percent off promo-eligible products, start and end). The list is empty, so the cart answers every code with "That code is not recognised." The cart, checkout and future server actions all read this one list; a code saved in a visitor's cart that is no longer listed is dropped when the cart loads.

## The modality hero

[`src/components/landing/modality-hero`](src/components/landing/modality-hero) is the landing hero: a pinned stage that hands over from a closed-bore MRI scanner to a CT scanner to a mobile X-ray C-arm as the page scrolls, with a giant watermark word behind each machine and a numbered rail that jumps between them. The machines are procedural Three.js (no model files, no brand marks); the headline and copy are server-rendered. Under `prefers-reduced-motion` the hero becomes a single static screen and the rail switches machines instantly. Contract and rules: `design-system/ECOSYSTEM.md` §6d (hero) and §6e (Lenis).

## The MRI bore

[`src/components/landing/dome`](src/components/landing/dome) renders the interactive MRI scanner in the hardware blueprint section (`#dome-stage`) in Three.js. It is the hero's MRI (the same builder, `modality-hero/scene/machines/mri.ts`) split into five layers (cover, superconducting magnet, gradient coils, RF birdcage, patient table) that explode along the bore axis on hover, toggle or scroll, a layer legend that isolates each part, a table slider, and a scan simulation that advances the patient to isocenter while the RF coil pulses. It builds on the client only, once the stage nears the viewport, on its own canvas whose WebGL context it releases on unmount, and falls back to a static diagram without WebGL.

## Legacy hero media pipeline

The previous landing page scrubbed an MRI image sequence on scroll; its frames remain under `public/frames` and `public/frames-sm` and can be rebuilt with `scripts/process-media.ps1`. The components under `src/components/landing/scroll-hero.tsx` and `src/components/landing/hero` are no longer mounted.

## Not wired up yet

This build is front-end only. Before launch:

- **Payments.** The checkout is a simulated Stripe flow: it validates the card locally, generates license keys in the browser and stores the order on the device. Connect Stripe Checkout or Payment Intents server-side, generate keys there, and email them.
- **Accounts.** Sign-up and sign-in store a profile in the browser. Connect a real auth provider so orders and keys follow the user across devices.
- **CE records.** Redeeming a key is recorded locally. The CE library, assessments and certificates need a backend.
- **Pledges.** Community pledges are recorded locally for Borepix to fulfill; no money is collected on the site.
- **App-store links.** `site.appLinks` in [`src/lib/site.ts`](src/lib/site.ts) is `null` until the apps are published; the badges open a launch-notification form until then.
- **Legal copy.** The legal pages are templates and need review by qualified counsel.
- **Content review.** Workbooks, quizzes and product descriptions should be reviewed by a credentialed R.T.(R)(MR) or (CT)/(VI) educator before sale.

## Notes

- This folder sits inside OneDrive. OneDrive syncing `node_modules`, `.next` and the frame folders can slow installs and builds and occasionally lock files on Windows. Consider moving the project out of OneDrive, or pausing sync while you build.
- `AGENTS.md` is generated by Next.js and points coding agents at the version-matched docs in `node_modules/next/dist/docs`.
