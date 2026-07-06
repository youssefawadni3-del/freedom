// The timeline: seven pure phase render functions + the PHASES table +
// blink. Ported from mascot-preview.html sections "PHASE RENDER
// FUNCTIONS" and "JUMP TO CORNER" (mascot-preview.html:773-1200), with
// two deliberate changes from the web version:
//
// 1. Each render fn WRITES onto a `Pose` passed in, instead of returning
//    a fresh partial object (see resetPose in pose.ts for why).
// 2. This plays ONCE and holds at the corner, not on a loop — there is
//    no PHASES-array modulo and jumpToCorner's old FADE stage (which
//    existed only to make a loop seam invisible) is gone. What's left
//    after JUMP_END is SETTLE, held forever. NOTE: without the web
//    version's loop, this phase's own `u` pins at 1 once the timeline's
//    total duration elapses, which freezes its small settle wobble —
//    that's expected here, not a bug. A proper "stay alive forever"
//    idle engine (blink + gaze wander + float, running independently of
//    this timeline once it ends) is later work; for now the driver's
//    blink keeps running regardless of phase, so it won't read as fully
//    frozen.
import {
  type Pose,
  type Stage,
  CROUCH_S,
  POSE_DEFAULTS,
  RIDE_HEIGHT,
  SCENE_START_X,
  applyArmsFromSwing,
  bezier2,
  clamp01,
  cornerX,
  cornerY,
  easeInCubic,
  easeInOutQuad,
  easeInSine,
  easeOutCubic,
  easeOutQuart,
  easeOutSine,
  landX,
  lerp,
} from './pose';

// V2_ROADMAP.md workstream N: the bubbles' actual copy + reveal-pacing
// formula live HERE, not in bubbles.ts — bubbles.ts touches Skia
// (useFonts/ParagraphBuilder/path ops), and this module deliberately stays
// Skia/React-free (same rule pose.ts documents), so it can be simulated
// and tested standalone the way the whole timeline already is. bubbles.ts
// just builds a GENERIC layout from whatever `text: string` it's handed —
// it doesn't need to know what the mascot is actually saying.
//
// NOTE (Youssef): the 👋 emoji's glyph may not be covered by Nunito-Bold —
// driver.ts's useFonts call builds a CUSTOM SkTypefaceFontProvider
// containing ONLY the fonts explicitly registered there (just
// 'Nunito-Bold'), which does NOT automatically fall back to the system
// font manager for uncovered codepoints the way a plain RN <Text> would.
// Untested — verify on-device; if it renders as a missing-glyph box (or
// nothing), the fix is either dropping the emoji or registering an
// emoji-covering font/fallback in the same useFonts call.
export const BUBBLE1_TEXT = "Bienvenue 👋, je m'appelle Bluu !";
// Stress test (Youssef): a longer, multi-line string to verify the
// per-line reveal and the bubble path/tail math both scale correctly with
// a taller paragraph — swap back to something shorter once confirmed
// on-device, or keep it if it reads well.
export const BUBBLE2_TEXT = "Je suis là pour t'aider à réussir tes exercices de mathématiques !";

// Text reveal pace shared by BOTH bubbles (bugfix — Youssef: "make them
// almost same speed" — bubble 2's reveal window used to be a fixed
// fraction of its own phase's duration, unrelated to how much text it
// actually had to show, so a much longer string revealed much FASTER than
// bubble 1's short one). Same formula drives both, so timing tracks text
// length automatically instead of by coincidence.
// 55 -> 30 (bugfix — Youssef: "the text reveal speed is too slow in both
// hello and settle bubble"): 33 chars now reveals in ~990ms instead of
// ~1815ms.
const BUBBLE_REVEAL_MS_PER_CHAR = 30;
// No min/max clamp (bugfix — Youssef: "we don't need a max and min
// duration the duration is proportional to the text length"). A future
// very short or very long string just reveals proportionally faster/
// slower — no artificial floor/ceiling distorting the shared pace.
function bubbleRevealDurationMs(text: string): number {
  'worklet';
  return text.length * BUBBLE_REVEAL_MS_PER_CHAR;
}

// Pop/reveal-start timing shared by BOTH bubbles — unified (bugfix:
// bubble 2 used to have its own slightly different REVEAL_START_MS with
// no real reason for the difference) so there's genuinely ONE mechanism,
// not two near-duplicates. `applyBubblePopReveal` below is the reusable
// piece: it writes pop/reveal onto a Pose from nothing but "how many ms
// since this bubble's content was (re)activated" and "how long this
// text's reveal should take" — the same two inputs any FUTURE on-demand
// bubble content swap would need too (see the header note on
// buildBubbleLayout/activateBubble in driver.ts — building a new layout
// and activating it already works for arbitrary text; this is the other
// reusable half, the pop/reveal timing math itself). A future feature
// still needs its own real-time trigger (an independent timestamp, the
// same category as blink/gaze-wander's own real-time state) rather than
// this phase-timeline's `localT` — that part isn't built, since there's
// no concrete trigger to build it against yet — but the math it would
// call is now shared and won't need reinventing.
const BUBBLE_POP_END_MS = 200;
const BUBBLE_REVEAL_START_MS = 100;
function applyBubblePopReveal(pose: Pose, msSinceTrigger: number, revealDurationMs: number): void {
  'worklet';
  pose.bubblePop = easeOutCubic(clamp01(msSinceTrigger / BUBBLE_POP_END_MS));
  pose.bubbleReveal = clamp01((msSinceTrigger - BUBBLE_REVEAL_START_MS) / revealDurationMs);
}

