"use client";

import { createContext, useContext } from "react";
import { frameForStage, type HeroFrame } from "./stages";

/**
 * A tiny external store for the hero's per-frame state. The controller writes one frame per animation
 * frame; the watermark and the WebGL scene read it imperatively, so scrolling never re-renders React.
 *
 * - `mode` is "scroll" when the playhead follows page scroll, "static" under prefers-reduced-motion
 *   (or before the controller has measured), where the rail switches stages instantly instead.
 * - `goTo(i)` is what the rail buttons call; the controller installs the implementation.
 */
export type HeroMode = "scroll" | "static";

type FrameListener = (frame: HeroFrame) => void;
type ModeListener = (mode: HeroMode) => void;

export type HeroProgressStore = {
  get(): HeroFrame;
  set(frame: HeroFrame): void;
  subscribe(listener: FrameListener): () => void;
  getMode(): HeroMode;
  setMode(mode: HeroMode): void;
  subscribeMode(listener: ModeListener): () => void;
  goTo(index: number): void;
  setGoTo(impl: ((index: number) => void) | null): void;
};

export function createHeroProgressStore(): HeroProgressStore {
  let frame: HeroFrame = frameForStage(0);
  let mode: HeroMode = "static";
  let goToImpl: ((index: number) => void) | null = null;
  const frameListeners = new Set<FrameListener>();
  const modeListeners = new Set<ModeListener>();

  return {
    get: () => frame,
    set(next) {
      frame = next;
      for (const l of frameListeners) l(next);
    },
    subscribe(listener) {
      frameListeners.add(listener);
      return () => {
        frameListeners.delete(listener);
      };
    },
    getMode: () => mode,
    setMode(next) {
      if (next === mode) return;
      mode = next;
      for (const l of modeListeners) l(next);
    },
    subscribeMode(listener) {
      modeListeners.add(listener);
      return () => {
        modeListeners.delete(listener);
      };
    },
    goTo(index) {
      goToImpl?.(index);
    },
    setGoTo(impl) {
      goToImpl = impl;
    },
  };
}

export const HeroProgressContext = createContext<HeroProgressStore | null>(null);

/** The hero store from the nearest controller. Throws outside the hero, which is a wiring bug. */
export function useHeroProgress(): HeroProgressStore {
  const store = useContext(HeroProgressContext);
  if (!store) throw new Error("useHeroProgress must be used inside <ModalityHeroController>.");
  return store;
}
