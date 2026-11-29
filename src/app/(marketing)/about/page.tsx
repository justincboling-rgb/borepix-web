import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  BookOpen,
  Check,
  HeartHandshake,
  KeyRound,
  Library,
  ListChecks,
  LockOpen,
  MapPin,
  Rotate3d,
  Smartphone,
  Stethoscope,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Reveal, RevealGroup, RevealItem } from "@/components/ui/reveal";
import { about, type Founder } from "@/data/about";
import { community } from "@/data/community";
import { MODALITY_SHORT } from "@/data/types";
import { commerceEnabled, release, site } from "@/lib/site";

const title = "About Us";
const description =
  "Borepix is a mother-and-son partnership in Kearny, New Jersey, combining clinical authority with interactive 3D learning tools for Radiologic Technologists. Meet Aida and Justin Boling.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/about" },
  openGraph: { type: "website", siteName: site.name, title: `${title} | ${site.name}`, description, url: "/about" },
  twitter: { card: "summary", title: `${title} | ${site.name}`, description },
};

const VALUE_ICONS: Record<(typeof about.values)[number]["id"], LucideIcon> = {
  clinical: Stethoscope,
  interactive: Rotate3d,
  "free-first": LockOpen,
  neighbours: HeartHandshake,
};

const BUILD_ICONS: Record<(typeof about.builds)[number]["id"], LucideIcon> = {
  workbooks: BookOpen,
  quizzes: ListChecks,
  "hardware-3d": Rotate3d,
  "test-keys": KeyRound,
  "ce-library": Library,
  "mobile-app": Smartphone,
};

const sectionClass = "border-t border-white/8 py-20 sm:py-24";
const labelClass = "text-[0.6875rem] font-semibold tracking-[0.16em] uppercase";
const inlineLinkClass =
  "inline-flex min-h-11 items-center gap-1.5 font-medium text-blush underline decoration-blush/40 underline-offset-4 transition-colors duration-150 hover:decoration-blush";

/** Initials in a pink-ringed disc. Decorative: the founder's name is printed beside it. */
function InitialsAvatar({ initials }: { initials: string }) {
  return (
    <span
      aria-hidden
      className="inline-flex size-16 shrink-0 rounded-full bg-linear-to-br from-blush via-pink to-rose p-px sm:size-20"
    >
      <span className="flex size-full items-center justify-center rounded-full bg-ink font-display text-xl font-[680] tracking-[-0.04em] text-fg sm:text-2xl">
        {initials}
      </span>
    </span>
  );
}

/**
 * Hero art: the two founders' initials as overlapping discs over faint bore rings, one for the clinical
 * side and one for the technology. Decorative; the founders section below carries the facts.
 */
function FounderDuo() {
  const [clinical, technical] = about.founders;
  return (
    <div aria-hidden className="relative hidden h-[26rem] items-center justify-center lg:flex">
      <div className="absolute top-1/2 left-1/2 size-[26rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/[0.05]" />
      <div className="absolute top-1/2 left-1/2 size-[19rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/[0.07]" />
      {/* Labels sit diagonally (clinical above, technology below) so they never collide over the overlap. */}
      <div className="relative flex items-center">
        <span className="relative flex size-44 items-center justify-center rounded-full border border-blush/45 bg-pink/[0.06] font-display text-5xl font-[700] tracking-[-0.05em] text-fg">
          {clinical.initials}
          <span className={`${labelClass} absolute bottom-full left-1/2 mb-5 -translate-x-1/2 whitespace-nowrap text-blush`}>
            {clinical.side}
          </span>
        </span>
        <span className="relative -ml-12 flex size-44 items-center justify-center rounded-full border border-silver/30 bg-white/[0.035] font-display text-5xl font-[700] tracking-[-0.05em] text-fg">
          {technical.initials}
          <span className={`${labelClass} absolute top-full left-1/2 mt-5 -translate-x-1/2 whitespace-nowrap text-silver`}>
            {technical.side}
          </span>
        </span>
      </div>
    </div>
  );
}