// Shared "talking" mouth curve — one continuous open/dip/close arc over a
// 0..1 progress fraction (rise, hold open, brief dip, reopen, close).
// Used by BOTH bubbles' mouth motion (bugfix — Youssef: "the mouth motion
// during the second text reveal is way faster than the hello text... they
// can share the same animation mechanism" — bubble 2 previously used a
// fast-repeating 180ms-period oscillation, unrelated to bubble 1's
// mechanism and much quicker-reading as a result).
//
// Fed by EACH bubble's own reveal-progress fraction — NOT a shared fixed
// duration (bugfix, found on-device — Youssef: "the mouth on text 1 and 2
// have the same duration of movement while text 2 takes longer to
// reveal, which makes the mouth stop being open while the text is still
// animating"). An earlier version of this fix shared ONE fixed
// TALK_GESTURE_MS window for both bubbles' mouths — fine for bubble 1,
// but bubble 2's text is longer than 1300ms to reveal, so its mouth
// finished talking and closed well before the text stopped appearing.
// Now each bubble computes `computeTalkCurve((localT - REVEAL_START) /
// thisBubblesOwnRevealMs)` — same shape, same function, but the ARC
// ITSELF stretches to always finish exactly when that bubble's own
// reveal finishes, whatever that takes. The wave's ARM SWING is a
// separate concern (see WAVE_ARM_GESTURE_MS below) and keeps its own
// fixed, text-length-independent duration — only the mouth needed to
// track reveal length, not the arm.
function computeTalkCurve(t: number): number {
  'worklet';
  if (t < 0.15) return lerp(0, 1, easeOutCubic(t / 0.15));
  if (t < 0.45) return 1;
  if (t < 0.6) return lerp(1, 0.4, easeInOutQuad((t - 0.45) / 0.15));
  if (t < 0.8) return lerp(0.4, 1, easeInOutQuad((t - 0.6) / 0.2));
  if (t < 1) return lerp(1, 0, easeInOutQuad((t - 0.8) / 0.2));
  return 0;
}

// Bubble 1 timing, in real ms (not u-fractions) — computed once at module
// load. Pop is quick and fixed regardless of text length; reveal starts a
// beat after pop begins (overlapping, not sequenced) and runs for exactly
// as long as the text needs at the shared pace above.
//
// BUBBLE1_POP_DELAY_MS (bugfix — Youssef: "make the wave occur ahead of
// hello bubble reveal so it feels like a consequence of the wave"): the
// bubble used to pop the INSTANT the wave phase began (localT=0),
// concurrent with the arm's own rise — nothing signaled the bubble was
// caused BY the wave rather than just happening alongside it. This delays
// bubble 1's whole pop/reveal/mouth timeline (see renderWave below) by a
// fixed offset so it starts partway through the arm's rise-and-swing
// (195-585ms — the actual "waving" motion), reading as the bubble
// appearing IN RESPONSE to the greeting already underway.
const BUBBLE1_POP_DELAY_MS = 250;
const BUBBLE1_REVEAL_MS = bubbleRevealDurationMs(BUBBLE1_TEXT);
const BUBBLE1_REVEAL_END_MS = BUBBLE1_POP_DELAY_MS + BUBBLE_REVEAL_START_MS + BUBBLE1_REVEAL_MS;
// A beat to actually read the fully-revealed message before idlePost
// begins shrinking the bubble away. 400 -> 900 (bugfix — Youssef: "add a
// small delay after reveal of hello text so user can read it before you
// scale it down") — the faster 30ms/char reveal pace made this more
// noticeable: text finishes appearing sooner, so the old 400ms hold left
// less total time to actually read it before the shrink started.
const BUBBLE1_HOLD_AFTER_REVEAL_MS = 900;
// The ARM SWING's own natural duration (mouth no longer uses this — see
// computeTalkCurve's comment above) — deliberately NOT the same number as
// `wave`'s phase duration below (bugfix — Youssef: "the wave was really
// slow, it doesn't have to match the text reveal speed"). Previously the
// gesture curve was authored in u-fractions of the PHASE's duration
// (WAVE_MS), which stretches to however long the bubble's text needs —
// so a longer message made the arm gesture itself play in slow motion,
// proportionally. renderWave below now drives the arm off
// `localT / WAVE_ARM_GESTURE_MS` directly (real ms, ignoring the phase's
// total length): the swing always takes exactly this long, and once it's
// done the arm just holds/breathes gently for whatever's left of the
// phase while the bubble finishes revealing (and the mouth keeps talking
// on its own, separately-timed curve for however much longer that takes).
const WAVE_ARM_GESTURE_MS = 1300;
// `wave`'s phase duration must still be at least long enough for the
// bubble's reveal to actually finish inside the phase — Math.max keeps
// WAVE_ARM_GESTURE_MS as a floor so a short string doesn't truncate the
// arm gesture itself.
export const WAVE_MS = Math.max(WAVE_ARM_GESTURE_MS, BUBBLE1_REVEAL_END_MS + BUBBLE1_HOLD_AFTER_REVEAL_MS);

type RenderPhase = (pose: Pose, u: number, localT: number, stage: Stage) => void;

