# Mascot v2 Roadmap — "Lottie-on-GPU" butter at every motion

Target: every phase of the mascot cinematic reads as smooth as a Skottie/Lottie
render — in **release builds**, on 120Hz devices **and** low-end Android — plus
a supported "no intro" mode where the mascot is simply already parked at the
top-left corner (returning users).

This is a refinement roadmap, not a rewrite. The v1 architecture (single-writer
`useFrameCallback` driver → pure pose function → stable-buffer shared values →
dumb retained rig) is the correct class of architecture — it is what Skottie
itself is: a retained Skia scene graph evaluated by a clock as a pure function
of `t`. Everything below keeps that shape.

---

## N — Speech bubbles: third pass (2026-07-06) — timing consistency, per-line reveal, positioning, onboarding clearance

**Architectural fix made along the way**: `bubbles.ts` imports Skia
(`useFonts`/`ParagraphBuilder`/path ops). Adding text-pacing logic there
and then importing it into `phases.ts` would have pulled Skia into
`phases.ts`'s module graph — breaking the Skia/React-free rule `pose.ts`
documents (and `phases.ts` implicitly follows), which is WHY the whole
timeline could be simulated/verified standalone all session via the
compile-and-run-with-plain-node technique. Caught before it shipped:
`BUBBLE1_TEXT`/`BUBBLE2_TEXT`/the reveal-pacing formula now live in
`phases.ts` (the choreography/script layer, a sensible home for "what does
the mascot say" anyway); `bubbles.ts` stays a generic geometry utility
that only knows `text: string`, `maxWidth`, `tailSide` — it never learns
what the mascot is actually saying. `driver.ts` imports the text constants
from `phases.ts` now, not `bubbles.ts`.

1. **"Almost same speed" for both bubbles.** Bubble 2's reveal used to be
   a fixed fraction of its own phase's duration, unrelated to how much
   text it had — a much longer string revealed much FASTER. Fixed with a
   shared pacing formula, `bubbleRevealDurationMs(text) = clamp(text.length
   * 55ms, 250ms, 4000ms)` — both `renderWave` and `renderAnnounce` derive
   their reveal windows from it (via `localT`, real ms, not u-fractions),
   so pacing tracks text length by construction instead of coincidence.
   `WAVE_MS`/`ANNOUNCE_MS` are now computed (`Math.max(floor, revealEnd +
   hold)`) instead of hardcoded, growing to fit whatever the copy needs —
   caught and fixed a subtlety while verifying: the 4000ms cap was too
   tight for the 66-char stress-test copy (would've clamped its true
   pace-matched 3630ms down to 3000ms, silently reading ~18% faster than
   bubble 1) — raised to 4000ms. Verified numerically: both bubbles reveal
   at ~54.9ms/char, matching to within simulation resolution.
   `renderAnnounce`'s mouth-open/close is now tied directly to
   `BUBBLE2_REVEAL_END_MS` (opens, holds through the "talking"/reveal,
   closes once text finishes) instead of an unrelated fixed fraction, so
   mouth and reveal are synchronized regardless of copy length.
2. **Per-line reveal, reconsidered.** Youssef asked whether per-line
   (instead of the single coordinated wipe from the prior pass) was
   feasible without hurting performance, given multi-line is now the
   proven-real case. Re-examined: the actual cost driver in the ORIGINAL
   reference implementation this was adapted from was per-frame
   `PathBuilder` rebuilding (real allocation, every frame, during reveal)
   — NOT simply having multiple clip regions. Per-line here uses
   `BUBBLE_MAX_LINES=4` STABLE, named rects (`bubbleLine0Rect`..
   `bubbleLine3Rect`, unrolled — not an array of SharedValues, matching
   this codebase's consistent style of explicit named SharedValues over
   arrays, to keep worklet closures unambiguous) each `.modify()`d in
   place, plus the SAME Paragraph drawn once per line (a few extra
   sub-ms draws during the brief reveal window only — negligible for
   text this short). Cascading logic (line 1 fully reveals before line 2
   starts, proportional to each line's own width) mirrors the original
   reference's approach, minus the PathBuilder.
3. **Bubble 2 anchor still needed the actual gap fix verified, plus one
   more found while re-checking bubble 1**: bubble 1's anchor X was
   `HOST_BOX_W/2` (the widened viewbox's own center) — moved to
   `PIVOT_X`-derived (the actual body pivot, already used elsewhere in the
   rig, e.g. the root tilt) for a more principled "character's true
   horizontal center" reference; numerically a small (~3px) rightward
   shift given `PIVOT_X` happens to sit close to the widened box's center
   too, but the semantic reference is now correct regardless of future
   geometry changes. Top gap halved (10px -> 5px).
4. **`CORNER_MARGIN_Y`: 0 -> 20.** Reserves 20px above the settled mascot
   for a future onboarding progress bar. Verified: `cornerY(stage)` shifts
   by exactly +20 (confirmed numerically), nothing else changes (the
   constant only feeds `cornerY`, no other consumer).

**Verified via simulation** (same technique as every prior pass): full
seam sweep across all 8 phase boundaries — same single (already-diagnosed,
harmless — bubbleOpacity is 0 on both sides) discontinuity as before, no
NEW ones introduced; parked-mode settle assertions (bubble 2 fully
revealed, mouth closed, position shifted +20px) all pass; both bubbles'
reveal pace now matches to ~0.02ms/char. **Still needs real device time**:
the per-line clip geometry, the anchor positions, and the emoji glyph
(flagged in workstream N's first pass, unresolved) have never actually
been rendered.

## N — Speech bubbles: post-first-run fixes (2026-07-06, second pass)

Real device/console feedback after the first run:

1. **`SkPath.addRRect()` deprecation** — fixed. `buildBubblePath` now uses
   `Skia.Path.RRect(rrect)` instead of `Skia.Path.Make()` +
   `.addRRect()`, per react-native-skia's path-migration guide.
2. **Bubble 2 anchored too far right, big gap.** Root cause: `HOST_BOX_W`
   is the FULL widened viewbox (widened ~50 mascot-units to the LEFT for
   the pencil's margin — see `MASCOT_VIEWBOX`'s own comment in `pose.ts`),
   not the character's actual right edge. Anchoring off it left ~35px of
   dead space beyond the body. Fixed: anchor now derived from
   `geometry.ts`'s `BASE_POINTS` — three consecutive points sit at x=186
   (mascot units), the character's real right edge, roughly flat from
   y≈51 to y≈127 (bubble 2's anchor Y falls inside that range) — converted
   to stage-px via the same `(u - MASCOT_VIEWBOX.x) * MASCOT_SCALE`
   formula `pose.ts` uses internally. Verified numerically: reduces the
   gap by ~35px.
3. **"Height should evolve to the bottom."** Bubble 2's tail used to sit
   at the vertical CENTER of its own height (`h/2`), so pop scaling around
   it grew the body symmetrically up and down. Moved the tail to ~25% down
   from the top (clamped to a minimum margin that keeps it clear of the
   rounded corner — verified across a range of plausible heights, from
   short single-line to the stress-test paragraph below) — the body now
   reads as growing downward from a roughly fixed, near-head-height top
   edge, matching the ask. Bubble 1 (tail-bottom, centered) is unchanged —
   no complaint there, and centered is the right call for a bubble sitting
   directly above the head.
4. **Bubble 1's exit "needs to be smoother."** Its scale-down used
   `easeInCubic` (ease-IN), copied from the limb-tuck reasoning (B.3/K:
   blast through the tiny-scale shimmer zone fast). That tradeoff was
   right for the LIMBS (real degenerate-transform risk) but wrong here — a
   small UI bubble doesn't carry the same risk severely enough to justify
   an ease-in's "hangs, then yanks" quality. Swapped to `easeInOutQuad` —
   smooth in, smooth out, no yank.
5. **Multi-line stress test**, per request: `BUBBLE2_TEXT` temporarily
   swapped to a longer sentence ("...à réussir tes exercices de
   mathématiques !", ~67 chars) — should wrap to roughly 3-4 lines at
   `BUBBLE2_MAX_WIDTH=190`, genuinely exercising the single-clip-rect
   reveal and the path/tail math at a much taller `h` than the original
   short copy did. Swap back (or keep, if it reads well) once verified.

**Observed but not (yet) acted on**: the dev console showed two isolated
`maxWork` spikes (~9.2-9.3ms, both once) amid an otherwise ~0.6-0.7ms
baseline — timing matches the two one-time `activateBubble` calls (bubble
1's initial load, bubble 2's swap at the jump). Reasoned assessment: this
device is pacing at ~60Hz (`maxGap`≈16.8ms), so 9ms is still well inside
that budget; it's ~1ms over the STRICTER 120Hz budget, but only on two
isolated frames, ever, in the entire session — not a repeating cost. A fix
would mean either accepting a cross-thread scratch-field-mutation pattern
this codebase has deliberately avoided elsewhere, or restructuring
`activateBubble` to route around it — real complexity for a bounded,
twice-ever cost. Flagging rather than acting; revisit only if a 120Hz
device profile shows it actually costing a dropped frame.

## N — Speech bubbles: IMPLEMENTED (2026-07-06)

New `Jed/src/mascot/bubbles.ts`: geometry/layout building, kept separate
from `geometry.ts` since it can't be a module-scope constant (bubble size
depends on measuring actual laid-out text, which needs the async-loaded
font first — built once, at runtime, when `useFonts` resolves).

**Design deviations from the original N sketch, both by explicit call
during implementation, both real efficiency wins:**

1. **ONE bubble subtree, not two.** The two occurrences never coexist in
   time (bubble 1 is fully invisible before the corner jump even starts;
   bubble 2 only exists after) — so there's one `bubblePop`/`bubbleReveal`
   pose-field pair (reused: `renderWave` writes it for bubble 1,
   `renderAnnounce` for bubble 2) and one set of driver bindings
   (`bubblePath`/`bubbleParagraph`/`bubbleTransform`/`bubbleOpacity`/
   `bubbleTextClipRect`/`bubbleTextWidth`). `driver.ts`'s `activateBubble`
   copies a precomputed `BubbleLayout` (path/paragraph/anchor/tail-tip)
   into the live bindings once for bubble 1 (as soon as the font resolves)
   and once more for bubble 2 (checked via `phase.name ===
   'jumpToCorner' || 'announce'`, correct under scrubbing/`startAt:
   'parked'` too, since it checks current phase, not a transition) — both
   swaps land while `bubblePop` is provably 0 (fully invisible), with
   ~2200ms of dead time to spare. Halves the permanent Skia node count for
   the bubble system, not just the SV count (the "walk the whole tree"
   full-canvas redraw has half as much to walk, forever, regardless of
   visibility — see the correction #2 discipline: SV count alone isn't a
   smoothness lever, but permanent node count is a real one).
2. **ONE clip rect per bubble, not one per line.** The playbook (§11)
   defaults to line-by-line reveal for text — right for longer/richer
   content, overkill for two short, known, ≤2-line French phrases. A
   single rect spanning the paragraph's whole bounding box, wiped left-to-
   right, reveals both lines in one coordinated sweep: one Paragraph draw
   per frame instead of two, one stable rect instead of two, same "prebuild
   once, animate a scalar" shape the playbook actually wants.

**Choreography** (`phases.ts`): `renderWave` pops bubble 1 ("Salut !")
concurrently with its reveal (pop `u∈[0,0.15]`, reveal `u∈[0.05,0.35]` —
overlapping by design, not sequenced, per Youssef: "right while it's
scaling up the text start animating its reveal"); new `renderIdlePostExit`
(replaces the shared `renderIdleBreathe` for the `idlePost` PHASES entry
only — `idlePre` is untouched) shrinks bubble 1 away early in that phase
while its text stays fully revealed (a shrink, not an "un-type"); new
`renderAnnounce` — the new FINAL phase, appended after `jumpToCorner` —
holds the exact settle pose (has to re-state it; pose resets every frame
regardless of which PHASES entry is active) while bubble 2 pops + reveals
and the mouth opens then closes (reusing `pose.openProgress`, the same
field the wave gesture already uses — closes well before the phase's own
end so a permanently-parked mascot doesn't read as frozen with its mouth
open). `wave` extended 900→1300ms for read time. E.1's parked-mode test
(`__tests__/phases.test.ts`) extended: `startAt:'parked'` now lands in
`announce` at u=1, asserting bubble 2 fully popped/revealed and mouth
closed — confirmed via the same standalone-compile-and-run workaround
Jest's still-broken preset requires (see E.1's original note).

**Verified via simulation**: full seam sweep across all 8 phase
boundaries (every pose field) — one (1) discontinuity found
(`bubbleReveal` snaps 1→0 at the idlePost→jumpToCorner boundary) —
traced and confirmed invisible: `bubblePop` is already 0 for ~740ms
straddling that exact point on both sides (idlePost's own pop reaches 0
well before its end; jumpToCorner never touches either bubble field), so
`bubbleOpacity` (hard-gated on `pop > 0`) is 0 the whole time — same class
of finding as the `pose.s` dead-zone noted earlier, not fixed for the same
reason (no visual effect to fix). Font asset paths, `useFonts`/
`SkTypefaceFontProvider`/`ParagraphBuilder`/`Skia.Path.MakeFromOp`/
`PathOp.Union`/`Skia.RRectXY` APIs all verified against the installed
`@shopify/react-native-skia@2.6.9` types before use, not assumed.

**Not yet done / needs real device time:**
- Anchor positions (`BUBBLE1_ANCHOR`/`BUBBLE2_ANCHOR`, bubble max-widths)
  are reasoned-but-unverified starting guesses — eye-test and retune.
- Bubble1's tail-bottom path geometry (the arc/tail-notch union) has never
  been rendered — verify the silhouette actually looks right, not just
  that the boolean op succeeds.
- `runOnJS` → `scheduleOnRN` migration (react-native-worklets, per the
  `multithreading` skill: `runOnJS`/`runOnUI`/`runOnRuntime` are all
  deprecated in favor of `scheduleOnRN`/`scheduleOnUI`/`scheduleOnRuntime`,
  args passed directly, no currying) — done throughout `driver.ts`.

---

## 0. Invariants — do not regress these

Carry every one of these from v1 into v2. They are why the frame budget is
currently ~1ms-class against 8.3ms:

1. **One writer.** The frame callback in `driver.ts` is the only thing that
   ever writes an animated shared value. No `withTiming`/`withSpring`/
   `withDecay` anywhere in the mascot — a second animation clock is a second
   writer and is forbidden. Spring-like feels are implemented as math inside
   the pose functions (damped sine on the pose fields).
2. **Pose is a pure function of elapsed time.** `phases.ts` render functions
   take `(pose, u, localT, stage)` and write fields; no hidden state except the
   blink schedule. This purity is what makes the scrubber, the parked-start
   mode, and deterministic testing possible. Never let a phase read a shared
   value or platform API.
3. **Zero per-frame allocation.** All bindings are stable buffers mutated via
   `.modify()`; `solveLeg` writes into reused scratch (`LegSolve`). Any new
   feature must follow this (rn-skia-performance: Hermes GC pauses surface
   exactly during slow/settle motion).
4. **Zero `useDerivedValue`, zero computation in `Rig.tsx`.** The rig only
   mounts nodes and binds props.
5. **`pose.ts` stays dependency-pure.** No imports from Skia/React/Reanimated.
   The hand-written easings (`easeOutCubic` etc.) stay — they are closed-form,
   worklet-safe, and identical math to Reanimated's `Easing`; swapping them
   for Reanimated's would break module purity for zero gain. (Confirmed
   decision — do not "modernize" this.)
6. **Parked early-out.** When the timeline is over and the blink value hasn't
   changed, the callback returns before any write → no notify → no redraw.

### Corrections to v1 comments (mental-model fixes, encode in code comments)

- **Group `opacity` in RN Skia is NOT a saveLayer.** It is inherited alpha
  multiplied into each child's paint (`layer` is the explicit saveLayer prop).
  The cost story in `driver.ts`'s `USE_LIMB_OPACITY` comment (layer
  setup/teardown) is wrong. The *real* artifact of group-opacity fades is the
  **overlap seam**: sky fill and ink stroke are separate draws, so at partial
  alpha the stroke/fill overlap double-composites and edges ghost through.
  Consequence: brief, fast fades on small groups are cheap and fine; slow
  fades on layered fills+strokes are what look wrong.
- **Shared-value count is not a smoothness lever.** 20 `.modify()` calls =
  20 UI-thread listener invocations marking nodes dirty; the canvas re-renders
  once per frame regardless. Reduce SV count only when a redesign deletes them
  for free (workstream C does). Never contort the design to shed SVs.
- **`Skia.Path.Interpolate` is not needed and adds nothing.** It lerps control
  points between two verb-identical paths — visually identical to lerping
  endpoint coordinates ourselves, but *less* expressive than `solveLeg`
  (independent knee/ankle curves + the crouch/trail branch can't be expressed
  as one interpolation `t`). The hook form (`usePathInterpolation`) is the
  self-dirtying redraw loop rn-skia-performance warns about. Decision: skip.

---

## Definition of "butter" (verify per phase, not globally)

A phase passes when, in a **release build** on a 120Hz device and on the
low-end Android reference device:

1. `maxWork` stays comfortably under budget and `maxGap` shows no spike
   attributable to the mascot during that phase (dev overlay numbers,
   `driver.ts` instrumentation).
2. **No visible raster shimmer**: no frame-to-frame AA sparkle on edges during
   slow motion, no stroke flicker during limb vanish, no ghosting during fades.
   Frame-time metrics CANNOT see this class of defect — verify visually and
   with the snapshot differ (workstream H). Do not trust `adb screenrecord`
   or QuickTime for this — both alias 120Hz content; use the snapshot differ
   or a second phone's slow-mo camera.
3. Motion **ends decisively**: the final rest frame is reached at a defined
   time, at a device-pixel-aligned position, with no asymptotic crawl.

---

## Workstreams (ordered; A–D are the butter, E–H are structure/product)

**Status: A, B, C, D implemented. E.1 implemented, E.2 deferred by explicit
decision. G implemented (before F, at Youssef's call — see F's note on why
that ordering matters). F and H not started.** See notes in each section
below for what shipped vs. what's still open.

**2026-07-06, fifth pass — assessment + two new workstreams (O, P — see the
v2.3 section at the bottom).** State of the scene after all fixes to date:
frame-time is proven fine (~1ms-class maxWork, no gap spikes attributable
to the mascot), every internal phase seam verified numerically continuous
(all pose fields, all 6 boundaries), landings/settles decisive and
grid-aligned. The two remaining rough areas by eye are the two flights
(coilAndLaunch's drop, jumpToCorner's arc) — diagnosed in P as AA-churn
from internal motion during fast translation, NOT frame drops — and a
first-install-only flicker during the ride-in — diagnosed in O as classic
cold-start (why every later launch is butter: the GPU driver's pipeline
cache persists to disk after first run, the OS page cache is warm, and
CPU clocks aren't ramping from idle).**

**2026-07-06, fourth pass: landing-tail Y overshoot removed entirely**
(Youssef, t=5721-5840ms during the corner jump: "mascot body settling in a
pos then adjust down a bit to final pos... mainly a small y down adjustment
after arms and legs are shrunk to scale 0" — reads exactly like the B.1
damped-sine overshoot-and-settle in `landingOvershootY`). This was a
deliberate design choice in B.1 (real terminal velocity into the corner,
meant to read as physical weight), but on-device it read as a shake/
glitch rather than weight — apparently the wrong call for a small,
corner-parked icon rather than a large "hero" landing. Replaced with the
exact same plain constant-velocity close-out X was already using
successfully (`LANDING_TAIL_SEAM_Y_EASE = easeOutQuart(LANDING_TAIL_START_JU)`,
mirroring `LANDING_TAIL_SEAM_X_EASE`) — kills the original shimmer/crawl
B.1 existed for (still C0-continuous at the seam, still decisive, never
asymptotes) without any oscillation. Deleted `landingOvershootY` and its
three tuning constants (dead code now). Verified via simulation: 0 y-
direction-flips anywhere across the tail+settle region (previously this
would have shown the oscillation's sign changes); settle pose still
exactly matches `cornerX`/`cornerY`.

Also reviewed (not changed): `pose.s` in `renderJumpToCorner` keeps
evolving via its bezier2 curve all the way to ju=1, but everything that
reads `pose.s` (leg geometry via `solveLeg`, `groundLock`) is already
fully overridden by other means (`legFold=1`'s hip-fold, `groundLockBlend`
already at 0) by ju=0.62 — same "dead consumer" pattern as the settle
wobble deleted in I, but here it's pure arithmetic (a few multiplications),
not a SharedValue write or a clamp-induced freeze, so there's no
perceptible cost or visual risk to leaving it — flagging for completeness,
not fixing, per the "don't change what isn't broken" discipline.

**2026-07-06, third pass: gaze release consolidated onto the tuck's `shrink`
value** (Youssef: keep looking up-left "for the end of settle at the moment
we trigger arms and legs scale down to 0"; also flagged the coil-tail/
early-flight window t=4652-5082ms as feeling performance-rough and asked
for "a single transform drive"). Previously gaze released early via its
OWN curve (`easeOutCubic(clamp01(ju/0.3))`), which — before K moved the
tuck window — used to roughly match the tuck's old timing, but after K
(tuck now at ju∈[0.32,0.62]) the two drifted apart: gaze was fully back to
neutral by ju=0.3, a full tuck-window's worth of time BEFORE the limbs
even started vanishing. That early gaze release exactly overlapped the
flagged t=4652-5082ms window (ju≈0.18-0.38) — one whole extra motion axis
animating there for no remaining reason. Fix: hoisted the tuck's `shrink`
computation to run unconditionally (clamp01 already makes it exactly 0
before TUCK_START, so this ALSO deleted the now-redundant
`if (ju < TUCK_START) {...} else {...}` branch — `lerp(a,b,0) === a`, zero
behavior change, confirmed by re-simulation) and reused that single value
to drive gaze release too, instead of the separate curve. Renamed the
old `gazeRelease` to `liftoffRelease`, since it still exists and still
drives `groundLockRelease` (a genuinely different physical event —
ground-lock release happens at liftoff, early in the flight; unrelated to
either gaze or the mid-air tuck — kept on its own timing on purpose).
Net: one fewer redundant per-frame curve, one fewer independently-moving
property during the flagged window, and the choreography now reads as the
eyes holding their look until the limbs actually start disappearing, then
letting go together. Verified via simulation: gaze holds exactly
`(-0.850, -1.100)` unchanged across the entire t=4700-5100ms range (only
starts releasing once ju passes TUCK_START, well after 5082ms) and remains
continuous across the COIL->JUMP seam (both sides reach the identical
value smoothly, no snap).

**2026-07-06, second pass: two more landing-phase bugs found via targeted
simulation (Jest still broken, same standalone-compile-and-run workaround).**

1. **Tilt lean removed entirely from `renderLand`** (Youssef: "can't it be
   recoiled vertically?"). The -3°-dip-and-recover I'd kept in the first
   bugfix (below) was itself leftover from the OLD rightward-leaning
   dismount — with J's vertical drop there's no incoming lean to recoil
   FROM, so inventing a small NEW lean out of nowhere during impact wasn't
   justified. `pose.tilt = 0` throughout `renderLand` now.
2. **Real dead-zone bug, found by simulating the actual rendered host-Y
   trajectory** (not just checking seam continuity): `pose.s` overshot to
   1.05 at impact peak, but BOTH `solveLeg` and `groundLock` clamp `s` via
   `clamp01` internally — so the 1.0->1.05->1.0 excursion had ZERO visual
   effect, and while `s` sat above 1.0 (~40ms, spanning the tail of the
   rise's easeOutCubic and the near-zero-velocity start of the recovery's
   easeInOutQuad), the legs AND the groundLock-driven host position were
   **completely frozen** — a dead stop sandwiched between the fast fall and
   the stand-up recovery. This is what read as "a tiny bit less smooth" in
   the t=2139-2433ms range Youssef flagged; it was not a raster/performance
   issue (per-frame SharedValue write count is identical across every
   phase — verified no "heavy UI work" exists specific to this window).
   Fixed by peaking at exactly 1.0 (matching the actual clamp threshold)
   instead of 1.05 — the visual squash still reaches full clamped intensity,
   just without wasting real time traveling through a range with no visual
   payoff. Verified: simulated the frame-by-frame host-Y delta across
   t=2100-2450ms before and after — before, 5 consecutive frames (~40ms) at
   delta=0.0000; after, 0 frozen frames, motion decelerates smoothly through
   a single natural zero-velocity turning point (the fall-to-recovery
   apex) instead of a plateau.

**Lesson for future phase edits (added to): whenever a pose field feeds a
function that clamps it (`clamp01` or similar), never author values outside
that function's domain "for extra punch" — every unit of authored travel
outside the clamp's range is dead time that can freeze the render if it's
slow enough. Grep every consumer of a field for internal clamping before
tuning its peak/trough values.**

**2026-07-06: post-implementation bugfix.** Eye-testing v2.2's J/I/K/M/H.1/P0
work found a real regression from J at the exact coilAndLaunch->land seam
(t≈2250ms/6450ms): `renderLand`'s tilt curve (`lerp(-6,-3,eu)`) still
assumed coilAndLaunch hands off at tilt=-6, which was true pre-J (the old
rightward lean ended there) but false post-J (tilt zeroed for the whole
phase) — so tilt was snapping 0 -> -6 in a single frame, reading as an
instant shake/flicker right as the body starts falling. Fixed by
retargeting the curve to `lerp(0,-3,eu)` (same dip-and-recover shape, just
starting from where coilAndLaunch actually ends now). Verified by scrubbing
120Hz-spaced samples across the exact seam: tilt now reads
`... 0.000 (u=1.000, coilAndLaunch) -> -0.581 (u=0.021, land) -> -1.083 ...`
— continuous, no snap. **Lesson for future phase edits: whenever a phase's
own end-state changes, grep every OTHER phase's start-of-branch literals
for values that assumed the old end-state — `resetPose` only defaults
fields a phase doesn't touch; it does NOT protect against a phase's
EXPLICIT start value silently disagreeing with the previous phase's
explicit end value.**

**2026-07-05 audit (see the v2.1 section at the bottom): eye-testing confirms
the jump END is now smooth; a small shake remains at the jump's BEGINNING
(diagnosed — workstream I). The audit also found two real defects in the
shipped work: G partially defeats itself after the first poll wake (P0.1)
and B.2's pixel-snap leaks on the Y axis (P0.2). Both have small, known
fixes. v2.1 also adds Youssef's two choreography simplifications (J, K).**

**Same day, second pass: v2.2 (bottom of file) is the FINAL scene scope —
blink policy (M), dismount + landing butter guarantees (folded into J / new
L), and the speech-bubble system with the animated text reveals and the
non-new-user flow (N). The unified execution order at the end of v2.2
supersedes all earlier "order of execution" lists.**

### A. Mount & warm-up protocol — kills the mount flicker

Root cause is stacking, not SV count: (1) the initial React commit of the
~60-node canvas tree pays a JS→UI crossing per animated binding, (2) Android
TextureView surface creation/first composite, (3) first-draw GPU pipeline
compilation (round-cap strokes, the eye-whites and jaw path clips) — all
landing in the same frames as splash-hide + navigation settle.

Implementation:
1. Mount the canvas **early, under the splash** (the splash already covers the
   screen — same trick as the sprite entrance). `playing` stays false; the
   pre-play state costs nothing per frame.
2. Make the warm frame actually rasterize: change the initial hidden state
   from *opacity 0, in place* to **opacity 1, offscreen** (`x = SCENE_START_X`
   is already fully offscreen). An opacity-0 tree may be culled and warm no
   pipelines; a visible-but-offscreen frame compiles every pipeline with real
   alpha. Ride-in already fades in from there, so choreography is unchanged.
3. Open the `playing` gate on the frame *after* splash-hide completes (one
   `requestAnimationFrame` deferral on the JS side of the `useWhen` bridge) so
   the timeline's first frame doesn't share a frame with navigation work.

Verify: bisect mount timing (mount 500ms early vs at splash-hide, nothing else
changed). The flicker must move under the splash.

### B. Choreography curve fixes — kills the settle shakiness

Two defects, both invisible to frame-time metrics:

1. **Asymptotic corner approach.** `easeOutQuart` on the jump's `yEase`
   (`phases.ts`, `renderJumpToCorner`) has zero terminal velocity: the last
   ~300ms move the whole mascot at «1px/frame across fractional pixel
   positions, and every frame re-antialiases every edge at a new subpixel
   phase → shimmer. Fix, in order of preference:
   - Retune the landing to carry **non-trivial terminal velocity into a tiny
     overshoot-and-settle** (damped sine on `pose.y`, amplitude ~2–3 stage px,
     1–1.5 periods, done in ≤250ms). Reads as physical weight AND ends crisply.
   - Plus a hard snap: when remaining distance < 0.5 stage px, write the exact
     final position. Never let a curve asymptote to rest.
2. **Rest position must be device-pixel aligned.** Compute `cornerX`/`cornerY`
   rounded to the physical pixel grid (`PixelRatio.get()`) once at config
   time, so the parked mascot sits crisp forever instead of resting on a
   fractional coordinate (FitBox scale ≈0.588 guarantees fractional geometry
   otherwise).
3. **Limb shrink must accelerate INTO zero, not decelerate.** The tuck uses
   `easeOutCubic` today, so limbs linger for ~20 frames in the tiny-scale zone
   where 5-unit/20-unit strokes render sub-pixel and their AA coverage flips
   per frame (the shimmer zone). Swap to an ease-in so that zone lasts 2–3
   frames. (Workstream C removes most of the need for this entirely.)

### C. Vanish by occlusion, not by scale-to-zero — IMPLEMENTED

Paint order in `Rig.tsx` is: pencil, left arm, **legs**, *body*, face, right
arm. Legs and the left arm are already painted **behind the opaque body
blob**. Therefore:

1. **Legs** (done): the tuck is now geometry, not a group scale.
   `driver.ts`, right after the `solveLeg` calls, blends each leg's
   knee/ankle toward the hip (`HIP_Y` / `LEFT_HIP_X` / `RIGHT_HIP_X`) as
   `pose.legFold` ramps — `foldY = legFold` (collapses first), `foldX =
   legFold^1.8` (lags), the same stagger the old group-scale version had
   ("knees draw up first"), just expressed as joint position. The hip sits
   deep inside the body's fill, so a folded leg disappears behind it with no
   degenerate transform and no shrinking stroke width. `legsTransform` /
   `legsOpacity` and the wrapping `<Group>` around `<Leg>` in `Rig.tsx` are
   deleted entirely — the two `<Leg>`s render as direct siblings now.
2. **Left arm** (done, revised after first eye-test): first pass dropped
   `scale` entirely (rotation-only) — on device the arm didn't visibly
   shrink and the jump's end read "lighter" than intended, so it now does
   **both**: rotates AND shrinks, same as before. `leftArmTransform` kept
   its `scale` slot (`PivotRotateScale`, unchanged shape); the frame
   callback writes the same `limbScaleFloored` number used by the right arm
   into the left arm's own transform buffer (two independent buffers, one
   shared number — not one shared `SharedValue`, so this isn't the
   arms/legs-sharing-one-value concern raised during review). During the
   tuck, `phases.ts`'s `renderJumpToCorner` rotates `pose.leftArm` from its
   rest angle (`POSE_DEFAULTS.leftArm`, -25°) to `LEFT_ARM_TUCK_ANGLE = 180`
   (absolute) — given `LEFT_ARM_PIVOT = (45,122)` and the hand's 42-unit
   reach from it, this sweeps the hand to land at roughly (87,122),
   comfortably inside the body's fill (see the derivation comment next to
   the constant in `phases.ts`) — while ALSO shrinking toward the floor, so
   the vanish doesn't depend entirely on that geometrically-reasoned (not
   live-verified) angle being exactly right. Rotation is now a bonus (less
   residual visible if the shrink alone wouldn't fully hide it in time),
   not the sole mechanism.
3. **Right arm** (deliberately left unchanged): still topmost (needed for the
   wave, can't occlude), still vanishes via `rightArmTransform`'s
   scale-to-floor + `rightArmOpacity` under the existing `USE_LIMB_OPACITY`
   flag (currently `false`, matching the config already validated flicker-
   free during workstreams A/B). The roadmap originally called for adding a
   *timed* opacity fade (hits 0 before scale < 0.4) here — **not implemented
   yet**, deliberately: B.3's ease-in shrink (already applied to
   `pose.limbScale`, which still drives only the right arm now) may already
   be enough to kill any residual shimmer on this one limb. Revisit only if
   eye-testing still shows shimmer on the right arm specifically.
4. **Deleted**: `legsOpacity`, `legsTransform`, the `PivotScaleXY` type, and
   the shared `armOpacity` (split into left-arm-has-none +
   `rightArmOpacity`). `USE_LIMB_OPACITY`/`LIMB_SCALE_FLOOR` remain, now
   scoped to the right arm only (comments updated in `driver.ts`). SV count:
   `legsOpacity` + `legsTransform` + the old shared `armOpacity` (3 SVs) →
   just `rightArmOpacity` (1 SV) — net -2.

### D. Reduced-height canvas (Android win) — IMPLEMENTED (simpler than sketched)

On TextureView, every redraw pays Skia raster of the **full surface** plus
HWUI sampling that full texture into the window — both proportional to pixel
count. The cinematic's motion band only spans from the screen top to the
landing baseline + mascot box, so a top-anchored, shorter canvas cuts a real
chunk of that per-frame cost — and keeps paying off forever, because every
**blink** while parked redraws the surface.

**Deviation from the original sketch, on purpose:** this originally called
for a `Framing` object replacing `Stage` everywhere (pose.ts/phases.ts
threading a new type through every function signature) so canvas size and
choreography framing could vary independently. Implemented instead: `stage`
in `Scene.tsx` stays exactly what it always was (the FULL screen area below
the inset) and is still what every pose.ts formula (`groundBaseY`, `cornerY`,
`rideStopX`, ...) anchors to, completely unchanged. A SEPARATE `canvasHeight`
— `Math.ceil(groundBaseY(stage) + HOST_BOX_H + CANVAS_BOTTOM_MARGIN)` — is
computed once in `Scene.tsx` (a plain JS-thread call to the same worklet-
tagged `groundBaseY`, same pattern pose.ts's own `ANKLE_Y_REST` module
constant uses) and used ONLY for the `<Canvas>` element's own rendered size.
Reasoning: the full `Framing`-object refactor is real future work if a
canvas size that varies independently of the choreography's coordinate space
is ever needed (e.g. per-mode sizing in workstream E), but it touches
pose.ts/phases.ts's function signatures throughout for no additional benefit
*today* — the simpler version gets 100% of the pixel-count win with zero
risk of subtly breaking the framing math a live-tested B already validated.

Implementation notes:
1. `CANVAS_BOTTOM_MARGIN = 60` (stage-px) in `Scene.tsx` is a **generous,
   unverified-on-device safety margin** — I derived the minimum canvas
   height from the standing-phase math (the mascot's lowest point is always
   `groundBaseY(stage) + HOST_BOX_H`, since the jump only ever moves
   *upward* from the standing baseline toward the corner) but couldn't
   confirm on a real device that nothing clips. **Eye-test across a couple
   of screen sizes before shrinking this margin further.**
2. The canvas is top-anchored via plain flow layout (a fixed-height,
   non-`flex` child at the top of a `flex:1` column container) — no
   absolute positioning needed. `pointerEvents="none"` added per the
   original point 4 below (verified as a real forwarded native prop, not
   just a type decoration).
3. **Never resize a live canvas.** Surface reallocation is a guaranteed
   hitch. `canvasHeight` only changes if `useWindowDimensions()`/insets
   change (rotation, window resize) — a pre-existing latent characteristic
   the old `flex:1` canvas had too, not a new risk introduced here, and out
   of scope for this pass (most apps in this shape lock orientation anyway).
4. The canvas overlays app content, so it must stay transparent —
   `opaque`/SurfaceView is **not** applicable here (that lever only exists
   when Skia owns the full backdrop). Pixel-count reduction is the Android
   lever for this scene. Keep `pointerEvents="none"` on the canvas host so
   touches pass through.

### E. Parked mode + corner canvas — and the "no intro" product mode

Two related deliverables:

1. **`startAt: 'intro' | 'parked'` on the driver — IMPLEMENTED.** Works
   exactly as sketched: on the first frame where `playing` flips true, if
   `startAt === 'parked'`, `driver.ts` sets `scratch.startedAt =
   frameInfo.timestamp - TOTAL_MS`, so `elapsed` clamps to `TOTAL_MS`
   immediately and the existing settled/phase-resolution logic writes the
   exact corner-settled pose before anything is ever visibly rendered — no
   special-cased rig, no flash. `Scene.tsx`'s `MascotDevScreen` now takes an
   optional `startAt` prop (default `'intro'`) threaded straight through;
   there's no real "returning user" plumbing yet, so this is a manual
   eye-test toggle until that exists. Added
   `src/mascot/__tests__/phases.test.ts` asserting the timeline at
   `TOTAL_MS` produces the exact settle pose (`cornerX`/`cornerY`/
   `legFold===1`/`limbScale===0`) — **could not actually run it**: the repo's
   `@react-native/jest-preset` isn't installed (`package.json` only lists
   `jest` itself), a pre-existing gap unrelated to this work that also blocks
   the older `__tests__/App.test.tsx`. Verified the same assertions
   empirically instead by compiling `pose.ts`/`phases.ts` standalone with
   `tsc` and running the output with plain `node` (bypassing Jest entirely)
   — confirmed `phase.name === 'jumpToCorner'`, `u === 1`, and `pose.x/y`
   match `cornerX`/`cornerY` exactly. **Fix the jest-preset gap before
   trusting `npm test` results generally** — this was worked around, not
   fixed.
2. **Corner canvas mode — DEFERRED**, by explicit decision after discussing
   the tradeoff: it needs either a second driver+rig instance with
   corner-local coordinates, or a purpose-built simplified corner-only
   component, plus a mount/unmount swap protocol timed to a static moment —
   real complexity and a new seam to get right, for a win that workstream G
   (deep park) already captures most of: a canvas that isn't being redrawn
   costs ~nothing regardless of its pixel dimensions. Revisit only if
   profiling ever shows the motion-band canvas (from D) costs meaningfully
   more per blink than a tiny corner-only one would.

### F. Idle engine — the mascot never freezes — NOT STARTED (deferred to onboarding implementation, scope expanded in v2.2)

The settle wobble freezing at `u = 1` is a known v1 gap. Structure idle as a
**mode inside the same frame callback** (never a second writer): when
`elapsed >= TOTAL_MS`, switch from the phase table to an idle evaluator —
all still pure functions of `t` and the blink schedule. Scope per Youssef
(2026-07-05): random blinks (existing machinery), **eye pupil wander**, and
a **slow body float loop** — running while the mascot sits parked top-left
during onboarding. Explicitly deferred until the onboarding flow itself is
being built; not part of the v2.2 scene-completion pass. Idle motion is
sparse; frames where nothing changed must still hit the early-out (extend
the parked check to "idle produced identical outputs" — and note the float
loop, unlike blinks, animates continuously, so "deep park between motions"
becomes "deep park between float cycles" or G's win shrinks; design the
float as gentle bursts with genuine rest gaps rather than an endless sine
if the deep-park benefit is to survive F. Also: the corner bubble (v2.2 N)
sits anchored to the host — decide whether it floats WITH the body (bubble
inside host, free, slightly bobbing text) or stays static (bubble outside
host in stage space, calmer); pick at F time by eye.) **Note for whoever picks this up next:**
G (below) was implemented before this, out of the original A→H order, at
Youssef's explicit call — G's deactivation logic keys off the *existing*
`settled && s.parked && blink === s.lastBlink` condition, so adding idle
motion here means that condition needs to also cover "idle produced
identical outputs" (as already noted above) or G will never find a stable
idle frame to deactivate on and will stay active forever once idle motion
lands.

### G. Deep park — battery + app-wide hygiene — IMPLEMENTED (before F; audit found a re-park bug, see v2.1 P0.1)

An always-active `useFrameCallback` keeps Reanimated's frame loop alive
app-wide, which (rn-skia-performance) revives any self-dirtying Skia loop
anywhere in the app. Implemented in `driver.ts`: once the existing parked
early-out condition (`settled && s.parked && blink === s.lastBlink`) is hit,
the worklet requests deactivation via `runOnJS` (guarded by a new
`deactivationRequested` scratch flag so it fires once per idle transition,
not once per frame while the async JS↔UI deactivation is still landing) —
`FrameCallback.setActive` bridges JS→UI internally via `scheduleOnUI`, so it
can only be called from the JS thread, never from inside the worklet
itself. **Simpler than originally sketched:** instead of bridging the
worklet's random blink schedule (`nextBlinkAt`) to JS so a precisely-timed
`setTimeout` could reactivate right when the next blink is due, a plain
`useEffect`-owned `setInterval` unconditionally calls
`frameCallback.setActive(true)` every 250ms forever — a no-op if already
active (the registry guards on `!activeFrameCallbacks.has(id)`), and if
idle, the callback runs one frame, finds nothing due, and immediately
requests deactivation again. Trades a bounded, imperceptible jitter on
blink START timing (up to 250ms late, against blinks' own 1.5–5s random
gaps) for not needing to bridge any state to the JS thread at all — chosen
deliberately over the more precise design as the lower-risk option, since
none of this could be verified on a real device while writing it.
**Eye-test/profile before trusting the win claim:** confirm blinks still
play correctly after long parked stretches (the poll-driven reactivation
actually has to work in practice, not just in theory), and ideally confirm
via Android profiler that idle CPU actually drops — the `__DEV__` overlay
only measures `maxWork`/`maxGap` **during motion**, so it won't show this.

### H. Dev tooling — make tuning cheap and verification objective

1. **Scrubber** (`Scrubber.tsx`, currently empty): a dev slider writing
   `elapsed` directly into the driver (bypass the clock). Every curve decision
   in B/C becomes a live tweak instead of a rebuild loop. The architecture
   already earned this; cash it in.
2. **Snapshot differ**: dev command that steps the timeline at fixed dt,
   captures `makeImageSnapshot()` per frame around a target window (e.g. the
   last 500ms of the jump), and diffs consecutive frames. Shimmer = pixels
   changing when motion delta is ~0. This is the objective pass/fail for the
   "no raster shimmer" criterion — screen recordings alias and eyes disagree.

---

## Explicit non-goals

- `Skia.Path.Interpolate` / `usePathInterpolation` — see corrections.
- `withDecay` / `withSpring` / `withTiming` inside the mascot — single-writer
  invariant. Springy feel = math in pose functions.
- Consolidating leg SVs into mutated `SkPath`s — only if C somehow leaves the
  legs complex, which it shouldn't. Not a smoothness lever.
- Reanimated `Easing`/`clamp` swap — breaks `pose.ts` purity for zero gain.
- `opaque`/SurfaceView — inapplicable while the canvas overlays app content.

## Suggested order of execution

A → B → C (these three deliver the visible butter) → D (Android cost) →
E (product modes) → F → G → H.1 early (it accelerates B/C tuning), H.2
alongside B.

## Acceptance checklist (run per phase, release build, both platforms)

- [ ] rideIn: no first-frame hitch; fade-in clean (A)
- [ ] coilAndLaunch: pencil stays pinned; no hitch at gather→push seam
- [ ] land: impact reads weighty; no shimmer during squash settle
- [ ] wave: jaw/smile transitions clean; no seam artifacts on arm fade paths
- [ ] jumpToCorner: limbs vanish with zero flicker (C); landing decisive with
      overshoot-settle; rest frame pixel-aligned (B)
- [ ] parked: zero redraws between blinks (G); blink redraw confined to small
      canvas (D/E)
- [ ] no-intro mode: first visible frame is the exact settle pose, no flash (E)
- [ ] `maxWork` < 4ms worst-case on low-end Android reference during the
      busiest phase; `maxGap` shows no mascot-attributable spikes

---

# v2.1 — Audit findings + next pass (2026-07-05)

Context: eye-testing after A–E.1/G confirms the final jump's END is now
smooth; a small shake remains at its BEGINNING. A line-by-line re-audit of
the shipped work against this roadmap found the implementation accurate on
A, C, D, E.1 — and found two real defects (P0 below). Youssef also proposed
two choreography changes (J, K below), both assessed and adopted.

## P0 — Defects found by the audit (fix first, both small)

### P0.1 — G's deactivationRequested flag defeats deep park after the first poll wake — FIXED

Confirmed by tracing `driver.ts`'s early-out against the 250ms poll:
park → flag set true → deactivation lands → poll calls `setActive(true)` →
callback runs, hits the early-out, but the flag is STILL true from last
time (it's only reset on a frame that does real work), so it never
re-requests deactivation → **the callback stays active, burning a no-op
frame every vsync until the next blink** (up to 5s away) resets the flag
via the real-work path. Net: the mascot is deep-parked only for the ≤250ms
window after each blink — G currently delivers ~10% of its intent. Blinks
still play correctly; this is an invisible inefficiency, not a visual bug.

Fix: replace the boolean with a timestamp debounce. `Scratch.
deactivationRequested: boolean` → `lastDeactivateRequestAt: number` (-1
initial); in the early-out: `if (frameInfo.timestamp -
s.lastDeactivateRequestAt > 150) { s.lastDeactivateRequestAt =
frameInfo.timestamp; runOnJS(requestDeactivate)(); }`. Self-healing: still
fires once per park transition (the 150ms window covers the few frames the
async setActive(false) needs to land), and on every poll wake the last
request is ≥250ms old, so it immediately re-requests — each wake costs 1-3
frames instead of a permanent wake-up. Delete the flag reset in the
real-work path (no longer needed, though harmless to keep zeroing it).

### P0.2 — B.2's device-pixel snap leaks on the Y axis — FIXED

`cornerX` is truly grid-aligned: the host writes `pose.x` directly, and
`cornerX` returns a snapped value. But the host's Y write is `groundBaseY(
stage) + pose.y` — and `cornerY` snaps `(target - groundBaseY)`, so the
final absolute Y is `groundBaseY + snap(target - groundBaseY)`, which is
grid-aligned **only if `groundBaseY` itself is** — and it isn't:
`HOST_BOX_H = 235 × (150/255) = 138.235…` makes `groundBaseY` fractional on
every screen. The parked mascot's Y therefore still rests off-grid by a
sub-device-pixel constant, i.e. B.2's crispness goal silently fails
vertically (X is fine).

Fix: snap `groundBaseY` itself to the device grid (it already receives
`stage`, which carries `pixelRatio` since B.2). One-line change inside
`groundBaseY`; `cornerY`'s own snap then composes correctly (snapped +
snapped = snapped, since both are multiples of `1/pixelRatio`). Every other
Y consumer (ride height, landing baseline) shifts by <1 device px —
invisible, and actually *more* correct for the landing/idle phases too.

## I. Launch-seam continuity — the remaining "shake at the beginning" — IMPLEMENTED

Diagnosis (same class as B.1, opposite end of the flight): at the coil→
flight boundary (`ju = 0`) in `renderJumpToCorner`, three things start with
a **step in velocity** on the same frame:

1. `easeOutQuart`/`easeOutCubic` have their MAXIMUM velocity at t=0. The
   body goes from stationary (end of coil) to ~12 px/frame vertical in a
   single frame — an instantaneous velocity discontinuity, which the eye
   reads as a jolt.
2. `tilt = sin(xEase·π)·-12` — zero for the whole coil, then rotating at
   its near-maximum angular rate on the first flight frame.
3. `groundLockBlend` starts releasing at the same instant (a ~13px standing
   offset at `CROUCH_S` decaying over the first 30% of flight), stacking a
   third simultaneous motion onset.

Fix: make the seam C1-continuous — a short velocity ramp over the first
~10-15% of flight. Sketch: `ramp = easeInOutQuad(clamp01(ju / 0.12))`,
then `yEase = easeOutQuart(ju) · ramp`, `xEase = easeOutCubic(ju) · ramp`
(for ju ≥ 0.12 the multiplier is 1 — everything downstream, including
B.1's landing tail, is untouched). Drive tilt onset and the groundLock
release from the same ramp so all three motions share one acceleration
envelope: the push-off reads as the legs actually throwing the body, not
as the body being teleport-accelerated. Exact ramp length/shape is a
scrubber-tuning decision (H.1 — see revised order below).

Also fold in: **delete the settle `s` wobble** (`pose.s = sin(su·2π)·0.02`
in the SETTLE branch). Since C, `s` at settle drives nothing visible (legs
are fully folded to the hip at `legFold=1`, body squash is dormant) — but
it still forces ~480ms of pixel-identical full redraws before `u` pins,
because `.modify()` notifies regardless. Dead choreography; delete. F's
idle engine is the real replacement for "alive at rest".

## J. Vertical dismount + pencil simple-fade (Youssef's proposal — adopted) — IMPLEMENTED

Redesign of `renderCoilAndLaunch`: ride in all the way to screen center
(`rideStopX == landX == centerX`; the -90px offset and the horizontal
launch it existed for are deleted), gather as today, then the push becomes
a **purely vertical drop** (x constant; no rightward lean), and the pencil
**fades without being pinned** — no counter-translate at all.

Honest framing (roadmap correction #2 still applies): the deleted shared
value is not what makes this better. What makes it better:

- Deletes the entire pencil counter-translate mechanism: `pose.pencilFloat`
  / `pose.pencilFloatX` (Pose fields + defaults + resetPose lines), the
  unit-conversion math and its load-bearing comment, and per-frame
  `pencilTransform` writes — `pencilTransform` becomes a static prop in
  `Rig.tsx` (bind the constant, delete the SV).
- Deletes `rideStopX` as a distinct framing function.
- One fewer simultaneous motion axis during the dismount = calmer screen
  and one fewer seam that can ever read as a hitch.

Choreography decision to eye-test (both trivial; scrubber makes this a
live tweak): **(a)** pencil fades DURING the first ~40% of the drop while
falling with the host (reads as "drops away with him and evaporates"), or
**(b)** pencil fully fades at the end of the gather, one beat BEFORE the
drop (cartoon-gravity gag: support vanishes, blink, THEN fall). Ship
whichever reads better; (a) is the default guess.

Sequencing note: do J AFTER I is tuned, or fold I's ramp into J's rewrite
of the push — the vertical drop still needs the same C1 seam treatment
(an easeInCubic drop already starts at zero velocity, which may make I's
ramp unnecessary for THIS phase — the coil→flight seam in jumpToCorner
still needs I regardless).

**Implementation notes:** shipped as (a) — pencil fades linearly
(`1 - clamp01(lu/0.4)`, no easing at all, matching "simply fade out without
any further effect") over the first 40% of the push. Tilt: deleted entirely
(`pose.tilt = 0` for the whole phase) rather than kept as a wobble — the
simpler of the two options, per J's own "one more moving part gone"
framing; revisit on the scrubber if the drop reads too stiff.
`rideStopX`/`pencilFloat`/`pencilFloatX` deleted exactly as scoped.
Verified empirically (Jest still broken — see E.1's note; used the same
standalone-compile-and-run workaround): `coilAndLaunch`'s `x` is bit-for-bit
constant at `landX(stage)` and `tilt` is exactly `0` across the whole phase
(u = 0, 0.1, 0.44, 0.45, 0.46, 0.7, 1.0 all checked), and `pencilOpacity`
reaches exactly `0` by u≈0.67 (within the push) and stays there.

## K. Earlier limb tuck (Youssef's proposal — adopted, strictly better) — IMPLEMENTED

Current: tuck window is `ju ∈ [0.5, 1.0]` of the flight, and B.3's ease-in
concentrates the visible shrink at the very end — which is why it reads as
"triggered at the end of the jump settle". Move the window to
`ju ∈ [~0.32, ~0.62]`: limbs fully gone while the mascot is still moving
FAST (fast motion masks raster artifacts completely), well before the
landing tail begins (`LANDING_TAIL_START_JU ≈ 0.82`), so the slow, shimmer-
prone end of the flight animates a simple limbless body only. Two constants
+ the shrink expression (`shrink = easeInCubic(clamp01((ju - TUCK_START) /
TUCK_WINDOW))`). Zero performance risk (same writes, and post-tuck frames
rasterize fewer stroke pixels); also further de-risks C.2's geometrically-
derived left-arm angle, since the whole sweep now happens under fast
motion. Keep `legFold` on the same window.

## Revised order of execution (v2.1)

**P0.1 + P0.2** (defect fixes, minutes each) → **H.1 scrubber** (NOW, not
later — I, J, and K are all curve-tuning work, and this is the third pass
of tuning curves blind; the scrubber pays for itself immediately) → **K**
(two constants) → **I** (seam ramp + settle-wobble deletion) → **J**
(dismount redesign) → **F** (idle engine, unblocks the full G win) → H.2.

## v2.1 acceptance additions

- [ ] jumpToCorner launch: no velocity step at coil→flight; tilt + lock
      release share the push's acceleration envelope (I)
- [ ] limbs fully vanished before the landing tail starts (K)
- [ ] dismount: vertical drop; pencil fade reads intentional, no pinning
      artifacts (J)
- [ ] parked (re-verify after P0.1): frame callback provably inactive
      between blinks — e.g. a temporary dev counter incremented per
      callback run stays flat between blinks
- [ ] parked mascot crisp on BOTH axes at rest (re-verify after P0.2 on
      device; X was already correct)

---

# v2.2 — FINAL scene scope: blink policy, dismount/landing butter, speech bubbles

This is the completion pass for the animated scene. After v2.2 the scene is
feature-complete except F (idle engine), which is explicitly deferred to the
onboarding implementation. The execution order at the bottom supersedes
every earlier order list.

## M. No blinks during motion — IMPLEMENTED

Gate the blink on `settled`: in `driver.ts`, `const blink = settled ?
computeBlink(s.blink, frameInfo.timestamp) : 1;`. Eyes stay open for the
entire cinematic; blinking begins only once parked. `computeBlink` already
schedules lazily on its first call, so the first blink naturally lands
1.5–5s AFTER settle with zero extra code — no blink can collide with the
landing/announce moment.

Honest framing (correction #2 discipline): the UI-work saving is real but
negligible — a blink writes 1 extra scalar during frames that are fully
redrawing anyway; ~2 blinks happen during the ~6.5s cinematic today. The
actual wins, in order: (1) art direction — characters blink at rest, not
mid-acrobatics; an eyelid event mid-jump competes with the choreography for
attention; (2) architectural guarantee — after M, blinks are *provably* the
only reason a parked mascot ever wakes, which makes G's behavior exactly
specifiable ("callback active only during blink windows and float bursts")
and trivially verifiable with a dev counter; (3) during-motion frames drop
the computeBlink branch — a rounding error, listed for completeness.

Interaction with E.1 parked mode: first frame is already `settled=true`, so
blinks run from the start — correct (a parked mascot that never blinked
would read as dead).

## J-addendum. Dismount ("jump off the pencil") butter — mostly free via J — CONFIRMED

Verified against current `renderCoilAndLaunch` curves: the gather→push seam
is ALREADY C1 on y — the gather's `easeOutCubic` ends at ~zero velocity and
the push's `easeInCubic(lu)` on y *starts* at zero velocity. The velocity
step at that seam lives in **x only**: `lerp(RIDE_X, landX, easeOutCubic(
lu))` starts at max horizontal velocity, same disease as workstream I.
**J's vertical dismount deletes x motion entirely, so the seam becomes C1
by construction** — the dismount gets its butter as a free consequence of
the redesign, not as separate tuning work. What remains deliberately
un-smoothed: the arm swing (`bezier2(0, 85, 15)`) has a sharp onset — keep
it; that's the wind-up throw, the one thing that SHOULD read explosive.
Tilt: with a vertical drop the `lerp(0,-6)` lean loses its reason to exist
(it sold the rightward arc); delete it (one more moving part gone) or keep
±1-2° as a subtle free-fall wobble — decide on the scrubber.

Acceptance: scrub the gather→push seam frame-by-frame; no property may
step in velocity except the arm swing.

## L. Landing ("fall on the ground") butter — verify, don't redesign

Position continuity at the flight→land seam is already exact (s: 0.7→0.7,
swing: 15→15, tilt: -6→-6, y: 0→0 — the web port was careful). The abrupt
y-stop at impact is INTENTIONAL — that's what weight looks like; the squash
(`s: 0.7→1.05`) and the groundLock knee-absorb (~17-24px body dip over the
first 120ms) exist to absorb it visually. So L is a verification pass, not
a redesign:

1. Scrub the impact frame-by-frame: squash + lock-dip must read as ONE
   absorb motion. If the lock-dip's fast `easeOutCubic` onset reads as a
   second, separate drop after impact, retune its ramp to start exactly at
   the impact frame with the squash (shared envelope, same trick as I).
2. Recovery (`s: 1.05→0` over 280ms, easeInOutQuad) ends at zero velocity
   INTO idle breathing which starts at zero velocity — seam already C1;
   confirm on scrubber, touch nothing if it reads clean.
3. Re-check "no shimmer during squash settle" (existing checklist line)
   after M — with blinks gated, any residual eyelid write during landing
   is gone by construction.

## N. Speech bubbles — the scene's final feature

Two bubbles, French copy, both with animated text reveals:

- **Bubble 1 — "Salut !"** — appears ABOVE the mascot during the wave,
  disappears before the corner jump.
- **Bubble 2 — "Je suis là pour t'aider !"** — appears to the RIGHT of the
  parked mascot after settle, stays forever.

### The design spine: bubbles are TIMELINE, not side effects

Bubble 2 is implemented as a new final phase in the PHASES table —
`announce` (~650ms), appended after `jumpToCorner`: pop 0→180ms, text
reveal 180→450ms, hold to end. `TOTAL_MS` grows accordingly, and the
timeline clamps there forever. **This makes the non-new-user requirement
free:** `startAt: 'parked'` evaluates the timeline at `TOTAL_MS`, which now
lands in `announce` at `u=1` — mascot parked top-left, bubble fully
revealed beside it, zero animation, zero special-case code. The E.1 unit
test extends to assert bubble-2 pose fields are at their revealed values at
`TOTAL_MS`. Bubble 1 lives inside the existing `wave` phase (see timing).

### Rendering (all playbook-compliant, all pre-built)

- **Geometry**: each bubble = ONE path built at module scope in
  `geometry.ts` (rounded-rect body + tail merged into a single closed
  path — tail-down for bubble 1, tail-left for bubble 2), drawn twice:
  fill (white or sky-tinted) + ink stroke, matching the mascot's art
  style. NO shadow, NO blur — flat, per playbook §12.
- **Text**: Skia `Paragraph`, built ONCE per bubble at mount (static
  French strings, static layout width) — never touched per frame
  (playbook §11). Reveal = an animated **clip rect** around the paragraph:
  one `RectDef` SV per bubble whose width goes `0 → textWidth`. A wipe at
  120fps costs one rect mutate per frame.
- **Node structure**: BOTH bubbles mounted permanently in `Rig.tsx`
  (playbook §9 — no conditional mounts during motion), hidden via
  `opacity 0` — NOT scale 0 (the C lesson: no degenerate transforms,
  ever). Each bubble: `<Group transform={popTransform} opacity={opacity}>
  path fill, path stroke, <Group clip={textClipRect}><Paragraph/></Group>
  </Group>`.
- **Placement**: both bubbles are children of the HOST group, siblings of
  the FitBox (stage-px coordinates relative to host origin — bubble 1
  above the box, bubble 2 right of the box). The mascot is stationary
  during both reveals, and the host sits at the corner when bubble 2
  plays, so host-anchoring is correct and free. (Revisit vs. stage-
  anchoring only at F time — see F's note about the float loop.)
- **Pop animation**: pose math ONLY (single-writer invariant): new pose
  fields `bubble1Pop`/`bubble1Reveal`/`bubble2Pop`/`bubble2Reveal` (0..1,
  defaults 0). The driver maps pop → a pivot-scale transform anchored at
  the TAIL TIP (so it grows out of the mascot) with a small damped
  overshoot (a scale bounce reads fine for a UI pop, unlike B.1's now-
  deleted position bounce for a physical landing — a damped-cosine shape
  like `landingOvershootY` used, ~1.08 peak, one period, is still the
  right math here if a bounce is wanted; re-derive rather than resurrect
  the deleted function), and
  maps `opacity = pop > 0 ? 1 : 0` (a step, not a fade — the pop IS the
  entrance; no slow layered-fill fade per the overlap-seam correction).
  Scale passes through small values only while opacity-gated or moving
  fast, and never reaches 0 while visible (floor it like the arms if the
  hide direction ever animates).
- **SV cost**: 3 SVs per bubble (popTransform, textClipRect, opacity) =
  6 total, all written by the same frame callback. Warm-frame protocol
  (A) extends naturally: initial SV state = both bubbles fully popped +
  revealed at the offscreen warm position, so rrect/stroke/glyph pipelines
  compile before anything is visible; the first driver frame writes the
  real (hidden) state.

### Timing changes to the PHASES table

- `wave`: extend 900ms → ~1300ms (tunable on the scrubber): bubble-1 pop
  starts as the arm rises (u≈0.05), text revealed by u≈0.35, holds while
  he waves — copy needs actual read time.
- `idlePost` (400ms): bubble-1 exits here — quick 120ms scale-out+opacity
  step at the start, fully gone before `jumpToCorner` begins (nothing may
  animate a bubble during the jump).
- `announce` (~650ms, NEW, final): bubble-2 pop + reveal as above.
- Durations are the scrubber's first real workout — every number above is
  a starting guess to be tuned live, not a spec.

### Font note (the one new platform dependency)

Paragraph needs a typeface. Whatever font the app ships for UI text, the
bubble must use a typeface available to Skia's font manager at mount time
(bundled asset via `useFonts`/`matchFont` — resolve ONCE at mount, never
per frame). This is the only piece of N that touches anything outside the
mascot module; do it first inside N so the rest is pure geometry/timeline
work.

## Non-new-user flow (restating, now fully specified)

Splash → `startAt: 'parked'` → first driver frame writes the timeline at
`TOTAL_MS`: mascot settled top-left, bubble 2 fully revealed at its side,
no animation anywhere. Blinks begin on the normal 1.5–5s schedule (M).
Deep park (G, post-P0.1) keeps the callback asleep between blinks. The
only missing piece is real user-state plumbing to choose `startAt` —
outside this roadmap's scope (product/auth work).

## UNIFIED EXECUTION ORDER (supersedes all earlier lists)

1. **P0.1 + P0.2** — defect fixes (minutes each) — DONE. P0.1: replaced the
   boolean `deactivationRequested` with a timestamp debounce
   (`lastDeactivateRequestAt`, 150ms window) in `driver.ts`. P0.2: snapped
   `groundBaseY` itself in `pose.ts` so it composes with `cornerY`'s own
   snap (snapped + snapped = snapped).
2. **H.1 Scrubber** — before ANY further curve work; I/J/K/L/N timing are
   all scrubber jobs — DONE. `useMascotDriver` takes an optional `scrub:
   MascotScrub` (`{ active, elapsedMs }` SharedValues); when active, the
   frame callback renders `elapsedMs` directly instead of deriving elapsed
   from the clock, freezes blink at "open" (a mid-blink frozen drag would
   read as a bug), and on the release edge resumes the live clock from
   the scrub position (`driver.ts`'s `wasScrubbing` edge-detect). New
   `Scrubber.tsx`: a `Gesture.Pan()` drag bar + ms readout + resume link,
   rendered below the canvas in `Scene.tsx` (free space since D). **Found
   and fixed an unrelated blocking gap while wiring this up**: the app had
   no `GestureHandlerRootView` anywhere, which RNGH v3 requires at the root
   for gesture handlers to receive touches correctly (esp. on Android) —
   added to `App.tsx`, wrapping everything. This was already latent (any
   future RNGH gesture work — math canvas drag/drop — would have hit the
   same wall); not scope creep, a necessary unblock.
3. **M** — blink gate (trivial, unlocks exact G verification) — DONE.
   `driver.ts`: `blink = !scrubActive && settled ? computeBlink(...) : 1`.
4. **K** — earlier limb tuck (two constants) — DONE. `TUCK_START=0.32`,
   `TUCK_END=0.62` in `phases.ts`; verified empirically that legFold/
   limbScale/leftArm are fully tucked exactly by ju=0.62 and coast through
   the landing tail (ju=0.7, 0.82 checked).
5. **I** — launch-seam ramp + settle-wobble deletion — DONE. `phases.ts`:
   `LAUNCH_RAMP_JU=0.12`, `ramp = easeInOutQuad(clamp01(ju/LAUNCH_RAMP_JU))`
   multiplies xEase/yEase directly (tilt reads the ramped xEase for free)
   and a separate `groundLockRelease = gazeRelease * ramp` keeps gaze on
   its original unramped window (gaze wasn't part of the diagnosed shake).
   Settle's dead `s` wobble deleted; verified `pose.s`'s only consumer
   during settle (`groundLock(pose.s) * groundLockBlend`, and `solveLeg`
   whose output C's leg-fold-to-hip logic fully overrides at legFold=1)
   confirms it drove nothing visible before deleting it.
6. **J** (incl. J-addendum) — vertical dismount, pencil simple-fade,
   tilt decision — DONE. See J's "Implementation notes" above for the two
   choices made (linear pencil fade, tilt deleted to 0) and the empirical
   verification.
7. **L** — landing verification pass (scrubber, likely zero code)
8. **N** — bubbles: font plumbing → geometry/paragraph prebuild → pose
   fields + driver mapping → `announce` phase + wave/idlePost retiming →
   parked-mode test extension
9. **H.2** — snapshot differ (run it over the full final timeline as the
   scene's exit criterion)
10. **F** — idle engine (blinks + pupil wander + float bursts) — LATER,
    with onboarding; re-verify G's deep park survives it

## v2.2 acceptance additions

- [ ] zero blinks between `playing=true` and settle; first blink 1.5–5s
      after settle (M)
- [ ] gather→push seam: no velocity step on any property except the arm
      swing (J-addendum)
- [ ] impact: squash + knee-absorb read as one motion; recovery→idle seam
      clean (L)
- [ ] bubble 1: pops with the wave, text wipe smooth at 120fps, fully gone
      before the corner jump starts (N)
- [ ] bubble 2: pops after settle, text wipe smooth, holds forever (N)
- [ ] parked start: bubble 2 present and fully revealed on the FIRST
      visible frame, no pop, no wipe (N + E.1)
- [ ] no paragraph build, font resolve, or path build on any frame after
      mount (N — verify by code inspection)
- [ ] snapshot differ clean over the entire final timeline (H.2)

---

# v2.3 — Flight leanness + cold start (2026-07-06 consulting pass)

## Assessment of where the scene stands

What's PROVEN (numerically or by eye-test): frame budget has huge headroom
(~1ms worst-case work vs 8.3ms; the shakiness was never dropped frames);
all 6 internal phase seams continuous on every pose field; landing tail and
settle decisive, no bounce, pixel-aligned on both axes; limb vanish fully
masked under fast motion; gaze consolidated onto the tuck. What REMAINS
rough by eye: the two flights (coilAndLaunch's vertical drop, jumpToCorner's
arc) — cause diagnosed below, fix is P — and a first-install-only ride-in
flicker — cause diagnosed below, fix is O. Not yet built: bubbles (N),
scrubber-independent H.2, idle (F).

## P. Rigid mid-flight — the last smoothness lever for the two jumps

### Diagnosis: it's AA churn, not UI work

The per-frame UI work during the flights is NOT the problem — measured
~1ms-class against 8.3ms, and the SV-write count is identical in every
phase (correction #2 again: fewer writes ≠ smoother). What the eye is
picking up in the flights is **anti-aliasing churn from internal motion
stacked on fast translation**:

- **Rotation is the worst offender.** `tilt = sin(xEase·π)·-12` rotates the
  ENTIRE rig. Rotation re-rasterizes every stroke edge at a new angle
  every frame — maximum AA churn per pixel moved (translation shifts AA
  coverage coherently; rotation scrambles it). Worse, the sine peaks at
  xEase=0.5 (ju≈0.2, early) and then **unwinds slowly for the entire rest
  of the flight** — slow rotation through the landing tail is precisely
  the slow-shimmer regime B.1 eliminated for translation, still present
  for rotation.
- **Joint motion during the fastest translation.** In jumpToCorner's early
  flight (before the tuck at ju=0.32), `s` extends the legs from crouch
  toward rest — 4 leg joints + 2 feet moving while the body translates at
  peak speed. In coilAndLaunch's drop: BOTH arms swing through a large
  bezier arc AND the legs re-solve continuously through the whole push —
  ~8 independently-moving edge clusters during the fastest motion of the
  entire cinematic.

### The principle (this is the reimplementation point)

**A body in flight is a projectile: all internal motion — joint
re-solving, arm swings, tilt — completes in the first ~30-40% of any fast
translation; the remainder of the flight is a PURE TRANSLATE of a rigid
body.** Translation-only motion is the leanest thing the renderer can be
asked to do — AA coverage shifts coherently, nothing re-rasterizes at new
angles, and the eye tracks one clean vector instead of arbitrating
between competing motions.

Concretely:

1. **jumpToCorner tilt**: retire it early — return to 0 by ju≈0.5-0.6
   (e.g. drive with `sin(clamp01(ju/0.6)·π)` so it completes a full
   out-and-back while motion is fast, flat 0 through the tail), and halve
   the amplitude (-12 → -6) as a starting guess; or delete tilt from the
   flight entirely and A/B on the scrubber. Zero tilt through the landing
   tail is the hard requirement; the rest is taste.
2. **jumpToCorner legs pre-tuck**: pull TUCK_START 0.32 → ~0.22 (fold
   starts the moment liftoff completes) so joint motion and the tuck are
   one continuous gesture and the rig is fully rigid by ju≈0.5.
3. **coilAndLaunch push**: complete the arm swing and the leg re-solve by
   lu≈0.5-0.6, hold constant after (bezier2 endpoints/timing retune, no
   structural change) — the last half of the drop is a rigid body falling.
   Seam values into renderLand (swing=15, s=0.7) must be preserved —
   whatever the curves do earlier, they must ARRIVE at those values at
   lu=1 (the 2026-07-06 "explicit end value" lesson applies).
4. **Verification**: scrubber A/B first, then one release-build
   `gfxinfo framestats` capture during the two flights before/after (the
   perf skill's measure-first discipline — P's claims about AA churn are
   strongly argued but a before/after on-device pass is what confirms).

## O. Cold start — first-install ride-in flicker (GPU consulting)

### Why ONLY the first launch flickers

Three caches are cold on first launch and warm forever after:

1. **GPU driver pipeline cache** (the big one): Skia compiles GPU
   pipelines the first time each draw-state runs. Android persists
   compiled pipelines to a per-app disk cache (EGL blob cache / Vulkan
   pipeline cache; Metal equivalent on iOS) — so first install pays
   compilation DURING the ride-in, every later launch loads binaries.
2. **OS page cache**: bundle/bytecode/assets are read from flash on first
   launch, from RAM after.
3. **CPU governor**: cold start begins at low clocks; the ramp lags the
   first heavy frames.

The A-workstream warm frame (offscreen, opacity 1) already compiles the
core pipeline set (AA fills, AA strokes, the two path clips) — but it
draws exactly ONE frame, and nothing guarantees it has actually completed
GPU submission before bootsplash.hide() fires; on a cold first launch the
warm frame itself may still be compiling while the splash is already
fading. The JS-side cold-start work (Legend State/MMKV init, font loads,
other mounts triggering React commits, each forcing a canvas
Container.redraw with per-node runOnUISync) lands in the same window.

### Fix: gate splash-hide on measured frame health, not on mount timing

Replace the unconditional `bootsplash.hide()` effect with a **steady-frame
gate**: hide the splash (and open `playing` on the next frame) only after
the UI thread has delivered N consecutive frames under ~20ms (N≈3). The
driver's frame callback already runs pre-play (it early-outs on
`!playing`) — extend that pre-play path to measure `timeSincePreviousFrame`
and count consecutive good frames into scratch; when the count hits N,
`runOnJS` once → hide splash → rAF → `playing.set(true)`. Add a hard
timeout (~800ms) so a pathological device still gets the app rather than
an eternal splash.

Why this is the right shape: it converts "first launch flickers" into
"first launch's splash lasts ~100-300ms longer", which is invisible as
UX; on every warm launch the gate passes almost immediately, so nothing
regresses; and it is generic — it doesn't care whether the cold-start
cost this particular device pays is shader compilation, page-cache
misses, or clock ramp. It waits for the one thing that actually matters:
frames being delivered on time.

Implementation notes: single-writer invariant holds (the gate state lives
in the driver's private scratch; the one runOnJS is a trampoline, same
pattern as G's requestDeactivate). App.tsx's splashHidden$ contract
changes: the driver (via Scene) becomes the thing that triggers
bootsplash.hide, or cleaner — App.tsx keeps owning bootsplash but waits on
a new `appFramesSteady$` observable that Scene sets from the gate's
runOnJS. Keep the "set at fade START" behavior (existing App.tsx comment)
— the crossfade trick is orthogonal and stays.

Verify on a REAL first install (uninstall + reinstall, release build) —
`adb shell pm clear` also resets the driver's blob cache on most devices,
making cold-start reproducible without reinstalling.

## v2.3 implementation notes (2026-07-06)

**O — implemented, then REVISED same-day after Youssef reported the slide
flicker persisted on a release build.** `appFramesSteady$` added to
`state.ts`; `App.tsx` waits on it via `useWhen` instead of hiding the
splash unconditionally on mount — that part of the design was right and is
unchanged.

The first version of the gate measured `timeSincePreviousFrame <= 20ms` —
in hindsight, a bug in the gate's own design, not just an incomplete fix:
that measures whether `requestAnimationFrame` is being scheduled on time,
which costs nothing (no GPU work, no JS computation happens in the
pre-play branch — it was just `if (!playing.value) return`), so it passed
in ~3 frames on virtually ANY device, cold or warm. It amounted to a fixed
~25-50ms delay with no relationship to actual device readiness — which is
exactly why the flicker remained. The functions that are genuinely
expensive to interpret for the first time — `resetPose`, `phase.render`,
`solveLeg`, `groundLock` — were never being exercised by the gate at all;
A's warm-frame trick only assigns INITIAL shared-value contents via plain
JS assignment, it never calls these functions. Their first-ever Hermes
interpretation was landing exactly when the ride-in started for real.

Revised: the gate now actually CALLS that same code path (`resetPose` +
`renderRideIn` at u=0 + both `solveLeg`s + `groundLock`) on throwaway
scratch state every pre-play frame, and gates on THAT call's own measured
duration (`WARMUP_WORK_THRESHOLD_MS = 3ms`) instead of frame-scheduling
gap — this both warms Hermes for the real thing and produces a signal that
actually means something. Separately, on the very first pre-play frame
only (guarded by the same `gateStartedAt < 0` check), ALL SEVEN phases'
render functions get one throwaway warmup call each — extends the same
fix to `coilAndLaunch` and `jumpToCorner` (the jump-off/jump-up phases),
whose first real interpretation would otherwise land 1.1s/4.25s into the
very first session, a first-launch-only version of the identical bug.
Cheap (microseconds per phase) and zero visible side effect (nothing here
is ever written to a SharedValue).

**Needs a real first-install verification** (`adb shell pm clear`
reproduces cold start without reinstalling) — the logic typechecks and the
diagnosis is well-reasoned, but "does it actually eliminate the flicker"
can only be confirmed on a cold device, not in this environment. Also
confirmed no native `autoHide` bootsplash config exists that could bypass
this gate entirely (checked — not present).

**P — implemented, verified by simulation.** Three changes, all curve
retunes (no structural change):
1. `jumpToCorner`'s `TUCK_START` pulled 0.32 -> 0.22 (folding starts right
   as liftoff completes; `TUCK_END` unchanged at 0.62). Gaze release and
   the left-arm rotation move with it automatically (still driven by the
   same `shrink` value).
2. `jumpToCorner`'s tilt re-driven off its own progress
   (`clamp01(ju/TILT_END_JU)`, `TILT_END_JU=0.6`) instead of the
   asymptotic `xEase`, amplitude halved (-12 -> -6). Verified: tilt is
   `-0.000000` (floating-point-epsilon zero) at every sampled point from
   ju=0.6 through the entire landing tail and settle — the hard
   "exactly 0" requirement holds, not just "small".
3. `coilAndLaunch`'s push branch: both `bezier2` curves (arm swing, leg
   `s`) rescaled to reach their own p2 endpoint by `FLIGHT_SETTLE_LU=0.6`
   of the push and hold there, instead of visibly moving (bezier2
   overshoots past p2 mid-curve) all the way to lu=1. The actual fall
   (`pose.y`) is untouched — still translates all the way to lu=1. Seam
   values into `renderLand` preserved by construction (clamp01 pins the
   curve's input at exactly 1 past the settle point, i.e. exactly p2) —
   verified: `s=0.7000`, swing=15 (via `leftArm=-10.000`/`rightArm=10.000`)
   at the coilAndLaunch/land boundary, matching what B.1/the earlier tilt
   bugfix's continuity check already required.

Verified via simulation (not on-device): full seam sweep across all 6
phase boundaries and every pose field — zero discontinuities (re-run after
these changes, same script as the earlier passes). Settle pose still
exactly matches `cornerX`/`cornerY`. **What simulation CANNOT confirm**:
whether the reduced rotation/joint churn actually reads as smoother on a
real GPU — that's P.4's gfxinfo/eye-test pass, still open.

**Honest assessment on "anything further to smooth jump-off/jump-up"
(Youssef asked directly, 2026-07-06):** I re-audited both flights again
looking for more structural levers and didn't find another high-confidence
one. Checked and confirmed already-fixed: `groundBaseY` IS pixel-snapped
(P0.2 was implemented, not just diagnosed); no redundant per-frame curves
remain; stroke widths are constant (no shimmer-via-changing-width left,
that was the pre-C bug class). One LOW-CONFIDENCE candidate not yet acted
on: the pencil's opacity fade during the drop (`renderCoilAndLaunch`,
~250ms over a single group covering several separately-drawn fills+strokes)
is in the size/duration range where the overlap-seam artifact (root cause
doc, corrections section — fill/stroke double-composite at partial alpha)
could theoretically be visible; nobody has reported it specifically, so
this is flagged, not fixed. Beyond this, further gains need REAL device
data, not more code reading — that's exactly what P.4 (gfxinfo / Perfetto
during the two flights) is for. Recommend running that before spending more
time guessing at further curve changes.

## v2.3 execution order

O and P are independent; either order works. Both before N (bubbles) —
N adds new draw-states (paragraph glyphs) whose first-compile cost lands
exactly where O's gate protects, so O should be in place first regardless.

## v2.3 acceptance additions

- [ ] flights: rig fully rigid (zero joint/tilt/arm motion) for the back
      half of both flights; tilt exactly 0 through the landing tail (P)
- [ ] release-build gfxinfo before/after P during the two flights shows
      reduced jank markers or (at minimum) no regression (P.4)
- [ ] fresh install, release build: ride-in flicker gone; splash holds
      measurably longer on first launch only (O)
- [ ] warm launch: steady-frame gate passes within 1-2 frames — no
      added splash latency (O)

## v2.4 — Cleanup pass + final audit (2026-07-06)

Youssef: dev tooling had done its job (every curve in B/C/N was tuned
against it); time to strip it and take stock before more device time.

**Removed:**
1. **`Scrubber.tsx`** — deleted outright. Was a complete `Gesture.Pan()`
   drag bar + ms readout + resume link (workstream H.1), the one place in
   this codebase that deliberately bridged worklet state to React
   (`useAnimatedReaction` -> `Text`), self-documented there as the sole
   exception because it only fired during active human dragging. No
   longer referenced anywhere (`Scene.tsx` had it commented out already).
2. **`MascotScrub` type + `scrub?` param** (`driver.ts`) — removed from
   `useMascotDriver`'s signature entirely, along with the `wasScrubbing`
   Scratch field and the `scrubActive` branch in the frame callback.
   `elapsed` computation collapsed back to the simple clock-only form
   (`startedAt`-based, `parked` startAt still supported per E.1 — that's a
   real feature, not dev-only). `blink` derivation dropped its
   `!scrubActive &&` guard for the same reason.
3. **`__DEV__` maxGap/maxWork instrumentation** (`driver.ts`) — removed
   `maxGapMs`/`maxWorkMs` SharedValues, the per-frame gap/work sampling,
   and the once-a-second `console.log` effect. This was the harness that
   drove the O gate's redesign (proved the RAF-timing version was
   measuring nothing); its job is done and it never shipped to release
   builds anyway (`__DEV__`-gated), but "remove dev work" was explicit.
   **Kept** `perfNow()` itself and its call inside the frame-health gate
   (`warmupWorkMs`) — that one is NOT dev-only instrumentation, it's the
   actual signal workstream O's splash-hide decision is computed from, in
   every build. Re-labeled its header comment so this distinction doesn't
   get lost again.
4. **`Bubble.tsx`** — deleted. Confirmed empty/vestigial; the real bubble
   JSX has lived inline in `Rig.tsx` since workstream N landed.
5. **`Scene.tsx`** — dropped the `scrub` object, `Scrubber` import,
   `SCRUBBER_MARGIN` constant, and the commented-out `<Scrubber>` JSX
   line. Also fixed a stale comment claiming `CORNER_MARGIN_Y` is 0 (it's
   20, since the +20px onboarding-progress-bar padding change).
6. **`App.tsx`** — kept `GestureHandlerRootView` (project-wide RNGH v3
   infra per the root CLAUDE.md — needed for future math-canvas gestures
   regardless of the mascot), but rewrote its comment since it previously
   justified itself by pointing at the now-deleted Scrubber.

**Verified:** `npx tsc --noEmit -p .` from `Jed/` is clean after every
removal — no dangling imports, no orphaned types. Grepped the whole
`Jed/` tree for `Scrubber`/`GestureHandlerRootView`/`MascotScrub` and for
`console.log`/`__DEV__` inside `src/mascot/` — nothing left dangling.

### Honest assessment of the mascot implementation (v2, end of this pass)

**Architecture — holds up.** The single-writer design (one
`useFrameCallback` as the sole mutator of every SharedValue; pose as a
pure function of elapsed time in `phases.ts`) survived the entire N
workstream (a materially different feature — text layout, async font
loading, per-line clip reveal) without bending. The Skia/React-free
purity boundary on `pose.ts`/`phases.ts` was violated once, mid-session,
and self-caught before it shipped — that boundary is what made every
"verify via standalone Node script" pass in this whole log possible, and
it's still intact. The unification of both bubble occurrences onto one
shared set of SharedValue bindings (Youssef's mid-session call) halved
both live SV count and permanent Skia node count versus the two-subtree
design I initially built — a real, not cosmetic, efficiency win.

**Rigorously verified (via simulation, not guesswork):**
- Every phase-boundary seam (all 6 transitions) — zero discontinuities,
  re-checked after every subsequent curve change through P.
- Parked/settled pose exactly matches `cornerX`/`cornerY` under both
  `startAt: 'parked'` and normal play-through.
- The dead-zone freeze bug (pose.s overshoot) and the tilt-snap bug were
  both root-caused to specific numeric mechanisms, not pattern-matched.
- Bubble reveal pacing: both bubbles converge to ~54.9ms/char under the
  shared formula, confirmed by direct calculation, not eyeballing.
- Workstream O's gate now measures the actual expensive call path
  (`resetPose`+`render`+`solveLeg`×2+`groundLock`), not RAF scheduling —
  the first version of this gate was diagnosed as measuring nothing, an
  honest catch, not a first-time success.

**Never touched a real device — the actual gap.** This entire session
ran on static analysis and standalone simulation, which is rigorous for
*math* (continuity, exact values, timing formulas) but structurally blind
to anything that only exists at render time:
- Per-line bubble clip geometry and both bubbles' anchor positions —
  reasoned from `BASE_POINTS`/viewbox constants, never rendered.
- The 👋 emoji in `BUBBLE1_TEXT` — `useFonts` builds a *closed* font
  registry (only `Nunito-Bold`, no system fallback for uncovered
  codepoints). This is a real, specific, unverified risk: the emoji may
  render as tofu/a missing-glyph box. Cheapest way to know is to look.
- Whether O's redesigned gate actually removes cold-start flicker on a
  genuinely cold device (`adb shell pm clear`), and whether P's rigidity
  changes read as smoother — both are release-build, real-GPU questions
  no amount of further code reading resolves.
- H.2 (snapshot differ) was never built; F (idle engine) was deferred to
  onboarding per earlier scoping — both correctly out of scope for v2,
  not oversights.

**Net:** the parts of this system that are provably correct are provably
correct — not "should be fine," actually re-derived and checked. The
parts that are unverified are unverified for the same reason across the
board (no device access from here), not because they were skipped
carelessly, and they're the same handful flagged consistently throughout
this log rather than a growing pile. The cleanup removed real weight
(a full gesture-driven scrub component, two SharedValues' worth of
per-frame sampling, a console.log timer) without touching any of the
production logic those tools were built to tune. The one item worth
doing before calling v2 done isn't more code — it's 20 minutes on an
actual phone: cold launch, both bubbles, the emoji glyph, both flights.

## v2.5 — Bubble 1 width, wave/reveal pacing, idle engine (2026-07-06)

Youssef, four asks in one pass: bubble 1 needs more width, the wave
itself reads slow, both bubbles' text reveal is too slow, and (the real
new feature) the mascot should float/blink/gaze-wander in a loop once
settled — workstream F, previously deferred, now built.

1. **Bubble 1 width**: `BUBBLE1_MAX_WIDTH` 120 -> 160 (`bubbles.ts`). At
   120 the layout width (~90px) wrapped the 33-char welcome message to
   the edge of `BUBBLE_MAX_LINES` (4); 160 (~130px) gives 3 comfortable
   lines.
2. **Reveal pace**: `BUBBLE_REVEAL_MS_PER_CHAR` 55 -> 30 (`phases.ts`) —
   both bubbles share this formula, so both got faster in one edit, by
   construction (same bugfix-once-fixes-both property as the earlier
   "make them the same speed" fix).
3. **Wave gesture decoupled from text length**: root cause was that the
   arm-swing curve in `renderWave` was authored in `u`-fractions of the
   PHASE's own duration (`WAVE_MS`), and `WAVE_MS` stretches to
   accommodate however long bubble 1's text takes to reveal — so a longer
   welcome message made the arm gesture itself play in slow motion,
   proportionally, even though nobody asked for a slower wave. Fixed by
   introducing `WAVE_GESTURE_MS` (1300, a fixed constant) and driving the
   piecewise arm/mouth curve off `gu = clamp01(localT / WAVE_GESTURE_MS)`
   instead of `u` — the gesture now always takes exactly 1300ms no matter
   how long the phase runs; once `gu` reaches 1 the arm just holds at rest
   for whatever's left of the phase while the bubble finishes revealing.
   **Regression caught by the standalone seam sweep, fixed before
   shipping**: `breathe` (the ambient left-arm sway / body-squash jiggle)
   was initially switched to the same real-ms basis for consistency, but
   that broke a property the original `u`-based version had for free —
   `sin(u*4π)` is exactly 0 at `u=1` BY CONSTRUCTION, guaranteeing the
   sway lands at rest exactly when the phase ends. `WAVE_MS` isn't a
   whole multiple of the sway's own cycle, so the real-ms version popped
   at the wave->idlePost seam (`s`: 0.029->0, `leftArm`: -23.07->-25,
   caught via the sweep, not eyeballing). Reverted `breathe` to stay
   `u`-based; only the gesture curve itself (the actual "wave is slow"
   complaint) needed decoupling — re-swept clean after the revert.
4. **Idle engine (workstream F, finally built)**: once `elapsed >=
   TOTAL_MS`, the driver no longer re-runs
   `resetPose`/`phase.render`/`solveLeg`×2/`groundLock` every frame (that
   pose provably never changes again) — it takes a cheap branch that
   writes exactly three things, as pure functions of the raw frame
   timestamp rather than the (now-frozen) phase timeline:
   - `computeIdleFloat(ts)` — stateless sine, ±6px over a 2.6s period, a
     gentle continuous vertical drift.
   - `computeBlink` — unchanged, already real-time-based.
   - `computeGazeWander(state, ts)` — new random-interval state machine
     (same shape as blink's own scheduling) that picks a new gaze target
     every 1.2-3.2s and eases toward it over 450ms, subtler than the
     choreography's own active-look amplitude (±0.6 vs e.g. the jump's
     -0.85/-1.1).
   All three live in `phases.ts` (Skia/React-free, same purity rule as
   everything else there) so they're standalone-simulation-testable —
   verified: gaze wander stays within its ±0.6 bound with no per-frame
   snaps (max jump ~0.07 over a 30s/16ms-step sweep), idle float stays
   within its ±6px bound over a 20s sweep.

   **Deliberate architecture reversal, flagged explicitly**: this deletes
   workstream G (deep-park / `useFrameCallback.setActive(false)` between
   blinks) entirely — `frameCallbackRef`, `requestDeactivate`, the
   debounced deactivate-request bookkeeping, and the periodic
   reactivation poll are all gone from `driver.ts`. G's whole premise was
   "once settled, NOTHING changes, so stop running the callback between
   blinks to save idle CPU app-wide." That premise is void now: once
   settled, the mascot is ALWAYS animating (float + wander), so there is
   no quiet window left to sleep through — keeping G would mean either
   fighting to reconcile "deactivated" with "continuously floating" (not
   possible) or never actually deactivating (dead code). Removed instead
   of left half-working. The new idle branch is cheap enough (a sine, two
   lerps, three SharedValue writes) that running it every frame forever
   is the right tradeoff — this is no longer "wasted idle work", it's the
   actual intended resting animation.

**Verified via simulation**: full seam sweep re-run clean (one
pre-existing, harmless diff noted above, unrelated to this pass —
`idlePost->jumpToCorner`'s `bubbleReveal` 1->0, invisible on both sides
since `bubblePop` is already 0 there regardless). Gesture-vs-phase-length
decoupling and the idle loop's bounds confirmed numerically.

**Not verified (same standing gap as v2.4's assessment)**: none of this
has run on a real device yet — whether 160px genuinely reads as "well
contained" for the wrapped text, whether 30ms/char reads as comfortably
fast rather than too fast to read, and whether the idle float/gaze
amplitude and timing feel natural rather than jittery are all eye-test
questions, not math questions.

## v2.6 — Drop floating, timing polish, mouth talking, runtime audit (2026-07-06)

Youssef gave up on v2.5's vertical float ("just a loop of pupil moving and
blinking"), plus four more asks: read-time for the hello bubble, an
earlier bubble-2 trigger, a genuinely "talking" mouth for bubble 2, and a
general pass to strip unneeded runtime/SharedValues — with an explicit
request to check this work against `rn-skia-performance`,
`rn-skia-render-animate-playbook`, and `react-native-best-practices`.

1. **Floating dropped.** `computeIdleFloat` and its constants deleted from
   `phases.ts` entirely — not disabled, removed. The settled branch in
   `driver.ts` now writes only blink (eyelid) and gaze wander (pupils),
   and — since host position never changes once settled at all now — it
   doesn't touch `hostTransform` in that branch anymore either: the last
   full-motion frame (`announce`'s own last frame) already leaves it at
   the exact `cornerX`/`cornerY` value, so re-writing it every idle frame
   was always going to be a no-op write. One `SharedValue.set`/`.modify`
   fewer per idle frame, forever.
2. **Hello-bubble read time**: `BUBBLE1_HOLD_AFTER_REVEAL_MS` 400 -> 900.
   The faster 30ms/char pace from v2.5 meant text finished appearing
   sooner, leaving less real time to read it before idlePost's shrink
   kicked in even though the hold constant itself hadn't changed.
3. **Bubble 2 triggers earlier**: root-caused to a genuine dead zone —
   `jumpToCorner` used to be THREE stages (coil, flight, then a separate
   `SETTLE` branch for `u >= 0.78`) that held the exact same final pose
   for a trailing ~484ms with zero motion, before `announce` (bubble 2)
   even began. Confirmed via simulation that the flight curve's own
   natural endpoint at `ju=1` already reproduces that settled pose exactly
   (position via the landing-tail closeout, tilt within 1e-15 of 0 via
   floating-point `sin(π)`, legFold/limbScale/groundLockBlend all at
   target) — so the SETTLE branch was pure redundant real time, not a
   structural necessity. Deleted it; `JUMP_TO_CORNER_MS` shrank by exactly
   that removed tail (2200 -> 1716), `COIL_END` recomputed
   (`484 / JUMP_TO_CORNER_MS`) so the coil stage keeps its original 484ms
   real duration — coil and flight themselves are pixel-for-pixel
   unchanged, only the dead tail is gone. **Regression caught and fixed
   before shipping**: removing SETTLE meant `pose.leftArm` was no longer
   explicitly pinned during `announce`, popping from 180 (tucked, per the
   flight's own final value) to -25 (`POSE_DEFAULTS`) at the seam —
   harmless visually (`limbScale=0` on both sides makes the arm a
   sub-pixel sliver regardless of rotation) but a real discontinuity by
   the seam sweep's own standard, so `renderAnnounce` now explicitly sets
   `pose.leftArm = LEFT_ARM_TUCK_ANGLE` too. Re-swept clean after the fix.
4. **Bubble 2's mouth actually "talks" now**: replaced the flat
   `pose.openProgress = 0.7` hold-through-reveal with
   `computeTalkOpenProgress(tMs)` — a simple repeating open/close
   oscillation (180ms period, 0.35-0.75 range), matching the "moving"
   quality bubble 1's mouth already has (which comes from being tied to
   the wave gesture's own multi-keyframe shape). The open-in ramp now
   targets the oscillation's own t=0 value and the close-out ramp now
   starts from its value at reveal-end (both precomputed module-scope
   constants), instead of a hardcoded 0.7 on either side — otherwise the
   oscillation would pop against those hardcoded seams the instant it
   stopped being a flat constant. Verified via a fine-grained per-ms sweep
   across the whole `announce` phase: max frame-to-frame `openProgress`
   jump is 0.011, no pop anywhere.
5. **Runtime/SharedValue audit** (the explicit ask — cross-checked
   against all three skills):
   - **`rightArmOpacity` deleted** — it was live, unused runtime weight:
     `USE_LIMB_OPACITY` is a compile-time `false` constant, so this
     SharedValue held exactly `1` forever, yet `.set()` was called (and
     notified) every single frame of the whole cinematic for zero visual
     change. `USE_LIMB_OPACITY`'s comment now documents that re-adding the
     SharedValue + the `Arm` component's `opacity` prop is a mechanical,
     well-documented change if a future real-device pass ever shows
     shimmer the floor-only scale doesn't fix — the reasoning isn't lost,
     just the unused plumbing.
   - **Bubble writes now skip when nothing changed**: `bubblePop`/
     `bubbleReveal` sit at fixed values (0, 1, or otherwise identical to
     last frame) for the majority of the timeline — all of
     rideIn/coilAndLaunch/land/idlePre, most of `jumpToCorner`, and the
     long post-reveal hold inside `announce`. The per-frame bubble block
     (transform scale, opacity, 4 line-rect widths — 5 SharedValue writes)
     now only runs when `pose.bubblePop`/`pose.bubbleReveal` actually
     differ from last frame (tracked in new `Scratch.lastBubblePop`/
     `lastBubbleReveal` fields) or a bubble swap just landed new target
     widths. This is the exact "don't notify for unchanged state" lesson
     `rn-skia-performance` opens with, applied somewhere it hadn't been
     yet.
   - **`rn-skia-performance` / playbook checks that were already clean,
     confirmed rather than re-litigated**: no `usePathValue`/
     `usePathInterpolation` self-dirtying-loop risk anywhere in `Jed/src`
     (grepped — none used). No `runOnJS`/`runOnUI`/`runOnRuntime`
     anywhere in `src/mascot` (grepped — the `scheduleOnRN` migration from
     an earlier pass is the only trampoline left, correctly JS-thread-only
     and outside any worklet). Zero `useDerivedValue` in the render layer
     — still a single writer (`driver.ts`'s frame callback) into stable,
     `.modify()`-mutated buffers; `Rig.tsx` only binds props, computes
     nothing. `Canvas`'s `opaque` prop (the playbook's single
     highest-value Android lever) is correctly NOT set here — already
     reasoned through and rejected in workstream D: this canvas overlays
     app content and must stay transparent, `opaque`/SurfaceView only
     applies when Skia owns the full backdrop. That decision stands; I
     nearly re-opened it as a "fix" before finding D's existing note and
     confirming it's still correct.

**Verified via simulation**: full seam sweep re-run clean (one
pre-existing, harmless `bubbleReveal` diff, unchanged from v2.5 and
earlier passes). `jumpToCorner`'s new final pose confirmed to match
`cornerX`/`cornerY` exactly and `tilt`/`legFold`/`limbScale`/
`groundLockBlend` at their expected targets. The E.1 parked-mode contract
test's exact assertions (`phase.name`, `u`, `x`/`y`/`legFold`/`limbScale`/
`tilt`/`bubblePop`/`bubbleReveal`/`openProgress`, plus the "past TOTAL_MS"
defensive case) re-run via the standalone-node technique (Jest still
broken in this repo) — all pass exactly, including `tilt === 0` (not just
close), since `announce` hardcodes it regardless of `jumpToCorner`'s tiny
floating-point residue. `npx tsc --noEmit -p .` clean throughout.

**Not verified (same standing gap, still true)**: none of this has run on
a real device. Whether 900ms is the right hello-bubble read time, whether
bubble 2 now pops noticeably earlier in a way that feels right (not just
mathematically 484ms sooner), and whether the new talking-mouth
oscillation reads as talking rather than fluttering are all eye-test
questions this session cannot answer — the same honest limit as every
prior pass.

## v2.7 — Shared mouth mechanism, proportional reveal, ride-in smoothing, bubble-update readiness, Android status bar (2026-07-06)

Six asks: confirm bubble 2 is genuinely the shared bubble (not a second
one), prepare the bubble system for a future "update text on demand"
feature, drop the reveal-duration min/max clamp entirely, fix bubble 2's
mouth reading faster than bubble 1's, smooth the ride-in's horizontal
glide (+ check for unnecessary UI work generally), and fix an Android
release-build status-bar flicker around bootsplash hide.

1. **Confirmed, not changed**: bubble 2 IS the same shared `Bubble`
   subtree as bubble 1 — one mounted component in `Rig.tsx`, one set of
   SharedValues in `driver.ts`, `activateBubble` swaps path/paragraph/
   anchor once in the dead time between occurrences (V2_ROADMAP.md
   workstream N, from earlier in this log). Nothing in this pass touches
   that; verified it's still true by re-reading `Rig.tsx`/`driver.ts`
   rather than assuming.
2. **Reveal duration, no clamp**: `bubbleRevealDurationMs` dropped
   `BUBBLE_REVEAL_MIN_MS`/`BUBBLE_REVEAL_MAX_MS` entirely — now purely
   `text.length * BUBBLE_REVEAL_MS_PER_CHAR`, per Youssef: "we don't need
   a max and min duration the duration is proportional to the text
   length."
3. **Bubble-update readiness**: extracted `applyBubblePopReveal(pose,
   msSinceTrigger, revealDurationMs)` — the pop/reveal timing math both
   bubbles need, now written once and driven by "ms since this bubble's
   content was (re)activated" instead of two near-duplicate inline
   blocks. This is genuinely reusable groundwork for a future on-demand
   text update: `buildBubbleLayout`/`activateBubble` (from workstream N)
   already build/swap arbitrary text generically, and this is the other
   half (the reveal-timing math) unified the same way. **What's still
   NOT built** (no concrete trigger to build it against yet, so not
   invented speculatively): an independent real-time trigger — something
   in the same category as blink/gaze-wander's own real-time state,
   tracking "ms since text last changed" outside the fixed phase
   timeline — plus wiring that writes directly to the bindings instead of
   through `pose`. Flagged honestly as the remaining gap, not built
   blind.
4. **Shared mouth mechanism, bubble 2 slowed to match bubble 1**:
   extracted `computeTalkCurve(t)` — the exact 5-segment open/dip/close
   arc bubble 1's mouth already used (previously inlined only in
   `renderWave`) — and deleted bubble 2's separate 180ms-period
   oscillation (`computeTalkOpenProgress`, `MOUTH_TALK_PERIOD_MS`, etc.)
   entirely. Root cause of "way faster": that oscillation cycled every
   180ms regardless of anything else, while bubble 1's single arc spans
   the whole `TALK_GESTURE_MS` (1300ms) — about 7x faster, which is
   exactly why it read as fluttering. `renderAnnounce` now calls the
   IDENTICAL `computeTalkCurve` over the IDENTICAL `TALK_GESTURE_MS`
   window (renamed from `WAVE_GESTURE_MS` since it's no longer wave-
   specific), anchored to when bubble 2's own reveal starts instead of a
   wave gesture. This also deleted `MOUTH_OPEN_MS`/`MOUTH_CLOSE_MS`/
   `BUBBLE2_TALK_END_VALUE` entirely — the shared curve's own [0, 0.15]
   and [0.8, 1] segments already ARE the open-ramp and close-ramp, so the
   separate constants and precomputed continuity-anchor values from the
   previous pass were only needed because the old mechanism was
   different; verified via simulation that `renderWave` and
   `renderAnnounce` now produce IDENTICAL `openProgress` at matching
   progress fractions (sampled gu=0.1/0.3/0.5/0.7/0.9 — exact match to
   1e-6 at every point).
5. **Ride-in glide smoothed + dead code removed**: applied the same
   B.1-class fix `jumpToCorner`'s landing tail already got — a plain
   `easeOutCubic` glide has zero terminal velocity, so its last stretch
   crawls across fractional stage-px at a vanishing speed (shimmer, not a
   math bug). Added a `RIDE_IN_TAIL_MS` (200ms) constant-velocity
   close-out for X, same pattern as the jump's `LANDING_TAIL_MS`, plus an
   early tilt completion (`RIDE_IN_TILT_END_U=0.7`) matching
   `jumpToCorner`'s own `TILT_END_JU` reasoning (rotation is the worst AA-
   churn source, so finish it while translation is still fast). Also
   extracted `RIDE_IN_MS` as a named constant (the PHASES table used to
   hardcode `1100` separately — single-source-of-truth fix, same pattern
   every other phase already followed). **Unnecessary UI work found and
   removed** (the explicit "check it" ask): both `renderRideIn` and
   `renderCoilAndLaunch`'s gather branch called `applyArmsFromSwing(pose,
   0)` every frame — this computes `leftArm=-25, rightArm=25`, EXACTLY
   `POSE_DEFAULTS`' own values, which `resetPose` already writes moments
   earlier in the same frame. Pure no-op, called every single frame for
   the first ~1600ms of every session; deleted both calls.
6. **Android status bar flicker (release build)**: root-caused to
   `AppTheme` (`styles.xml`) having no status-bar-icon preference at all,
   while `BootTheme` explicitly sets `darkContentBarsStyle=true`. The
   Activity's window uses `BootTheme` (per `AndroidManifest.xml`) until
   `bootsplash.hide()` tears the splash overlay down and the window falls
   back to `AppTheme` — BEFORE React's own `<StatusBar
   barStyle="dark-content">` effect (App.tsx) gets a chance to re-assert
   anything, since that only runs after JS mounts, a beat later. Without
   `android:windowLightStatusBar` on `AppTheme`, Android's default during
   that gap is light/white icons — invisible on this app's white
   background. That's the exact dark -> light -> dark sequence reported.
   Fixed by adding `android:windowLightStatusBar=true` to `AppTheme`
   itself, so the native theme is dark status-bar-icons the WHOLE way
   through (BootTheme -> AppTheme -> JS StatusBar all agree), closing the
   gap instead of relying on JS to paper over it a frame or two late.

**Verified via simulation**: full seam sweep clean (same one pre-existing
harmless `bubbleReveal` diff as every prior pass). `rideIn`'s tail
velocity confirmed non-decaying across its final 250ms (0.074 stage-px/
frame minimum, not collapsing toward 0) and its final pose still lands
exactly on `landX`/tilt=0. The E.1 parked-mode contract test's exact
assertions re-verified via the standalone-node technique (Jest still
broken) — all pass, including `tilt === 0` exactly. `npx tsc --noEmit -p
.` clean.

**Not verified**: the Android status bar fix needs an actual release-build
install to confirm the flicker is gone (this environment can't build/run
Android). Everything else has the same standing eye-test gap as every
prior pass — this session can confirm the math, not how it feels.

## v2.8 — Real on-device feedback: mouth-duration mismatch, text color, iOS cold-start flicker, Huawei status bar (2026-07-06)

First round of feedback from actually running this on real devices.

1. **Mouth-duration mismatch (bug in v2.7's own fix)**: v2.7 gave bubble 2
   the same TALK_GESTURE_MS (1300ms) fixed window bubble 1's arm uses,
   reasoning it'd "share the same mechanism" — but on-device this meant
   bubble 2's mouth (fixed 1300ms) finished and closed BEFORE its own text
   (66 chars, ~1980ms to reveal) finished appearing, exactly as Youssef
   found: "the mouth stops being open while the text in bubble is still
   being animated." Root cause: conflating "same curve shape" with "same
   fixed duration" — bubble 1's ARM SWING legitimately needs a fixed,
   text-length-independent duration (that was v2.5's whole point), but
   the MOUTH doesn't have that constraint and should just last exactly as
   long as ITS OWN reveal takes. Fixed by decoupling them: renamed
   `TALK_GESTURE_MS` back to `WAVE_ARM_GESTURE_MS` (arm swing only,
   unaffected — still fixed at 1300ms, verified via simulation that
   `rightArm` still reaches rest at exactly localT=1300ms as before), and
   both bubbles' mouths now call `computeTalkCurve(clamp01((localT -
   BUBBLE_REVEAL_START_MS) / thisBubblesOwnRevealMs))` — same shape
   function, but the arc itself stretches/compresses to always finish
   exactly when that bubble's OWN text finishes, whatever that takes.
   `ANNOUNCE_MS` simplified accordingly (mouth and reveal always finish
   together now, so no more `Math.max` of two independently-timed
   things). Verified via simulation: `openProgress` is exactly 0 at each
   bubble's own reveal-end, and still actively moving (0.5) at 90% through
   bubble 2's reveal — the reveal-end alignment holding is exactly the
   fix; the mid-reveal non-zero value is exactly the bug this fixes not
   regressing back to "closes early."
2. **Bubble text color, decoupled from stroke** (UI/UX call, asked
   directly): text was `Skia.Color(BUBBLE_STROKE)` — the same `#0f608b`
   saturated blue as the bubble's own outline, since this color will also
   carry future onboarding-instruction copy. Recommended and implemented
   a dedicated `BUBBLE_TEXT_COLOR = '#1a1a1a'` (near-black, not pure
   `#000000` — softer on a white fill, standard for body text), decoupled
   from `BUBBLE_STROKE` entirely. Reasoning: (a) neutral body text is the
   near-universal convention in chat-bubble UI (iMessage, WhatsApp,
   Duolingo's owl) — the outline/chrome can be brand-colored, the actual
   words to READ shouldn't be tinted, which matters more for longer
   onboarding paragraphs than a two-line greeting; (b) decouples two
   unrelated concerns (character illustration ink vs. content typography)
   that happened to share a token by coincidence — retuning the
   character's outline color later shouldn't silently change
   instructional-text legibility elsewhere in the app.
3. **iOS cold-start flicker, first launch only (~1-2s)**: two honest,
   untested-without-a-device hypotheses (see `driver.ts`'s
   `GATE_TIMEOUT_MS` comment for the full reasoning) — (a) workstream O's
   gate only measures CPU/JS cost (Hermes interpreting the pose math), and
   never forces a GPU shader/pipeline compile for the range of draw
   states (stroke widths, blend states) the real ride-in/coilAndLaunch
   sequence passes through beyond the very first static commit; (b) on a
   genuinely old/slow device, the gate's `WARMUP_WORK_THRESHOLD_MS` (3ms)
   might simply never be reachable, meaning the OLD 800ms ceiling was hit
   almost every time on that specific hardware, revealing the mascot
   before it actually settled. `GATE_TIMEOUT_MS` raised 800 -> 2500 — a
   safe, no-downside lever that helps under EITHER hypothesis (more real
   time for the steady-frame check to genuinely pass, and the splash
   simply covers more of any remaining GPU-side cost this gate can't
   directly measure), at the cost of a longer wait ONLY on first launch
   and ONLY on devices that actually need it (anything already warm still
   passes in ~3 frames). Deliberately did NOT attempt the more invasive
   fix (forcing representative real draw states through the actual
   SharedValues during the gate, safely hidden behind the still-covering
   native splash) without profiling data first — flagged as the next step
   if this alone doesn't fully resolve it on the actual device.
4. **Huawei status bar, still flickering after v2.7's theme fix**: found
   the likely actual conflict — `edgeToEdgeEnabled=true`
   (`android/gradle.properties`, an RN 0.86 default) makes RN's
   `ReactActivityDelegate` run its own edge-to-edge system-bar setup
   during Activity creation, which can fight both `AppTheme`'s
   `windowLightStatusBar` attribute (v2.7's fix) and the JS-side
   `<StatusBar>` component, particularly on OEM Android skins (Huawei's
   EMUI/HarmonyOS has historically handled system-bar APIs differently
   than stock Android). Fixed by pinning dark status-bar icons
   AUTHORITATIVELY in code — `MainActivity.kt`'s `onCreate`, AFTER
   `super.onCreate()` (so it runs after edge-to-edge's own setup, and
   therefore wins) — via
   `WindowCompat.getInsetsController(window, window.decorView)
   .isAppearanceLightStatusBars = true`. This doesn't depend on
   correctly reasoning through edge-to-edge/theme/JS timing order at
   all — it's just the last word, always.

**Verified via simulation**: full seam sweep clean (same pre-existing
harmless diff). Confirmed `openProgress` reaches exactly 0 at each
bubble's own reveal-end (not a shared fixed window anymore) and is still
non-zero (actively talking) at 90% through bubble 2's longer reveal —
the previous bug, now closed. Confirmed the arm swing's own timing is
unaffected by the mouth fix (`rightArm` still at rest exactly at
localT=1300ms). Re-ran the E.1 parked-mode contract test's exact
assertions via the standalone-node technique — all still pass. `npx tsc
--noEmit -p .` clean throughout.

**Not verified**: none of items 2-4 can be confirmed from this
environment — the text color is a design opinion pending Youssef's own
eye-test, the iOS timeout bump needs the actual old iPhone to confirm it
helps (and by how much), and the Huawei status bar fix needs a real
release-build install on that device or an equivalent EMUI/HarmonyOS
device. Item 1 (mouth duration) is confirmed by simulation to be
mathematically correct now; whether it *feels* right is, as always, an
eye-test question.

## v2.9 — O revision 3: real GPU warm-up under the splash (2026-07-06)

Youssef, after testing v2.8 on the iPhone X (release build): the timeout
bump did NOT fix the first-launch flicker, and — the load-bearing new
detail — it flickers at TWO distinct moments: the glide AND the
hello-text reveal. That symptom pair changes the diagnosis from "gate
doesn't wait long enough" to "first-ever GPU work landing mid-animation",
and exposed two concrete holes:

1. **Workstream A's offscreen warm was a no-op on the GPU.** A drew the
   whole rig at `SCENE_START_X` (fully offscreen) on the first React
   commit, claiming this compiles every pipeline before the mascot is
   visible. It doesn't: Skia culls draws whose bounds fall outside the
   canvas clip — a fully-offscreen tree never reaches the rasterizer, so
   nothing compiles. On a truly cold launch (empty Metal shader cache —
   which persists across launches, exactly why only the FIRST run
   flickers), every shape's real first rasterization + pipeline compile
   landed on the glide's first visible frames. That's flicker point one.
2. **The bubble's first draw AND its activation cost both landed
   mid-animation.** The paragraph's first-ever glyph rasterization/atlas
   upload happened the moment bubble 1 popped at wave start (flicker
   point two), and `activateBubble`'s one-time ~9ms spike (measured back
   in the dev-instrumentation days, deliberately deferred then as
   "bounded, one-time, within 60Hz budget" — wrong call for an iPhone X,
   where 9ms is over half the 16.7ms budget) fired mid-glide on whatever
   frame the font finished loading.

**Fix (`driver.ts` gate, `warmFrameIndex` sequence)**: the native splash
is still fully opaque over the canvas for the gate's entire lifetime — so
draw everything on-screen, for real, invisibly, then restore before the
splash fades. One step per frame so each state actually renders:
- 0: CPU steady-check (revision 2, unchanged), then
- 1: rig visible at the landing spot at half-opacity (warms every shape
  pipeline AND the saveLayer/alpha path the ride-in fade uses), jaw open
  (warms jaw fill + tongue clip, normally culled at scaleY~0), bubble 1
  fully popped/revealed (bubble path fill/stroke + glyph atlas). Waits
  for the async font/layouts first, bounded by the 2500ms ceiling.
- 2: bubble 2's content swapped in, fully revealed (its glyphs too).
- 3: restore pristine pre-play state — rig offscreen at opacity 1, jaw
  closed, bubble floored/invisible but RE-activated as bubble 1 and left
  marked active (`bubble1Loaded = true`), so the play path never pays
  the activation spike mid-glide again; `lastBubblePop/-Reveal = -1`
  forces the first real bubble write.
- 4: everything warm and pristine — request splash hide.
Cost: ~4 extra frames (~67ms at 60Hz) of splash time beyond the CPU
check, first launch and warm launches alike (the draws are cheap when
warm; the sequencing is what takes frames). Workstream A's init comment
corrected in place (it still earns its keep as "splash fades over exactly
rideIn's u=0 state", just not as a GPU warm).

**Verified**: `npx tsc --noEmit -p .` clean. `phases.ts`/`pose.ts`
untouched this pass, so all prior simulation results stand; the E.1
contract test doesn't touch the gate. **Not verifiable here**: whether
this actually kills the iPhone X first-launch flicker — needs a fresh
install (delete app first, so the Metal shader cache is genuinely cold)
of a release build on the device itself. If flicker SURVIVES even this,
the remaining suspects are outside the canvas entirely (e.g. JS-thread
contention from app init work landing after the gate opens) and the next
step is an Instruments capture, not more code.

## v3.0 — O revision 4: fix two bugs in revision 3's own sequencing (2026-07-06)

Youssef tested v2.9 on the iPhone X: real improvement ("no longer heavy"
on the hello-text reveal), but two flickers remained — the ride-in glide
itself, and bubble 1's pop reading as an inconsistent "out of frame" snap
on SOME launches but not others (bubble 2's pop, played 9+ seconds into an
already-warm session, always looked right). That symptom pair — one
thing consistently wrong, one thing INCONSISTENTLY wrong — pointed at two
distinct bugs in revision 3's own code, found by re-reading it rather
than guessing at new causes:

1. **The rig warm was accidentally gated behind font loading.** Revision
   3 put `if (!(l1 && l2) && !timedOut) return;` BEFORE the
   host/jaw-warming writes in `warmFrameIndex === 1` — so a slow font
   load blocked the RIG warm too, not just the bubble warm, stalling the
   whole step until the 2500ms ceiling fired and leaving the GPU almost
   no real time to compile before the actual glide started. This is why
   the glide flicker survived unconditionally (every launch pays some
   font-load delay) while the bubble flicker was inconsistent (font-load
   timing varies launch to launch).
2. **Each visible warm state was held for exactly one frame.** A
   SharedValue write changes what Skia WILL draw next frame, but the GPU
   thread's actual compile+submit+present for that state is asynchronous
   — one UI-thread tick isn't guaranteed to be enough wall-clock time for
   it to finish before the code advances to the next state. Whether it
   does is scheduling/device-dependent — exactly the kind of thing that
   would look fine on some launches and glitchy on others, matching
   "unlike in other startups."

**Fix** (`driver.ts`, `warmFrameIndex`/`warmStepFrames`): decoupled the
rig warm from the font wait entirely (runs first, unconditionally), and
added `warmStepFrames` — each visible warm state now holds for
`WARM_HOLD_FRAMES` (3) real frames, not one, before advancing. New
6-step sequence: 0 CPU steady-check (unchanged) -> 1 rig warm, held 3
frames, no font dependency -> 2 bubble 1 warm, held 3 frames, ONLY once
fonts are ready (times out gracefully to step 4 if they never arrive,
rather than blocking) -> 3 bubble 2 warm, held 3 frames -> 4 restore
pristine state -> 5 request splash hide. Net added splash time: ~9 frames
(3 steps x 3) past whenever the CPU check passes — still small, per
Youssef's "make it lighter" steer, achieved by holding states briefly
rather than by doing more per-state work.

**Verified**: `npx tsc --noEmit -p .` clean. No changes to `phases.ts`/
`pose.ts` this pass, so every prior simulation result stands unchanged.
**Not verifiable here**: same as v2.9 — needs a delete-then-fresh-install
release build on the actual iPhone X to confirm both flickers are gone.
If either survives, the next step is an Instruments GPU-frame capture on
that device — the reasoning here is now sound as far as static analysis
can take it; only real timing data can say whether ~9 frames of holding
is enough, or whether some other cost this analysis hasn't considered is
still landing mid-animation.

## v3.1 — Canvas resize hitch: SafeAreaProvider initialMetrics (2026-07-06)

Youssef, after v3.0: bubble flicker gone, but the ride-in glide itself
still drops frames ("losing frame before reaching final pos") — improved
versus before, but still perceptible, on the same iPhone X. Asked
directly whether to add a delay or something else.

Explicitly did NOT reach for a delay — that treats a symptom without a
mechanism, needs per-device retuning, and the entire point of the
warm-frame-gate work in v2.9-v3.0 was to replace exactly that kind of
guessing with a real cause. Re-examined instead: with GPU shader/pipeline
warming already covered (v2.9/v3.0), a frame-drop confined to the glide's
MOTION (not a one-time pop, an ongoing loss of frames) that survives all
of that pointed somewhere else entirely — something disrupting the UI
thread specifically in the first couple of seconds after mount.

**Root cause found**: `Scene.tsx` computes `stage`/`canvasHeight` from
`useSafeAreaInsets()` on EVERY render, feeding directly into the live
`<Canvas style={{ width, height: canvasHeight }}>`. `App.tsx`'s
`SafeAreaProvider` had no `initialMetrics` — meaning insets can still be
an unmeasured default on the very first render(s), with the real
value arriving via a native `onInsetsChange` event a beat after mount.
The iPhone X is exactly the device where this isn't a trivial constant:
it's the first iPhone with a notch, so `insets.top` is a real,
meaningful number, not near-zero. If that correction lands as a
re-render shortly after mount — squarely in the ride-in's own window —
`canvasHeight` changes and Skia has to REALLOCATE ITS SURFACE, which
`Scene.tsx`'s own workstream-D comment already named as "a guaranteed
hitch" (previously accepted as out-of-scope/latent, not yet linked to an
actual reported symptom until now). This matches the report precisely:
an ongoing loss of frames during motion, not a discrete snap — a surface
reallocation stalls whatever's mid-flight at that exact moment, rather
than corrupting a single frame's content.

**Fix**: `App.tsx` now passes `initialMetrics={initialWindowMetrics}` to
`SafeAreaProvider` (import verified directly against
`node_modules/react-native-safe-area-context/src/SafeAreaContext.tsx`
and `InitialWindow.native.ts` — `initialWindowMetrics` reads the native
module's synchronous constant, `initialMetrics` is the provider's actual
prop name). This seeds the provider with the real, synchronous insets
value before the first render, instead of an unmeasured default that
gets corrected later — so `Scene.tsx`'s canvas dimensions are correct
from mount and never need to change, eliminating the reallocation
opportunity entirely rather than trying to survive it faster or hide it
longer.

**Verified**: `npx tsc --noEmit -p .` clean. No changes to `phases.ts`/
`pose.ts`/`driver.ts` this pass — purely a provider-seeding fix one layer
up from the mascot module itself. **Not verifiable here**: whether this
was in fact the (or a) real cause needs the same iPhone X, fresh install,
release build. If frames are still lost during the glide after this, the
next candidate to rule out is `useWindowDimensions()` settling similarly
late (same class of bug, different source), followed by an Instruments
capture if neither explains it.

## v3.2 — Frame-time clamping (glide flicker plan, implemented), wave-before-bubble, groundLock explained, clean Scene (2026-07-06)

Youssef: v3.1 (SafeAreaProvider) didn't fix it — the iPhone X glide still
drops frames, every other startup still smooth. Asked for investigation
+ a written plan first, then to continue implementing it, plus two small
UI/UX asks and a request for a clean final `Scene.tsx`.

**iPhone X glide flicker — investigation and fix.** By this point GPU
shader/pipeline compile (v2.9/v3.0), bubble activation timing (v3.0), and
canvas-resize-on-late-insets (v3.1) have all been addressed directly with
real, checkable mechanisms. The remaining candidate is very likely
outside this app's control entirely: iOS's own one-time housekeeping on
a FRESH INSTALL specifically — dyld shared-cache population, code-sign
validation of the app's frameworks — well-documented sources of "the
very first launch after install is slower" that are independent of
anything our JS/Skia code does, and consistent with "every other startup
is super smooth" even without reinstalling. No amount of in-app warming
can eliminate contention the OS itself is causing during that window.

Rather than reach for a delay again (rejected twice now for the same
reason — treats a symptom, needs per-device tuning), the fix makes the
ANIMATION ROBUST to whatever dropped frames still occur, regardless of
cause: **frame-time clamping** (`driver.ts`), the standard game-engine
technique for exactly this class of problem. The playback clock changed
from `elapsed = frameInfo.timestamp - startedAt` (raw wall-clock, so a
dropped-frame gap makes the NEXT rendered frame jump a large `pose.x`
distance to "catch up" — precisely "losing frame before reaching final
pos") to `virtualElapsedMs`, a per-frame accumulator: each tick adds
`min(realDt, MAX_FRAME_DT_MS)` (50ms), so a genuine stall reads as a
brief pause-then-continue instead of an instantaneous jump. Verified this
changes NOTHING during normal playback: `min(realDt, 50) === realDt`
whenever `realDt <= 50`, comfortably above any real vsync jitter at
60/120Hz (8.3-16.6ms) — it only ever engages on an actual multi-frame
stall. `Scratch.startedAt` replaced by `virtualElapsedMs` +
`lastFrameTs`; parked-mode seeding (`startAt: 'parked'` immediately at
`TOTAL_MS`) preserved as a special case on the first frame.

**Wave-before-bubble** (UI/UX, Youssef: "make the wave occur ahead of
hello bubble reveal so it feels like a consequence of the wave"):
bubble 1's pop used to start the INSTANT the wave phase began, concurrent
with the arm's own rise — nothing signaled cause-and-effect. Added
`BUBBLE1_POP_DELAY_MS = 250` (`phases.ts`) — bubble 1's whole pop/reveal/
mouth timeline (all driven through `bubble1TriggerT = max(0, localT -
BUBBLE1_POP_DELAY_MS)`) now starts partway through the arm's actual
rise-and-swing (195-585ms) instead of at localT=0. Verified via
simulation: `bubblePop`/`bubbleReveal`/`openProgress` all exactly 0
through localT=250, `rightArm` already at 36-38° (mid-swing) by
localT=100-250 — confirmed the wave now visibly leads before the bubble
reacts. `BUBBLE1_REVEAL_END_MS` (feeds `WAVE_MS`) updated to include the
delay; full seam sweep re-run clean (same one known pre-existing diff).

**Tiny vertical movement before leg-folding — investigated, confirmed
intentional, no change made.** Youssef noticed a small vertical shift of
the mascot during the pre-jump crouch, before any leg-folding animation
starts, and asked whether it's a necessary effect or cleanup-worthy.
Simulated the actual host-Y trajectory across the coil sub-stage
(`legFold` confirmed constant at exactly 0 throughout): host Y moves
smoothly and monotonically from 426.0 to 439.2 (~7.8px down) as `s`
(crouch depth) goes 0 -> 0.55, entirely explained by `groundLock(s)` —
the existing IK compensation that keeps the feet visually planted as the
knees bend (without it, bending knees would make the ankles appear to
rise/float since a bent leg reaches less far from the hip). This is the
same mechanism the flight stage's own comments already reference
("the ~13px standing offset decaying as the body actually leaves the
ground"); no discontinuity, no bug — reported back rather than "cleaned
up," since removing it would make the feet visibly float during the
crouch.

**Clean `Scene.tsx`**: renamed `MascotDevScreen` -> `MascotScene`
(App.tsx updated to match) — this has been the actual production entry
screen the entire time, not a dev harness; the name was stale branding
from early in the project. Replaced a leftover placeholder header comment
(`//Canvas host, mascot$, config selection, bridges` — referenced a
"mascot$" observable and a "config selection" that were never built) with
an accurate one. Minor formatting tidy (the `useWhen` callback's missing
space and a stray blank line).

**Verified**: `npx tsc --noEmit -p .` clean throughout. Full seam sweep
and the E.1 parked-mode contract test's exact assertions re-run via the
standalone-node technique after every change in this pass — all still
pass exactly, including `tilt === 0`. **Not verifiable here**: whether
frame-time clamping actually eliminates the remaining iPhone X glide
flicker (needs the same fresh-install release-build test as every prior
pass in this investigation), and whether the wave-before-bubble delay
and the renamed scene read right — eye-test questions, as always.

## v3.3 — Bugfix: startAt:'parked' never actually rendered (2026-07-06)

Youssef asked to test the returning-user experience for real: mascot
immediately at the corner, bubble 2 already at scale 1 with text fully
mounted unanimated, only blink + gaze-wander looping — exactly what
`startAt: 'parked'` (workstream E.1) was built for. Attempting to wire
this up for a real test surfaced a genuine, previously-uncaught bug: it
would have rendered NOTHING.

**Root cause**: the settled branch in `driver.ts`'s frame callback only
ever wrote `pupilsTransform`/`eyelidHeight`, on the stated assumption that
"the last full-motion frame already left every other binding at the
exact settled value." That assumption holds for `'intro'` playback, which
always runs the full per-frame pipeline for the whole cinematic before
ever reaching `settled`. It does NOT hold for `'parked'`: `elapsed` is
seeded at `TOTAL_MS` immediately, so `settled` is true on the very FIRST
frame of real playback — no full-motion frame ever ran, so
`hostTransform`, `tiltTransform`, `bubbleTransform`, `bubbleOpacity`, the
per-line reveal rects, etc. would all still hold their pre-play
offscreen/invisible initial values. The E.1 contract test
(`phases.test.ts`) never caught this because it only checks the PURE
timeline math (`phases.ts`'s output at `elapsed=TOTAL_MS`) — it doesn't
touch `driver.ts` at all, so it had no way to see that the driver's own
settled fast-path never actually performed a real write in this case.

**Fix**: added `Scratch.hasSettledOnce` (init `false`). The cheap
blink/gaze-only path now requires `settled && s.hasSettledOnce` — when
`settled` is true but `hasSettledOnce` isn't yet, the code falls through
to the FULL pipeline instead (no special-casing needed: the existing
phase-resolution loop's own fallback-to-last-phase behavior already
resolves `elapsed=TOTAL_MS` to `announce` at `u=1` — the exact same
values the E.1 contract test verifies), which also performs bubble 2's
one-time activation (the gate's own restore step already primed
`bubbleSwapped=false` for exactly this). `hasSettledOnce` flips true only
AFTER that first full write completes, so every subsequent frame takes
the cheap path as intended. Traced through by hand end-to-end: first
frame resolves phase/u correctly, writes the full settled pose (corner
position, tilt=0, legFold=1, limbScale=0, mouth closed), activates and
fully pops/reveals bubble 2 (bubble 1 never becomes visible at any point,
since it was already floored/invisible going into this frame from the
O-gate's own restore step) — then hands off cleanly to the blink/gaze-only
path from the second frame on.

**Wired up for testing**: `App.tsx` now renders `<MascotScene
startAt="parked" />`, clearly commented as TEMPORARY — revert to the
default (drop the prop) once done eye-testing; there's no real returning-
user detection built yet, so this remains a manual toggle.

**Verified**: `npx tsc --noEmit -p .` clean. No changes to `phases.ts`/
`pose.ts` this pass, so the E.1 contract test's own assertions (already
re-verified last pass) are unaffected and still describe the correct
target state; the bug was entirely in `driver.ts` failing to reach that
state via the settled fast-path, not in the math itself. **Not verifiable
here**: whether the parked render actually looks right on-device — this
is precisely the eye-test Youssef is now set up to run.

## v3.4 — Real app scaffold lands: src/store, RootNavigator wiring, exit-animation room (2026-07-06)

Youssef started building the real app: `App.tsx` now hosts
`NavigationContainer`/`RootNavigator` (react-navigation) instead of
mounting the mascot directly, and a full `Entry`/`MainTabs` navigation
tree plus onboarding screens (`src/navigation/`, `src/screens/`) landed
alongside it. Asked for: merging `splashHidden$`/`appFramesSteady$` into
one observable (fewer proxies), a `userState$` holding ALL user-identity
state (not split into several observables), an onboarding-flow-scoped
observable, MMKV persistence (checked against the `legend-state` skill),
fixing lints/errors for a stable state foundation, a lighter mascot scene
for returning users, and — explicitly NOT to implement yet, just confirm
it's architecturally possible — a Reanimated-driven (not frame-callback)
deterministic exit animation with a completion callback, to build later
once onboarding's own UI is finished.

**`src/store/`** (new, replaces `src/state.ts`):
- `appBoot.ts` — `appBoot$ = { framesSteady, splashHidden }`, the direct
  merge of the two old top-level observables (Youssef: "avoid creating
  extra proxies" — they're only ever relevant together, during the same
  boot window).
- `user.ts` — `userState$ = { isNewUser, user }`, ONE observable holding
  all user-identity state (a deliberate departure from the
  `legend-state` skill's own example, which splits `user$`/`isNewUser$`/
  `refreshToken$` into three top-level observables — Youssef asked
  explicitly to consolidate instead; any future auth field joins this
  same observable). Persisted via `syncObservable` +
  `ObservablePersistMMKV` — verified the exact plugin API directly
  against `node_modules/@legendapp/state/sync.d.ts` and
  `persist-plugins/mmkv.d.ts` rather than trusting the skill doc's
  example verbatim (`plugin` accepts an uninstantiated class constructor
  + a sibling `mmkv` config field on `PersistOptions`, which the library
  uses to construct it internally — confirmed, not guessed). `AppUser`
  is a deliberately minimal placeholder type (`{ id: string } | null`) —
  the real backend/auth schema is still TBD (root `CLAUDE.md`), so this
  isn't a real schema decision, just enough shape to compile. Also
  exports `hasVisitedEntry` (plain boolean, `!isNewUser.peek()` at import
  time — matches `WelcomeScreen`'s existing bare-ternary usage, and is
  deliberately a one-time snapshot, not reactive, so a screen's greeting
  line reflects PRIOR sessions, not what's happening in the current
  onboarding flow).
- `onboarding.ts` — `onboarding$ = { mounted }` (the CTA-button mount
  latch `navigation/Entry.tsx` already expected) and `spriteSpeech$`
  (current bubble text, set by each Entry screen on mount). Scoped to the
  Entry flow, not truly global — still a module-level observable (not
  `useObservable`) because it's genuinely shared across siblings (the
  mascot sets `mounted`, the button reads it), which the `legend-state`
  skill's "component-local" rule doesn't quite cover; documented as such.
  **Flagged, not built**: `spriteSpeech$` has no consumer yet — the
  mascot rig doesn't react to it changing. Workstream N already built
  the generic half (`buildBubbleLayout`/`activateBubble` accept arbitrary
  text), but wiring a LIVE content change to trigger a real-time reveal
  replay (independent of the fixed intro phase timeline) is separate,
  not-yet-built work.

**Consumers migrated**: `driver.ts` (`appFramesSteady$` ->
`appBoot$.framesSteady`), `Scene.tsx` (`splashHidden$` ->
`appBoot$.splashHidden`), `App.tsx` (same, plus `initialWindowMetrics`
re-added — Youssef's rewrite of `App.tsx` had dropped the v3.1 fix
entirely when replacing the whole file; reinstated since it's a pure
bugfix with no relation to the nav rewrite, not something to silently
lose). `src/state.ts` deleted (fully superseded).

**Found while migrating, flagged not silently fixed**: the new
`onNavigationReady` hides the splash as soon as `NavigationContainer`
mounts — `appBoot$.framesSteady` (still set correctly by the driver's own
O-gate) is no longer what GATES the hide. The entire cold-start-flicker
investigation (O revisions 2-4, frame-time clamping, v3.0-v3.3) was built
on splash-hide waiting for that signal specifically. This is a real
architectural fork in the road now that a nav mount is the new "ready"
moment, not a bug I fixed unilaterally — left as `onReady` for now, with
a comment marking the decision point (`useWhen(appBoot$.framesSteady,
...)` instead of `onReady`, if the frame-health gate should still govern
the hide going forward).

**`RootNavigator`**: `isOnboarded` now reads `!userState$.isNewUser.get()`
for real (was a hardcoded `false` TODO) — wrapped the whole component in
`observer()` (legend-state skill: the sanctioned pattern when a
component's STRUCTURE, not just a prop, depends on state — Entry vs Main
is a different `Stack.Screen`, which `$`-bound props can't express).

**Mascot lighter for returning users**: `MascotScene`'s `startAt` default
changed from the hardcoded `'intro'` to `userState$.isNewUser.peek() ?
'intro' : 'parked'` — a returning user now genuinely skips the whole
cinematic (rideIn/coilAndLaunch/land/idlePre/wave/idlePost/jumpToCorner
never run) via the `startAt:'parked'` path v3.3 just fixed. Explained to
Youssef in this same pass: this is runtime-lighter (one settle-frame,
then only the cheap blink/gaze loop, forever) but NOT bundle-size-lighter
— the unused phase code still ships, since actual code-splitting would be
premature optimization for a module this size. Still overridable via the
explicit prop.

**Exit-animation room (explicitly NOT implemented — scaffold only, per
Youssef's ask)**: added `exiting: SharedValue<boolean>` to
`MascotBindings`, checked as the very FIRST line of the frame callback
(`if (exiting.value) return;`) — once set, the driver's own engine
becomes a permanent no-op, handing `hostTransform`/`bubbleTransform`/
`bubbleOpacity`/etc. over entirely. Confirmed architecturally (comment on
`exiting`'s own declaration in `driver.ts`): a future deterministic exit
sequence can run as plain `withTiming`/`withSequence` calls assigned
DIRECTLY to those bindings' `.value` (Reanimated interpolates nested
array/object shapes leaf-by-leaf, so the existing `[{translate:[x,y]}]`
shapes work with no scalar intermediaries) with a completion callback via
`withTiming`'s own third argument — no bridging, no conflict with the
frame callback since the two are never both writing at once. Default
`false`, zero behavior change until something sets it.

**Verified**: `npx tsc --noEmit -p .` — every error touching state
(`../store` and its re-exports) is gone. The 10 remaining errors are ALL
pure UI/content modules (`components/OnboardingButton`,
`components/onboarding/OnboardingPager`,
`components/onboarding/screens/RoleScreen`, `components/ui`,
`constants/Colors`, `constants/Speech`) — deliberately NOT stubbed out:
inventing an icon library, color palette, or onboarding copy isn't state
architecture, and isn't this session's call to make blind. No changes to
`phases.ts`/`pose.ts` this pass. **Not verifiable here**: the
`onNavigationReady`/frame-health-gate fork above needs a real decision
(and device testing either way) once Youssef weighs in on it.

## v3.5 — Real OnboardingButton, bubble2->button handoff, remaining placeholders (2026-07-06)

Follow-up to v3.4: build the actual `OnboardingButton` (styled, one
`EaseView$` layer, spring slide-in-from-bottom), wire it to the mascot's
second-bubble reveal finishing, and fill in the rest of the placeholder
modules so the whole app compiles and lints clean. (Youssef made his own
edits in parallel — `RootNavigator.tsx` now reads `userState$.user.
isOnboarded` via `useValue`, and `user.ts`'s `AppUser` gained an
`isOnboarded` field — left exactly as he has them, not part of this
pass.)

**`store/onboarding.ts`**: added `buttonIn` (drives the button's own
slide-in transform — separate from `mounted`, which gates whether the
component exists in the tree at all; they're genuinely different moments
in the choreography, not redundant). Both `mounted` and `buttonIn` now
default from `hasVisitedEntry` (already built in `user.ts`) instead of a
bare `false` — a returning user's mascot never plays the intro/reveal
cinematic at all (parked mode, v3.3/v3.4), so the button needs to already
be mounted AND already in position from the very first render, no
slide-in playing for a user who's "already there."

**`driver.ts` -> button handoff**: added a one-time check right after the
existing bubble-write block — `phase.name === 'announce' && pose.
bubbleReveal >= 1 && !s.buttonInRequested` — firing `scheduleOnRN
(requestButtonIn)` (a named JS-thread trampoline, same pattern as
`requestSplashHide`) exactly once. Fires correctly under BOTH modes via
the same code path: real `'intro'` playback fires it whenever the second
bubble's text genuinely finishes revealing; `'parked'` mode fires it on
its first frame too, since v3.3's one-time full-pipeline pass already
computes `bubbleReveal=1` immediately — no mode-specific branching
needed. (For a returning user this just re-sets `buttonIn` to the same
`true` it already defaulted to — harmless.)

**`components/OnboardingButton.tsx`** (real implementation, not a
placeholder): one `EaseView$` (from `components/reactive.tsx`) driving
the slide-in — `initialAnimate`/`$animate` reading `onboarding$.buttonIn`
exactly as Youssef specified, `transition={{ type: 'spring', damping:
10, stiffness: 100, mass: 1 }}`. Deliberately ONE layer, not the
two-EaseView shadow+face 3D press effect from the reference
implementation Youssef shared for inspiration — simplified per his own
"maybe our button should be one layer... its role is to navigate between
screens for now" steer. Styling: flat, generously rounded
(`borderRadius: 28`, `borderCurve: 'continuous'` matching the mascot's
own geometry language), Nunito-Bold label, plain opacity dip on press
(no extra animated layer for that). Placeholder brand color
(`BUTTON_BLUE`) reuses the mascot's own ink color (`#0f608b`) for visual
consistency until a real palette exists.

Screen-advance logic (`useAdvanceEntryScreen`): the button sits OUTSIDE
Entry's own nested `<Stack.Navigator>` (a sibling, by Entry.tsx's own
deliberate design, so it stays visually docked across screen
transitions instead of remounting) — meaning `useNavigation()` there
resolves to the ROOT navigator, not the nested Entry stack.
`navigation.navigate('Entry', { screen: next })` is react-navigation's
own supported pattern for navigating into a nested stack from an
ancestor — used here rather than inventing ref-based plumbing. Advances
through a hardcoded `ENTRY_SCREEN_ORDER` (Welcome -> Roles -> Onboarding
-> OnboardUser); reaching the end does nothing yet — finishing
onboarding for real (mark `userState$` done, run the mascot's Reanimated
exit sequence via `exiting`, switch to Main) stays deliberately deferred,
per Youssef's own "we will implement it once onboarding is finished."
**Flagged as unverified**: the nested-navigation-state traversal is
standard react-navigation API but hasn't been eye-tested on a device
from this environment.

**Remaining placeholders** (Youssef: "add what you think could be a
placeholder for lint errors") — all clearly commented as placeholders,
not real designs/copy: `constants/Colors.ts` (`blue`, `darkTabColor`),
`constants/Speech.ts` (`STATIC_TEXTS` — placeholder French copy, since
the product is French-market per root `CLAUDE.md`, but not the real
script), `components/ui/index.tsx` (`Icon`/`IconName` — emoji stand-ins
for `books`/`schedule`/`star`, not a real icon library), `components/
onboarding/OnboardingPager.tsx` and `components/onboarding/screens/
RoleScreen.tsx` (bare placeholder views).

**Verified**: `npx tsc --noEmit -p .` — fully clean, zero errors anywhere
in the project. `npx eslint .` — zero errors; the only 47 warnings are
pre-existing Prettier/CRLF formatting nits inside `react-native-nitro-
jed/` (a separate native module's scaffolding, untouched by this or any
prior pass), not in `src/`. **Not verifiable here**: whether the button's
navigation/animation actually works correctly on a real device or
simulator — this environment can't run the app.

## v3.6 — onboarding$ moved off module-level, onto useObservable + Context (2026-07-06)

Youssef asked directly: per the `legend-state` skill's own rule ("only
data needed everywhere at app start belongs at module level"),
`onboarding$`/`spriteSpeech$` aren't truly app-global — they only exist
for the Entry flow's lifetime — so should they be `useObservable` at
component level instead of a permanent module singleton, and how does
the architecture need to adapt to make that work?

**Answer: yes, and it required a small but real redesign**, since the
naive version of "just useObservable it" breaks down once you notice
WHO actually needs to reach this state:
- `MascotScene` and `OnboardingButton` are direct JSX children of
  `Entry` — a plain prop works, no new machinery needed (legend-state's
  own "pass obs$ down, not the extracted value" rule already covers
  this).
- `WelcomeScreen`/`RolesScreen`/`OnboardingScreen` are NOT direct JSX
  children — React Navigation instantiates them from `Stack.Screen
  component={...}` registrations, so Entry.tsx has no JSX slot to hand
  them a prop through.

**Design**: `store/onboarding.ts` no longer exports a bare `observable()`
— it exports `type OnboardingState`, `createOnboardingState()` (a
factory for the initial shape, still `hasVisitedEntry`-derived exactly
as before), `OnboardingContext` (`createContext<Observable<
OnboardingState> | null>`), and `useOnboarding$()` (reads the context,
throws if called outside the provider — deliberately loud, since a
silent `null` fallback would hide a real wiring mistake). `Entry.tsx`
creates the ONE instance via `useObservable<OnboardingState>(() =>
createOnboardingState())` and is now the flow's single owner: wraps its
subtree in `<OnboardingContext.Provider value={onboarding$}>`, passes it
as a plain `onboarding$` prop to `<MascotScene>` and
`<OnboardingButton>`, and the three navigator-rendered screens call
`useOnboarding$()` instead of importing a module singleton.

**Why Context doesn't reintroduce the re-render problem the skill warns
about**: the skill's "no `useContext` for shared state" rule is about
putting the raw VALUE in context (which re-renders every consumer on
every change). What's placed in `OnboardingContext` here is the
OBSERVABLE REFERENCE itself, created once and never reassigned across
Entry's lifetime — the Provider's `value` prop literally never changes,
so it never propagates a re-render to anything. It's acting purely as
scoped dependency injection for a non-global observable that needs to
reach navigator-instantiated descendants, not as the state storage
mechanism itself — legend-state's own fine-grained subscriptions
($-props/useSelector/observer) still do all the real reactivity work
exactly as before.

**Threaded through**: `MascotScene` gained an optional `onboarding$` prop
(optional so the hook stays usable without an onboarding flow around
it — nothing else currently renders it standalone, but no reason to
force the coupling), passed straight into `useMascotDriver`'s new 4th
parameter. `driver.ts`'s `requestButtonIn` — previously a module-level
function importing the singleton — is now a hook-scoped closure defined
inside `useMascotDriver` (same established pattern this file already
uses for `activateBubble`), closing over the passed-in parameter instead
of a module import. `OnboardingButton` now takes `onboarding$` as a
required prop instead of importing it.

**A TypeScript inference gotcha found along the way**: `useObservable<T>`'s
factory overload takes `RecursiveValueOrFunction<T>`, a conditional type
(`T extends Function ? T : ...`) — passing a bare named function
reference (`useObservable(createOnboardingState)`) made TypeScript infer
`T` as the FUNCTION TYPE itself rather than its return type, even wrapped
in an inline arrow. Fixed by giving the call an explicit type argument
(`useObservable<OnboardingState>(() => createOnboardingState())`) rather
than relying on inference through the conditional type — worth knowing
for any future `useObservable`/`observable` factory-function call in
this codebase.

**Verified**: `npx tsc --noEmit -p .` — fully clean. `npx eslint .` —
zero errors (same 47 pre-existing warnings, all in `react-native-nitro-
jed/`, none in `src/`). No changes to `phases.ts`/`pose.ts` this pass —
only `driver.ts`'s function signature/parameter threading changed, which
`tsc` already validates structurally; no need to re-run the pose-math
simulation. **Not verifiable here**: same as v3.5 — needs an actual
device/simulator run to confirm the onboarding flow behaves correctly
end to end.

## v3.7 — Bugfix: mascot canvas pushed down by sibling UI (2026-07-06)

Youssef, running the real app for the first time: the mascot canvas was
being pushed to the bottom of the screen by other UI instead of
overlaying on top of it.

**Root cause**: `Scene.tsx`'s outer `View` was `{ flex: 1 }` in NORMAL
FLOW layout — a leftover assumption from when `MascotScene` (then
`MascotDevScreen`) was the ONLY thing `App.tsx` rendered (the whole
screen was the mascot). Since v3.4, `MascotScene` is mounted as a
SIBLING of Entry's own `<Stack.Navigator>` (both `flex: 1` children of
the same column `<View>` in `navigation/Entry.tsx`) — the navigator,
mounted first, claims its own space in the flex flow, and the mascot's
`flex: 1` sibling gets shoved below whatever height that left, instead
of overlaying the screen the way the whole design (corner-parked
mascot, bubble docked beside it) requires.

**Fix**: `Scene.tsx`'s container is now `position: 'absolute', top: 0,
left: 0, right: 0` instead of flex flow — an overlay, not a flex
sibling, matching how it's actually used now. Also added
`pointerEvents="none"` to the OUTER `View` (not just the `<Canvas>`,
which already had it) — an absolutely-positioned overlay spanning the
motion band would otherwise intercept touches meant for whatever's
underneath (Entry's screens, the onboarding button) within its own
bounds, even though the canvas itself already opted out. Fixed a stale
comment claiming "top-anchored via plain flow layout... no absolute
positioning needed," which was exactly the assumption that broke once
`MascotScene` stopped being the only thing on screen.

**Verified**: `npx tsc --noEmit -p .` clean. Purely a layout/style
change — no `phases.ts`/`pose.ts`/`driver.ts` logic touched. **Not
verifiable here**: whether the mascot now visually overlays correctly
alongside the Stack.Navigator and the onboarding button on a real
device — needs Youssef's own eye-test.

## v3.8 — Bugfix: splash-hide gate finally restored; button-trigger diagnostics (2026-07-06)

Youssef, running the real app: (1) the mascot briefly "blinks" visible at
screen center before sliding in from the left on first launch, and (2)
the onboarding button never slides in after bubble 2 finishes revealing.

**Bug 1 — root-caused and fixed for real.** This is the exact fork
flagged (but deliberately left alone) back in v3.4: `App.tsx` hid the
splash straight from `NavigationContainer`'s `onReady`, completely
unrelated to `appBoot$.framesSteady` (the mascot driver's own pre-play
frame-health gate). Navigation typically becomes "ready" well before the
mascot's gate finishes its warm-draw sequence (O revision 3/4 — which
deliberately shows the rig at the landing spot, i.e. screen CENTER, at
half-opacity, for a few real frames, specifically while the native
splash is STILL covering it). With splash-hide tied to navigation
instead, `playing.value` could flip true PARTWAY through that sequence —
the frame callback abandons the warm-draw mid-step (stuck showing
"center, half-opacity") and jumps straight into real playback on the
very next tick, but the display had already presented that abandoned
frame for real, no longer hidden by a splash that had already gone. THAT
was the visible "blink at center" — real playback's own
`resetPose`+`renderRideIn` then immediately recomputes the correct
offscreen-left start, which is the "then slides from left" tail.
Fixed: `App.tsx` now waits on `appBoot$.framesSteady` directly
(`useWhen`) instead of `onReady`, restoring the pre-v3.4 design this
accidentally dropped when the app moved to real navigation. `onReady`
removed from `NavigationContainer` entirely — nothing depended on it.

**Bug 2 — traced, not yet confirmed; temporary diagnostics added.**
Re-read the full chain end to end (the `phase.name === 'announce' &&
pose.bubbleReveal >= 1` check in `driver.ts`, the hook-scoped
`requestButtonIn` closure from v3.6, `onboarding$` prop threading through
`Scene.tsx`, Entry.tsx's `useObservable` creation and prop-passing) and
found nothing structurally wrong on inspection — the wiring reads
correctly. Rather than guess further blind, added TWO temporary
`__DEV__`-gated `console.log` calls (clearly marked, meant to be removed
once the real cause is found): one at the trigger site confirming
`onboarding$` is actually defined when the condition fires, one inside
`requestButtonIn` confirming it actually runs on the JS thread and
reporting `buttonIn`'s value right before the `.set(true)`. Also worth
noting: bug 1 may have been MASKING evidence about bug 2 — if `playing`
was flipping early and abandoning the warm sequence, the real playback
timeline itself could behave unpredictably in ways that don't cleanly
isolate bug 2's own cause; worth retesting bug 2 fresh now that bug 1 is
fixed, with the new logs, before assuming they're unrelated.

**Verified**: `npx tsc --noEmit -p .` clean. Bug 1's fix is a pure
JS-thread gating change (`useWhen`/`BootSplash.hide` sequencing), no
`phases.ts`/`pose.ts` math touched. **Not verifiable here**: whether bug
1 is actually resolved (needs a real device run), and bug 2's real cause
— that's exactly what the new console logs are for; report back what
they print on the next test run.
