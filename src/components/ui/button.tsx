import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

type Variant = "primary" | "secondary" | "ghost";
type Size = "sm" | "md" | "lg";

/** Values of the shared `data-circle-fill` attribute (see `@/components/ui/circle-fill`). */
export type CircleFillVariant = Variant | "icon";

const base =
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-xl font-semibold " +
  "transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out " +
  "active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45";

// Background and border hovers use `not-data-cf-active:hover:` (Circle fill block in globals.css): the circle
// fill's end state, applied instantly under reduced motion, before hydration or if GSAP fails to load, and
// standing down while the fill animates. Each variant's hover background matches its --cf-fill.
const variants: Record<Variant, string> = {
  primary:
    "bg-pink-strong text-white shadow-[var(--shadow-glow-sm)] hover:shadow-[var(--shadow-glow)] not-data-cf-active:hover:bg-pink-deep active:bg-pink-deep",
  secondary:
    "border border-white/12 bg-white/[0.04] text-fg not-data-cf-active:hover:border-pink-strong not-data-cf-active:hover:bg-pink-strong",
  ghost: "text-muted hover:text-fg not-data-cf-active:hover:bg-white/10",
};

const sizes: Record<Size, string> = {
  sm: "min-h-11 px-3.5 text-sm",
  md: "min-h-11 px-5 text-[0.95rem]",
  lg: "min-h-13 px-7 text-base",
};

export function buttonClasses({
  variant = "primary",
  size = "md",
  className,
}: { variant?: Variant; size?: Size; className?: string } = {}) {
  return cn(base, variants[variant], sizes[size], className);
}

/**
 * Spread onto any element that should get the circle-fill hover. `Button` and `ButtonLink` do this
 * themselves; use it with `buttonClasses()` on other elements, or set `data-circle-fill` directly.
 */
export function circleFill(variant: CircleFillVariant = "primary") {
  return { "data-circle-fill": variant } as const;
}

type CircleFillProp = {
  /** Circle-fill hover (on by default). Pass `false` to opt out, e.g. in dense lists. */
  circleFill?: boolean;
};

type ButtonProps = ComponentProps<"button"> & { variant?: Variant; size?: Size } & CircleFillProp;

export function Button({ variant = "primary", size, className, type = "button", circleFill: fill = true, ...props }: ButtonProps) {
  return (
    <button
      type={type}
      data-circle-fill={fill ? variant : undefined}
      className={buttonClasses({ variant, size, className })}
      {...props}
    />
  );
}

type ButtonLinkProps = Omit<ComponentProps<typeof Link>, "className"> & {
  variant?: Variant;
  size?: Size;
  className?: string;
  children: ReactNode;
} & CircleFillProp;

export function ButtonLink({ variant = "primary", size, className, circleFill: fill = true, ...props }: ButtonLinkProps) {
  return (
    <Link
      data-circle-fill={fill ? variant : undefined}
      className={buttonClasses({ variant, size, className })}
      {...props}
    />
  );
}