// -- RIDE IN: enters on the pencil, gentle bob. V2_ROADMAP.md workstream J:
// rides all the way to screen center now (landX), not a point ~90px short
// of it — there's no separate "ride stop" anymore since the dismount that
// used to launch rightward FROM that stop is now a purely vertical drop.
// mascot-preview.html:786-798
const RIDE_IN_MS = 1100; // single source of truth — PHASES table below reads this too
// Last stretch of the glide gets a plain constant-velocity close-out
// instead of riding the eased curve all the way to u=1 (bugfix — Youssef:
// "make the first phase's glide as smooth as possible"). Same shimmer
// fix as jumpToCorner's own landing tail (workstream B.1): a plain
// decelerating ease has zero terminal velocity, so its last stretch
// crawls across fractional stage-px at a vanishing speed, re-
// antialiasing every edge at a new subpixel phase each frame — reads as
// shimmer even though the position math itself is perfectly smooth. This
// phase never had that fix applied; the jump did.
const RIDE_IN_TAIL_MS = 200;
const RIDE_IN_TAIL_START_U = 1 - RIDE_IN_TAIL_MS / RIDE_IN_MS;
const RIDE_IN_TAIL_SEAM_EASE = easeOutCubic(RIDE_IN_TAIL_START_U);
// Tilt finishes EARLY (well before the position's own landing tail),
// same reasoning as jumpToCorner's TILT_END_JU — rotation re-rasterizes
// every stroke edge at a new angle each frame, the single worst source
// of AA churn (worse than translation), so it should complete while the
// glide is still moving fast, not linger through the slow tail above.
const RIDE_IN_TILT_END_U = 0.7;
export const renderRideIn: RenderPhase = (pose, u, localT, stage) => {
  'worklet';
  const bob = Math.sin(u * Math.PI * 5) * 3;
  const fadeIn = clamp01(localT / 150);
  // No applyArmsFromSwing(pose, 0) here — that's exactly POSE_DEFAULTS'
  // own leftArm/rightArm values (-25/25), which resetPose already wrote
  // moments earlier this same frame; calling it again was a pure no-op
  // (found during the runtime audit — "check for unnecessary UI work").
  let x: number;
  if (u >= RIDE_IN_TAIL_START_U) {
    const tailT = (u - RIDE_IN_TAIL_START_U) / (1 - RIDE_IN_TAIL_START_U);
    const tailSeamX = lerp(SCENE_START_X, landX(stage), RIDE_IN_TAIL_SEAM_EASE);
    x = lerp(tailSeamX, landX(stage), tailT);
  } else {
    x = lerp(SCENE_START_X, landX(stage), easeOutCubic(u));
  }
  pose.x = x;
  pose.y = -RIDE_HEIGHT + bob;
  pose.s = 0.5;
  pose.tilt = lerp(-9, 0, easeOutCubic(clamp01(u / RIDE_IN_TILT_END_U)));
  pose.opacity = fadeIn;
  pose.pencilOpacity = fadeIn;
};

// -- COIL & LAUNCH: continuous gather (crouch deepens, gaze lowers, body
// sinks) rolling straight into the push, no held pose anywhere in
// between — see the extensive reasoning in mascot-preview.html:800-858
// for why this is ONE phase and not PAUSE + JUMP OFF.
//
// V2_ROADMAP.md workstream J (Youssef's proposal): the dismount is now a
// PURELY VERTICAL drop — x is pinned at landX(stage) for the whole phase,
// where it previously leaned rightward toward landX during the push. This
// deletes an entire moving part (the lean), and per the J-addendum audit
// it makes the gather->push seam C1 "for free": the seam's only velocity
// step lived in x (y was already continuous there), and a constant x has
// zero velocity everywhere, so there's nothing left to be discontinuous.
//
// The pencil no longer gets a counter-translate to stay visually pinned at
// the ride spot — with x constant there's nothing to counter-translate
// against anyway. It's rigidly part of the mascot's frame now (drops WITH
// the body) and simply fades out over the first 40% of the drop, per
// Youssef: "the pencil would simply fade out without any further effect or
// transform". pencilFloatX/pencilFloat and the whole unit-conversion
// mechanism are deleted (pose.ts's Pose/POSE_DEFAULTS/resetPose, and
// driver.ts/Rig.tsx's pencilTransform, which is now a static prop).
export const renderCoilAndLaunch: RenderPhase = (pose, u, _localT, stage) => {
  'worklet';
  const GATHER_END = 0.45;
  const RIDE_Y = -RIDE_HEIGHT;
  const GATHER_SINK_Y = 10;
  pose.x = landX(stage);

  if (u < GATHER_END) {
    const gu = easeOutCubic(u / GATHER_END);
    // No applyArmsFromSwing(pose, 0) — same no-op as renderRideIn's (see
    // its comment): arms stay at rest during the gather, exactly
    // POSE_DEFAULTS' own values, which resetPose already wrote.
    pose.y = lerp(RIDE_Y, RIDE_Y + GATHER_SINK_Y, gu);
    pose.s = lerp(0.5, CROUCH_S, gu);
    pose.tilt = 0;
    pose.gazeY = gu;
    pose.pencilOpacity = 1;
  } else {
    const lu = (u - GATHER_END) / (1 - GATHER_END);
    // V2_ROADMAP.md workstream P: arm swing and leg extension both used to
    // keep visibly moving all the way to lu=1 (bezier2's shape overshoots
    // past its endpoint mid-curve and only arrives back at p2 right at
    // t=1) — internal joint motion churning AA coverage for the entire
    // drop, including its fastest-falling final stretch. Same fix as
    // jumpToCorner: rescale the curves' OWN input so they reach their
    // natural p2 endpoint by FLIGHT_SETTLE_LU and hold there — the back
    // half of the drop becomes a rigid body on a pure vertical translate.
    // Both bezier2s still land on the EXACT same seam values renderLand
    // expects (swing=15, s=0.7) since clamp01 pins the input at 1 (=p2)
    // for lu > FLIGHT_SETTLE_LU, not before — the y fall itself (the
    // actual translation) is untouched and keeps moving all the way to
    // lu=1.
    const FLIGHT_SETTLE_LU = 0.6;
    const settleT = clamp01(lu / FLIGHT_SETTLE_LU);
    const swing = bezier2(0, 85, 15, settleT);
    applyArmsFromSwing(pose, swing);
    pose.y = lerp(RIDE_Y + GATHER_SINK_Y, 0, easeInCubic(lu));
    pose.s = bezier2(CROUCH_S, -0.4, 0.7, settleT);
    // The rightward lean (`lerp(0, -6, lu)`) is deleted along with the x
    // motion it was selling — a vertical drop has no reason to bank. If a
    // subtle free-fall wobble reads better, retune on the scrubber (this
    // is exactly the kind of call H.1 exists to make cheap).
    pose.tilt = 0;
    pose.gazeY = lerp(1, 0, easeOutCubic(clamp01(lu / 0.15)));
    // Simple fade, no counter-motion (Youssef: "no further effect or
    // transform") — evaporates over the first 40% of the drop, falling
    // with the host.
    pose.pencilOpacity = 1 - clamp01(lu / 0.4);
  }
};

