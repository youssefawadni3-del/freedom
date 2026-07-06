---
name: rn-skia-performance
description: "Use this skill when debugging jank, dropped frames, or animation stutter in Jed's Skia canvas — on either platform. Covers why a mathematically-correct animation can still look janky, how to diagnose it, and concrete fixes. Cross-platform techniques (self-dirtying Skia redraw loops, keeping React state off the canvas, avoiding per-frame allocations) are clearly separated from Android-only techniques (SurfaceView vs TextureView, gfxinfo/Perfetto tooling). Trigger this before guessing at animation performance fixes — measure first."
---

# RN Skia Performance

Distilled mainly from Margelo's "Chasing a Phantom Jump" post on a low-end Android device — but most of what it uncovered isn't actually Android-specific, it just happened to surface there first because low-end Android has the tightest margins. Sections below are labeled by scope. Paraphrased notes; fetch the source directly for full detail/benchmarks.

## Core mental model (cross-platform)

"Smooth" is about frame **cadence**, not the correctness of the position curve. An animation can be perfectly monotonic (no overshoot, no jump in the math) and still visibly jank if a handful of frames take longer than the frame budget to render — the display just holds the previous frame a bit longer, and the eye reads that hitch, not the curve.

- 120Hz budget: 8.3ms/frame. 60Hz: 16.6ms/frame. Code that "gets away with it" at 60Hz can blow straight through the 120Hz budget — this applies equally on iOS ProMotion and Android high-refresh devices.
- **Diagnostic principle that separates "bug in the math" from "per-frame cost":** temporarily force the display down to 60Hz and re-run the same interaction. If jank collapses, the per-frame work is roughly fixed-cost and just doesn't fit in the tighter 120Hz window — the fix is to make each frame cheaper, not to touch the animation math. (Mechanism to force this is platform-specific — see Android section below; on iOS this can be done via Settings > Accessibility > Motion, or by capping frame rate in an Instruments trace.)
- **Don't trust low-fps screen recording tools for high-refresh verification** — `adb screenrecord` on Android and QuickTime screen recording on iOS both cap out well under 120fps and aren't vsync-aligned, so they can alias real 120Hz jank into looking smooth on the recording even when it's visible live on-device.

## Self-dirtying Skia redraw loops (cross-platform — react-native-skia library behavior)

`usePathValue` / `usePathInterpolation` build a `useDerivedValue` whose worklet reads its own output path *and* calls `notifyChange` on it — a self-sustaining redraw loop. This is a `react-native-skia` library behavior, not platform-specific. It stays dormant while nothing else is animating, but **any unrelated infinite `withRepeat(-1)` animation elsewhere in the app** (a pulsing dot, a breathing logo) keeps Reanimated's frame loop alive and revives every one of these self-loops app-wide, including on offscreen/logically-unmounted canvases, on both platforms.

Fix: replace with a buffer-mutation `useDerivedValue` that returns a **stable reference** so it never self-notifies:

```tsx
const pathBuffer = useSharedValue(Skia.Path.Make());
const path = useDerivedValue<SkPath>(() => {
  "worklet";
  const p = pathBuffer.value;
  p.reset();
  // ...mutate p with the same geometry...
  return p; // same reference every run — no self-loop
});
```

Caveat: if a consumer reads this path's `.value`, it must also read a co-animating shared value in the same worklet, or it won't re-run in lockstep (since the path itself never notifies on its own anymore).

## Keep React state off the canvas (cross-platform)

Every React commit that touches a Skia canvas forces `Container.redraw()` — a walk of the *entire* scene tree, with each animated node paying its own `runOnUISync`. On a ~150-node canvas this can be a meaningful chunk of the JS frame budget per redraw, on either platform, so avoid triggering it for anything that isn't a real visual change:

- **Don't bridge per-frame worklet state through React** (`useState` + `runOnJS` from a worklet triggers a full Fabric commit). Drive gating/threshold logic imperatively from the worklet instead, e.g. via `useAnimatedReaction` + an imperative ref call, skipping the React commit entirely.
- **Key memos on content, not object identity.** A store/fetch action that mints a fresh object every poll (even with identical contents) will cascade through `useMemo([obj])` → new array reference → `React.memo` prop-identity failure → canvas re-render, even though nothing actually changed.

## Avoid per-frame allocations (cross-platform)

