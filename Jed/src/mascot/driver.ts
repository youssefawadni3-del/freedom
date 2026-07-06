// The clock AND the single writer. Ported from mascot-preview.html's
// frame()/rAF loop (mascot-preview.html:1204-1227), re-driven by
// Reanimated's useFrameCallback on the UI thread.
//
// This is the census shape from the roadmap (rn-skia-render-animate-
// playbook applied literally):
//
// - ZERO useDerivedValue anywhere: this callback computes the pose into
//   a private scratch record, then writes every Skia-bound output
//   directly. Rig.tsx binds these shared values as props and computes
//   nothing.
// - ZERO per-frame allocations: every bound value is a stable buffer
//   (transform arrays, points, rects) allocated once and mutated in
//   place via `.modify()`, whose API contract is to fire listeners even
//   when the same reference is returned — that's what makes in-place
//   mutation safe to bind (playbook §6: allocate once, mutate in
//   worklet; rn-skia-performance: per-frame allocation = Hermes GC
//   pauses exactly during slow/settle motion).
// - Private state (pose scratch, blink, gaze wander, timeline origin)
//   lives in ONE shared-value object mutated silently — nothing
//   subscribes to it, so it never notifies (census tier 2).
// - Settled cheap-path: once the timeline has ended, the full
//   resetPose/phase.render/solveLeg/groundLock pipeline never runs again
//   (that pose provably never changes) — instead the callback writes only
//   the two things a resting mascot should still visibly be doing: blink
//   (eyelid) and gaze wander (pupils). Host position is NOT rewritten here
//   — it never changes once settled (no idle float, dropped per Youssef:
//   "give up on the after settle floating"), and the last full-motion
//   frame already left it at the exact final value, so touching it again
//   would be a write with no visual effect. V2_ROADMAP.md workstream F.
//   NOTE: this replaced an earlier deactivate-the-callback-between-blinks
//   optimization (workstream G) — that only worked because "settled" used
//   to mean "nothing is ever animating again"; now that gaze wander
//   genuinely animates forever, there is no quiet window left to sleep
//   through, so the callback stays active permanently once playing. The
//   tradeoff is deliberate: see the roadmap's 2026-07-06 note.
import { Skia, useFonts, type SkParagraph, type SkPath } from '@shopify/react-native-skia';
import { useEffect } from 'react';
import { useFrameCallback, useSharedValue } from 'react-native-reanimated';
import {
  BUBBLE1_ANCHOR,
  BUBBLE1_MAX_WIDTH,
  BUBBLE2_ANCHOR,
  BUBBLE2_MAX_WIDTH,
  BUBBLE_MAX_LINES,
  buildBubbleLayout,
  type BubbleLayout,
} from './bubbles';
import {
  FOOT_RX,
  FOOT_RY,
  LEFT_ARM_PIVOT,
  MOUTH_CY,
  RIGHT_ARM_PIVOT,
  SMILE_FADE_END,
  EYELID_HEIGHT_FULL,
} from './geometry';
import {
  BUBBLE1_TEXT,
  BUBBLE2_TEXT,
  PHASES,
  TOTAL_MS,
  computeBlink,
  computeGazeWander,
  createBlinkState,
  createGazeWanderState,
  type BlinkState,
  type GazeWanderState,
} from './phases';
import type { Observable } from '@legendapp/state';
import { appBoot$, type OnboardingState } from '../store';
import {
  HIP_Y,
  LEFT_HIP_X,
  PIVOT_X,
  RIDE_HEIGHT,
  RIGHT_HIP_X,
  SCENE_START_X,
  createPose,
  groundBaseY,
  groundLock,
  landX,
  lerp,
  solveLeg,
  resetPose,
  type LegSolve,
  type Pose,
  type Stage,
} from './pose';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

// Monotonic clock on whichever runtime we're on (guarded — the worklet
// UI runtime may not polyfill `performance`). Used by workstream O's
// frame-health gate below — a real, always-on measurement (not dev-only
// instrumentation), since the splash-hide decision it feeds depends on it
// in every build.
const perfNow = (): number => {
  'worklet';
  const p = (globalThis as { performance?: { now(): number } }).performance;
  return p ? p.now() : 0;
};

// V2_ROADMAP.md workstream O: gate splash-hide on measured render-work
// health instead of mount timing. On a cold first launch (GPU driver
// pipeline cache empty, OS page cache cold, CPU clocks still ramping, AND
// Hermes interpreting resetPose/phase.render/solveLeg for the very first
// time), the ride-in's first frames can land while those costs are still
// being paid, which flickers under the fading splash. Every later launch
// is warm and passes this gate almost immediately, so nothing regresses.
// WARMUP_WORK_THRESHOLD_MS is checked against actually running the real
// pre-motion computation (see the frame callback below), not just RAF
// scheduling — the original version of this gate only checked
// `timeSincePreviousFrame`, which is nearly free and passed in ~3 frames
// on any device regardless of real coldness (see the 2026-07-06 roadmap
// note). GATE_TIMEOUT_MS is a hard safety net so a pathological device
// still gets the app rather than an eternal splash.
//
// GATE_TIMEOUT_MS 800 -> 2500 was O revision 2 (iPhone X first-launch
// flicker) — necessary but NOT sufficient: the flicker survived it,
// reported on both the glide AND the hello-text reveal. That symptom
// pair identified the real cause as first-ever GPU work (pipeline
// compiles, glyph atlas upload) landing mid-animation — cost this gate's
// CPU steady-check can't see no matter how long it waits, because
// workstream A's offscreen "warm" commit never actually reached the
// rasterizer (Skia culls outside the clip; see the CORRECTION note on
// the hostTransform init below). O revision 3 addressed that class: the
// warmFrameIndex sequence in the gate draws the rig AND both bubbles'
// content on-screen for real — under the still-opaque native splash, so
// nothing is ever visible — then restores the pristine pre-play state
// before requesting the splash hide. Revision 3 helped (hello-reveal no
// longer heavy) but left two flickers (glide; bubble 1's pop reading
// inconsistently across launches) — revision 4 (see the gate itself)
// fixed two bugs in revision 3's own sequencing: the rig warm was
// accidentally gated behind font loading, and each warm state was only
// held one frame (not necessarily enough real time for the GPU to
// actually finish compiling before advancing). The timeout stays 2500 as
// the hard ceiling for the whole sequence (CPU steady-check + font/layout
// wait + warm draws); the warm draws themselves add only ~9 frames
// (3 steps x WARM_HOLD_FRAMES) past whenever the CPU check passes.
const STEADY_FRAMES_REQUIRED = 3;
const WARMUP_WORK_THRESHOLD_MS = 3;
const GATE_TIMEOUT_MS = 2500;