// -- LAND: impact squash, then settle back to neutral.
// mascot-preview.html:911-929
export const renderLand: RenderPhase = (pose, u, _localT, stage) => {
  'worklet';
  let swing: number;
  if (u < 0.3) {
    const eu = easeOutCubic(u / 0.3);
    // Peak is 1.0, not the web port's 1.05 (bugfix, found while chasing a
    // "slightly less smooth" report around t=2250-2450ms): solveLeg and
    // groundLock both clamp s via clamp01 internally, so any authored
    // value above 1.0 has ZERO visual effect — s used to overshoot to
    // 1.05 then spend ~40ms (eu:0.857->1 on the rise, then the first
    // stretch of the recovery's easeInOutQuad, whose own start is
    // near-zero-velocity) sitting above 1.0, during which the legs AND
    // the groundLock-driven host position were completely frozen — a
    // dead stop sandwiched between the fast fall and the stand-up
    // recovery. Peaking at exactly 1.0 means the clamp threshold and the
    // authored peak coincide: the visual squash reaches its full clamped
    // intensity exactly at eu=1 (this branch's own end) instead of early
    // + coasting, and the recovery starts moving immediately at lu=0
    // instead of after an invisible delay.
    pose.s = lerp(0.7, 1.0, eu);
    swing = lerp(15, -6, eu);
    // V2_ROADMAP.md workstream J follow-up (Youssef): the -3 dip-and-
    // recover this used to do (itself retargeted from -6 in an earlier
    // bugfix — see git history) was recoil left over from the OLD
    // rightward-leaning dismount; with J's purely vertical drop there's
    // no incoming lean to recoil FROM, so the recoil is vertical too now
    // (tilt stays 0 throughout landing) rather than inventing a new lean
    // from nowhere.
    pose.tilt = 0;
    pose.groundLockBlend = eu;
  } else {
    const lu = easeInOutQuad((u - 0.3) / 0.7);
    pose.s = lerp(1.0, 0, lu);
    swing = lerp(-6, 0, lu);
    pose.tilt = 0;
    pose.groundLockBlend = 1;
  }
  applyArmsFromSwing(pose, swing);
  pose.x = landX(stage);
  pose.y = 0;
};

// -- IDLE: gentle breathing in place. Reused for both the pre-wave and
// post-wave idle beats. mascot-preview.html:931-941
export const renderIdleBreathe: RenderPhase = (pose, u, _localT, stage) => {
  'worklet';
  const breathe = Math.sin(u * Math.PI * 2);
  applyArmsFromSwing(pose, breathe * 3);
  pose.x = landX(stage);
  pose.y = 0;
  pose.s = breathe * 0.035;
  pose.groundLockBlend = 1;
};

// -- WAVE: right arm performs the gesture (topmost in paint order, so it
// always reads over the head), left arm just sways.
// mascot-preview.html:943-960
export const renderWave: RenderPhase = (pose, u, localT, stage) => {
  'worklet';
  // `breathe` stays keyed to `u` (bugfix, found via the standalone seam
  // sweep): `u` is exactly 1 at this phase's own end BY DEFINITION, so
  // `sin(u*4π)` always lands on exactly 0 there regardless of the phase's
  // actual duration — free continuity into idlePost's own breathe(u=0)=0.
  // Keying it to real ms instead (to match the arm decoupling below)
  // broke that guarantee: WAVE_MS/WAVE_ARM_GESTURE_MS isn't a whole
  // multiple of the sway's own cycle, so the phase ended mid-sway and
  // popped at the seam. The arm curve below is the actual "wave itself is
  // slow" complaint, not this ambient sway, so only that one needs
  // decoupling from `u` (see WAVE_ARM_GESTURE_MS's comment above).
  const breathe = Math.sin(u * Math.PI * 4);
  const gu = clamp01(localT / WAVE_ARM_GESTURE_MS);
  let rightArm: number;
  if (gu < 0.15) {
    rightArm = lerp(25, 38, easeOutCubic(gu / 0.15));
  } else if (gu < 0.45) {
    rightArm = lerp(38, -46, easeInOutQuad((gu - 0.15) / 0.3));
  } else if (gu < 0.6) {
    rightArm = lerp(-46, -30, easeInOutQuad((gu - 0.45) / 0.15));
  } else if (gu < 0.8) {
    rightArm = lerp(-30, -46, easeInOutQuad((gu - 0.6) / 0.2));
  } else if (gu < 1) {
    rightArm = lerp(-46, 25, easeInOutQuad((gu - 0.8) / 0.2));
  } else {
    // Arm swing's fully done — hold at rest for whatever's left of the
    // phase while the bubble (and the mouth, on its own timeline) finish,
    // rather than freezing mid-gesture for however much longer that takes.
    rightArm = 25;
  }
  pose.leftArm = -25 + breathe * 2;
  pose.rightArm = rightArm;
  pose.x = landX(stage);
  pose.y = 0;
  pose.s = breathe * 0.03;
  pose.tilt = (rightArm - 25) * -0.05;
  // Bubble 1's whole pop/reveal/mouth timeline is offset by
  // BUBBLE1_POP_DELAY_MS so it starts partway through the arm's own
  // rise-and-swing, reading as a CONSEQUENCE of the wave rather than a
  // concurrent, unrelated event (see BUBBLE1_POP_DELAY_MS's comment
  // above). `bubble1TriggerT` is "ms since bubble 1 should start
  // reacting to the wave" — clamped at 0 so nothing goes negative before
  // the delay has elapsed.
  const bubble1TriggerT = Math.max(0, localT - BUBBLE1_POP_DELAY_MS);
  // Mouth is driven by THIS bubble's own reveal progress, not the arm's
  // `gu` (bugfix — Youssef: "the mouth on text 1 and 2 have the same
  // duration of movement while text 2 takes longer to reveal" — see
  // computeTalkCurve's comment above for the full reasoning). Same shared
  // curve bubble 2 uses (renderAnnounce below), just fed bubble 1's own
  // (now delayed) reveal window.
  pose.openProgress = computeTalkCurve(clamp01((bubble1TriggerT - BUBBLE_REVEAL_START_MS) / BUBBLE1_REVEAL_MS));
  pose.groundLockBlend = 1;

  // V2_ROADMAP.md workstream N: bubble 1 pops up vertically above the
  // mascot's head, text revealing concurrently with the pop (Youssef:
  // "right while its scaling up the text start animating its reveal") —
  // not sequenced after ITS OWN pop. Driven off `bubble1TriggerT` (real
  // ms since the delay elapsed), not u-fractions, so the reveal duration
  // tracks the text's own length via the shared pacing formula above —
  // bugfix: it used to be a fixed fraction of wave's duration, unrelated
  // to text length, so a longer string would've revealed FASTER than a
  // shorter one. Stays fully visible for the rest of the wave;
  // renderIdlePostExit handles the exit.
  applyBubblePopReveal(pose, bubble1TriggerT, BUBBLE1_REVEAL_MS);
};

