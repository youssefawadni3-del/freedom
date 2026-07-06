---
name: rn-skia-render-animate-playbook
description: "Use this skill BEFORE writing or reviewing any RN Skia rendering or animation code in Jed — new canvas features, drag/drop interactions, reveal animations, sprites, cards, math term rendering. This is the proactive cross-platform design checklist: what owns each layer, retained vs immediate mode, where state ends and shared values begin, what to cache, matrix vs array patterns, text/paragraph handling, which effects to avoid mid-motion. For diagnosing an already-measured performance issue, use rn-skia-performance instead. For native/JSI code inside react-native-nitro-jed, use nitro-jsi-fast-native-code instead."
---

# RN Skia 120fps Playbook

Authored playbook (Youssef), refined against Margelo's "Chasing a Phantom Jump" deep dive (https://blog.margelo.com/profiling-skia-reanimated-low-end-android). Go through this whenever starting or reviewing a Skia render/animation feature — it's a design checklist, not a debugging guide.

## 1. Start With Ownership

Decide what owns each layer before writing anything:

```
React/Legend state    -> semantic data and target layout
Shared values/worklets -> live motion
Skia retained tree     -> drawable UI structure
Picture/Image cache    -> static complexity
Native compositor      -> final layer composition
```

## 2. Keep Frames Boring

A good frame only does:

```
read shared values
mutate numbers
apply Skia updates
draw
```

Avoid per-frame:

```
React renders
conditional mounts
Skia tree re-recording
new transform arrays
path/paragraph rebuilding
texture uploads
blur/filter/shadow changes
```

## 3. Android First

For fullscreen Skia:

```tsx
<Canvas opaque={Platform.OS === "android"} />
```

Use only when Skia owns the background. This flips the canvas from `SkiaTextureView` to `SkiaSurfaceView` — Android moves it off per-frame GPU texture compositing and onto a dedicated Hardware Composer overlay plane instead. This single prop is typically worth more than every other Android fix combined.

Two things that come with it, non-negotiable:
- The canvas must own its full backdrop (paint the page background as the bottom Skia layer) — a SurfaceView is opaque and doesn't blend like a normal view.
- **The canvas must render first / lowest z in its host.** A SurfaceView occludes anything drawn *behind* it in z-order; siblings drawn *after* it composite on top normally as usual. Get the order backwards and content silently disappears behind the canvas.

iOS doesn't have this problem — Skia backs onto `CAMetalLayer` there, which composites without the per-frame texture-copy dance. Don't spend time chasing an equivalent iOS fix; there isn't one needed.

## 4. Retained Mode By Default

Use retained Skia for UI:

```
math terms
cards
sprites
speech bubbles
drag/drop interactions
```

Immediate mode only when you knowingly want a custom renderer with manual batching, hit testing, layout, and z-order.

## 5. Semantic Unit = Group

For clusters:

```
term
card
eye
sprite
bubble
```

Use:

```tsx
<Group matrix={stableMatrix}>
  {/* local children */}
</Group>
```

Children stay in local coordinates.

## 6. Matrix For Cluster Motion

Allocate once, mutate in worklet:

```
m.identity()
m.translate(x, y)
m.scale(...)
```

Avoid:

```tsx
useDerivedValue(() => [{ translateX }, { translateY }])
```

A fresh array every run is a per-frame allocation — same class of cost the Margelo post traces back to Hermes GC pauses during the settle phase of a spring.

## 7. Scalar For Tiny Internals

Use scalar props for individual primitive changes:

```
Circle cx/cy
Rect x/y/width/height
opacity
path trim
sign/core gap
```

## 8. State Only At Boundaries

Use React/Legend state for:

```
AST changes
step advance/back
new text content
new layout target
cache invalidation
```

Use shared values for:

```
drag
drop animation
scroll
highlight
bubble reveal
term matrices
active/inactive visual state
```

Bridging a per-frame worklet gate through React state (`useState` + `runOnJS`) forces a React commit and a full canvas re-record on every crossing — drive it imperatively from the worklet instead (`useAnimatedReaction` + an imperative call).

## 9. Do Not Conditional Render During Motion

Prefer mounted nodes with animated:

```
opacity
matrix
clip
size
```

Commit semantic tree changes before/after animation, not during.

## 10. Cache Static Complexity

```
Picture -> static vector complexity
Image/texture -> static pixels moved/scrolled often
Atlas -> many repeated static sprites
```

Keep live/mutable parts retained, not baked into the cache.

## 11. Text And Paragraphs

Build paragraphs when text/layout changes, not per frame. For reveal:

```
prebuild lines
one revealProgress shared value
line-by-line clip/opacity
```

Avoid paragraph builder mutation inside the animation loop.

## 12. Avoid Expensive Effects In Motion

Avoid or pre-render:

```
blur
shadow
mask
image filter
saveLayer
complex clips
```

If unavoidable, quantize values to reduce cache misses — Skia's blur/paint caches are keyed on exact parameter values (e.g. `(blurRadius, color)`), so an unquantized float that changes every frame misses the cache every time.

## 13. Picture vs Texture

```
Picture: less memory, vector replay, good for static complex UI.
Texture: fastest draw, more memory, can blur, tile large scenes.
```

## 14. Parent Native Transforms

A parent RN/native transform can move the whole canvas without Skia tree re-recording. Test carefully with Android `SurfaceView`/`opaque`, since SurfaceView has special z/transform behavior (see point 3).

## 15. Measure Like Margelo

Profile release builds only — dev builds don't reflect real per-frame cost. For the full diagnostic toolkit (gfxinfo, Perfetto/FrameTimeline, Hermes sampling profiler, the 60Hz-vs-120Hz bisection trick, `React.memo` comparator logging — split by cross-platform vs Android-only), see `.claude/skills/rn-skia-performance/SKILL.md`. Quick summary of what to look for:

```
slow bitmap uploads
RenderThread saturation
JS thread runOnUISync / recorder work
React commits during animation
Hermes GC during settle
texture upload spikes
```

When the suspect list is long, bisect by giving each candidate a module-scope kill flag (`if (PERF_DISABLE_X) return null`, before any hooks) and measuring each in isolation — automate the build/measure loop, keep judgment about what actually matters human.

## Golden Rule

```
If it changes meaning, use state.
If it changes pixels during motion, use shared values.
If it does not change, cache it.
If it repeats, batch it.
If it is fullscreen Android, respect the compositor.
```