// V2_ROADMAP.md v3.2 (Youssef, iPhone X, after O revisions 3/4 + the
// SafeAreaProvider fix: bubble flicker gone, but the ride-in glide itself
// still drops frames on the FIRST launch only — "losing frame before
// reaching final pos", every other launch smooth). By this point GPU
// shader/pipeline compile, bubble activation, and canvas-resize have all
// been addressed directly — the remaining candidate is something wholly
// outside this app's control: iOS's own one-time housekeeping on a
// FRESH INSTALL specifically (dyld shared-cache population, code-sign
// validation of this app's frameworks — well-documented sources of "the
// very first launch after install is slower", independent of anything
// our JS/Skia code does, and consistent with "every other startup is
// super smooth" even without a reinstall). No amount of in-app warming
// can eliminate contention the OS itself is causing.
//
// Rather than guess at a delay (rejected earlier for the same reason:
// it treats a symptom, needs per-device tuning, and doesn't generalize),
// this makes the ANIMATION ROBUST to whatever dropped frames still occur
// for any reason, first-launch-specific or not: the playback clock in
// the frame callback below is a per-frame-capped ACCUMULATOR, not raw
// `frameInfo.timestamp - startedAt`. A dropped-frame gap longer than
// MAX_FRAME_DT_MS is clamped to this value before being added to the
// timeline, so a real stall reads as a brief pause-then-continue instead
// of the mascot instantaneously jumping ahead to "catch up" to true wall-
// clock time on the next rendered frame — exactly what "losing frame
// before reaching final pos" describes. This is the standard "frame time
// clamping" technique from game engines, applied here for the same
// reason: it protects perceived CADENCE regardless of cause, rather than
// trying to prevent every possible cause of a dropped frame. ~50ms is
// comfortably above any real vsync jitter at 60/120Hz (8.3-16.6ms) — it
// never engages during normal playback (verified: this constant changes
// NOTHING when every frame arrives on time, since `min(realDt, 50)`
// equals `realDt` whenever realDt <= 50) — but caps a genuine multi-
// frame stall so it can't manifest as a visible jump.
const MAX_FRAME_DT_MS = 50;

function requestSplashHide() {
  appBoot$.framesSteady.set(true);
}

const DEG = Math.PI / 180;
// Pivot for the root tilt — matches the web `rotate(tilt 98.3 170)`
// (mascot-preview.html:708). A visual lower-body point, not a joint.
const TILT_PIVOT_Y = 170;
// Gaze amplitudes (mascot-preview.html:394-395).
const GAZE_OFFSET_X = 3.5;
const GAZE_OFFSET_Y = 5;
// How the RIGHT arm disappears at the jump's end (V2_ROADMAP.md workstream
// C: legs and the left arm no longer use this at all — they're painted
// behind the opaque body and now vanish by folding/rotating into its
// silhouette instead, so they never need a degenerate scale. The right arm
// is topmost (needed for the wave) and can't occlude, so it keeps the
// original scale-floor mechanic below.
//   false (permanent) — vanish by scaling to a sub-pixel floor ONLY. No
//     group opacity, so NO saveLayer, so no layer-teardown at settle —
//     this is the fix for the residual settle-end flicker.
//   true — also fade group opacity (the previous behavior); only relevant
//     if a real-device pass ever shows shimmer DURING the shrink that the
//     floor alone doesn't fix. This branch's SharedValue (rightArmOpacity)
//     and Rig.tsx prop were removed in the v2.5 cleanup pass since they
//     were live, unused runtime weight (always exactly 1, notified every
//     frame for zero visual change) for an untaken code path — re-add both
//     mechanically if this ever needs testing for real; nothing else
//     about this design changes.
// This is the perf skill's kill-flag bisection pattern: flip it, rebuild,
// compare on-device, keep the winner and delete the loser's path.
const USE_LIMB_OPACITY = false;
// Smallest limb scale we ever write — keeps the tuck transform
// invertible (never singular). 0.001 (jaw's proven-invisible value) when
// floor-only, so the limb is truly sub-pixel with no opacity to hide
// it; 0.01 is fine when opacity also fades it out.
const LIMB_SCALE_FLOOR = USE_LIMB_OPACITY ? 0.01 : 0.001;
// Same "never truly 0" reasoning as LIMB_SCALE_FLOOR (V2_ROADMAP.md
// workstream N) — kept as its own constant rather than reusing
// LIMB_SCALE_FLOOR since it isn't entangled with USE_LIMB_OPACITY's toggle.
const BUBBLE_SCALE_FLOOR = 0.001;

type Vec2 = { x: number; y: number };
type RectDef = { x: number; y: number; width: number; height: number };
type PivotRotate = [{ translate: [number, number] }, { rotate: number }, { translate: [number, number] }];
type PivotRotateScale = [
  { translate: [number, number] },
  { rotate: number },
  { scale: number },
  { translate: [number, number] },
];
type PivotScaleY = [{ translate: [number, number] }, { scaleY: number }, { translate: [number, number] }];
// Pivot-scale anchored at an arbitrary point (not necessarily the shape's
// own local pivot) — the first translate is the ON-SCREEN anchor the
// bubble grows FROM, the last is the shape's own local tail-tip
// coordinate negated, so scale=0 collapses the whole shape exactly onto
// the anchor and scale=1 places it at its authored size and position (see
// activateBubble below). PivotScaleY/PivotRotateScale above don't fit —
// scale is uniform here, and the two translates are independently owned.
type BubbleTransform = [{ translate: [number, number] }, { scale: number }, { translate: [number, number] }];
type TranslateOnly = [{ translate: [number, number] }];
type TranslateXY = [{ translateX: number }, { translateY: number }];

// Everything Rig.tsx binds. One writer (the frame callback below), many
// readers (Skia props). Granular so a value that didn't change doesn't
// exist as a notification.
export type MascotBindings = {
  // Set true to permanently silence the frame-callback engine and hand
  // `hostTransform`/`bubbleTransform`/`bubbleOpacity`/etc. over to an
  // externally-driven Reanimated animation instead — see this hook's own
  // `exiting` declaration for the full design (room for the onboarding
  // exit sequence; not implemented yet).
  exiting: SharedValue<boolean>;
  hostTransform: SharedValue<TranslateOnly>;
  hostOpacity: SharedValue<number>;
  tiltTransform: SharedValue<PivotRotate>;
  // Occludes into the body (V2_ROADMAP.md workstream C.2): rotates behind
  // the opaque body fill during the jump's tuck AND shrinks toward the
  // same floor the right arm uses (belt-and-suspenders — the rotation
  // angle was reasoned geometrically, not verified on a live render, so
  // the shrink guarantees a clean vanish even if a sliver of the rotated
  // arm ends up outside the body's fill on some device). No opacity: it's
  // always fully opaque, so there's never a saveLayer for this limb.
  leftArmTransform: SharedValue<PivotRotateScale>;
  // Topmost (needed for the wave), so it can't occlude — keeps the
  // original scale-to-floor vanish. Scaling a stroked group to exactly 0
  // makes a singular (non-invertible) transform matrix, and Skia
  // rasterizes round-capped strokes through it as AA garbage — the old
  // end-of-jump flicker. Instead: the scale tucks to a small non-
  // degenerate floor (nice motion). No opacity binding (see
  // USE_LIMB_OPACITY's comment above) — it stays fully opaque always, so
  // there's never a saveLayer for this limb either.
  rightArmTransform: SharedValue<PivotRotateScale>;
  leftKnee: SharedValue<Vec2>;
  leftAnkle: SharedValue<Vec2>;
  rightKnee: SharedValue<Vec2>;
  rightAnkle: SharedValue<Vec2>;
  leftFootRect: SharedValue<RectDef>;
  rightFootRect: SharedValue<RectDef>;
  pupilsTransform: SharedValue<TranslateXY>;
  eyelidHeight: SharedValue<number>;
  smileOpacity: SharedValue<number>;
  jawTransform: SharedValue<PivotScaleY>;
  // No pencilTransform (V2_ROADMAP.md workstream J): the pencil no longer
  // counter-translates to stay pinned, so its position never changes —
  // Rig.tsx binds a static constant instead of a SharedValue.
  pencilOpacity: SharedValue<number>;
  // V2_ROADMAP.md workstream N: ONE bubble's worth of bindings, reused by
  // both occurrences (see the Pose.bubblePop/bubbleReveal comment in
  // pose.ts) — driver.ts swaps bubblePath/bubbleParagraph/bubbleTransform's
  // anchor once, in the dead time between occurrences, instead of two
  // permanently-mounted bubble subtrees. bubblePath starts as an empty
  // path and bubbleParagraph as null (both harmless — bubbleOpacity is 0
  // until the font/layout finish loading and the first activateBubble call
  // lands, so nothing empty ever gets a chance to render).
  bubblePath: SharedValue<SkPath>;
  bubbleParagraph: SharedValue<SkParagraph | null>;
  bubbleTransform: SharedValue<BubbleTransform>;
  bubbleOpacity: SharedValue<number>;
  bubbleLine0Rect: SharedValue<RectDef>;
  bubbleLine1Rect: SharedValue<RectDef>;
  bubbleLine2Rect: SharedValue<RectDef>;
  bubbleLine3Rect: SharedValue<RectDef>;
  bubbleTextWidth: SharedValue<number>;
};

