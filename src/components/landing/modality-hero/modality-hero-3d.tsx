import { ArrowRight, Smartphone } from "lucide-react";
import type { ReactNode } from "react";
import { ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { site } from "@/lib/site";
import { ModalityHeroController } from "./modality-hero-controller";
import { ModalityRail, ModalityStageLabel } from "./modality-rail";
import { ModalityWatermark } from "./modality-watermark";
import { ScrollCanvasScene } from "./scroll-canvas-scene";

/**
 * Landscape vs portrait follows the WebGL framing: at aspect >= 1.05 (the `[@media(min-aspect-ratio:21/20)]`
 * variant below) the machine sits at ~63% of the stage width and the copy column is on the left; on
 * portrait the machine is centred high (~34% of the height) and the copy is anchored to the bottom.
 * `[@media(max-height:620px)]` compacts short viewports (phone landscape, small laptop windows).
 */

/** Three true things about the product. No numbers that are not true of this codebase. */
const FACTS = ["Workbooks and self-quizzes, free", "Official CE test keys", `Built in ${site.hq.city}, ${site.hq.state}`];

/** If JavaScript never runs: one screen, the MRI copy only, no rail (its buttons need the controller). */
const NO_SCRIPT_CSS =
  '#hero{height:100svh!important}#hero [data-hero-beat="1"],#hero [data-hero-beat="2"],#hero [data-hero-rail]{display:none!important}';

const BEAT =
  "pointer-events-auto [grid-area:1/1] self-end will-change-[opacity,transform] [@media(min-aspect-ratio:21/20)]:self-center";

/** Beats 1 and 2 start hidden in the server markup; the controller takes over after hydration. */
const HIDDEN_BEAT_STYLE = { opacity: 0, transform: "translate3d(0, 16px, 0)", pointerEvents: "none" } as const;

const H2 =
  "mt-4 font-display text-[clamp(1.9rem,8.6vw,2.4rem)] leading-none font-[700] tracking-[-0.045em] text-balance text-fg sm:text-[clamp(2.25rem,5.4vw,3rem)] [@media(max-height:620px)]:text-[1.75rem] [@media(min-aspect-ratio:21/20)]:mt-5 [@media(min-aspect-ratio:21/20)]:text-[clamp(2.1rem,min(3.9vw,7.4svh),3.75rem)] [@media(min-aspect-ratio:21/20)]:[@media(max-height:620px)]:text-[clamp(1.6rem,6.4svh,2.25rem)]";

const BODY =
  "mt-4 max-w-[26rem] text-[0.9375rem] leading-relaxed text-muted sm:text-base xl:text-[1.0625rem] [@media(max-height:620px)]:mt-3 [@media(max-height:620px)]:text-sm";

/** Tiny tracked uppercase label with the accent dot, after the template's eyebrow. Pass the text colour. */
function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={cn(
        "flex items-center gap-2.5 text-[10px] leading-none font-semibold tracking-[0.16em] uppercase sm:text-[11px]",
        className,
      )}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-pink" />
      {children}
    </p>
  );
}

/** Plain-text spec labels separated by a middle dot (not chips), after the template. Pass the display class. */
function SpecLabels({ label, items, className }: { label: string; items: readonly string[]; className?: string }) {
  return (
    <ul
      aria-label={label}
      className={cn(
        "flex-wrap items-center gap-x-3 gap-y-1.5 text-[10px] leading-4 font-medium tracking-[0.12em] text-muted uppercase sm:text-[10.5px]",
        className,
      )}
    >
      {items.map((item, i) => (
        <li key={item} className="flex items-center gap-3">
          {i > 0 ? (
            <span aria-hidden className="text-subtle">
              ·
            </span>
          ) : null}
          {item}
        </li>
      ))}
    </ul>
  );
}

/**
 * Landing hero: three procedurally modelled machines (MRI, CT scanner, X-ray C-arm) that hand over to each
 * other as the page scrolls through a pinned stage, with a giant watermark word behind each one and a
 * numbered rail at the bottom. The h1 and every word of copy are server-rendered; only the canvas, the
 * watermark motion and the rail are client leaves. Under prefers-reduced-motion the track collapses to one
 * screen in CSS and the rail switches machines instantly.
 */