// -- IDLE POST-WAVE: same gentle breathing as renderIdleBreathe, PLUS
// bubble 1's exit — a quick scale-down early in this phase, fully gone
// well before jumpToCorner begins. Text stays fully revealed while the
// whole bubble shrinks away (a shrink, not an "un-type" — chat bubbles
// conventionally just scale/fade out, they don't reverse-type).
export const renderIdlePostExit: RenderPhase = (pose, u, localT, stage) => {
  'worklet';
  renderIdleBreathe(pose, u, localT, stage);
  const BUBBLE_EXIT_END = 0.35;
  // easeInOutQuad, not easeInCubic (bugfix — Youssef: "the bubble scale
  // down after hello needs to be smoother"). Ease-in was borrowed from the
  // limb-tuck reasoning (B.3/K: blast through the tiny-scale shimmer zone
  // fast) — but that traded smoothness for speed on purpose, because the
  // LIMBS have a real degenerate-transform/shimmer risk. A small UI bubble
  // popping away doesn't carry the same risk severely enough to justify an
  // ease-in's "hangs, then yanks" quality; ease-in-out reads as a natural,
  // smooth shrink instead.
  pose.bubblePop = lerp(1, 0, easeInOutQuad(clamp01(u / BUBBLE_EXIT_END)));
  pose.bubbleReveal = 1;
};

// -- JUMP TO CORNER: one continuous jump in two stages — grounded coil,
// then a single push-and-flight arc (x/y on different-shaped curves so
// the path genuinely curves rather than gliding diagonally) that runs all
// the way to this phase's own end. See mascot-preview.html:962-1106 for
// the full per-stage reasoning (why COIL doesn't tuck legs yet, why JUMP
// isn't split at a hard pivot, etc).
//
// V2_ROADMAP.md workstream v2.5 (bugfix — Youssef: "trigger the after-
// settle bubble a bit earlier cause now it's a bit late"): this used to
// be THREE stages — coil, flight, then a separate SETTLE branch
// (`u >= 0.78`) that held the exact same final pose for a trailing ~484ms
// with zero motion, before `announce` (bubble 2) even began. That whole
// tail was dead weight: the flight curve's own natural endpoint already
// reaches the settled pose exactly (verified — tilt lands within 1e-15 of
// 0 via floating-point sin(π), x/y land exactly on cornerX/cornerY via
// the landing-tail closeout, legFold/limbScale/groundLockBlend all reach
// their settled targets), so a separate branch to re-state it was
// redundant AND cost 484ms of real time nobody asked for. Deleted the
// SETTLE branch entirely; the flight branch below now just runs for the
// phase's whole remaining span (COIL_END..1 instead of COIL_END..0.78).
// JUMP_TO_CORNER_MS shrank by exactly that removed tail (2200 -> 1716);
// COIL_END is recomputed so the COIL stage keeps its exact original real-
// ms duration (484ms) — only the trailing no-op is gone, coil and flight
// themselves are pixel-for-pixel unchanged.
const JUMP_TO_CORNER_MS = 1716; // single source of truth — PHASES table below reads this too; was 2200
const COIL_END = 484 / JUMP_TO_CORNER_MS; // ~0.282 — same 484ms real coil duration as before (was 0.22 of the old 2200ms total)
const JUMP_CROUCH = 0.55;

// V2_ROADMAP.md workstream I: at the coil->flight seam (ju=0), easeOutCubic/
// easeOutQuart both have their MAXIMUM velocity — the body goes from
// stationary to full speed in a single frame, which the eye reads as a
// jolt (same class of defect as the landing asymptote below, opposite end
// of the flight). Fraction of the flight over which the launch ramps from
// zero velocity up to full speed; tuned small enough that it's a launch
// detail, not a slow-motion effect.
const LAUNCH_RAMP_JU = 0.12;