`useDerivedValue`s that build and return a fresh array/object every run allocate heavily under animation — the Hermes GC pauses this causes are usually invisible during fast motion but very visible during a slow settle/subpixel phase, on either platform (Hermes runs the same on iOS and Android). Prefer allocating a stable buffer once and mutating it in the worklet (same pattern as the path fix above). Also worth knowing: Skia's blur/paint caches are keyed on exact parameter values (e.g. `(blurRadius, color)`), so animating those as unquantized floats misses the cache every frame — quantize to a small step count if the visual difference is imperceptible.

## Android-specific: SurfaceView vs TextureView

By default, `react-native-skia`'s `<Canvas>` backs onto a `TextureView` **on Android** (iOS backs onto `CAMetalLayer` and doesn't have this problem at all). That means the GPU touches the canvas 2–3 times *every frame*: Skia renders into a `SurfaceTexture`, HWUI binds/samples that texture into the app's window buffer (a real per-frame texture upload), then SurfaceFlinger composites the window. This is real, well-documented Android compositing behavior, not a library bug.

Switching the canvas to `opaque` makes it a `SurfaceView` instead — its own dedicated SurfaceFlinger layer that the Hardware Composer can scan out directly as a display overlay, skipping GPU compositing for that layer entirely.

```tsx
<Canvas opaque={Platform.OS === "android"}>
```

Tradeoffs of `opaque`/SurfaceView:
- It's opaque and doesn't blend/transform like a normal view — paint your own background as the bottom Skia layer.
- Z-order matters: the canvas should render first (lowest z) in its host, since a SurfaceView occludes anything drawn *behind* it; siblings drawn after it still composite normally on top.

**Check this first** on any fullscreen or frequently-redrawn Android Skia canvas before chasing anything else — it's typically worth more than every other Android fix combined.

## Android-specific: diagnosing what's actually slow

Different costs are visible to different tools — no single profiler tells the whole story:

- **`adb shell dumpsys gfxinfo <pkg> framestats`** — frame pacing percentiles and a breakdown bucket (e.g. "slow bitmap uploads") for *why* frames were slow. Good first pass for GPU/compositing costs. Note: it attributes a frame's total time to whichever phase finished last, so a label can overstate itself — corroborate with the 60Hz toggle above.
- **Perfetto (`gfx` category)** — thread-level timeline; look for the RenderThread staying pinned with no idle gaps vs. a healthy rhythmic burst-per-frame pattern. `FrameTimeline` marks exactly which frames missed deadline, but only works on TextureView-backed canvases — once you've moved to SurfaceView, fall back to `gfxinfo` / `dumpsys SurfaceFlinger --layers`.
- **Hermes sampling profiler over CDP** (cross-platform tool, but the specific gotcha below shows up wherever the JS thread is the bottleneck) — for JS-thread cost that's invisible to the system tracer entirely. Specifically: `runOnUISync` (JS thread blocks waiting on the UI thread) and Hermes internals emit no atrace slices, so a JS thread pinned at high CPU with an empty-looking Perfetto trace usually means this.
- **`React.memo` comparator logging** (cross-platform) — cheapest way to catch prop-identity churn that re-triggers a canvas redraw. Log which prop failed `Object.is` inside the comparator during a dev repro.

*(iOS-specific profiling — Instruments' Time Profiler and Core Animation traces — isn't covered here in depth yet since the source material is Android-focused. Add notes here as they're learned.)*

## Workflow note: automating the bisection (cross-platform)

When several components/subsystems could all be contributing to jank, hand-bisecting via rebuild/reinstall/re-run cycles is slow and drift-prone. A pattern worth reusing: give each candidate a module-scope kill flag (`if (PERF_DISABLE_X) return null` as the very first line, before any hooks — safe because a module const is stable across renders), then script/automate build → replay → measure → record across candidates to get a ranked table instead of one hypothesis at a time. Keep the *judgment* (which deltas actually matter vs. which are small-but-irrelevant) manual — automate the loop, not the verdict.

## Sources (fetch directly for full detail/benchmarks)

- Margelo — "Chasing a Phantom Jump: How We Made Pingo's Animations Smooth on Low-End Android": https://blog.margelo.com/profiling-skia-reanimated-low-end-android
- Margelo — Discord React Native New Architecture performance deep dive (Reanimated internals, Fabric Shadow Tree): https://blog.margelo.com/margelo-discord-react-native-performance
- Software Mansion — Reanimated official performance guide: https://docs.swmansion.com/react-native-reanimated/docs/guides/performance/