type Scratch = {
  pose: Pose;
  blink: BlinkState;
  // V2_ROADMAP.md workstream F: random idle look-around once settled —
  // see computeGazeWander's own header comment in phases.ts.
  gazeWander: GazeWanderState;
  // V2_ROADMAP.md v3.2: the playback clock. `virtualElapsedMs` is an
  // ACCUMULATOR (not `frameInfo.timestamp - startedAt`, the original
  // design) — each frame adds min(realDt, MAX_FRAME_DT_MS) to it, so a
  // genuine stall (dropped frames from ANY cause — first-launch iOS
  // system contention, a GC pause, whatever) is absorbed as a brief pause
  // in the timeline instead of a big instantaneous jump in `pose.x` on
  // the next rendered frame. `lastFrameTs` is the previous frame's
  // timestamp, needed to compute realDt; -1 means "no previous frame yet
  // this playback" (see the first-frame special case below). See
  // MAX_FRAME_DT_MS's own comment for why this doesn't affect normal
  // playback at all.
  virtualElapsedMs: number;
  lastFrameTs: number;
  // V2_ROADMAP.md v3.3 (bugfix, found while testing startAt:'parked' for
  // real): the settled branch below only writes blink/gaze — it relies
  // on "the last full-motion frame already left every other binding at
  // the exact settled value," which is only true for 'intro' playback
  // (which always runs the full pipeline first). In 'parked' mode,
  // `settled` is TRUE on the very first frame — no full-motion frame
  // EVER ran, so hostTransform/bubbleTransform/bubbleOpacity/etc. would
  // still hold their pre-play offscreen/invisible initial values, not the
  // settled corner pose. `hasSettledOnce` gates the cheap path: false
  // means "fall through and run the full pipeline for real, even though
  // `settled` is true" (the phase-resolution loop's own fallback-to-
  // last-phase behavior naturally resolves this to 'announce' at u=1 —
  // the same values the E.1 contract test verifies), which also performs
  // the one-time bubble-2 activation. Only flips true AFTER that first
  // full write, so every later frame takes the cheap blink/gaze-only path.
  hasSettledOnce: boolean;
  // V2_ROADMAP.md v3.5: guards the bubble-2-revealed -> onboarding$.
  // buttonIn handoff so it fires exactly once (see the scheduleOnRN
  // call site).
  buttonInRequested: boolean;
  // V2_ROADMAP.md workstream O: pre-play frame-health gate bookkeeping.
  // gateStartedAt anchors the hard timeout; steadyFrameCount counts
  // consecutive good frames (reset on any bad one); splashHideRequested
  // guards the scheduleOnRN call so it fires exactly once. warmFrameIndex
  // sequences the GPU warm-draw frames (O revision 4 — see the gate in
  // the frame callback): 0 = CPU steady-check, 1 = rig warm (unconditional,
  // NOT gated on fonts), 2 = bubble 1 warm (only if fonts are ready),
  // 3 = bubble 2 warm, 4 = restore the pristine pre-play state, 5 = done,
  // request splash hide. warmStepFrames counts real frames held within
  // whichever visible warm step is active — a single frame's worth of
  // SharedValue writes isn't guaranteed to be enough wall-clock time for
  // the GPU thread to actually finish compiling+presenting before moving
  // on (revision 3's bug — see the roadmap).
  gateStartedAt: number;
  steadyFrameCount: number;
  splashHideRequested: boolean;
  warmFrameIndex: number;
  warmStepFrames: number;
  // V2_ROADMAP.md workstream N: one-time activation flags (bubble1Loaded
  // fires as soon as its precomputed layout is available; bubbleSwapped
  // fires once, on first entering jumpToCorner/announce) and the
  // currently-active bubble's per-line target (fully-revealed) widths —
  // read every frame to cascade pose.bubbleReveal into each line's actual
  // clip-rect width, updated only at activation (see activateBubble
  // below). Fixed-length (BUBBLE_MAX_LINES), unused slots stay 0.
  bubble1Loaded: boolean;
  bubbleSwapped: boolean;
  bubbleLineTargetWidths: number[];
  // V2_ROADMAP.md v2.5 cleanup: pose.bubblePop/bubbleReveal are exactly 0
  // (or exactly 1, or genuinely unchanged) for the large majority of the
  // timeline — rideIn/coilAndLaunch/land/idlePre before bubble 1 ever
  // pops, most of jumpToCorner after bubble 1 exits and before bubble 2
  // pops, and the long post-reveal hold inside `announce`. Comparing
  // against these each frame lets the per-frame bubble-write block below
  // skip entirely (5 SharedValue writes avoided) whenever nothing
  // actually changed, instead of re-writing the same floored/opaque
  // values every single frame for stretches of a second or more. Init -1
  // (impossible for either field) so the very first frame always writes.
  lastBubblePop: number;
  lastBubbleReveal: number;
  // Reused every frame by solveLeg — the hot path allocates nothing.
  legL: LegSolve;
  legR: LegSolve;
};

export type MascotStartAt = 'intro' | 'parked';