// V2_ROADMAP.md workstream B.1 (revised — see 2026-07-06 note below): a
// plain decelerating ease has zero terminal velocity, so the last stretch
// of the jump moves the mascot at a small fraction of a stage-px per frame
// across fractional pixel positions — every frame re-antialiases every
// edge at a new subpixel phase, which reads as shimmer even though the
// motion math is perfectly smooth (frame-time metrics can't see this class
// of defect at all). Fix, for the last LANDING_TAIL_MS of the flight only:
// BOTH axes get a plain constant-velocity close-out to the exact target —
// decisive motion instead of an ever-slower asymptote. Both are C0-
// continuous at the seam (tailT=0 reproduces the live eased value exactly,
// since ramp is already 1 there), so splicing onto the unchanged curve is
// seamless, and the curve's own natural endpoint (ju=1) pins the position
// exactly regardless of any residual — this is a shimmer fix, not what
// makes the final position eventually exact.
//
// 2026-07-06: Y originally got a small decaying sine oscillation instead
// (an overshoot-and-settle, meant to read as physical weight) — on-device
// this read as a shake/glitch ("settles then adjusts down a bit"), not as
// weight, for a small corner-parked icon. Replaced with the same plain
// close-out X already used successfully; killed the shimmer this was
// actually for without adding a bounce.
const JUMP_MS = (1 - COIL_END) * JUMP_TO_CORNER_MS;
const LANDING_TAIL_MS = 220;
const LANDING_TAIL_START_JU = 1 - LANDING_TAIL_MS / JUMP_MS;
const LANDING_TAIL_SEAM_X_EASE = easeOutCubic(LANDING_TAIL_START_JU);
const LANDING_TAIL_SEAM_Y_EASE = easeOutQuart(LANDING_TAIL_START_JU);

// Left arm's tuck target (V2_ROADMAP.md workstream C.2): rotates the arm
// around its shoulder pivot until it's occluded by the body instead of
// scaling it to a sub-pixel floor. LEFT_ARM_PIVOT is (45,122) and the
// hand sits 42 units out from it at rest (~-25°, pointing toward the
// body's left edge — which is why the arm is visibly outside the body at
// rest). Rotating that same 42-unit reach to 180° absolute points the
// hand due right of the pivot, landing at roughly (87,122): comfortably
// inside the body's fill (body spans x:10-186 near that height), so the
// arm disappears behind it without ever going through a degenerate scale.
const LEFT_ARM_TUCK_ANGLE = 180;

export const renderJumpToCorner: RenderPhase = (pose, u, _localT, stage) => {
  'worklet';
  if (u < COIL_END) {
    const cu = easeInOutQuad(u / COIL_END);
    pose.x = landX(stage);
    pose.y = 0;
    pose.s = lerp(0, JUMP_CROUCH, cu);
    pose.legFold = 0;
    pose.tilt = 0;
    pose.limbScale = 1;
    pose.gazeX = lerp(0, -0.85, cu);
    pose.gazeY = lerp(0, -1.1, cu);
    pose.groundLockBlend = 1;
    return;
  }

  // Flight — runs all the way to this phase's own end (u=1); no separate
  // SETTLE branch (see JUMP_TO_CORNER_MS's comment above — the curve's own
  // endpoint already reproduces the settled pose exactly).
  {
    const ju = clamp01((u - COIL_END) / (1 - COIL_END));
    // V2_ROADMAP.md workstream I: ramp forces zero velocity at ju=0 too
    // (matching LAUNCH_RAMP_JU's comment above), reaching 1 — no effect —
    // by ju=LAUNCH_RAMP_JU. Applied to x/y directly, and reused below for
    // tilt (which reads xEase) and groundLock's release, so the push-off's
    // three simultaneous motions share ONE acceleration envelope instead of
    // each independently snapping on at full velocity.
    const ramp = easeInOutQuad(clamp01(ju / LAUNCH_RAMP_JU));
    const xEase = easeOutCubic(ju) * ramp;
    const yEase = easeOutQuart(ju) * ramp;

    let y = lerp(0, cornerY(stage), yEase);
    let x = lerp(landX(stage), cornerX(stage), xEase);
    if (ju >= LANDING_TAIL_START_JU) {
      // LANDING_TAIL_START_JU (~0.82) is well past LAUNCH_RAMP_JU (0.12), so
      // ramp is exactly 1 here — the precomputed LANDING_TAIL_SEAM_X_EASE/
      // LANDING_TAIL_SEAM_Y_EASE (raw easeOutCubic/easeOutQuart calls, no
      // ramp) still match the live xEase/yEase at this seam exactly. Both
      // axes now do a plain constant-velocity close from that seam value to
      // the exact target — no bounce, decisive motion (see the note above
      // LANDING_TAIL_MS for why Y no longer oscillates).
      const tailT = (ju - LANDING_TAIL_START_JU) / (1 - LANDING_TAIL_START_JU);
      const tailSeamY = lerp(0, cornerY(stage), LANDING_TAIL_SEAM_Y_EASE);
      y = lerp(tailSeamY, cornerY(stage), tailT);
      const tailSeamX = lerp(landX(stage), cornerX(stage), LANDING_TAIL_SEAM_X_EASE);
      x = lerp(tailSeamX, cornerX(stage), tailT);
    }
    pose.y = y;
    pose.x = x;

    // liftoffRelease is groundLock's OWN release timing — the ~13px
    // standing offset decaying as the body actually leaves the ground,
    // early in the flight (ju in [0,0.3]), reusing the launch ramp so it
    // doesn't decay at full rate on the very first flight frame either
    // (workstream I). Unrelated to gaze now (see shrink below) — kept
    // separate on purpose, since liftoff and the mid-air tuck are two
    // different physical events with no reason to share a timing curve.
    const liftoffRelease = easeOutCubic(clamp01(ju / 0.3));
    const groundLockRelease = liftoffRelease * ramp;

    // V2_ROADMAP.md workstream K: tuck window moved from the flight's last
    // half to its MIDDLE — limbs are fully gone by TUCK_END while the
    // mascot is still moving fast (fast motion masks raster artifacts
    // completely), well before LANDING_TAIL_START_JU (~0.82) begins the
    // slow, shimmer-prone landing tail. clamp01 inside the ease means
    // `shrink` is exactly 0 for ju < TUCK_START and exactly 1 for
    // ju >= TUCK_END, computed unconditionally (no separate branch needed
    // — lerp(a,b,0) === a exactly, so this replaces the old if/ju<TUCK_START
    // branch with no behavior change).
    //
    // Latest pass (Youssef): gaze release was on its OWN early curve
    // (matching the pre-K tuck timing), so the eyes returned to neutral
    // well before the limbs even started tucking — two separate release
    // curves doing conceptually the same "let go" motion at different
    // times. `shrink` now drives gaze too: the eyes hold their up-left
    // look exactly until the tuck begins, then release in lockstep with
    // the limbs vanishing, reaching neutral exactly as the tuck completes
    // — one shared progress value instead of a redundant second curve.
    // V2_ROADMAP.md workstream P: TUCK_START pulled 0.32 -> 0.22 — folding
    // starts the moment liftoff completes instead of a beat later, so the
    // limbs are one continuous gesture with the push instead of two
    // separate events. The point (from Youssef's UI-work review): a body
    // in flight is a projectile — all internal motion (joints, arm swing,
    // tilt) should complete early while translation is fastest (raster
    // churn during a coherent translate is imperceptible; the SAME churn
    // during slow motion or alongside other independent motions is what
    // reads as shaky), leaving the back half of the flight a rigid body on
    // a pure translate — the leanest thing the renderer can be asked to
    // do. TUCK_END unchanged.
    const TUCK_START = 0.22;
    const TUCK_END = 0.62;
    // Ease-IN, not ease-out (V2_ROADMAP.md workstream B.3): the shrink
    // must blast through the tiny-scale zone fast — an ease-out lingers
    // there for ~20 frames at 120Hz, exactly where the 5-20-unit strokes
    // render sub-pixel-wide and their AA coverage flips every frame (the
    // shimmer zone). Ease-in spends only 2-3 frames there instead.
    const shrink = easeInCubic(clamp01((ju - TUCK_START) / (TUCK_END - TUCK_START)));
    pose.legFold = lerp(0, 1, shrink);
    pose.limbScale = lerp(1, 0, shrink); // right arm's vanish only now (C.3)
    pose.leftArm = lerp(POSE_DEFAULTS.leftArm, LEFT_ARM_TUCK_ANGLE, shrink); // occlude, don't scale (C.2)

    pose.s = bezier2(JUMP_CROUCH, -0.35, 0, ju);
    // V2_ROADMAP.md workstream P: tilt used to be `sin(xEase*pi)*-12` —
    // xEase only asymptotically approaches 1, so tilt kept slowly unwinding
    // through almost the WHOLE flight, including the shimmer-prone landing
    // tail (rotation re-rasterizes every stroke edge at a new angle each
    // frame — the single worst source of AA churn, worse than translation).
    // Driven off its own progress (clamp01(ju/TILT_END_JU)) instead of
    // xEase: completes a full out-and-back while motion is fastest, then
    // holds at EXACTLY 0 (a hard requirement, not just "small") through
    // the entire landing tail. Amplitude halved too (-12 -> -6) — less
    // rotation churn throughout, on top of finishing earlier.
    const TILT_END_JU = 0.6;
    pose.tilt = Math.sin(clamp01(ju / TILT_END_JU) * Math.PI) * -6;
    pose.gazeX = lerp(-0.85, 0, shrink);
    pose.gazeY = lerp(-1.1, 0, shrink);
    pose.groundLockBlend = lerp(1, 0, groundLockRelease);
  }
};

