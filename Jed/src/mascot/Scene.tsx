// The mascot's Canvas host: sizes the stage/canvas from the window +
// safe-area insets, owns the `playing` gate that bridges appBoot$.
// splashHidden (Legend State, JS thread) into the driver's frame-worklet
// clock, and mounts the rig. See V2_ROADMAP.md for the full history of
// this file's design decisions (workstreams A, D, E.1, O; the
// SafeAreaProvider initialMetrics fix in v3.1).
import { useWhen } from '@legendapp/state/react';
import { Canvas } from '@shopify/react-native-skia';
import { PixelRatio, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Observable } from '@legendapp/state';
import { appBoot$, userState$, type OnboardingState } from '../store';
import { useMascotDriver, type MascotStartAt } from './driver';
import { groundBaseY, HOST_BOX_H } from './pose';
import { MascotRig } from './Rig';

// V2_ROADMAP.md workstream D: on Android, every redraw costs Skia raster of
// the FULL canvas surface plus HWUI sampling that texture into the window —
// both proportional to pixel count (TextureView-backed canvas). The mascot
// never needs the full screen height: it only ever occupies the "motion
// band" from the screen top down to the standing baseline plus its own box
// height. Generous, clearly-adjustable safety margin below the computed
// minimum — this couldn't be verified on-device while writing it, so it
// errs toward "a bit taller than necessary" rather than risking clipping
// the mascot's feet on some screen size. Shrink this only after confirming
// on real devices (multiple aspect ratios) that nothing clips.
const CANVAS_BOTTOM_MARGIN = 60;

// A full-window stage minus the top safe-area inset, so the whole
// cinematic (off-screen ride-in -> jump to the top-left corner) has room
// to play AND the corner target lands at exactly insets.top +
// CORNER_MARGIN_Y from the physical screen top: the container's
// paddingTop eats the inset, and the worklet-side stage math never knows
// insets exist (see the stage-geometry plan).
//
// `stage` is the FULL available screen area below the inset — it's what
// every framing formula in pose.ts (groundBaseY, cornerY, rideStopX, ...)
// is anchored to, unchanged by workstream D. `canvasHeight` is a SEPARATE,
// smaller number: only the actual <Canvas> element shrinks to the motion
// band; the choreography's own coordinate space still thinks of itself as
// living on the full-height stage, so no framing math needed to change.
// The canvas is top-anchored via `position: 'absolute'` (NOT plain flow
// layout — bugfix: MascotScene is mounted as a sibling of Entry's own
// Stack.Navigator, not as the only thing on screen, so a normal-flow
// `flex: 1` child got pushed down by whatever height the navigator
// claimed first, instead of overlaying on top of it), matching the
// worklet's assumption that canvas-local y=0 is the physical screen top
// (below the inset). `pointerEvents="none"` on the outer View too (not
// just the Canvas) — an absolutely-positioned overlay would otherwise
// intercept touches meant for whatever's underneath it (Entry's screens,
// the onboarding button) within its own bounds, even though the Canvas
// itself already opts out.
//
// The `playing` gate is the one JS -> UI crossing in the scene, and the
// splashHidden$ -> shared value bridge is the planned Legend State seam:
// the observable is observed on the JS thread only (observables are
// never read inside the frame worklet), and flipping the shared value
// causes zero React re-renders — the driver just sees the gate open on
// its next frame. The flip itself is deferred one rAF past splashHidden$
// (see V2_ROADMAP.md workstream A) so it doesn't share a JS tick with
// App.tsx's bootsplash.hide() effect.
// startAt defaults to the REAL returning-user signal now (V2_ROADMAP.md
// workstream E.1): `userState$.isNewUser` (store/user.ts, MMKV-persisted)
// decides 'intro' (first-ever run, full cinematic) vs 'parked' (every
// later run — skips straight to the settled end-state, only blink + gaze
// wander looping; V2_ROADMAP.md v3.3 fixed the bug where 'parked' used to
// render nothing at all). `.peek()`, not `.get()`: this is a one-time
// decision made once per mount, not something that should re-render the
// scene if `isNewUser` changes later in the same session. Still
// overridable via the prop (e.g. for eye-testing either mode on demand).
export function MascotScene({
  startAt = userState$.isNewUser.peek() ? 'intro' : 'parked',
  onboarding$,
}: {
  startAt?: MascotStartAt;
  // Entry-flow-scoped (see store/onboarding.ts) — NOT a module import.
  // Optional: only Entry.tsx currently renders MascotScene, and passes
  // its own useObservable-created onboarding$ down as this prop; nothing
  // breaks if some future caller mounts MascotScene without an
  // onboarding flow around it (the bubble-2-revealed handoff below
  // simply has nothing to notify).
  onboarding$?: Observable<OnboardingState>;
} = {}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const stage = { width, height: height - insets.top, pixelRatio: PixelRatio.get() };
  // groundBaseY/HOST_BOX_H are worklet-tagged but this call is plain JS —
  // same pattern pose.ts itself uses for its own module-scope constants
  // (e.g. ANKLE_Y_REST). Computed once per layout, not per frame.
  const canvasHeight = Math.ceil(groundBaseY(stage) + HOST_BOX_H + CANVAS_BOTTOM_MARGIN);

  const playing = useSharedValue(false);
  const bindings = useMascotDriver(stage, playing, startAt, onboarding$);
  // One rAF deferral (roadmap workstream A): appBoot$.splashHidden fires
  // from the same JS tick as App.tsx's bootsplash.hide() effect, so
  // opening the gate synchronously would run the timeline's first frame
  // on that same busy tick. Deferring one frame costs ~8-16ms against a
  // ~250ms splash fade — invisible — and keeps the mascot's first real
  // frame boring.
  useWhen(appBoot$.splashHidden, () => {
    requestAnimationFrame(() => {
      playing.set(true);
    });
  });

  return (
    <View style={[styles.container, { paddingTop: insets.top }]} pointerEvents="none">
      <Canvas style={{ width: stage.width, height: canvasHeight }} pointerEvents="none">
        <MascotRig bindings={bindings} />
      </Canvas>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
});
