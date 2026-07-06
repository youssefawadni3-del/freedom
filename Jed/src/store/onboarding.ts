// Entry-flow-scoped state — genuinely NOT app-global (it only exists for
// the lifetime of the Entry stack), so per the legend-state skill's own
// rule ("only data needed everywhere at app start belongs at module
// level") this is NOT a module-level `observable()` singleton. Instead:
// Entry.tsx (the flow's actual owner) creates it via `useObservable` and
// is the single source of truth; everything else reaches the SAME
// observable reference one of two ways, depending on where it sits in
// the tree relative to Entry:
//   - Direct JSX children of Entry (MascotScene, OnboardingButton) get it
//     as a plain prop — legend-state's own "pass obs$ down, not the
//     extracted value" rule, no Context needed.
//   - Screens React Navigation instantiates (Welcome/Roles/Onboarding) —
//     Entry can't hand THEM props directly (React Navigation controls
//     their mounting, not Entry's own render output) — read it via
//     `useOnboarding$()` / OnboardingContext instead.
//
// Context here is NOT "Context for shared state" (the thing the skill
// warns against — that means storing the raw VALUE in context, which
// causes a re-render on every change). The value placed in this context
// is the OBSERVABLE REFERENCE ITSELF, created once per Entry mount and
// never reassigned — Provider never pushes a new value, so it causes
// zero extra re-renders. It's acting as scoped dependency injection for
// an observable that isn't global, not as the state itself.
import { createContext, useContext } from 'react';
import type { Observable } from '@legendapp/state';
import { hasVisitedEntry } from './user';

export type OnboardingState = {
  // "Sprite finished its current line's intro typing" latch — set true
  // once, cleared by the button itself after its own exit spring lands
  // (see navigation/Entry.tsx's own comment). Defaults to
  // `hasVisitedEntry`: a returning user's mascot never plays the intro
  // typing cinematic at all (see MascotScene's own `startAt` default),
  // so there's no "first line finished" event to wait for.
  mounted: boolean;
  // Drives the button's OWN slide-in-from-bottom spring (see
  // components/OnboardingButton.tsx) — separate from `mounted` because
  // they're different moments: `mounted` is tied to the FIRST bubble,
  // `buttonIn` to the SECOND bubble's reveal finishing (driver.ts's
  // one-time trigger). Same hasVisitedEntry default reasoning.
  buttonIn: boolean;
  // The mascot's current speech-bubble content — each Entry screen sets
  // its own line on mount (see WelcomeScreen/RolesScreen/OnboardingScreen).
  // NOTE: the mascot rig does not yet react to this changing — workstream
  // N built the underlying pop/reveal mechanism generically enough to
  // support it later (buildBubbleLayout/activateBubble take arbitrary
  // text; see bubbles.ts/driver.ts), but wiring THIS field to trigger a
  // live rebuild + replay of the reveal animation is separate, not-yet-
  // built work (it would need its own real-time trigger, independent of
  // the fixed intro phase timeline — see V2_ROADMAP.md v2.7's note on
  // this exact gap).
  spriteSpeech: string | null;
};

// Factory (not a bare object literal) so `useObservable(createOnboardingState)`
// in Entry.tsx gets lazy init — `hasVisitedEntry` is cheap to read either
// way, but this keeps the pattern consistent with useState/useObservable's
// own lazy-initializer convention.
export function createOnboardingState(): OnboardingState {
  return {
    mounted: hasVisitedEntry,
    buttonIn: hasVisitedEntry,
    spriteSpeech: null,
  };
}

export const OnboardingContext = createContext<Observable<OnboardingState> | null>(null);

export function useOnboarding$(): Observable<OnboardingState> {
  const ctx = useContext(OnboardingContext);
  if (!ctx) {
    throw new Error('useOnboarding$() called outside Entry\'s OnboardingContext.Provider');
  }
  return ctx;
}
