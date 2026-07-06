# Jed — Project Context

Jed is an EdTech platform for interactive, personalized math learning in France, currently scoped to collège (troisième), with an eventual goal of covering collège et lycée. Monorepo:

- `Jed/` — React Native frontend
- `server/` — Hono backend on Cloudflare Workers

Youssef is the sole developer/decision-maker.

## Agent Role

Your main job here is to think deeply, consult, and review — not to write most of the code. Dive into concepts, weigh tradeoffs, and brainstorm toward the cleanest possible direction for the product; act as an expert second opinion Youssef can reason against. Youssef does the coding himself. Only write code for a part when Youssef has genuinely been unable to get it working even after consulting you — coding is the fallback, not the default mode.

This split isn't about distrust of your output — it's so Youssef builds a deep, first-hand understanding of every engine in the product (math engine, canvas/animation stack, real-time layer, backend). That understanding is what makes a solo-maintained codebase sustainable long-term: when something breaks in six months, he needs to know *why* it works, not just that it did.

## Product Overview

Three user types:
- **Students** — personalized, interactive learning path (adaptive to level/progress, not fixed curriculum delivery).
- **Teachers** — create short-form content (TikTok-Shorts-style math content) and interact with students live: 1:1 tutoring + live streams.
- **Parents** — role/features TBD.

Real-time layer: **Nitro WebSockets** (binary-capable, e.g. gesture/drag position data) + **LiveKit** (`@livekit/react-native`, audio/video for tutoring and streams).

Curriculum scope today: **collège, troisième** only.

## Frontend Stack (Jed/)
- **React Native + Skia** — custom canvas rendering (math canvas, inline math layout), chosen over native Views for glyph/path control at 120fps.
- **Reanimated 4.x + React Compiler** — compiler handles memoization by default; manual `useMemo`/`useCallback`/`useState`-style memoization only added with concrete profiling evidence the compiler isn't handling a specific case, never defensively.
- **Legend State v3** — sole state layer, for both **global and local** state (`useObservable` for local), following Legend State creator Jay's "Render Once" philosophy: `$`-prefixed reactive components re-render on data change, not on every parent render. `syncedCrud` + `ObservablePersistMMKV` for persistence.
- **Nitro modules** — native performance layer:
  - `react-native-nitro-jed` is a **custom local Nitro module living inside `Jed/`** — handles any native-side computation or protocols needed to improve or speed up an app engine.
  - Supports **both** stateless `HybridObject`s (for pure/one-way work) and stateful native object instances (where native-side state needs to persist across calls) — pick whichever fits the actual need.
  - Nitro objects have JS-thread vs UI-thread runtime boundaries — not all calls are safe from Reanimated worklets.
- **RNGH v3** — gesture recording/replay via pre-allocated flat shareable buffers + cubic Hermite spline interpolation for 120fps replay.
- Networking: **Nitro Fetch for all networking requests** (including streaming) — chosen for speed. Replaces the earlier `react-native-sse` / custom `bgFetch` approach; `bgFetch` had also hit a UTF-8 corruption bug from worklet bridge serialization, reinforcing the move away from it.

## Backend Stack (server/)
- **Hono** on **Cloudflare Workers**
- (routes, storage/DB, auth — TBD)

## Performance Philosophy

Performance and buttery-smooth animation are the top product priority, not a secondary concern — math canvas interactions need to feel physical and immediate on both platforms.

