//the retained Skia tree — dumb bindings onto the driver's shared values.
//No hooks, no derived values, no computation: the driver (driver.ts) is
//the single writer of everything animated here; this file only mounts
//the nodes once and binds props (census shape: zero useDerivedValue,
//zero per-frame allocation in the render layer).
import { Circle, FitBox, Group, Line, Oval, Paragraph, Path, Rect, RoundedRect, rect, vec } from '@shopify/react-native-skia';
import { BUBBLE_FILL, BUBBLE_STROKE, BUBBLE_STROKE_WIDTH, BUBBLE_TEXT_X, BUBBLE_TEXT_Y } from './bubbles';
import {
  BODY_PATH,
  BROW_PATH,
  COLORS,
  EYELID_WIDTH,
  EYELID_X,
  EYELID_Y,
  EYE_WHITES_CLIP,
  HIP_Y,
  JAW_PATH,
  LEFT_ARM_RECT,
  LEFT_EYE_OUTLINE_RECT,
  LEFT_EYE_WHITE_RECT,
  LEFT_HAND,
  LEFT_HIGHLIGHT,
  LEFT_HIP_X,
  LEFT_PUPIL_RECT,
  MASCOT_VIEWBOX,
  NOSE_PATH,
  OUTLINE_WIDTH,
  PENCIL_ERASER_FILL,
  PENCIL_H,
  PENCIL_OFFSET_X,
  PENCIL_SILHOUETTE,
  PENCIL_TIP_GRAPHITE,
  PENCIL_TIP_WOOD,
  PENCIL_TOP,
  PENCIL_Y,
  RIGHT_ARM_RECT,
  RIGHT_EYE_OUTLINE_RECT,
  RIGHT_EYE_WHITE_RECT,
  RIGHT_HAND,
  RIGHT_HIGHLIGHT,
  RIGHT_HIP_X,
  RIGHT_PUPIL_RECT,
  SMILE_PATH,
  TONGUE_RECT,
} from './geometry';
import type { MascotBindings } from './driver';
import { HOST_BOX_H, HOST_BOX_W } from './pose';

type RigProps = {
  bindings: MascotBindings;
};

const LEFT_HIP = vec(LEFT_HIP_X, HIP_Y);
const RIGHT_HIP = vec(RIGHT_HIP_X, HIP_Y);
// FitBox src/dst share the same aspect by construction (both derive from
// MASCOT_VIEWBOX x MASCOT_SCALE — see pose.ts), so this is a pure
// uniform scale: no letterboxing, and one px-per-mascot-unit factor
// everywhere.
const FIT_SRC = rect(MASCOT_VIEWBOX.x, MASCOT_VIEWBOX.y, MASCOT_VIEWBOX.width, MASCOT_VIEWBOX.height);
const FIT_DST = rect(0, 0, HOST_BOX_W, HOST_BOX_H);
// Static (V2_ROADMAP.md workstream J): the pencil no longer counter-
// translates to stay pinned during the dismount, so its position never
// changes — a plain constant instead of a SharedValue (one fewer SV, one
// fewer per-frame write).
const PENCIL_TRANSFORM = [{ translate: [PENCIL_OFFSET_X, 0] as [number, number] }];

function Arm({
  transform,
  rectDef,
  hand,
}: {
  transform: MascotBindings['leftArmTransform'];
  // No opacity prop (either arm): both are always fully opaque, vanishing
  // only via transform (occlusion for the left arm, scale-to-floor for
  // the right — see driver.ts's USE_LIMB_OPACITY comment) — never a
  // saveLayer for either.
  rectDef: { x: number; y: number; width: number; height: number; r: number };
  hand: { cx: number; cy: number; r: number };
}) {
  return (
    <Group transform={transform}>
      <RoundedRect {...rectDef} color={COLORS.sky} />
      <RoundedRect {...rectDef} style="stroke" strokeWidth={OUTLINE_WIDTH} color={COLORS.ink} />
      <Circle cx={hand.cx} cy={hand.cy} r={hand.r} color={COLORS.sky} />
      <Circle cx={hand.cx} cy={hand.cy} r={hand.r} style="stroke" strokeWidth={OUTLINE_WIDTH} color={COLORS.ink} />
    </Group>
  );
}