function FounderCard({ founder }: { founder: Founder }) {
  return (
    <article
      id={founder.id}
      aria-labelledby={`${founder.id}-name`}
      className="panel relative isolate flex h-full scroll-mt-28 flex-col overflow-hidden rounded-2xl p-6 sm:p-8 lg:p-10"
    >
      <div aria-hidden className="haze-top pointer-events-none absolute inset-x-0 top-0 -z-10 h-40 opacity-70" />
      <div className="flex items-start justify-between gap-4">
        <InitialsAvatar initials={founder.initials} />
        <p className={`${labelClass} pt-1 text-right text-blush`}>{founder.side}</p>
      </div>
      <h3
        id={`${founder.id}-name`}
        className="mt-8 text-2xl font-[680] tracking-[-0.035em] text-fg sm:text-3xl"
      >
        {founder.name}
      </h3>
      <p className="mt-2 text-sm font-medium text-silver sm:text-base">{founder.role}</p>
      <p className="mt-6 max-w-[52ch] text-base leading-relaxed text-fg/80">{founder.bio}</p>
      <div className="mt-auto pt-8">
        <div className="border-t border-white/8 pt-6">
          <h4 className={`${labelClass} text-muted`}>{founder.listLabel}</h4>
          <ul role="list" className="mt-4 space-y-2.5 text-sm text-fg/85 sm:text-base">
            {founder.list.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <Check className="mt-1 size-4 shrink-0 text-blush" strokeWidth={2} aria-hidden />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </article>
  );
}

export default function AboutPage() {
  return (
    <main id="main" className="relative isolate">
      <div aria-hidden className="haze-top pointer-events-none absolute inset-x-0 top-0 -z-10 h-[36rem]" />
      <div aria-hidden className="bg-grid pointer-events-none absolute inset-x-0 top-0 -z-10 h-[30rem]" />

      {/* Header */}
      <header className="container-x pt-16 pb-20 sm:pt-20 sm:pb-24">
        <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] lg:gap-10">
          <Reveal className="max-w-3xl">
            <p className="eyebrow">{about.eyebrow}</p>
            <h1 className="mt-5 text-[clamp(2.1rem,10vw,2.75rem)] leading-[0.98] font-[700] tracking-[-0.05em] text-fg sm:text-[clamp(2.5rem,4.8vw,4.75rem)]">
              {about.title.lead} <span className="text-gradient">{about.title.accent}</span>
            </h1>
            <p className="mt-7 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">{about.lede}</p>
            <div className="mt-8 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <span className="inline-flex items-center gap-2">
                <MapPin className="size-4 text-silver" strokeWidth={1.75} aria-hidden />
                {site.hq.city}, {site.hq.state}
              </span>
              <span aria-hidden className="text-subtle">
                ·
              </span>
              <span className="num text-fg">{MODALITY_SHORT.all}</span>
              {/* Phones wrap the link onto its own line, so the separator would dangle there. */}
              <span aria-hidden className="hidden text-subtle sm:inline">
                ·
              </span>
              <a href="#founders" className={inlineLinkClass}>
                Meet the founders
                <ArrowDown className="size-4" strokeWidth={1.75} aria-hidden />
              </a>
            </div>
          </Reveal>
          <FounderDuo />
        </div>
      </header>

      {/* Founders */}
      <section id="founders" aria-labelledby="about-founders-heading" className={`${sectionClass} scroll-mt-24`}>
        <div className="container-x">
          <div className="max-w-3xl">
            <p className="eyebrow">The founders</p>
            <h2 id="about-founders-heading" className="mt-4 text-3xl font-semibold text-fg sm:text-4xl">
              A <span className="whitespace-nowrap">mother-and-son</span> partnership.
            </h2>
            <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">
              One brings clinical authority. The other builds the modern, interactive tools that carry it.
            </p>
          </div>
          <RevealGroup className="mt-12 grid gap-4 md:grid-cols-2 lg:gap-6">
            {about.founders.map((founder) => (
              <RevealItem key={founder.id} className="h-full">
                <FounderCard founder={founder} />
              </RevealItem>
            ))}
          </RevealGroup>
        </div>
      </section>

      {/* Mission */}
      <section aria-labelledby="about-mission-heading" className={sectionClass}>
        <div className="container-x grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <div className="lg:sticky lg:top-28 lg:self-start">
            <p className="eyebrow">Mission</p>
            <h2 id="about-mission-heading" className="mt-4 text-3xl font-semibold text-fg sm:text-4xl">
              Better resources for Radiologic Technologists.
            </h2>
          </div>
          <Reveal className="max-w-[68ch] space-y-5 text-base leading-7 text-fg/80 sm:text-[1.0625rem] sm:leading-8">
            {about.story.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </Reveal>
        </div>
      </section>

      {/* Values */}
      <section aria-labelledby="about-values-heading" className={sectionClass}>
        <div className="container-x">
          <p className="eyebrow">How we work</p>
          <h2 id="about-values-heading" className="mt-4 max-w-3xl text-3xl font-semibold text-fg sm:text-4xl">
            Four things we hold to.
          </h2>
          <RevealGroup className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {about.values.map((value) => {
              const Icon = VALUE_ICONS[value.id];
              return (
                <RevealItem key={value.id} className="h-full">
                  <article className="hairline flex h-full flex-col rounded-2xl bg-card p-6 transition-colors duration-250 ease-out-expo hover:border-white/20">
                    <span className="inline-flex size-11 items-center justify-center rounded-xl border border-line bg-ink text-blush">
                      <Icon className="size-5" strokeWidth={1.75} aria-hidden />
                    </span>
                    <h3 className="mt-5 text-lg font-semibold text-fg">{value.title}</h3>
                    <p className="mt-3 text-sm leading-relaxed text-muted">{value.body}</p>
                  </article>
                </RevealItem>
              );
            })}
          </RevealGroup>
        </div>
      </section>

      {/* What Borepix offers */}
      <section aria-labelledby="about-offers-heading" className={sectionClass}>
        <div className="container-x grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <div className="lg:sticky lg:top-28 lg:self-start">
            <p className="eyebrow">What Borepix offers</p>
            <h2 id="about-offers-heading" className="mt-4 text-3xl font-semibold text-fg sm:text-4xl">
              Six parts. One ecosystem.
            </h2>
            <p className="mt-5 max-w-md text-muted">
              {commerceEnabled
                ? "Read and practise free. Pay only for the key, the pass or the app license."
                : `Read and practise free today. Test keys, the CE Library pass and the app license open with the public launch in ${release.launch}.`}
            </p>
          </div>
          <ul role="list" className="hairline divide-y divide-line rounded-2xl bg-card">
            {about.builds.map((item) => {
              const Icon = BUILD_ICONS[item.id];
              // Store items show a launch badge and a browse label until commerce opens.
              const previewCta = "commerce" in item && !commerceEnabled ? item.commerce.ctaPreview : null;
              return (
                <li key={item.id} className="reveal">
                  <Link
                    href={item.href}
                    className="group flex items-start gap-4 px-5 py-5 transition-colors duration-150 hover:bg-card-2 sm:px-6"
                  >
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-line bg-ink text-silver transition-colors duration-150 group-hover:text-blush">
                      <Icon className="size-5" strokeWidth={1.75} aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <span className="font-display text-base font-semibold text-fg sm:text-lg">{item.title}</span>
                        {previewCta ? <Badge>Public launch · {release.launch}</Badge> : null}
                      </span>
                      <span className="mt-1 block text-sm leading-relaxed text-muted">{item.description}</span>
                      <span className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-blush">
                        {previewCta ?? item.cta}
                        <ArrowRight
                          className="size-4 transition-transform duration-150 group-hover:translate-x-0.5"
                          strokeWidth={1.75}
                          aria-hidden
                        />
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* Community */}
      <section aria-labelledby="about-community-heading" className={sectionClass}>
        <div className="container-x">
          <Reveal>
            <div className="panel haze-top relative overflow-hidden rounded-2xl p-6 sm:p-10 lg:p-12">
              <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
                <div>
                  <p className="eyebrow">
                    <MapPin className="size-4" strokeWidth={1.75} aria-hidden />
                    {community.eyebrow}
                  </p>
                  <h2 id="about-community-heading" className="mt-4 text-2xl font-semibold text-fg sm:text-3xl">
                    {community.title}
                  </h2>
                  <blockquote className="mt-6 max-w-3xl border-l border-blush pl-6">
                    <p className="font-display text-lg font-medium leading-snug text-fg sm:text-xl">{community.statement}</p>
                  </blockquote>
                  <p className="mt-6 max-w-2xl text-sm leading-relaxed text-muted sm:text-base">
                    {commerceEnabled
                      ? `A portion of every test key sold funds a quarterly supply drive for ${community.partner.name}.`
                      : `Borepix funds a quarterly supply drive for ${community.partner.name}.`}{" "}
                    Pledges made on the site are fulfilled by Borepix from the shelter&rsquo;s published wish lists. Next
                    drive: <span className="font-medium text-fg">{community.nextDrive}</span>.
                  </p>
                </div>
                <ButtonLink href="/#community" variant="secondary" size="lg" className="lg:mb-1">
                  See the community drive
                  <ArrowRight className="size-4" strokeWidth={1.75} aria-hidden />
                </ButtonLink>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* Closing */}
      <section aria-labelledby="about-cta-heading" className="border-t border-white/8 py-24 text-center sm:py-32">
        <div className="container-x">
          <p className="eyebrow justify-center">Start here</p>
          <h2 id="about-cta-heading" className="mx-auto mt-5 max-w-3xl text-3xl font-semibold text-fg sm:text-4xl lg:text-5xl">
            Stop guessing. <span className="text-gradient">Start leading.</span>
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-muted">
            {commerceEnabled
              ? "Official CE test keys, the Complete Suite and the CE Library pass are in the store."
              : `Every workbook and self-quiz is open and free during the ${release.label}. Official CE test keys and the CE Library pass open with the public launch in ${release.launch}.`}
          </p>
          <div className="mt-10 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <ButtonLink href="/store" size="lg">
              Access CE Library &amp; Store
              <ArrowRight className="size-4" strokeWidth={1.75} aria-hidden />
            </ButtonLink>
            <ButtonLink href="/anatomy" variant="secondary" size="lg">
              Open the workbooks
            </ButtonLink>
          </div>
          <p className="mt-8 text-sm text-muted">
            Questions or feedback? Write to{" "}
            <a href={`mailto:${site.supportEmail}`} className={inlineLinkClass}>
              {site.supportEmail}
            </a>
          </p>
        </div>
      </section>
    </main>
  );
}
