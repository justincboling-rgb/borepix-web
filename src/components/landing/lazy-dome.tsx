"use client";

import { useEffect, useRef, useState } from "react";
import { MriDome } from "@/components/landing/dome/mri-dome";
import { DomeSkeleton } from "@/components/landing/dome/dome-static";

/**
 * Mounts the interactive MRI dome only when its stage comes within about a screen of the viewport.
 * Since the modality hero took over the top of the page, the dome sits several screens down; mounting
 * it at hydration would download three, create a second WebGL context and build the model for a section
 * most visitors have not reached. Until then the dome's own skeleton holds the space. Fills its
 * positioned parent, like MriDome.
 */
export function LazyDome() {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "100% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  return (
    <div ref={ref} className="absolute inset-0">
      {near ? <MriDome /> : <DomeSkeleton />}
    </div>
  );
}