// -- ANNOUNCE: the FINAL phase — continues jumpToCorner's settle exactly
// (pose is reset every frame regardless of which PHASES entry is active,
// so this must re-state x/y/legFold/limbScale/tilt/groundLockBlend itself),
// while bubble 2 pops + reveals beside the mascot's head and the mouth
// "talks" — using the exact same computeTalkCurve mechanism as bubble 1's
// mouth (bugfix — Youssef: "the mouth motion during the second text
// reveal is way faster than the hello text... they can share the same
// animation mechanism"), fed bubble 2's OWN reveal duration so the two
// always finish together regardless of text length (see
// computeTalkCurve's comment for the full reasoning). This is also
// exactly what startAt:'parked' lands on at u=1 — pop/reveal at 1, mouth
// closed — the "already there, already said it" resting state for
// returning users (E.1's parked-mode test extends to cover this).
const BUBBLE2_REVEAL_MS = bubbleRevealDurationMs(BUBBLE2_TEXT);
const BUBBLE2_REVEAL_END_MS = BUBBLE_REVEAL_START_MS + BUBBLE2_REVEAL_MS;
const ANNOUNCE_HOLD_AFTER_MS = 300;
// The mouth and the text now always finish together (both are exactly
// BUBBLE2_REVEAL_MS long, from the same start point) — no need to take a
// max of two independent durations anymore. Just a beat to hold before
// this (final) phase ends and the idle loop takes over.
export const ANNOUNCE_MS = BUBBLE2_REVEAL_END_MS + ANNOUNCE_HOLD_AFTER_MS;

export const renderAnnounce: RenderPhase = (pose, u, localT, stage) => {
  'worklet';
  pose.x = cornerX(stage);
  pose.y = cornerY(stage);
  pose.tilt = 0;
  pose.legFold = 1;
  pose.limbScale = 0;
  // Matches jumpToCorner's own tucked value exactly (found via the seam
  // sweep after removing that phase's SETTLE branch — leftArm used to
  // implicitly fall back to POSE_DEFAULTS here, a harmless discontinuity
  // since limbScale=0 makes the arm a sub-pixel sliver regardless of its
  // rotation, but there's no reason to leave a seam diff standing when
  // pinning it costs nothing).
  pose.leftArm = LEFT_ARM_TUCK_ANGLE;
  pose.groundLockBlend = 0;

  applyBubblePopReveal(pose, localT, BUBBLE2_REVEAL_MS);
  // Same shared curve as bubble 1's mouth (see computeTalkCurve's
  // comment), fed bubble 2's OWN reveal duration so the mouth always
  // finishes talking exactly when the text finishes appearing — whatever
  // that takes, not a shared fixed window (bugfix: see the "same duration
  // regardless of text length" note above computeTalkCurve).
  pose.openProgress = computeTalkCurve(clamp01((localT - BUBBLE_REVEAL_START_MS) / BUBBLE2_REVEAL_MS));
};

