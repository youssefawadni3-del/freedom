// Pure pose math: schema, easing, leg chain, ground lock, stage geometry.
// Zero imports from Skia/React/React Native — this module only ever
// produces plain numbers. geometry.ts and Rig.tsx are allowed to import
// FROM here; this file must never import them back (that's what keeps
// it testable off-device and safe to run inside a UI-thread worklet
// without dragging Skia/React across the JSI boundary).
//
// Every function below carries a `'worklet';` directive: they're all
// called from inside driver.ts's useFrameCallback and Rig.tsx's
// useDerivedValue callbacks, which run on the UI thread. Only the
// function passed DIRECTLY to a Reanimated hook gets auto-workletized —
// anything it calls from another module needs the directive itself, or
// it isn't invokable cross-thread. (createPose is the one exception: it
// only ever runs once on the JS thread, as the initial value passed to
// useSharedValue.)
//
// Ported from mascot-preview.html, with one deliberate change: phases
// mutate a Pose object passed in (see resetPose/Phase in phases.ts)
// instead of returning a fresh partial object every call — the web
// version's withDefaults()+Object.assign per frame is exactly the kind
// of per-frame allocation rn-skia-performance flags as a Hermes GC risk
// at 120fps.

export const lerp = (a: number, b: number, t: number) => {
  'worklet';
  return a + (b - a) * t;
};
export const clamp01 = (t: number) => {
  'worklet';
  return Math.max(0, Math.min(1, t));
};

