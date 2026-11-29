"use client";

import { motion, type HTMLMotionProps } from "framer-motion";
import type { ReactNode } from "react";
import { usePrefersReducedMotion } from "@/lib/hooks/use-prefers-reduced-motion";

type Props = Omit<HTMLMotionProps<"div">, "children"> & {
  children: ReactNode;
  /** Seconds to wait before the entrance starts. Use for staggered siblings. */
  delay?: number;
  /** Pixels the element travels up as it enters. */
  distance?: number;
  /** Play once (default) or every time it enters the viewport. */
  once?: boolean;
};

const EASE = [0.16, 1, 0.3, 1] as const;
const INSTANT = { duration: 0 } as const;

/*
 * Reduced motion: the server HTML and the hydration render always carry the hidden `initial` style, so they
 * match. Right after hydration the preference flips `reduce` on, and the element jumps to its end state with
 * no transition (`animate` instead of `whileInView`), so nothing waits for the viewport or moves.
 */

/**
 * Entrance animation driven by Framer Motion's viewport observer. Fades and lifts into place.
 * Honors prefers-reduced-motion by showing the content in place at once, with no transform.
 */
export function Reveal({ children, delay = 0, distance = 24, once = true, ...rest }: Props) {
  const reduce = usePrefersReducedMotion();
  return (
    <motion.div
      initial={{ opacity: 0, y: distance }}
      animate={reduce ? { opacity: 1, y: 0 } : undefined}
      whileInView={reduce ? undefined : { opacity: 1, y: 0 }}
      viewport={{ once, margin: "0px 0px -10% 0px" }}
      transition={reduce ? INSTANT : { duration: 0.7, delay, ease: EASE }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

/** Staggers direct children that are <Reveal> elements by `step` seconds each. */
export function RevealGroup({ children, step = 0.08, className }: { children: ReactNode; step?: number; className?: string }) {
  const reduce = usePrefersReducedMotion();
  return (
    <motion.div
      className={className}
      initial="hidden"
      animate={reduce ? "show" : undefined}
      whileInView={reduce ? undefined : "show"}
      viewport={{ once: true, margin: "0px 0px -10% 0px" }}
      variants={{ hidden: {}, show: { transition: { staggerChildren: reduce ? 0 : step } } }}
    >
      {children}
    </motion.div>
  );
}

/** A child of <RevealGroup>. */
export function RevealItem({ children, className, distance = 20 }: { children: ReactNode; className?: string; distance?: number }) {
  const reduce = usePrefersReducedMotion();
  return (
    <motion.div
      className={className}
      variants={{
        hidden: { opacity: 0, y: distance },
        show: { opacity: 1, y: 0, transition: reduce ? INSTANT : { duration: 0.6, ease: EASE } },
      }}
    >
      {children}
    </motion.div>
  );
}