// ---------------------------------------------------------------------
// PHASES — durations ported verbatim (mascot-preview.html:1148-1156).
// TOTAL_MS replaces the web version's LOOP: there is no modulo here,
// the driver clamps elapsed time at TOTAL_MS instead of wrapping it.
// ---------------------------------------------------------------------
export const PHASES: ReadonlyArray<{ name: string; duration: number; render: RenderPhase }> = [
  { name: 'rideIn', duration: RIDE_IN_MS, render: renderRideIn },
  { name: 'coilAndLaunch', duration: 1150, render: renderCoilAndLaunch },
  { name: 'land', duration: 400, render: renderLand },
  { name: 'idlePre', duration: 300, render: renderIdleBreathe },
  // Computed (V2_ROADMAP.md workstream N — see WAVE_MS above): long enough
  // for bubble 1's own copy to actually finish revealing during this phase.
  { name: 'wave', duration: WAVE_MS, render: renderWave },
  { name: 'idlePost', duration: 400, render: renderIdlePostExit },
  { name: 'jumpToCorner', duration: JUMP_TO_CORNER_MS, render: renderJumpToCorner },
  { name: 'announce', duration: ANNOUNCE_MS, render: renderAnnounce },
];
export const TOTAL_MS = PHASES.reduce((sum, p) => sum + p.duration, 0);

// ---------------------------------------------------------------------
// BLINK — deliberately not a phase (a blink can happen no matter what
// the mascot is doing). Ported from mascot-preview.html:1174-1200, with
// one change: state lives in an explicit BlinkState object passed in,
// not module-level `let`s — module globals would be shared across every
// mascot instance (and every hot reload), which a passed-in object
// isn't.
// ---------------------------------------------------------------------
export type BlinkState = { nextBlinkAt: number | null; blinkStart: number | null };
export function createBlinkState(): BlinkState {
  return { nextBlinkAt: null, blinkStart: null };
}

const BLINK_MIN_GAP = 1500;
const BLINK_MAX_GAP = 5000;
const BLINK_DURATION = 140;

function scheduleNextBlink(state: BlinkState, ts: number): void {
  'worklet';
  state.nextBlinkAt = ts + lerp(BLINK_MIN_GAP, BLINK_MAX_GAP, Math.random());
}

export function computeBlink(state: BlinkState, ts: number): number {
  'worklet';
  if (state.nextBlinkAt === null) scheduleNextBlink(state, ts);
  if (state.blinkStart === null && ts >= state.nextBlinkAt!) state.blinkStart = ts;
  if (state.blinkStart === null) return 1;

  const bu = clamp01((ts - state.blinkStart) / BLINK_DURATION);
  if (bu >= 1) {
    state.blinkStart = null;
    scheduleNextBlink(state, ts);
    return 1;
  }
  return bu < 0.5 ? 1 - easeInSine(bu / 0.5) : easeOutSine((bu - 0.5) / 0.5);
}

// ---------------------------------------------------------------------
// GAZE WANDER — the "alive at rest" motion once the timeline is fully
// settled (Youssef: pupils should wander and eyes should keep blinking,
// in a loop, after settle — a vertical float was tried too and dropped:
// "give up on the after settle floating"). Same category as BLINK above:
// a real-time function of a raw timestamp, independent of the phase
// timeline (which freezes once `elapsed` clamps at TOTAL_MS) — the
// driver calls this directly once `settled`, instead of re-running
// resetPose/phase.render for a pose that provably never changes again.
// ---------------------------------------------------------------------

// Gaze wander: picks a new random look-target every so often and drifts
// toward it — same random-interval shape as blink's own scheduling, but
// tracking a continuous (x, y) position instead of a binary open/closed
// state, so each new target starts from wherever the drift currently is
// (no snap back through zero between targets).
export type GazeWanderState = {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  segmentStart: number | null;
  nextChangeAt: number | null;
};
export function createGazeWanderState(): GazeWanderState {
  return { fromX: 0, fromY: 0, toX: 0, toY: 0, segmentStart: null, nextChangeAt: null };
}

const GAZE_WANDER_MIN_GAP = 1200;
const GAZE_WANDER_MAX_GAP = 3200;
const GAZE_WANDER_MOVE_MS = 450;
// Fraction of the full gazeX/gazeY range the choreography uses elsewhere
// (e.g. the jump's -0.85/-1.1 look) — idle wander stays subtler than an
// active look.
const GAZE_WANDER_RANGE = 0.6;

function pickGazeTarget(): number {
  'worklet';
  return (Math.random() * 2 - 1) * GAZE_WANDER_RANGE;
}

function scheduleNextGazeWander(state: GazeWanderState, ts: number, fromX: number, fromY: number): void {
  'worklet';
  state.fromX = fromX;
  state.fromY = fromY;
  state.toX = pickGazeTarget();
  state.toY = pickGazeTarget();
  state.segmentStart = ts;
  state.nextChangeAt = ts + lerp(GAZE_WANDER_MIN_GAP, GAZE_WANDER_MAX_GAP, Math.random());
}

export function computeGazeWander(state: GazeWanderState, ts: number): { x: number; y: number } {
  'worklet';
  if (state.nextChangeAt === null) scheduleNextGazeWander(state, ts, 0, 0);
  const mu = clamp01((ts - state.segmentStart!) / GAZE_WANDER_MOVE_MS);
  const x = lerp(state.fromX, state.toX, easeInOutQuad(mu));
  const y = lerp(state.fromY, state.toY, easeInOutQuad(mu));
  if (ts >= state.nextChangeAt!) {
    scheduleNextGazeWander(state, ts, x, y);
  }
  return { x, y };
}