// One leg = two round-capped Line pairs (outer ink, inner sky) + a foot
// oval. Hips are static; knee/ankle/foot bind straight to the driver's
// point/rect buffers.
function Leg({
  hip,
  knee,
  ankle,
  footRect,
}: {
  hip: ReturnType<typeof vec>;
  knee: MascotBindings['leftKnee'];
  ankle: MascotBindings['leftAnkle'];
  footRect: MascotBindings['leftFootRect'];
}) {
  return (
    <Group>
      <Line p1={hip} p2={knee} style="stroke" strokeWidth={20} strokeCap="round" color={COLORS.ink} />
      <Line p1={knee} p2={ankle} style="stroke" strokeWidth={20} strokeCap="round" color={COLORS.ink} />
      <Line p1={hip} p2={knee} style="stroke" strokeWidth={10} strokeCap="round" color={COLORS.sky} />
      <Line p1={knee} p2={ankle} style="stroke" strokeWidth={10} strokeCap="round" color={COLORS.sky} />
      <Oval rect={footRect} color={COLORS.sky} />
      <Oval rect={footRect} style="stroke" strokeWidth={OUTLINE_WIDTH} color={COLORS.ink} />
    </Group>
  );
}

function Face({ bindings }: { bindings: MascotBindings }) {
  return (
    <Group>
      <Oval rect={LEFT_EYE_OUTLINE_RECT} style="stroke" strokeWidth={OUTLINE_WIDTH} color={COLORS.ink} />
      <Oval rect={RIGHT_EYE_OUTLINE_RECT} style="stroke" strokeWidth={OUTLINE_WIDTH} color={COLORS.ink} />

      <Path path={BROW_PATH} style="stroke" strokeWidth={OUTLINE_WIDTH} strokeCap="round" color={COLORS.ink} />
      <Path path={NOSE_PATH} style="stroke" strokeWidth={OUTLINE_WIDTH} strokeJoin="round" strokeCap="round" color={COLORS.ink} />

      <Oval rect={LEFT_EYE_WHITE_RECT} color="#ffffff" />
      <Oval rect={RIGHT_EYE_WHITE_RECT} color="#ffffff" />

      <Group clip={EYE_WHITES_CLIP}>
        <Group transform={bindings.pupilsTransform}>
          <Oval rect={LEFT_PUPIL_RECT} color={COLORS.ink} />
          <Circle cx={LEFT_HIGHLIGHT.cx} cy={LEFT_HIGHLIGHT.cy} r={LEFT_HIGHLIGHT.r} color="#ffffff" />
          <Oval rect={RIGHT_PUPIL_RECT} color={COLORS.ink} />
          <Circle cx={RIGHT_HIGHLIGHT.cx} cy={RIGHT_HIGHLIGHT.cy} r={RIGHT_HIGHLIGHT.r} color="#ffffff" />
        </Group>
        <Rect x={EYELID_X} y={EYELID_Y} width={EYELID_WIDTH} height={bindings.eyelidHeight} color={COLORS.sky} />
      </Group>

      <Path
        path={SMILE_PATH}
        style="stroke"
        strokeWidth={OUTLINE_WIDTH}
        strokeCap="round"
        color={COLORS.ink}
        opacity={bindings.smileOpacity}
      />

      <Group transform={bindings.jawTransform}>
        <Path path={JAW_PATH} color={COLORS.ink} />
        <Group clip={JAW_PATH}>
          <Oval rect={TONGUE_RECT} color="#f07070" />
        </Group>
      </Group>
    </Group>
  );
}

function Pencil({ bindings }: { bindings: MascotBindings }) {
  return (
    <Group transform={PENCIL_TRANSFORM} opacity={bindings.pencilOpacity}>
      <Line p1={vec(-70, PENCIL_TOP - 4)} p2={vec(-48, PENCIL_TOP - 4)} style="stroke" strokeWidth={3} strokeCap="round" color={COLORS.ink} opacity={0.25} />
      <Line p1={vec(-66, PENCIL_TOP + PENCIL_H + 4)} p2={vec(-46, PENCIL_TOP + PENCIL_H + 4)} style="stroke" strokeWidth={3} strokeCap="round" color={COLORS.ink} opacity={0.18} />
      <Line p1={vec(-62, PENCIL_Y)} p2={vec(-40, PENCIL_Y)} style="stroke" strokeWidth={2.5} strokeCap="round" color={COLORS.ink} opacity={0.2} />

      <Path path={PENCIL_ERASER_FILL} color="#f2a0b5" />
      <Rect x={-22} y={PENCIL_TOP} width={10} height={PENCIL_H} color="#cfd8dc" />
      <RoundedRect x={-12} y={PENCIL_TOP} width={180} height={PENCIL_H} r={4} color="#FFC400" />
      <RoundedRect x={-12} y={PENCIL_TOP + 2} width={180} height={3} r={1.5} color="#7a5b00" opacity={0.3} />

      <Path path={PENCIL_TIP_WOOD} color="#e3b673" />
      <Path path={PENCIL_TIP_GRAPHITE} color="#3a3a3a" />

      <Path path={PENCIL_SILHOUETTE} style="stroke" strokeWidth={3} strokeJoin="round" color={COLORS.ink} />
    </Group>
  );
}