// mascot-preview.html:236-246
export const easeOutCubic = (t: number) => {
  'worklet';
  return 1 - Math.pow(1 - t, 3);
};
export const easeInCubic = (t: number) => {
  'worklet';
  return t * t * t;
};
export const easeOutQuart = (t: number) => {
  'worklet';
  return 1 - Math.pow(1 - t, 4);
};
export const easeInOutQuad = (t: number) => {
  'worklet';
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
};
export const easeInOutCubic = (t: number) => {
  'worklet';
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
export const easeOutSine = (t: number) => {
  'worklet';
  return Math.sin((t * Math.PI) / 2);
};
export const easeInSine = (t: number) => {
  'worklet';
  return 1 - Math.cos((t * Math.PI) / 2);
};

// Quadratic bezier through a "through" point (mascot-preview.html:247-255).
// Its derivative is continuous across the whole 0..1 range, which is why
// crouch->trail->launch reads as one push instead of two lerps stitched
// at a midpoint.
export const bezier2 = (p0: number, p1: number, p2: number, t: number) => {
  'worklet';
  const mt = 1 - t;
  return mt * mt * p0 + 2 * mt * t * p1 + t * t * p2;
};

// ---------------------------------------------------------------------
// LEGS — hip/knee/ankle chain. Lives here (not geometry.ts): this is
// pose math (a function of `s`), not Skia-rendering geometry, and
// phases.ts needs it without pulling in a Skia import. geometry.ts/
// Rig.tsx import these back for rendering.
// ---------------------------------------------------------------------
export const HIP_Y = 148;
export const LEFT_HIP_X = 72;
export const RIGHT_HIP_X = 124;

// Solved knee/ankle positions for one leg, written into a caller-owned
// buffer. The driver holds one LegSolve per leg in its scratch and
// reuses it every frame, so the hot path allocates NOTHING — this
// replaces the old legOffsetsX/Y + legJoints trio, each of which
// returned a fresh object every call (~5 small objects/frame at 120fps:
// exactly the Hermes-GC-during-settle pattern rn-skia-performance warns
// about). Same math as mascot-preview.html section 3, just inlined and
// written to `out` instead of returned.
export type LegSolve = { kneeX: number; kneeY: number; ankleX: number; ankleY: number };

export function solveLeg(hipX: number, outwardSign: 1 | -1, s: number, out: LegSolve): void {
  'worklet';
  let kneeOffY: number;
  let ankleOffY: number;
  let kneeOffX: number;
  let ankleOffX: number;
  if (s >= 0) {
    const cs = clamp01(s); // crouch/push-off: knees bend more, ankles pull in
    kneeOffY = lerp(32, 16, cs);
    ankleOffY = lerp(32, 24, cs);
    kneeOffX = lerp(6, 26, cs);
    ankleOffX = lerp(-2, -14, cs);
  } else {
    const st = clamp01(-s); // trail out behind (airborne / mid-jump)
    kneeOffY = lerp(32, 42, st);
    ankleOffY = lerp(32, 44, st);
    kneeOffX = lerp(6, 3, st);
    ankleOffX = lerp(-2, -6, st);
  }
  const kneeX = hipX + outwardSign * kneeOffX;
  const kneeY = HIP_Y + kneeOffY;
  out.kneeX = kneeX;
  out.kneeY = kneeY;
  out.ankleX = kneeX + outwardSign * ankleOffX;
  out.ankleY = kneeY + ankleOffY;
}

// Total knee+ankle Y offset for a given `s` — the vertical leg length
// used by groundLock. Scalar (no object), so groundLock is allocation-
// free on the hot path.
function ankleStackY(s: number): number {
  'worklet';
  if (s >= 0) {
    const cs = clamp01(s);
    return lerp(32, 16, cs) + lerp(32, 24, cs);
  }
  const st = clamp01(-s);
  return lerp(32, 42, st) + lerp(32, 44, st);
}
// Computed once at module load (s=0 constant).
const ANKLE_Y_REST = ankleStackY(0);
// mascot-preview.html:361-368 — compensates the host's Y so the feet
// stay planted while the knee/ankle offsets (and leg length) change with
// `s`.
export function groundLock(s: number) {
  'worklet';
  return s >= 0 ? ANKLE_Y_REST - ankleStackY(s) : 0;
}

// ---------------------------------------------------------------------
// STAGE GEOMETRY — mascot-preview.html:718-758, ported as pure functions
// of an explicit `Stage` size instead of reading `clientWidth`/
// `clientHeight` off a DOM node (there is none here).
// ---------------------------------------------------------------------
// pixelRatio is PixelRatio.get(), captured once on the JS thread (Scene.tsx)
// and threaded through as a plain number — this file stays react-native-
// import-free (see the header note) while still letting cornerX/cornerY
// snap to the device pixel grid (V2_ROADMAP.md workstream B.2).
export type Stage = { width: number; height: number; pixelRatio: number };

// The mascot's rendering source rect (lives here, not geometry.ts — it's
// pure data, and the stage math below must know the mapping). The web
// SVG viewBox is `-10 -10 255 235` + `overflow: visible`; a Skia canvas
// has hard edges, so the box is widened left (x:-60) to include the
// pencil's true extent. geometry.ts re-exports this for Rig's FitBox.
export const MASCOT_VIEWBOX = { x: -60, y: -10, width: 305, height: 235 } as const;

// The character's logical width is the ORIGINAL 255-unit viewBox — the
// widened box above is margin, not character. HOST_W = "the 255-unit
// character renders 150px wide" (web parity: .mascotHost width 150px).
// MASCOT_SCALE is the single mascot-units -> stage-px factor; the host
// box (FitBox dst) is the widened viewBox at that same scale, so there
// is exactly ONE scale and no letterboxing. (The previous dst used the
// original aspect for a widened src — FitBox 'contain' then letterboxed
// AND shrank the character ~16%.)
export const HOST_W = 150;
const CHAR_W = 255;
export const MASCOT_SCALE = HOST_W / CHAR_W;
export const HOST_BOX_W = MASCOT_VIEWBOX.width * MASCOT_SCALE;
export const HOST_BOX_H = MASCOT_VIEWBOX.height * MASCOT_SCALE;

// Body pivot X in mascot units (web PIVOT_X) — geometry.ts re-exports.
export const PIVOT_X = 98.3;

// Visible extremes of the BODY BLOB in mascot units (leftmost/topmost
// body-path point minus half the 5-unit outline stroke). Corner
// placement targets these, not the host box edges: the host box carries
// pencil margin on the left and, at settle, the limbs are scaled away —
// aligning the box would leave visible dead space around the mascot.
const BODY_LEFT_EDGE = 8;
const BODY_TOP_EDGE = 11.5;

// Mascot-space -> host-box-local px.
function boxPxX(u: number) {
  'worklet';
  return (u - MASCOT_VIEWBOX.x) * MASCOT_SCALE;
}
function boxPxY(u: number) {
  'worklet';
  return (u - MASCOT_VIEWBOX.y) * MASCOT_SCALE;
}

export const SCENE_START_X = -190;

// pose.x positions the HOST BOX's left edge; centering means putting the
// character's pivot (not the box middle — the box is left-heavy with
// pencil margin) at stage center.
function centerX(stage: Stage) {
  'worklet';
  return Math.max(0, stage.width / 2 - boxPxX(PIVOT_X));
}
// Also the ride-in/dismount X (V2_ROADMAP.md workstream J): the rider used
// to stop ~90px short of center (`rideStopX`, now deleted) and lean into a
// rightward push during the dismount. J made the dismount a purely
// vertical drop, so there's no longer a separate "ride stop" point — the
// mascot rides all the way to center and never moves in X again until the
// later corner jump.
export function landX(stage: Stage) {
  'worklet';
  return centerX(stage);
}

const CORNER_MARGIN_X = 16;
// 20, not 0 (Youssef): reserves room above the settled mascot for a future
// onboarding progress bar. The stage's own top edge IS the safe-area
// boundary (Scene.tsx pads the canvas container by insets.top — layout
// eats the inset, this worklet never knows insets exist, see the
// stage-geometry plan), so this constant directly IS the body's resting
// distance from the physical screen top, in stage-px: "insets.top + 20".
const CORNER_MARGIN_Y = 20;

// How far above the landing baseline the pencil ride happens, in mascot
// units (the web version's hardcoded -95 ride Y). Shared by the ride/
// launch phases AND the staging math below, so retuning the ride height
// can never desync the "arrive centered" framing from the choreography.
export const RIDE_HEIGHT = 95;

// Rounds a stage-px coordinate to the nearest whole DEVICE pixel (V2_
// ROADMAP.md workstream B.2). Without this, the FitBox's ~0.588 mascot-to-
// stage scale guarantees the parked corner position lands on a fractional
// stage-px, so the settled mascot's edges sit permanently soft/blurred
// instead of crisp — a static artifact, distinct from the motion-shimmer
// bugs elsewhere in this file, but same root cause (fractional-pixel
// geometry) and same fix (snap to the grid the display actually has).
function snapToDevicePixel(stagePx: number, pixelRatio: number): number {
  'worklet';
  return Math.round(stagePx * pixelRatio) / pixelRatio;
}

// The ground baseline: the host-box top Y (in top-anchored stage coords)
// at which pose.y = 0 ("standing on the ground"). The web version
// anchored this to the stage BOTTOM (`bottom: 14px` on the host div) —
// fine in a short demo box, but on a full phone screen it dumps the
// whole performance at the bottom edge. Staged for mobile instead: the
// RIDE (pose.y = -RIDE_HEIGHT) sits exactly at screen center — mascot
// box vertically centered while riding in — which puts the landing
// baseline RIDE_HEIGHT below center: arrive centered, drop a beat under
// it, then jump up to the corner.
//
// Snapped (V2_ROADMAP.md workstream v2.1 P0.2): HOST_BOX_H = 235 *
// (150/255) = 138.235… makes this fractional on every screen size, and
// the driver writes the FINAL absolute Y as groundBaseY(stage) + pose.y.
// cornerY below only snaps the (target - groundBaseY) DIFFERENCE it
// returns as pose.y — if groundBaseY itself weren't also snapped, the
// unsnapped fractional part would silently reappear when the driver adds
// it back (snapped + unsnapped != snapped), so the parked mascot would
// stay sub-pixel soft vertically even though cornerY "looks" grid-aligned
// in isolation. Snapping here makes every Y consumer (ride height, landing
// baseline, corner) compose correctly: snapped + snapped = snapped.
export function groundBaseY(stage: Stage) {
  'worklet';
  return snapToDevicePixel(stage.height / 2 - HOST_BOX_H / 2 + RIDE_HEIGHT, stage.pixelRatio);
}

// Corner targets align the BODY's visible edges (not the host box) to
// the margins: at settle the limbs are fully scaled away and the box's
// pencil margin is empty, so box-edge alignment reads as the mascot
// floating ~40px right of / ~13px below where it should be.
export function cornerX(stage: Stage) {
  'worklet';
  return snapToDevicePixel(CORNER_MARGIN_X - boxPxX(BODY_LEFT_EDGE), stage.pixelRatio);
}
export function cornerY(stage: Stage) {
  'worklet';
  return snapToDevicePixel(CORNER_MARGIN_Y - boxPxY(BODY_TOP_EDGE) - groundBaseY(stage), stage.pixelRatio);
}

// How deep the crouch holds during the pre-jump gather — see
// renderCoilAndLaunch in phases.ts.
export const CROUCH_S = 0.62;

// ---------------------------------------------------------------------
// POSE SCHEMA — mascot-preview.html:584-602 (POSE_DEFAULTS). This object
// IS the pose schema: every field a phase might touch, with its
// neutral/rest value.
// ---------------------------------------------------------------------
export type Pose = {
  s: number;
  leftArm: number;
  rightArm: number;
  tilt: number;
  x: number;
  y: number;
  opacity: number;
  openProgress: number;
  pencilOpacity: number;
  gazeX: number;
  gazeY: number;
  blink: number;
  limbScale: number;
  legFold: number;
  groundLockBlend: number;
  // V2_ROADMAP.md workstream N (speech bubbles). ONE pop/reveal pair,
  // reused by BOTH bubble occurrences (renderWave writes it for "Salut !",
  // renderAnnounce writes it for the second line) — they never run
  // concurrently, so there's no conflict, and the driver swaps the actual
  // bubble content (path/paragraph/anchor) once in the dead time between
  // occurrences instead of keeping two permanently-mounted bubble subtrees
  // alive for the whole session. Pop is 0..1 (mapped to a floored pivot-
  // scale + hard-step opacity, same C.2/C.3 pattern as the limbs — never a
  // true 0, never a slow fade); reveal is 0..1 and drives the per-line
  // clip-rect width, a pure function of time like everything else here —
  // no separate animation clock.
  bubblePop: number;
  bubbleReveal: number;
};

export const POSE_DEFAULTS: Pose = {
  s: 0,
  leftArm: -25,
  rightArm: 25,
  tilt: 0,
  x: 0,
  y: 0,
  opacity: 1,
  openProgress: 0,
  pencilOpacity: 0,
  gazeX: 0,
  gazeY: 0,
  blink: 1,
  limbScale: 1,
  legFold: 0,
  groundLockBlend: 0,
  bubblePop: 0,
  bubbleReveal: 0,
};

// Resets `pose` to POSE_DEFAULTS in place — the allocation-free
// replacement for the web version's `withDefaults()` (which does
// `Object.assign({}, POSE_DEFAULTS, partial)`, a fresh object every
// call). A phase's render function should be called right after this,
// writing only the fields it cares about; everything else is already
// at its neutral value.
export function resetPose(pose: Pose): void {
  'worklet';
  pose.s = POSE_DEFAULTS.s;
  pose.leftArm = POSE_DEFAULTS.leftArm;
  pose.rightArm = POSE_DEFAULTS.rightArm;
  pose.tilt = POSE_DEFAULTS.tilt;
  pose.x = POSE_DEFAULTS.x;
  pose.y = POSE_DEFAULTS.y;
  pose.opacity = POSE_DEFAULTS.opacity;
  pose.openProgress = POSE_DEFAULTS.openProgress;
  pose.pencilOpacity = POSE_DEFAULTS.pencilOpacity;
  pose.gazeX = POSE_DEFAULTS.gazeX;
  pose.gazeY = POSE_DEFAULTS.gazeY;
  pose.blink = POSE_DEFAULTS.blink;
  pose.limbScale = POSE_DEFAULTS.limbScale;
  pose.legFold = POSE_DEFAULTS.legFold;
  pose.groundLockBlend = POSE_DEFAULTS.groundLockBlend;
  pose.bubblePop = POSE_DEFAULTS.bubblePop;
  pose.bubbleReveal = POSE_DEFAULTS.bubbleReveal;
}

// Only ever called once, on the JS thread, as useSharedValue's initial
// value — deliberately NOT a worklet.
export function createPose(): Pose {
  return { ...POSE_DEFAULTS };
}

// Common "arms mirror-swing around the -25/25 rest angles" idiom used by
// several phases (breathing, ride-in, jump-off, landing). Writes
// directly onto the pose — no object allocation.
export function applyArmsFromSwing(pose: Pose, swing: number): void {
  'worklet';
  pose.leftArm = -25 + swing;
  pose.rightArm = 25 - swing;
}