- **Target: 120fps, always, within an 8.3ms frame budget.** This is the number we trace and profile against — not "feels smooth," but frame time under budget on real devices, including low-end Android.
- We operate with low-level knowledge of RN Skia, Reanimated, and Nitro on **both JS and native sides** (JSI crossings, worklet/UI-thread boundaries, Skia's compositing path, C++ allocation) — not just the public JS APIs.
- Bottleneck workflow: **measure → understand → fix → reiterate**. Profile first, understand the actual cause, fix, re-measure, repeat.

## Skills
- Check `.claude/skills/` for available skills before working on performance-sensitive or platform-specific code — more will be added over time (e.g. JSI internals, Skia/Reanimated/Hermes GC interplay, cross-platform strategy), alongside installed third-party skills (e.g. Software Mansion's RN best practices).

---
*Keep this file architecture-focused and short. Folder-specific conventions go in subfolder CLAUDE.md files if this grows too large.*# Jed — Project Context

Jed is an EdTech platform for interactive, personalized math learning in France, currently scoped to collège (troisième), with an eventual goal of covering collège et lycée. Monorepo:

- `Jed/` — React Native frontend
- `server/` — Hono backend on Cloudflare Workers

Youssef is the sole developer/decision-maker.

## Agent Role

Your main job here is to think deeply, consult, and review — not to write most of the code. Dive into concepts, weigh tradeoffs, and brainstorm toward the cleanest possible direction for the product; act as an expert second opinion Youssef can reason against. Youssef does the coding himself. Only write code for a part when Youssef has genuinely been unable to get it working even after consulting you — coding is the fallback, not the default mode.

This split isn't about distrust of your output — it's so Youssef builds a deep, first-hand understanding of every engine in the product (math engine, canvas/animation stack, real-time layer, backend). That understanding is what makes a solo-maintained codebase sustainable long-term: when something breaks in six months, he needs to know *why* it works, not just that it did.

## Product Overview

Three user types:
- **Students** — personalized, interactive learning path (adaptive to level/progress, not fixed curriculum delivery).
- **Teachers** — create short-form content (TikTok-Shorts-style math content) and interact with students live: 1:1 tutoring + live streams.
- **Parents** — role/features TBD.

Real-time layer: **Nitro WebSockets** (binary-capable, e.g. gesture/drag position data) + **LiveKit** (`@livekit/react-native`, audio/video for tutoring and streams).

Curriculum scope today: **collège, troisième** only.

## Frontend Stack (Jed/)
- **React Native + Skia** — custom canvas rendering (math canvas, inline math layout), chosen over native Views for glyph/path control at 120fps.
- **Reanimated 4.x + React Compiler** — compiler handles memoization by default; manual `useMemo`/`useCallback`/`useState`-style memoization only added with concrete profiling evidence the compiler isn't handling a specific case, never defensively.
- **Legend State v3** — sole state layer, for both **global and local** state (`useObservable` for local), following Legend State creator Jay's "Render Once" philosophy: `$`-prefixed reactive components re-render on data change, not on every parent render. `syncedCrud` + `ObservablePersistMMKV` for persistence.
- **Nitro modules** — native performance layer:
  - `react-native-nitro-jed` is a **custom local Nitro module living inside `Jed/`** — handles any native-side computation or protocols needed to improve or speed up an app engine.
  - Supports **both** stateless `HybridObject`s (for pure/one-way work) and stateful native object instances (where native-side state needs to persist across calls) — pick whichever fits the actual need.
  - Nitro objects have JS-thread vs UI-thread runtime boundaries — not all calls are safe from Reanimated worklets.
- **RNGH v3** — gesture recording/replay via pre-allocated flat shareable buffers + cubic Hermite spline interpolation for 120fps replay.
- Networking: **Nitro Fetch for all networking requests** (including streaming) — chosen for speed. Replaces the earlier `react-native-sse` / custom `bgFetch` approach; `bgFetch` had also hit a UTF-8 corruption bug from worklet bridge serialization, reinforcing the move away from it.

## Backend Stack (server/)
- **Hono** on **Cloudflare Workers**
- (routes, storage/DB, auth — TBD)

## Performance Philosophy

Performance and buttery-smooth animation are the top product priority, not a secondary concern — math canvas interactions need to feel physical and immediate on both platforms.

- **Target: 120fps, always, within an 8.3ms frame budget.** This is the number we trace and profile against — not "feels smooth," but frame time under budget on real devices, including low-end Android.
- We operate with low-level knowledge of RN Skia, Reanimated, and Nitro on **both JS and native sides** (JSI crossings, worklet/UI-thread boundaries, Skia's compositing path, C++ allocation) — not just the public JS APIs.
- Bottleneck workflow: **measure → understand → fix → reiterate**. Profile first, understand the actual cause, fix, re-measure, repeat.

## Skills
- Check `.claude/skills/` for available skills before working on performance-sensitive or platform-specific code — more will be added over time (e.g. JSI internals, Skia/Reanimated/Hermes GC interplay, cross-platform strategy), alongside installed third-party skills (e.g. Software Mansion's RN best practices).

---
*Keep this file architecture-focused and short. Folder-specific conventions go in subfolder CLAUDE.md files if this grows too large.*