// V2_ROADMAP.md workstream N: ONE bubble subtree, reused by both
// occurrences (driver.ts swaps its path/paragraph/anchor once, in the dead
// time between them — see MascotBindings). Lives in STAGE-PX space as a
// sibling of the FitBox, not a child of it: text sized in real px reads
// the same regardless of the mascot's own mascot-unit scale, and the
// bubble shouldn't inherit the tilt group's rotation (never on screen at
// the same time as any tilt motion anyway — see bubbles.ts's anchors,
// which are relative to the host box's own origin).
function Bubble({ bindings }: { bindings: MascotBindings }) {
  return (
    <Group transform={bindings.bubbleTransform} opacity={bindings.bubbleOpacity}>
      <Path path={bindings.bubblePath} color={BUBBLE_FILL} />
      <Path
        path={bindings.bubblePath}
        style="stroke"
        strokeWidth={BUBBLE_STROKE_WIDTH}
        strokeJoin="round"
        color={BUBBLE_STROKE}
      />
      {/* Cascading per-line reveal (V2_ROADMAP.md workstream N revision):
          the SAME Paragraph drawn once per line, each clipped to that
          line's own stable rect — a real typewriter pace once text wraps
          to several lines, at the cost of a few extra (sub-ms, since the
          text is always short) Paragraph draws during the brief reveal
          window. Unused line slots stay at width 0 — drawing/clipping an
          empty region costs nothing. */}
      <Group clip={bindings.bubbleLine0Rect}>
        <Paragraph paragraph={bindings.bubbleParagraph} x={BUBBLE_TEXT_X} y={BUBBLE_TEXT_Y} width={bindings.bubbleTextWidth} />
      </Group>
      <Group clip={bindings.bubbleLine1Rect}>
        <Paragraph paragraph={bindings.bubbleParagraph} x={BUBBLE_TEXT_X} y={BUBBLE_TEXT_Y} width={bindings.bubbleTextWidth} />
      </Group>
      <Group clip={bindings.bubbleLine2Rect}>
        <Paragraph paragraph={bindings.bubbleParagraph} x={BUBBLE_TEXT_X} y={BUBBLE_TEXT_Y} width={bindings.bubbleTextWidth} />
      </Group>
      <Group clip={bindings.bubbleLine3Rect}>
        <Paragraph paragraph={bindings.bubbleParagraph} x={BUBBLE_TEXT_X} y={BUBBLE_TEXT_Y} width={bindings.bubbleTextWidth} />
      </Group>
    </Group>
  );
}

// Structure:
//   host Group (stage position + opacity)
//     -> FitBox (mascot-local coords -> host box, uniform scale)
//       -> tilt Group (root rotation)
//         -> pencil, left arm, legs (fold group), body, face, right arm
//     -> bubble (stage-px, sibling of FitBox — see Bubble's own note)
// matching mascotMarkup()'s paint order (mascot-preview.html:478-542).
export function MascotRig({ bindings }: RigProps) {
  return (
    <Group transform={bindings.hostTransform} opacity={bindings.hostOpacity}>
      <FitBox fit="contain" src={FIT_SRC} dst={FIT_DST}>
        <Group transform={bindings.tiltTransform}>
          <Pencil bindings={bindings} />

          <Arm transform={bindings.leftArmTransform} rectDef={LEFT_ARM_RECT} hand={LEFT_HAND} />

          <Leg hip={LEFT_HIP} knee={bindings.leftKnee} ankle={bindings.leftAnkle} footRect={bindings.leftFootRect} />
          <Leg hip={RIGHT_HIP} knee={bindings.rightKnee} ankle={bindings.rightAnkle} footRect={bindings.rightFootRect} />

          <Path path={BODY_PATH} color={COLORS.sky} />
          <Path
            path={BODY_PATH}
            style="stroke"
            strokeWidth={OUTLINE_WIDTH}
            strokeJoin="round"
            strokeCap="round"
            color={COLORS.ink}
          />

          <Face bindings={bindings} />

          <Arm transform={bindings.rightArmTransform} rectDef={RIGHT_ARM_RECT} hand={RIGHT_HAND} />
        </Group>
      </FitBox>
      <Bubble bindings={bindings} />
    </Group>
  );
}