export function useMascotDriver(
  stage: Stage,
  playing: SharedValue<boolean>,
  startAt: MascotStartAt = 'intro',
  // V2_ROADMAP.md v3.5/v3.6: Entry-flow-scoped, not a module import (see
  // store/onboarding.ts) — passed down from whichever component owns the
  // Entry flow's useObservable. Optional so this hook stays usable
  // without an onboarding flow around it.
  onboarding$?: Observable<OnboardingState>
): MascotBindings {
  // JS-thread trampoline for the bubble-2-revealed -> "show the
  // onboarding CTA" handoff (see its scheduleOnRN call site below) —
  // same pattern as requestSplashHide, but a hook-scoped closure (not a
  // module-level function) since it needs to close over the onboarding$
  // PARAMETER, which varies per caller.
  function requestButtonIn() {
    // TEMPORARY diagnostic — see the scheduleOnRN call site's own
    // comment. Confirms this actually runs on the JS thread and what it
    // sees `onboarding$`/its current `buttonIn` value as. Remove once
    // the real cause is found.
    if (__DEV__) {
      console.log(
        '[mascot] requestButtonIn ran on JS thread. onboarding$ present:',
        !!onboarding$,
        'buttonIn before set:',
        onboarding$?.buttonIn.peek()
      );
    }
    onboarding$?.buttonIn.set(true);
  }

  // Private memory — silently mutated (plain field writes on .value, no
  // set/modify), so it never notifies anyone. It exists as a shared
  // value only so the UI-thread callback can reach it across frames.
  const scratch = useSharedValue<Scratch>({
    pose: createPose(),
    blink: createBlinkState(),
    gazeWander: createGazeWanderState(),
    virtualElapsedMs: 0,
    lastFrameTs: -1,
    gateStartedAt: -1,
    steadyFrameCount: 0,
    splashHideRequested: false,
    warmFrameIndex: 0,
    warmStepFrames: 0,
    bubble1Loaded: false,
    bubbleSwapped: false,
    bubbleLineTargetWidths: new Array(BUBBLE_MAX_LINES).fill(0),
    lastBubblePop: -1,
    lastBubbleReveal: -1,
    hasSettledOnce: false,
    buttonInRequested: false,
    legL: { kneeX: 0, kneeY: 0, ankleX: 0, ankleY: 0 },
    legR: { kneeX: 0, kneeY: 0, ankleX: 0, ankleY: 0 },
  });

  // V2_ROADMAP.md: room for the future onboarding EXIT animation — not
  // implemented yet (Youssef: build this once onboarding's own UI is
  // finished), just the handoff point. Confirmed architecturally sound:
  // setting `exiting.value = true` (from anywhere — a button handler, a
  // navigation listener, doesn't need to be a worklet call, SharedValue
  // writes are cross-thread-safe) makes this hook's own frame callback a
  // permanent no-op (see the `if (exiting.value) return;` at the very top
  // of it below) — the deterministic exit sequence then runs ENTIRELY
  // OUTSIDE this useFrameCallback-driven engine, as plain Reanimated
  // `withTiming`/`withSequence` calls assigned directly to
  // `bindings.hostTransform.value`/`bindings.bubbleTransform.value`/
  // `bindings.bubbleOpacity.value` (Reanimated interpolates nested
  // array/object shapes leaf-by-leaf, so a full `[{translate:[x,y]}]`-
  // shaped target works directly, no scalar intermediaries needed), with
  // a completion callback via `withTiming`'s own third argument
  // (`(finished) => { if (finished) runOnJS(onDone)(); }`) — no
  // useAnimatedReaction, no bridging, just direct assignment. There is no
  // conflict to resolve: once `exiting` flips, the frame callback and the
  // exit sequence are never both writing at once.
  const exiting = useSharedValue(false);

  // Roadmap workstream A: the pre-play state is "opacity 1, offscreen" (not
  // "opacity 0, in place"), matching renderRideIn's own u=0 pose (x =
  // SCENE_START_X, y = -RIDE_HEIGHT, before bob/groundLock — both zero at
  // u=0 anyway) so the splash fades over exactly what rideIn's first frame
  // will show. CORRECTION (O revision 3): A originally also claimed this
  // warms the GPU pipelines — it does NOT. Skia culls draws outside the
  // canvas clip, so a fully-offscreen tree never reaches the rasterizer
  // and compiles nothing. The real GPU warm is the gate's on-screen
  // warm-draw frames under the still-opaque splash (see the frame
  // callback's warmFrameIndex sequence below).
  const hostTransform = useSharedValue<TranslateOnly>([
    { translate: [SCENE_START_X, groundBaseY(stage) - RIDE_HEIGHT] },
  ]);
  const hostOpacity = useSharedValue(1);
  const tiltTransform = useSharedValue<PivotRotate>([
    { translate: [PIVOT_X, TILT_PIVOT_Y] },
    { rotate: 0 },
    { translate: [-PIVOT_X, -TILT_PIVOT_Y] },
  ]);
  const leftArmTransform = useSharedValue<PivotRotateScale>([
    { translate: [LEFT_ARM_PIVOT.x, LEFT_ARM_PIVOT.y] },
    { rotate: -25 * DEG },
    { scale: 1 },
    { translate: [-LEFT_ARM_PIVOT.x, -LEFT_ARM_PIVOT.y] },
  ]);
  const rightArmTransform = useSharedValue<PivotRotateScale>([
    { translate: [RIGHT_ARM_PIVOT.x, RIGHT_ARM_PIVOT.y] },
    { rotate: 25 * DEG },
    { scale: 1 },
    { translate: [-RIGHT_ARM_PIVOT.x, -RIGHT_ARM_PIVOT.y] },
  ]);
  const leftKnee = useSharedValue<Vec2>({ x: 0, y: 0 });
  const leftAnkle = useSharedValue<Vec2>({ x: 0, y: 0 });
  const rightKnee = useSharedValue<Vec2>({ x: 0, y: 0 });
  const rightAnkle = useSharedValue<Vec2>({ x: 0, y: 0 });
  const leftFootRect = useSharedValue<RectDef>({ x: 0, y: 0, width: FOOT_RX * 2, height: FOOT_RY * 2 });
  const rightFootRect = useSharedValue<RectDef>({ x: 0, y: 0, width: FOOT_RX * 2, height: FOOT_RY * 2 });
  const pupilsTransform = useSharedValue<TranslateXY>([{ translateX: 0 }, { translateY: 0 }]);
  const eyelidHeight = useSharedValue(0);
  const smileOpacity = useSharedValue(1);
  const jawTransform = useSharedValue<PivotScaleY>([
    { translate: [0, MOUTH_CY] },
    { scaleY: 0.001 },
    { translate: [0, -MOUTH_CY] },
  ]);
  // 1, not 0 (renderRideIn's real u=0 value) — same warm-frame reasoning as
  // hostOpacity above: the pencil is its own draw-call cluster (eraser fill,
  // ferrule rect, body, tip triangles, silhouette stroke) and would warm none
  // of those pipelines if it started at zero alpha, even while the outer
  // host group is safely offscreen.
  const pencilOpacity = useSharedValue(1);

  // V2_ROADMAP.md workstream N: ONE bubble's worth of live bindings (see
  // the MascotBindings comment). Starts empty/floored/invisible — nothing
  // renders until activateBubble runs for the first time (bubbleOpacity
  // gates on pose.bubblePop, which stays 0 until `wave` starts writing it).
  const bubblePath = useSharedValue<SkPath>(Skia.Path.Make());
  const bubbleParagraph = useSharedValue<SkParagraph | null>(null);
  const bubbleTransform = useSharedValue<BubbleTransform>([
    { translate: [0, 0] },
    { scale: BUBBLE_SCALE_FLOOR },
    { translate: [0, 0] },
  ]);
  const bubbleOpacity = useSharedValue(0);
  // Per-line clip rects (V2_ROADMAP.md workstream N revision — a cascading
  // line-by-line wipe reads better than a single coordinated sweep once
  // text can genuinely wrap to several lines; see bubbles.ts's header
  // note). BUBBLE_MAX_LINES worth of named, stable rects — unused slots
  // just stay at width 0 forever (harmless).
  const bubbleLine0Rect = useSharedValue<RectDef>({ x: 0, y: 0, width: 0, height: 0 });
  const bubbleLine1Rect = useSharedValue<RectDef>({ x: 0, y: 0, width: 0, height: 0 });
  const bubbleLine2Rect = useSharedValue<RectDef>({ x: 0, y: 0, width: 0, height: 0 });
  const bubbleLine3Rect = useSharedValue<RectDef>({ x: 0, y: 0, width: 0, height: 0 });
  // The Paragraph component's own `width` prop — must match whatever width
  // the paragraph was ORIGINALLY laid out with (bubbles.ts's buildParagraph
  // call), or Skia may re-layout it against a mismatched width and shift
  // glyphs out from under the precomputed clip rects above. Text X/Y are
  // NOT here — see BUBBLE_TEXT_X/Y in bubbles.ts, identical for both
  // occurrences, bound as static props instead.
  const bubbleTextWidth = useSharedValue(0);

  // Precomputed layouts for BOTH occurrences, built once on the JS thread
  // below as soon as the font resolves — read from the worklet (activation
  // reads `.value`, a whole-value reassignment, never a nested-field
  // mutation) to know what to copy into the live bindings above, once for
  // bubble 1 (as soon as available) and once more for bubble 2 (on first
  // entering jumpToCorner/announce). Never touched again after that.
  const bubble1LayoutSV = useSharedValue<BubbleLayout | null>(null);
  const bubble2LayoutSV = useSharedValue<BubbleLayout | null>(null);
  // useFonts is async (returns null until the font resolves) — this is the
  // only piece of workstream N that touches anything outside the mascot
  // module. Building both bubbles' paragraphs/paths is genuinely one-time
  // JS-thread work (ParagraphBuilder, path union), same as the reference
  // implementation this was adapted from; the difference is what happens
  // to the RESULT afterward (see activateBubble/bubbleLine*Rect below —
  // stable buffers mutated per frame, never a per-frame path rebuild).
  const fontMgr = useFonts({ 'Nunito-Bold': [require('../../assets/fonts/Nunito-Bold.ttf')] });
  useEffect(() => {
    if (!fontMgr) return;
    bubble1LayoutSV.set(buildBubbleLayout(fontMgr, BUBBLE1_TEXT, BUBBLE1_MAX_WIDTH, 'bottom'));
    bubble2LayoutSV.set(buildBubbleLayout(fontMgr, BUBBLE2_TEXT, BUBBLE2_MAX_WIDTH, 'left'));
  }, [fontMgr, bubble1LayoutSV, bubble2LayoutSV]);

  // Copies a precomputed layout into the live bindings — the ONE operation
  // both bubble1's initial activation and the later bubble1->bubble2 swap
  // reduce to. Defined once per hook call (not per frame) but callable
  // from inside the worklet below (same RN-Runtime closure scope
  // requestSplashHide's scheduleOnRN call relies on).
  function activateBubble(s: Scratch, layout: BubbleLayout, anchor: { x: number; y: number }) {
    'worklet';
    bubblePath.set(layout.path);
    bubbleParagraph.set(layout.paragraph);
    bubbleTextWidth.set(layout.textWidth);
    bubbleTransform.modify((t) => {
      'worklet';
      t[0].translate[0] = anchor.x;
      t[0].translate[1] = anchor.y;
      t[2].translate[0] = -layout.tailTipX;
      t[2].translate[1] = -layout.tailTipY;
      return t;
    });
    // Unrolled (not a loop over an array of SharedValues) — this codebase
    // consistently uses explicit named SharedValues everywhere else,
    // specifically to keep worklet closures unambiguous; matching that
    // here rather than introducing a new pattern for just this one spot.
    const l0 = layout.lines[0];
    bubbleLine0Rect.modify((r) => {
      'worklet';
      r.x = l0.x;
      r.y = l0.y;
      r.height = l0.height;
      r.width = 0;
      return r;
    });
    const l1 = layout.lines[1];
    bubbleLine1Rect.modify((r) => {
      'worklet';
      r.x = l1.x;
      r.y = l1.y;
      r.height = l1.height;
      r.width = 0;
      return r;
    });
    const l2 = layout.lines[2];
    bubbleLine2Rect.modify((r) => {
      'worklet';
      r.x = l2.x;
      r.y = l2.y;
      r.height = l2.height;
      r.width = 0;
      return r;
    });
    const l3 = layout.lines[3];
    bubbleLine3Rect.modify((r) => {
      'worklet';
      r.x = l3.x;
      r.y = l3.y;
      r.height = l3.height;
      r.width = 0;
      return r;
    });
    s.bubbleLineTargetWidths[0] = l0.width;
    s.bubbleLineTargetWidths[1] = l1.width;
    s.bubbleLineTargetWidths[2] = l2.width;
    s.bubbleLineTargetWidths[3] = l3.width;
  }

  useFrameCallback((frameInfo) => {
    'worklet';
    // V2_ROADMAP.md (room for the onboarding exit animation, not yet
    // implemented — see `exiting`'s own declaration above for the full
    // design). Checked FIRST, before anything else: once true, this
    // callback is a permanent no-op — it never touches hostTransform,
    // bubbleTransform, bubbleOpacity, or anything else again for the rest
    // of this driver's lifetime, handing total, uncontested control of
    // those exact SharedValues to whatever Reanimated animation runs
    // outside this hook.
    if (exiting.value) return;
    // Before the splash gate opens: bindings already hold their initial
    // "hidden" state (opacity 1, but fully offscreen at SCENE_START_X) —
    // write nothing, redraw nothing. React's first commit already drew that
    // state for real (see the hostOpacity/pencilOpacity comments above), so
    // no pipeline compilation is deferred to this callback's first run.
    if (!playing.value) {
      // V2_ROADMAP.md workstream O (revised — see the 2026-07-06 note in
      // the roadmap): the ORIGINAL version of this gate only checked
      // `timeSincePreviousFrame` — but that measures whether
      // requestAnimationFrame itself is being scheduled on time, which is
      // nearly free (no GPU work, no JS computation) and passes in ~3
      // frames on virtually any device, cold or warm. It was a fixed
      // ~25-50ms delay, not a real readiness check — which is why a slide
      // flicker remained on release-build cold starts. The functions that
      // are ACTUALLY expensive to interpret for the first time
      // (resetPose, phase.render, solveLeg, groundLock — none of which A's
      // warm-frame trick exercises, since that only assigns initial
      // shared-value contents via plain JS, never calls these functions)
      // were landing their first-ever Hermes interpretation exactly when
      // the ride-in started for real. Fix: actually CALL that same code
      // path here, on throwaway scratch state (never written to any
      // SharedValue, so zero visible side effect), and gate on ITS
      // execution time instead — this both warms Hermes for the real
      // thing and gives a signal that means something.
      const gs = scratch.value;
      if (gs.gateStartedAt < 0) {
        gs.gateStartedAt = frameInfo.timestamp;
        // One-time warmup of EVERY phase's render function, on this very
        // first pre-play frame only — their first-ever Hermes
        // interpretation would otherwise land mid-session, which is a
        // first-launch-only version of the exact flicker this workstream
        // exists to kill. Cheap (a few dozen microseconds per phase) and
        // safe (throwaway scratch, never written to any SharedValue).
        for (const p of PHASES) {
          resetPose(gs.pose);
          p.render(gs.pose, 0, 0, stage);
        }
      }
      if (gs.splashHideRequested) return;
      const timedOut = frameInfo.timestamp - gs.gateStartedAt >= GATE_TIMEOUT_MS;

      // O revision 4 (Youssef, iPhone X release build: revision 3
      // improved things — the hello-text reveal is no longer heavy — but
      // two flickers remained: the ride-in glide itself, and bubble 1's
      // pop reading as an inconsistent "out of frame" snap on SOME
      // launches but not others (bubble 2's pop, played 9+ seconds in on
      // an already-thoroughly-warm session, always looked right by
      // comparison). Two bugs in revision 3's own sequencing, both found
      // by re-reading it against that symptom pair:
      //   (a) The rig-warm step was written BEHIND the font-load wait
      //       (`if (!(l1 && l2) && !timedOut) return;` ran before the
      //       host/jaw writes) — so if the font was slow, the RIG never
      //       got warmed either, stalled until the outer timeout, which
      //       explains the glide still flickering.
      //   (b) Each visible warm state was held for exactly ONE frame.
      //       Writing a SharedValue changes what Skia WILL draw next
      //       frame, but the GPU thread's actual compile+submit+present
      //       for that state happens asynchronously — one UI-thread tick
      //       isn't guaranteed to be enough real wall-clock time for that
      //       to finish before advancing to the next state, and whether
      //       it does is exactly the kind of device/scheduling-dependent
      //       timing that would look fine on some launches and not others.
      // Fix: decouple the rig warm from the font wait entirely (it runs
      // unconditionally, first), and hold each visible warm state for
      // WARM_HOLD_FRAMES real frames (not one) before moving on.
      //   0: CPU steady-check (unchanged)
      //   1: rig visible at the landing spot, half-opacity, jaw open —
      //      warms shape/saveLayer/alpha pipelines regardless of font
      //      state, held WARM_HOLD_FRAMES frames.
      //   2: bubble 1 active at full pop/reveal (only once fonts/layouts
      //      are ready — if the outer timeout fires first, this and step
      //      3 are skipped entirely rather than holding the rig hostage;
      //      a font that never resolves in time is rare and degrades
      //      gracefully to the pre-O-revision-3 activation path, not a
      //      stall), held WARM_HOLD_FRAMES frames.
      //   3: bubble 2's content swapped in, same full pop/reveal, held
      //      WARM_HOLD_FRAMES frames.
      //   4: restore the pristine pre-play state.
      //   5: everything warm and pristine — request splash hide.
      const WARM_HOLD_FRAMES = 3;
      if (gs.warmFrameIndex === 0) {
        const warmupStart = perfNow();
        resetPose(gs.pose);
        PHASES[0].render(gs.pose, 0, 0, stage);
        solveLeg(LEFT_HIP_X, -1, gs.pose.s, gs.legL);
        solveLeg(RIGHT_HIP_X, 1, gs.pose.s, gs.legR);
        groundLock(gs.pose.s);
        const warmupWorkMs = perfNow() - warmupStart;
        const frameIsGood = warmupWorkMs <= WARMUP_WORK_THRESHOLD_MS;
        gs.steadyFrameCount = frameIsGood ? gs.steadyFrameCount + 1 : 0;
        if (gs.steadyFrameCount >= STEADY_FRAMES_REQUIRED || timedOut) {
          gs.warmFrameIndex = 1;
          gs.warmStepFrames = 0;
        }
        return;
      }
      if (gs.warmFrameIndex === 1) {
        if (gs.warmStepFrames === 0) {
          hostTransform.modify((t) => {
            'worklet';
            t[0].translate[0] = landX(stage);
            t[0].translate[1] = groundBaseY(stage);
            return t;
          });
          hostOpacity.set(0.5);
          jawTransform.modify((t) => {
            'worklet';
            t[1].scaleY = 0.7;
            return t;
          });
        }
        gs.warmStepFrames += 1;
        if (gs.warmStepFrames >= WARM_HOLD_FRAMES) {
          gs.warmFrameIndex = 2;
          gs.warmStepFrames = 0;
        }
        return;
      }
      if (gs.warmFrameIndex === 2) {
        const l1 = bubble1LayoutSV.value;
        const l2 = bubble2LayoutSV.value;
        if (!(l1 && l2)) {
          // Fonts not ready yet — wait, unless the hard ceiling fires, in
          // which case skip bubble warming entirely (steps 2/3) and go
          // straight to restore. The rig warm above already happened
          // regardless, so the glide is covered either way.
          if (timedOut) {
            gs.warmFrameIndex = 4;
            gs.warmStepFrames = 0;
          }
          return;
        }
        if (gs.warmStepFrames === 0) {
          activateBubble(gs, l1, BUBBLE1_ANCHOR);
          bubbleTransform.modify((t) => {
            'worklet';
            t[1].scale = 1;
            return t;
          });
          bubbleOpacity.set(1);
          bubbleLine0Rect.modify((r) => {
            'worklet';
            r.width = gs.bubbleLineTargetWidths[0];
            return r;
          });
          bubbleLine1Rect.modify((r) => {
            'worklet';
            r.width = gs.bubbleLineTargetWidths[1];
            return r;
          });
          bubbleLine2Rect.modify((r) => {
            'worklet';
            r.width = gs.bubbleLineTargetWidths[2];
            return r;
          });
          bubbleLine3Rect.modify((r) => {
            'worklet';
            r.width = gs.bubbleLineTargetWidths[3];
            return r;
          });
        }
        gs.warmStepFrames += 1;
        if (gs.warmStepFrames >= WARM_HOLD_FRAMES) {
          gs.warmFrameIndex = 3;
          gs.warmStepFrames = 0;
        }
        return;
      }
      if (gs.warmFrameIndex === 3) {
        // l2 is guaranteed non-null here — step 2 only advances past
        // itself once both l1 and l2 are ready.
        if (gs.warmStepFrames === 0) {
          const l2 = bubble2LayoutSV.value!;
          activateBubble(gs, l2, BUBBLE2_ANCHOR);
          bubbleLine0Rect.modify((r) => {
            'worklet';
            r.width = gs.bubbleLineTargetWidths[0];
            return r;
          });
          bubbleLine1Rect.modify((r) => {
            'worklet';
            r.width = gs.bubbleLineTargetWidths[1];
            return r;
          });
          bubbleLine2Rect.modify((r) => {
            'worklet';
            r.width = gs.bubbleLineTargetWidths[2];
            return r;
          });
          bubbleLine3Rect.modify((r) => {
            'worklet';
            r.width = gs.bubbleLineTargetWidths[3];
            return r;
          });
        }
        gs.warmStepFrames += 1;
        if (gs.warmStepFrames >= WARM_HOLD_FRAMES) {
          gs.warmFrameIndex = 4;
          gs.warmStepFrames = 0;
        }
        return;
      }
      if (gs.warmFrameIndex === 4) {
        // Restore the exact pre-play state React's first commit rendered
        // (workstream A's initial values — see the useSharedValue inits
        // above), so the splash fades out over a pristine, empty-looking
        // stage.
        hostTransform.modify((t) => {
          'worklet';
          t[0].translate[0] = SCENE_START_X;
          t[0].translate[1] = groundBaseY(stage) - RIDE_HEIGHT;
          return t;
        });
        hostOpacity.set(1);
        jawTransform.modify((t) => {
          'worklet';
          t[1].scaleY = 0.001;
          return t;
        });
        bubbleTransform.modify((t) => {
          'worklet';
          t[1].scale = BUBBLE_SCALE_FLOOR;
          return t;
        });
        bubbleOpacity.set(0);
        const l1 = bubble1LayoutSV.value;
        if (l1) {
          // Re-activate bubble 1's content NOW (activateBubble resets all
          // line widths to 0 itself) and leave it marked active — the
          // play path's one-time activation (and its measured ~9ms spike)
          // has then already happened here, under the splash, instead of
          // mid-glide on whatever frame the font finished loading.
          activateBubble(gs, l1, BUBBLE1_ANCHOR);
          gs.bubble1Loaded = true;
        } else {
          gs.bubble1Loaded = false;
        }
        gs.bubbleSwapped = false;
        gs.lastBubblePop = -1;
        gs.lastBubbleReveal = -1;
        gs.warmFrameIndex = 5;
        return;
      }
      // warmFrameIndex 5: the restore frame has rendered — everything is
      // warm and pristine; open the gate.
      gs.splashHideRequested = true;
      scheduleOnRN(requestSplashHide);
      return;
    }

    const s = scratch.value;

    // V2_ROADMAP.md workstream E.1: "parked" (no-intro, returning users)
    // is just evaluating the same pure timeline at t=TOTAL_MS instead of
    // t=0 — the phase/blink logic downstream (already built to handle
    // "settled") writes the exact corner-settled pose before anything is
    // ever visibly rendered. No special-cased rig, no flash — the
    // timeline doesn't know the difference.
    //
    // V2_ROADMAP.md v3.2: `virtualElapsedMs` is a per-frame-capped
    // ACCUMULATOR, not `frameInfo.timestamp - startedAt` — see
    // MAX_FRAME_DT_MS's own comment above for why. `lastFrameTs < 0`
    // means this is the first real-playback frame; it seeds the clock
    // (parked mode seeds it at TOTAL_MS directly, same as before) without
    // computing a dt against a nonexistent previous frame.
    if (s.lastFrameTs < 0) {
      s.virtualElapsedMs = startAt === 'parked' ? TOTAL_MS : 0;
      s.lastFrameTs = frameInfo.timestamp;
    } else {
      const dt = frameInfo.timestamp - s.lastFrameTs;
      s.virtualElapsedMs = Math.min(s.virtualElapsedMs + Math.min(dt, MAX_FRAME_DT_MS), TOTAL_MS);
      s.lastFrameTs = frameInfo.timestamp;
    }
    // Clamped, not modulo'd: plays once and holds (see phases.ts).
    const elapsed = s.virtualElapsedMs;
    const settled = elapsed >= TOTAL_MS;

    if (settled && s.hasSettledOnce) {
      // V2_ROADMAP.md workstream F: the choreography's pose is fixed
      // forever at this point (legFold=1, limbScale=0, tilt=0, bubble 2
      // fully revealed) — resetPose/phase.render/solveLeg/groundLock would
      // recompute the exact same values every frame for no reason. Instead
      // write only the two things a resting mascot should still visibly be
      // doing: blinking (eyelid) and a wandering gaze (pupils) — cheap,
      // real-time functions of the raw timestamp (see phases.ts's GAZE
      // WANDER section), not the phase timeline (which is what's frozen).
      // Host position is untouched: no idle float (dropped), and the
      // one-time full pipeline pass below (gated on `hasSettledOnce`)
      // already left it at the exact settled value.
      const blink = computeBlink(s.blink, frameInfo.timestamp);
      const gaze = computeGazeWander(s.gazeWander, frameInfo.timestamp);

      pupilsTransform.modify((t) => {
        'worklet';
        t[0].translateX = gaze.x * GAZE_OFFSET_X;
        t[1].translateY = gaze.y * GAZE_OFFSET_Y;
        return t;
      });
      eyelidHeight.set((1 - blink) * EYELID_HEIGHT_FULL);
      return;
    }

    let phase = PHASES[PHASES.length - 1];
    let localT = phase.duration;
    let remaining = elapsed;
    for (const p of PHASES) {
      if (remaining < p.duration) {
        phase = p;
        localT = remaining;
        break;
      }
      remaining -= p.duration;
    }
    const u = phase.duration === 0 ? 1 : Math.min(1, Math.max(0, localT / phase.duration));

    const pose = s.pose;
    resetPose(pose);
    phase.render(pose, u, localT, stage);
    // V2_ROADMAP.md workstream M: no blinks during motion — eyes stay open
    // for the whole cinematic; blinking only starts once settled (see the
    // early-return branch above), an eyelid event mid-acrobatics would
    // compete with the choreography for attention.
    pose.blink = 1;

    // ---- write bindings (stable buffers, mutated in place) ----
    hostTransform.modify((t) => {
      'worklet';
      t[0].translate[0] = pose.x;
      t[0].translate[1] = groundBaseY(stage) + pose.y + groundLock(pose.s) * pose.groundLockBlend;
      return t;
    });
    hostOpacity.set(pose.opacity);

    tiltTransform.modify((t) => {
      'worklet';
      t[1].rotate = pose.tilt * DEG;
      return t;
    });

    // Both arms share the same floored scale number (not a shared SharedValue
    // — each writes it into its own independent transform buffer below).
    const limbScaleFloored = pose.limbScale < LIMB_SCALE_FLOOR ? LIMB_SCALE_FLOOR : pose.limbScale;
    // Left arm: rotates behind the opaque body fill during the jump's tuck
    // AND shrinks toward the floor (V2_ROADMAP.md workstream C.2) — the
    // rotation angle was reasoned geometrically, not verified on a live
    // render, so the shrink is a safety net that guarantees a clean vanish
    // even if a sliver ends up outside the body's fill on some device.
    leftArmTransform.modify((t) => {
      'worklet';
      t[1].rotate = pose.leftArm * DEG;
      t[2].scale = limbScaleFloored;
      return t;
    });
    // Right arm: topmost (needed for the wave), can't occlude — keeps the
    // scale-to-floor vanish (floored so the matrix never goes singular).
    rightArmTransform.modify((t) => {
      'worklet';
      t[1].rotate = pose.rightArm * DEG;
      t[2].scale = limbScaleFloored;
      return t;
    });

    // Legs: bend geometry from `s`, solved into reused scratch buffers —
    // no per-frame allocation.
    const lj = s.legL;
    const rj = s.legR;
    solveLeg(LEFT_HIP_X, -1, pose.s, lj);
    solveLeg(RIGHT_HIP_X, 1, pose.s, rj);
    // Occlusion-based leg tuck (V2_ROADMAP.md workstream C.1): fold the
    // knee/ankle toward the hip instead of scaling the whole leg group.
    // The hip sits deep inside the body's fill (painted right after legs
    // in z-order), so a fully folded leg — collapsed to the hip point —
    // disappears behind it with no degenerate transform and no shrinking
    // stroke width (the old scale-to-floor approach shrank the 10/20-unit
    // strokes to sub-pixel, which is what caused the AA shimmer at
    // settle). foldY collapses first, foldX lags — same stagger as the
    // old group-scale version ("knees draw up first"), just expressed as
    // joint position instead of scale.
    if (pose.legFold > 0) {
      const foldY = pose.legFold;
      const foldX = Math.pow(pose.legFold, 1.8);
      lj.kneeY = lerp(lj.kneeY, HIP_Y, foldY);
      lj.ankleY = lerp(lj.ankleY, HIP_Y, foldY);
      lj.kneeX = lerp(lj.kneeX, LEFT_HIP_X, foldX);
      lj.ankleX = lerp(lj.ankleX, LEFT_HIP_X, foldX);
      rj.kneeY = lerp(rj.kneeY, HIP_Y, foldY);
      rj.ankleY = lerp(rj.ankleY, HIP_Y, foldY);
      rj.kneeX = lerp(rj.kneeX, RIGHT_HIP_X, foldX);
      rj.ankleX = lerp(rj.ankleX, RIGHT_HIP_X, foldX);
    }
    leftKnee.modify((p) => {
      'worklet';
      p.x = lj.kneeX;
      p.y = lj.kneeY;
      return p;
    });
    leftAnkle.modify((p) => {
      'worklet';
      p.x = lj.ankleX;
      p.y = lj.ankleY;
      return p;
    });
    rightKnee.modify((p) => {
      'worklet';
      p.x = rj.kneeX;
      p.y = rj.kneeY;
      return p;
    });
    rightAnkle.modify((p) => {
      'worklet';
      p.x = rj.ankleX;
      p.y = rj.ankleY;
      return p;
    });
    leftFootRect.modify((r) => {
      'worklet';
      r.x = lj.ankleX - FOOT_RX;
      r.y = lj.ankleY - FOOT_RY;
      return r;
    });
    rightFootRect.modify((r) => {
      'worklet';
      r.x = rj.ankleX - FOOT_RX;
      r.y = rj.ankleY - FOOT_RY;
      return r;
    });
    pupilsTransform.modify((t) => {
      'worklet';
      t[0].translateX = pose.gazeX * GAZE_OFFSET_X;
      t[1].translateY = pose.gazeY * GAZE_OFFSET_Y;
      return t;
    });
    eyelidHeight.set((1 - pose.blink) * EYELID_HEIGHT_FULL);
    smileOpacity.set(Math.max(0, 1 - pose.openProgress / SMILE_FADE_END));
    jawTransform.modify((t) => {
      'worklet';
      t[1].scaleY = Math.max(pose.openProgress, 0.001);
      return t;
    });

    pencilOpacity.set(pose.pencilOpacity);

    // V2_ROADMAP.md workstream N: activate bubble 1's precomputed layout as
    // soon as it's available (built async on the JS thread — plenty of
    // time before `wave` needs it, ~3s in), then swap to bubble 2's once we
    // enter the corner jump (again, plenty of dead time — bubblePop is 0
    // for the whole jumpToCorner phase — before `announce` needs it).
    // Checking `phase.name` (not "did we just transition") makes this
    // correct under startAt:'parked' and scrubbing too: if the very first
    // frame already resolves to 'announce', this still fires correctly.
    let justActivated = false;
    if (!s.bubble1Loaded) {
      const layout = bubble1LayoutSV.value;
      if (layout) {
        activateBubble(s, layout, BUBBLE1_ANCHOR);
        s.bubble1Loaded = true;
        justActivated = true;
      }
    } else if (!s.bubbleSwapped && (phase.name === 'jumpToCorner' || phase.name === 'announce')) {
      const layout = bubble2LayoutSV.value;
      if (layout) {
        activateBubble(s, layout, BUBBLE2_ANCHOR);
        s.bubbleSwapped = true;
        justActivated = true;
      }
    }
    // V2_ROADMAP.md v2.5 cleanup: pop/opacity/reveal only need writing when
    // they've actually changed (or a swap just landed new target widths) —
    // for most of the timeline bubblePop/bubbleReveal are pinned at 0, 1,
    // or otherwise identical to last frame, so re-running this and
    // notifying 5 SharedValues every single frame regardless was pure
    // waste. `justActivated` forces one write on the exact frame targets
    // change even if pop/reveal themselves haven't moved yet.
    if (justActivated || pose.bubblePop !== s.lastBubblePop || pose.bubbleReveal !== s.lastBubbleReveal) {
      // Floored scale (never a true 0) + hard-step opacity (never a slow
      // fade) is the same C.2/C.3 pattern already proven for the limbs.
      const bubbleScaleFloored = Math.max(pose.bubblePop, BUBBLE_SCALE_FLOOR);
      bubbleTransform.modify((t) => {
        'worklet';
        t[1].scale = bubbleScaleFloored;
        return t;
      });
      bubbleOpacity.set(pose.bubblePop > 0 ? 1 : 0);
      // Cascading per-line reveal: line 1 fully reveals before line 2
      // starts, proportional to each line's own width (a real typewriter
      // pace, not a uniform per-line fraction — a short line finishes
      // faster than a long one, same as reading). `bubbleRevealBudget` is
      // how many total width-units the current pose.bubbleReveal
      // represents; each line below claims up to its own width from that
      // budget, in order, unrolled (not a loop) for the same reason
      // activateBubble is unrolled above.
      const targets = s.bubbleLineTargetWidths;
      const totalTargetWidth = targets[0] + targets[1] + targets[2] + targets[3];
      let bubbleRevealBudget = pose.bubbleReveal * totalTargetWidth;
      const w0 = Math.max(0, Math.min(bubbleRevealBudget, targets[0]));
      bubbleRevealBudget -= targets[0];
      const w1 = Math.max(0, Math.min(bubbleRevealBudget, targets[1]));
      bubbleRevealBudget -= targets[1];
      const w2 = Math.max(0, Math.min(bubbleRevealBudget, targets[2]));
      bubbleRevealBudget -= targets[2];
      const w3 = Math.max(0, Math.min(bubbleRevealBudget, targets[3]));
      bubbleLine0Rect.modify((r) => {
        'worklet';
        r.width = w0;
        return r;
      });
      bubbleLine1Rect.modify((r) => {
        'worklet';
        r.width = w1;
        return r;
      });
      bubbleLine2Rect.modify((r) => {
        'worklet';
        r.width = w2;
        return r;
      });
      bubbleLine3Rect.modify((r) => {
        'worklet';
        r.width = w3;
        return r;
      });
      s.lastBubblePop = pose.bubblePop;
      s.lastBubbleReveal = pose.bubbleReveal;
    }

    // V2_ROADMAP.md v3.5: fires exactly once, the first frame bubble 2's
    // text is fully revealed (real 'intro' playback: whenever the
    // reveal genuinely finishes during `announce`; 'parked' mode:
    // immediately, since the one-time full-pipeline pass below already
    // computes bubbleReveal=1 on its very first frame) — tells the
    // onboarding UI it's time to slide the CTA button in (see
    // onboarding$.buttonIn / components/OnboardingButton.tsx). A plain
    // JS-thread state write, so scheduleOnRN (not a worklet call).
    if (phase.name === 'announce' && pose.bubbleReveal >= 1 && !s.buttonInRequested) {
      s.buttonInRequested = true;
      // TEMPORARY diagnostic (Youssef reported the button never appears
      // after bubble 2 finishes revealing) — the condition/wiring reads
      // correctly on inspection, so this confirms empirically whether the
      // trigger condition is even being reached, rather than guessing
      // further. Remove once the real cause is found.
      if (__DEV__) {
        console.log('[mascot] bubble2 reveal complete -> requesting button-in. onboarding$ present:', !!onboarding$);
      }
      scheduleOnRN(requestButtonIn);
    }

    // V2_ROADMAP.md v3.3: this frame just ran the full pipeline while
    // already `settled` (either 'parked' mode's very first frame, or
    // 'intro' naturally reaching the end) — every binding now reflects
    // the true settled pose for the first time. All later frames take
    // the cheap blink/gaze-only branch above instead.
    if (settled) {
      s.hasSettledOnce = true;
    }
  });

  return {
    exiting,
    hostTransform,
    hostOpacity,
    tiltTransform,
    leftArmTransform,
    rightArmTransform,
    leftKnee,
    leftAnkle,
    rightKnee,
    rightAnkle,
    leftFootRect,
    rightFootRect,
    pupilsTransform,
    eyelidHeight,
    smileOpacity,
    jawTransform,
    pencilOpacity,
    bubblePath,
    bubbleParagraph,
    bubbleTransform,
    bubbleOpacity,
    bubbleLine0Rect,
    bubbleLine1Rect,
    bubbleLine2Rect,
    bubbleLine3Rect,
    bubbleTextWidth,
  };
}
