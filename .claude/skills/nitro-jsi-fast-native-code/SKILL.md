---
name: nitro-jsi-fast-native-code
description: "Use this skill when writing or reviewing native method bodies inside react-native-nitro-jed, designing a new Nitro method/interface signature, or deciding whether a piece of native functionality should be a stateless shared HybridObject vs a stateful per-instance one (like react-native-mmkv's `new Storage()`). Covers manual string-handling patterns in hot C++ paths and the singleton-vs-factory-instance decision. Trigger before adding a new native method or a new HybridObject class to react-native-nitro-jed."
---

# Nitro / JSI: Fast Native Code Patterns

Distilled from Margelo's two-part "Make JSI Run Faster" series. Paraphrased notes — fetch the originals directly for full benchmarks if network access is available and more depth is needed.

## What Nitro already solves — don't re-derive this

Nitro's codegen already gives you the JSI-level wins these posts open with: `HybridObject`s are backed by `jsi::NativeState` (not `HostObject`+property-string dispatch), and `PropNameID`s / enum dispatch tables are cached and hashed at codegen time. None of that is something to hand-write. The two things below are the parts Nitro genuinely leaves to you — API/interface design and what you do inside a method body.

## 1. Manual string handling in hot native method bodies

This only matters where you're doing real work inside a `HybridObject` method — not for one-off/setup calls, but anything that runs per-frame, per-gesture-sample, or per-batch-item.

- **Avoid heap-allocating strings in a loop.** Repeated `std::string` concatenation (`+=`) reallocates and copies as it grows. If you're building something bounded in size (a short key, a formatted label), prefer a fixed-size stack buffer (`std::array<char, N>` + `snprintf` or `std::to_chars`) over `std::string` concatenation.
- **Prefer `std::to_chars` over `std::to_string`/`snprintf` for number→string conversion.** `std::to_string` and stream-based formatting carry locale and allocation overhead that `to_chars` avoids — relevant anywhere you're stringifying node IDs, coordinates, or coefficients on a hot path.
- **Match the JSI string constructor to the actual encoding, don't default to UTF-8.** `jsi::String::createFromAscii` skips the UTF-8 validation/conversion work that `createFromUtf8` does. If the C++ string is guaranteed ASCII (node-type tags, enum labels, internal keys), use `createFromAscii`. Reserve `createFromUtf8` for genuinely non-ASCII content (actual French text — accented characters, math symbol labels shown to the user).
- **`reserve()` before building incrementally.** If a string is assembled piece-by-piece (e.g. serializing a list of AST nodes into one payload), reserve capacity upfront based on an estimated size to avoid repeated reallocation as it grows.
- **The cheapest string optimization is not crossing the boundary as a string at all.** Before optimizing *how* a string crosses JS↔native, check whether it needs to cross as a string at all — node-type/discriminator values that are really enums should cross as numbers (see below), not strings, regardless of how well the string itself is built.

*(Data-shape choices for returning bulk numeric data — array-of-objects vs flat array vs `ArrayBuffer` — are a related but separate concern; already covered in an earlier discussion, not repeated here.)*

## 2. Stateless singleton method vs stateful per-instance object

Nitro doesn't default to a singleton model the way Turbo Modules do (where every native method is effectively static) — every `HybridObject` is just a C++ class, so both a shared-singleton and a `new`-able stateful instance are equally natural. The choice is deliberate, made per feature:

**Decision rule:** does the method's result depend on anything beyond its arguments — i.e. is there real state that must persist *between* calls? If no → stateless singleton. If yes → factory + instance.

### a) Stateless / singleton style
One shared `HybridObject` instance registered once in the `HybridObjectRegistry`, exposed to JS as a single object (e.g. `NitroModules.createHybridObject<Math>('Math')` or a top-level exported constant). Every method is a pure function of its arguments — no instance identity matters.

- Fits: math engine parse/canonicalize/AST operations — the same computation regardless of "which instance," no state to carry between calls.

### b) Factory + stateful instance style (the `new Storage()` pattern)
This is how `react-native-mmkv` gets `new MMKV({...})` on the JS side: a separate **Factory `HybridObject`** is registered (via `HybridObjectRegistry::registerHybridObjectConstructor`) whose only job is to construct a *new* native C++ object per JS call. That returned object is a real instance holding genuine member state — open handles, cached data, an in-progress buffer — and its lifetime is tied to the JS object holding the reference (released via the `HybridObject`'s `shared_ptr` when JS drops it).

```cpp
// Factory registered once — its job is only to construct instances
HybridObjectRegistry::registerHybridObjectConstructor(
  "MyStoreFactory",
  []() { return std::make_shared<HybridMyStoreFactory>(); }
);

// Each JS `new Store(id)` call produces a fresh instance with its own state
class HybridMyStore: public HybridMyStoreSpec {
public:
  explicit HybridMyStore(std::string id): HybridObject(TAG), _id(id) {}
  void pushSample(double value) { _buffer.push_back(value); } // real persisted state
  std::vector<double> flush() { auto out = _buffer; _buffer.clear(); return out; }
private:
  std::string _id;
  std::vector<double> _buffer;
};
```

- Fits: anything that currently passes a whole buffer across the boundary on every call when it's really an ongoing session — e.g. a gesture-recording session that accumulates samples over time and gets explicitly flushed/closed, rather than a stateless call reconstructing everything each time. Worth auditing the gesture recording/replay path against this pattern specifically.

## Sources

- Margelo — "Part 1: How to Make Pure JSI Code Faster in React Native": https://blog.margelo.com/make-jsi-run-faster
- Margelo — "Part 2: Making JSI Faster with More Efficient Data Structures": https://blog.margelo.com/make-jsi-run-faster-2
- Nitro Modules — Hybrid Objects & Factory pattern reference: https://nitro.margelo.com/docs/nitro-modules
- Nitro vs Turbo Modules comparison (singleton vs Hybrid Object model): https://nitro.margelo.com/docs/resources/comparison