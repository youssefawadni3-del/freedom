// Pure-timeline contract test (V2_ROADMAP.md workstream E.1): "parked"
// start mode works by evaluating this exact timeline at elapsed=TOTAL_MS
// instead of elapsed=0 (see driver.ts's startAt handling). This test locks
// in that evaluating TOTAL_MS produces the same settle pose the driver
// writes once real motion has finished — if choreography changes ever
// break this, parked/no-intro mode would silently start showing the wrong
// pose with no other signal.
import { PHASES, TOTAL_MS } from '../phases';
import { createPose, resetPose, cornerX, cornerY, type Stage } from '../pose';

// Mirrors driver.ts's frame-callback phase-resolution loop exactly.
// Duplicated here rather than extracted into a shared helper — the hot
// path's version is written to allocate nothing per frame (out-parameter
// style), and bending that shape just to share code with a test that runs
// once isn't worth it. Update both places together if this logic changes.
function resolvePhaseAt(elapsed: number) {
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
  return { phase, u, localT };
}

const STAGE: Stage = { width: 400, height: 800, pixelRatio: 3 };

test('timeline evaluated at TOTAL_MS lands on announce at u=1', () => {
  const { phase, u } = resolvePhaseAt(TOTAL_MS);
  expect(phase.name).toBe('announce');
  expect(u).toBe(1);
});

test('timeline evaluated at TOTAL_MS produces the exact settle pose, bubble 2 fully revealed, mouth closed', () => {
  const { phase, u, localT } = resolvePhaseAt(TOTAL_MS);
  const pose = createPose();
  resetPose(pose);
  phase.render(pose, u, localT, STAGE);

  expect(pose.x).toBe(cornerX(STAGE));
  expect(pose.y).toBe(cornerY(STAGE));
  expect(pose.legFold).toBe(1);
  expect(pose.limbScale).toBe(0);
  expect(pose.tilt).toBe(0);
  // V2_ROADMAP.md workstream N: this is what startAt:'parked' actually
  // renders on the very first frame for a returning user — bubble 2
  // already fully popped/revealed, no animation, mouth already closed.
  expect(pose.bubblePop).toBe(1);
  expect(pose.bubbleReveal).toBe(1);
  expect(pose.openProgress).toBe(0);
});

test('elapsed past TOTAL_MS (defensive) still produces the same settled state', () => {
  const { phase, u, localT } = resolvePhaseAt(TOTAL_MS + 5000);
  const pose = createPose();
  resetPose(pose);
  phase.render(pose, u, localT, STAGE);

  expect(pose.x).toBe(cornerX(STAGE));
  expect(pose.y).toBe(cornerY(STAGE));
  expect(pose.legFold).toBe(1);
  expect(pose.limbScale).toBe(0);
  expect(pose.bubblePop).toBe(1);
  expect(pose.bubbleReveal).toBe(1);
});
