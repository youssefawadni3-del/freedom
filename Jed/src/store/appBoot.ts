// Boot-sequencing flags, merged into ONE observable (Youssef: avoid
// creating extra proxies for two flags that only ever matter together,
// during the same short boot window — they used to be two separate
// top-level observables in src/state.ts).
//
// Both fields are set exactly once each, by their respective single
// owners:
//   - framesSteady: the mascot driver (driver.ts), once its pre-play
//     frame-health gate (V2_ROADMAP.md workstream O) confirms the UI
//     thread is delivering healthy frames (or its hard timeout elapsed).
//   - splashHidden: App.tsx, once bootsplash.hide()'s fade promise
//     resolves (deliberately set at fade START in that effect, not
//     after — see App.tsx's own comment for why).
// Consumers (App.tsx, Scene.tsx) only ever READ these; nothing else sets
// them. Module-level per the legend-state skill's rule — genuinely
// needed at app start, not screen/component state.
import { observable } from '@legendapp/state';

export const appBoot$ = observable({
  framesSteady: false,
  splashHidden: false,
});