export function ModalityHero3D() {
  return (
    <ModalityHeroController
      id="hero"
      aria-labelledby="hero-title"
      className="relative isolate h-[320svh] overflow-x-clip bg-ink motion-reduce:h-auto md:h-[360svh] md:motion-reduce:h-auto"
    >
      <noscript>
        <style>{NO_SCRIPT_CSS}</style>
      </noscript>

      <div
        data-hero-stage
        className="sticky top-16 isolate h-[calc(100svh-4rem)] overflow-hidden motion-reduce:relative motion-reduce:top-0 motion-reduce:h-auto motion-reduce:min-h-[calc(100svh-4rem)]"
      >
        {/* Background: near-black, a faint grid fading down from the top edge, pink haze, and a soft glow behind the machine. */}
        <div aria-hidden className="pointer-events-none absolute inset-0 z-0 bg-linear-to-b from-ink-2 via-ink to-ink">
          <div className="haze-top absolute inset-x-0 top-0 h-[55%] opacity-80" />
          <div className="bg-grid absolute inset-0 opacity-50" />
          <div className="absolute top-[34%] left-1/2 size-[min(130vw,44rem)] -translate-1/2 rounded-full bg-radial-[circle_at_center] from-pink/[0.15] via-pink/[0.045] to-transparent to-70% [@media(min-aspect-ratio:21/20)]:top-1/2 [@media(min-aspect-ratio:21/20)]:left-[63%] [@media(min-aspect-ratio:21/20)]:size-[min(64vw,62rem)]" />
          <div className="absolute inset-x-0 bottom-0 h-40 bg-linear-to-t from-ink to-transparent" />
        </div>

        <ModalityWatermark />

        <div className="absolute inset-0 z-[2]">
          <ScrollCanvasScene className="absolute inset-0" />
        </div>

        {/* Legibility scrims: under the bottom-anchored copy on portrait, a faint left wash on landscape. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 z-[3] h-[68%] bg-linear-to-t from-ink from-30% via-ink/90 via-55% to-transparent [@media(min-aspect-ratio:21/20)]:hidden"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 z-[3] hidden w-1/2 bg-linear-to-r from-ink/70 via-ink/25 to-transparent [@media(min-aspect-ratio:21/20)]:block"
        />

        {/* Topline: tiny tracked labels joined by a hairline. The stage itself pins below the sticky nav. */}
        <div aria-hidden className="absolute inset-x-0 top-[1.5rem] z-[3] [@media(max-height:620px)]:hidden">
          <div className="container-x flex items-center text-[9px] leading-none font-semibold tracking-[0.18em] text-muted uppercase sm:text-[10px]">
            <span className="flex items-center gap-2">
              <span className="size-1 rounded-full bg-pink" />
              Advanced modality training
            </span>
            <span className="mx-4 h-px flex-1 bg-white/8" />
            <ModalityStageLabel />
          </div>
        </div>

        {/* Copy beats, absolutely stacked in one grid cell; the controller cross-fades them. */}
        <div className="pointer-events-none absolute inset-x-0 bottom-[4.75rem] z-[4] sm:bottom-[8rem] [@media(max-height:620px)]:bottom-[4.5rem] [@media(min-aspect-ratio:21/20)]:top-[2.75rem] [@media(min-aspect-ratio:21/20)]:bottom-[8rem] [@media(min-aspect-ratio:21/20)]:flex [@media(min-aspect-ratio:21/20)]:items-center [@media(min-aspect-ratio:21/20)]:[@media(max-height:620px)]:top-[0.75rem] [@media(min-aspect-ratio:21/20)]:[@media(max-height:620px)]:bottom-[4.5rem]">
          <div className="container-x">
            <div className="grid max-w-[34rem] [@media(min-aspect-ratio:21/20)]:w-[min(520px,40vw)] [@media(min-aspect-ratio:21/20)]:max-w-none">
              {/* Beat 0, MRI. Copy fixed by the client: do not paraphrase. */}
              <div data-hero-beat="0" className={BEAT}>
                <Eyebrow className="enter text-blush">Advanced modalities · XR · IR · CT · MR</Eyebrow>

                <h1
                  id="hero-title"
                  className="enter enter-1 mt-4 font-display text-[clamp(2.1rem,10vw,2.75rem)] leading-[0.98] font-[720] tracking-[-0.05em] text-balance text-fg sm:text-[clamp(2.5rem,6.4vw,3.5rem)] [@media(max-height:620px)]:text-[1.875rem] [@media(min-aspect-ratio:21/20)]:mt-5 [@media(min-aspect-ratio:21/20)]:text-[clamp(2.5rem,min(4.8vw,8.6svh),4.75rem)] [@media(min-aspect-ratio:21/20)]:[@media(max-height:620px)]:text-[clamp(1.75rem,7svh,2.5rem)]"
                >
                  Your pathway to <span className="text-gradient">mastery of modalities</span>
                </h1>

                <p className={cn("enter enter-2", BODY, "[@media(min-aspect-ratio:21/20)]:mt-5")}>
                  The definitive intelligence and advanced modality ecosystem for Radiologic Technologists in X-Ray,
                  IR, CT and mastering MRI. Stop guessing. Start leading.
                </p>

                <div
                  data-hero-actions
                  className="enter enter-3 mt-6 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3 [@media(max-height:620px)]:mt-4"
                >
                  <ButtonLink href="/store" className="w-full sm:w-auto sm:min-h-13 sm:text-sm [@media(max-height:620px)]:min-h-11">
                    Access CE Library &amp; Store
                    <ArrowRight className="size-4" strokeWidth={1.75} aria-hidden />
                  </ButtonLink>
                  <ButtonLink href="/#app" variant="secondary" className="w-full sm:w-auto sm:min-h-13 sm:text-sm [@media(max-height:620px)]:min-h-11">
                    <Smartphone className="size-4 text-silver" strokeWidth={1.75} aria-hidden />
                    Download iOS / Android App
                  </ButtonLink>
                </div>

                <SpecLabels
                  label="About Borepix"
                  items={FACTS}
                  className="enter enter-4 mt-7 hidden border-t border-white/8 pt-4 sm:flex [@media(max-height:740px)]:hidden"
                />
              </div>

              {/* Beat 1, CT. Facts only: the CT content Borepix ships is the Advanced CT Protocols workbook and self-quiz. */}
              <div data-hero-beat="1" className={BEAT} style={HIDDEN_BEAT_STYLE}>
                <Eyebrow className="text-silver">
                  <span>
                    <span className="text-blush tabular-nums">02</span> / Computed Tomography
                  </span>
                </Eyebrow>
                <h2 className={H2}>Time the bolus. Read the slice.</h2>
                <p className={BODY}>
                  CT turns a helical acquisition into cross-sections in seconds. The free Advanced CT Protocols workbook
                  and self-quiz cover contrast phases, bolus tracking, iodine delivery and the dose you sign off.
                </p>
                <SpecLabels
                  label="CT topics"
                  items={["Contrast phases", "Bolus tracking", "Dose metrics"]}
                  className="mt-5 flex"
                />
                <div data-hero-actions inert className="mt-6 flex [@media(max-height:620px)]:mt-4">
                  <ButtonLink
                    href="/anatomy/advanced-ct-protocols"
                    variant="secondary"
                    className="sm:min-h-13 sm:text-sm [@media(max-height:620px)]:min-h-11"
                  >
                    Open the CT workbook
                    <ArrowRight className="size-4 text-silver" strokeWidth={1.75} aria-hidden />
                  </ButtonLink>
                </div>
              </div>

              {/* Beat 2, X-ray. */}
              <div data-hero-beat="2" className={BEAT} style={HIDDEN_BEAT_STYLE}>
                <Eyebrow className="text-silver">
                  <span>
                    <span className="text-blush tabular-nums">03</span> / Radiography
                  </span>
                </Eyebrow>
                <h2 className={H2}>The baseline every suite is built on.</h2>
                <p className={BODY}>
                  Registry-style radiography practice, timed mock exams and flashcards live in the web app. Every
                  practice and exam item comes with a full rationale.
                </p>
                <SpecLabels
                  label="Radiography topics"
                  items={["Patient care", "Image production", "Procedures"]}
                  className="mt-5 flex"
                />
                <div data-hero-actions inert className="mt-6 flex [@media(max-height:620px)]:mt-4">
                  <ButtonLink href="/app" variant="secondary" className="sm:min-h-13 sm:text-sm [@media(max-height:620px)]:min-h-11">
                    Open registry prep
                    <ArrowRight className="size-4 text-silver" strokeWidth={1.75} aria-hidden />
                  </ButtonLink>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div
          data-hero-rail
          className="absolute inset-x-0 bottom-0 z-[5] pb-3 sm:pb-6 [@media(max-height:620px)]:pb-3"
        >
          <div className="container-x">
            <ModalityRail />
          </div>
        </div>
      </div>
    </ModalityHeroController>
  );
}
