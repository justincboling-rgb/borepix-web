import { Check } from "lucide-react";
import { DOME_PARTS } from "@/components/landing/dome/parts";
import { LazyDome } from "@/components/landing/lazy-dome";
import { Reveal, RevealGroup, RevealItem } from "@/components/ui/reveal";
import { SectionHeading } from "@/components/ui/section-heading";
import { larmorMHz } from "@/lib/mri-physics";

/** What the stage does, in the order a visitor meets it. Every line describes a control that exists. */
const GUIDE = [
  { term: "Drag", text: "Turn the scanner on its turntable. Arrow keys work too." },
  { term: "Pins 1–5", text: "Isolate one layer and read what it does." },
  { term: "Exploded view", text: "Pull the five layers apart along the bore. Scrolling does it too, unless reduced motion is on." },
  { term: "Run scan", text: "The couch reaches isocenter, the RF coil pulses and the gradients switch." },
  { term: "Table", text: "Slide the couch between table out and table in." },
] as const;

/**
 * Hardware blueprint: the heading and a short guide to the controls, then the interactive MRI dome on a
 * wide borderless stage (the landing hero's scanner, split into its five layers), then the five layers
 * as numbered specification cards. The cards read the same data the 3D dome uses, so the two never
 * disagree.
 */
export function DomeBlueprint() {
  return (
    <section id="dome" aria-labelledby="dome-heading" className="relative border-t border-white/8 bg-ink py-24 sm:py-32">
      <div className="container-x">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:items-end lg:gap-16">
          <Reveal>
            <SectionHeading
              id="dome-heading"
              eyebrow="Hardware blueprint"
              title="Inside the MRI dome."
              lede={`Outer cover to patient couch, the engineering behind every sequence you run. The static field at 3.0 T precesses hydrogen at ${larmorMHz(3).toFixed(1)} MHz; everything else in the bore exists to shape, encode and read that signal.`}
            />
          </Reveal>
          <Reveal delay={0.08}>
            <dl className="border-t border-white/8">
              {GUIDE.map((item) => (
                <div key={item.term} className="flex gap-4 border-b border-white/8 py-3 sm:gap-6">
                  <dt className="w-28 shrink-0 pt-0.5 font-mono text-[0.6875rem] font-semibold tracking-[0.16em] text-blush uppercase sm:w-32">
                    {item.term}
                  </dt>
                  <dd className="text-sm leading-relaxed text-muted">{item.text}</dd>
                </div>
              ))}
            </dl>
          </Reveal>
        </div>

        {/* Wide borderless stage: transparent canvas, the dome lays out its own controls inside. */}
        <div id="dome-stage" className="relative -mx-4 mt-12 h-[700px] scroll-mt-24 sm:mx-0 sm:h-[640px] lg:mt-16 lg:h-[680px]">
          <LazyDome />
        </div>

        <RevealGroup className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {DOME_PARTS.map((part, i) => (
            <RevealItem key={part.id}>
              <article className="panel card-lift flex h-full flex-col rounded-2xl p-7">
                <div className="flex items-center justify-between">
                  <span className="num inline-flex size-10 items-center justify-center rounded-xl border border-pink/40 bg-pink/10 text-sm font-semibold text-blush">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="font-mono text-[0.6875rem] tracking-[0.16em] text-muted uppercase">{part.short}</span>
                </div>
                <h3 className="mt-6 text-xl font-semibold text-fg">{part.name}</h3>
                <p className="mt-3 text-sm leading-relaxed text-muted">{part.detail}</p>
                <ul className="mt-6 space-y-2 border-t border-white/8 pt-5 text-sm text-fg/85">
                  {part.specs.map((spec) => (
                    <li key={spec} className="flex items-start gap-2.5">
                      <Check className="mt-0.5 size-4 shrink-0 text-blush" strokeWidth={2} aria-hidden />
                      <span>{spec}</span>
                    </li>
                  ))}
                </ul>
              </article>
            </RevealItem>
          ))}
          <RevealItem>
            <aside className="flex h-full flex-col justify-between rounded-2xl border border-pink/30 bg-pink/5 p-7">
              <div>
                <p className="eyebrow">Interactive</p>
                <h3 className="mt-4 text-xl font-semibold text-fg">Take the bore apart.</h3>
                <p className="mt-3 text-sm leading-relaxed text-muted">
                  Drag the scanner to turn it and open the exploded view to see the layers nest. A numbered pin isolates a layer and
                  shows its specs. Run a scan to watch the couch reach isocenter while the RF coil pulses and the gradient coils switch.
                </p>
              </div>
              <a
                href="#dome-stage"
                className="mt-6 inline-flex min-h-11 items-center font-medium text-blush underline decoration-blush/40 underline-offset-4 transition-colors duration-150 hover:decoration-blush"
              >
                Back to the dome
              </a>
            </aside>
          </RevealItem>
        </RevealGroup>
      </div>
    </section>
  );
}
