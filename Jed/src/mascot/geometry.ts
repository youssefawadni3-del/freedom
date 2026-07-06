//static paths, matrices, colors, stroke constants
import { Skia, rect, vec, type SkPath, type SkRect } from '@shopify/react-native-skia';
import { HIP_Y, LEFT_HIP_X, MASCOT_VIEWBOX, PIVOT_X, RIGHT_HIP_X } from './pose';

// The viewBox and hip constants live in pose.ts (pure pose/staging math —
// the leg solve and stage geometry need them without importing Skia).
// Re-exported here so Rig.tsx can import all rendering-facing constants
// from one place. PIVOT_X is imported (used below for PENCIL_OFFSET_X)
// but NOT re-exported — the driver imports it straight from pose.ts.
export { HIP_Y, LEFT_HIP_X, MASCOT_VIEWBOX, RIGHT_HIP_X };

// Ported verbatim from mascot-preview.html's BASE_POINTS (section 2, "BODY
// SILHOUETTE"). 22 control points for one closed cubic-bezier blob: p0 is
// the moveTo, then 7 groups of 3 points are each a cubicTo. Kept as data
// (not a baked path string) so the dormant squash machinery in the web
// version (deformPoint/buildBodyPoints, MAX_V/H_FACTOR currently 0) could
// be ported later by mapping this same array, if that's ever re-enabled.
const BASE_POINTS: ReadonlyArray<readonly [number, number]> = [
  [108.43, 44.35],
  [148.9, 20.75], [186.0, 51.1], [164.08, 78.08],
  [186.0, 94.94], [186.0, 126.98], [160.71, 138.78],
  [170.82, 164.08], [138.78, 186.0], [110.12, 164.08],
  [105.06, 186.0], [66.27, 182.65], [56.16, 157.33],
  [35.92, 174.2], [10.63, 135.41], [34.24, 108.43],
  [10.63, 83.14], [20.75, 39.29], [44.35, 57.84],
  [51.1, 20.75], [83.14, 14.0], [108.43, 42.67],
];

function buildBodyPath(): SkPath {
  const p = BASE_POINTS;
  const b = Skia.PathBuilder.Make();
  b.moveTo(p[0][0], p[0][1]);
  for (let i = 1; i + 2 <= p.length - 1; i += 3) {
    b.cubicTo(
      p[i][0], p[i][1],
      p[i + 1][0], p[i + 1][1],
      p[i + 2][0], p[i + 2][1]
    );
  }
  b.close();
  return b.build();
}

// Built once at module scope — never rebuilt per frame. See
// rn-skia-render-animate-playbook: static geometry is cached, not
// re-recorded.
export const BODY_PATH = buildBodyPath();

export const COLORS = {
  sky: '#80d2fa',
  ink: '#0f608b',
} as const;

export const OUTLINE_WIDTH = 5;

// ---------------------------------------------------------------------
// ARMS — pivot points (45,122) / (155,122) are the shoulder-side end of
// each forearm rect. Rest angle isn't a rendering constant anymore — it
// comes from the pose (POSE_DEFAULTS.leftArm/rightArm in pose.ts) and is
// driven every frame; see Arm's `angleKey` in Rig.tsx. Pivot idiom:
// mascot-preview.html:618-625.
// ---------------------------------------------------------------------
export const LEFT_ARM_PIVOT = { x: 45, y: 122 } as const;
export const RIGHT_ARM_PIVOT = { x: 155, y: 122 } as const;
export const LEFT_ARM_RECT = { x: 3, y: 114, width: 42, height: 16, r: 8 } as const;
export const RIGHT_ARM_RECT = { x: 155, y: 114, width: 42, height: 16, r: 8 } as const;
export const LEFT_HAND = { cx: 3, cy: 122, r: 9 } as const;
export const RIGHT_HAND = { cx: 197, cy: 122, r: 9 } as const;

// ---------------------------------------------------------------------
// LEGS — HIP_Y/LEFT_HIP_X/RIGHT_HIP_X/legJoints/legOffsetsX/legOffsetsY
// now live in pose.ts and are re-exported above. FOOT_RX/FOOT_RY are
// rendering-only constants (not pose math), so they stay here.
// ---------------------------------------------------------------------
export const FOOT_RX = 15;
// 10, not the web version's 7: the outer leg stroke is 20 wide, so its
// round cap has radius 10 at the ankle. The foot ellipse is painted last
// (see Leg in Rig.tsx) specifically to hide that cap, but it can only
// hide what falls *inside* its own oval — anything taller than FOOT_RY
// still pokes out above/below regardless of paint order. 10 fully
// contains the cap; the web version's 7 has the same (subtler) overflow.
export const FOOT_RY = 10;

function ellipseRect(cx: number, cy: number, rx: number, ry: number): SkRect {
  return rect(cx - rx, cy - ry, rx * 2, ry * 2);
}

// ---------------------------------------------------------------------
// FACE — ported verbatim from mascot-preview.html section 5 (eyes/gaze)
// and the static brow/nose/smile/jaw markup (mascot-preview.html:511-534).
// ---------------------------------------------------------------------
export const LEFT_EYE_OUTLINE_RECT = ellipseRect(71.33, 89.88, 21.92, 23.61);
export const RIGHT_EYE_OUTLINE_RECT = ellipseRect(132.04, 89.88, 21.92, 23.61);
export const LEFT_EYE_WHITE_RECT = ellipseRect(71.33, 89.88, 17.28, 18.97);
export const RIGHT_EYE_WHITE_RECT = ellipseRect(132.04, 89.88, 17.28, 18.97);

// Same two ellipses as the whites above, unioned into one path — the
// direct equivalent of the SVG `whitesClip` clipPath (mascot-preview.html:
// 482-485). Anything drawn inside a <Group clip={EYE_WHITES_CLIP}> gets
// sliced to these two ovals, same job as the web version's clip-path.
export const EYE_WHITES_CLIP = Skia.PathBuilder.Make()
  .addOval(LEFT_EYE_WHITE_RECT)
  .addOval(RIGHT_EYE_WHITE_RECT)
  .build();

export const LEFT_PUPIL_RECT = ellipseRect(75.55, 89.88, 9.27, 12.65);
export const RIGHT_PUPIL_RECT = ellipseRect(127.82, 89.88, 9.27, 12.65);
export const LEFT_HIGHLIGHT = { cx: 71.33, cy: 81.45, r: 5.06 } as const;
export const RIGHT_HIGHLIGHT = { cx: 123.6, cy: 81.45, r: 5.06 } as const;

// Brow: a single quadratic curve — first use of quadTo (vs. cubicTo for
// the body). Nose: a plain two-segment polyline.
export const BROW_PATH = Skia.PathBuilder.Make()
  .moveTo(93.25, 89.88)
  .quadTo(101.69, 83.98, 110.12, 89.88)
  .build();
export const NOSE_PATH = Skia.PathBuilder.Make()
  .moveTo(101.69, 110.12)
  .lineTo(94.94, 118.55)
  .lineTo(103.37, 121.92)
  .build();

// Smile — ported from buildSmilePath() (mascot-preview.html:378-380).
// Shape never changes; only its opacity fades as the jaw opens, driven
// by the pose's openProgress.
export const SMILE_PATH = Skia.PathBuilder.Make()
  .moveTo(84.03, 132.5)
  .cubicTo(93.28, 141.5, 111.78, 141.5, 121.03, 132.5)
  .build();

// Mouth pivot for the jaw's open/close scale, and the fade-out curve for
// the smile stroke as the jaw opens — mascot-preview.html:376-377.
export const MOUTH_CY = 132.5;
export const SMILE_FADE_END = 0.35;

// Jaw: a single closed shape (3 cubics), used BOTH as the jaw's own fill
// and as the clip for the tongue inside it — same dual use as the SVG's
// mouthClip (mascot-preview.html:486-488, 528-533).
export const JAW_PATH = Skia.PathBuilder.Make()
  .moveTo(83.98, 133.73)
  .cubicTo(83.98, 131.2, 121.08, 131.2, 121.08, 133.73)
  .cubicTo(122.34, 139.8, 113.66, 148.91, 102.53, 148.91)
  .cubicTo(91.4, 148.91, 82.72, 139.8, 83.98, 133.73)
  .close()
  .build();
export const TONGUE_RECT = ellipseRect(115.18, 143.0, 16.86, 7.59);

// Eyelid rect for blinking — geometry derived from the eye-white rects
// above so it can never drift out of sync with them (mascot-preview.html:
// 397-407). Sits inside the same EYE_WHITES_CLIP group as the pupils;
// its height animates from 0 (open) to the full clip height (closed)
// via the pose's `blink` scalar (1 = open, 0 = closed).
export const EYELID_X = LEFT_EYE_WHITE_RECT.x;
export const EYELID_Y = LEFT_EYE_WHITE_RECT.y;
export const EYELID_WIDTH = RIGHT_EYE_WHITE_RECT.x + RIGHT_EYE_WHITE_RECT.width - EYELID_X;
export const EYELID_HEIGHT_FULL = LEFT_EYE_WHITE_RECT.height;

// ---------------------------------------------------------------------
// PENCIL — Step 8. Ported from pencilMarkup() (mascot-preview.html:446-
// 460). PENCIL_OFFSET_X centers the character on the pencil's own
// midpoint (eraser at x=-35 to tip at x=195) without touching any other
// rigging — same reasoning as the web version's comment at
// mascot-preview.html:441-445.
// ---------------------------------------------------------------------
export const PENCIL_Y = 175;
export const PENCIL_H = 16;
export const PENCIL_TOP = PENCIL_Y - PENCIL_H / 2; // 167
export const PENCIL_OFFSET_X = PIVOT_X - (-35 + 195) / 2; // -> 18.3

export const PENCIL_TIP_WOOD = Skia.Path.Polygon(
  [vec(168, PENCIL_TOP), vec(195, PENCIL_Y), vec(168, PENCIL_TOP + PENCIL_H)],
  true
);
export const PENCIL_TIP_GRAPHITE = Skia.Path.Polygon(
  [vec(186, PENCIL_Y - 4), vec(195, PENCIL_Y), vec(186, PENCIL_Y + 4)],
  true
);

// One outer contour around the whole pencil — eraser's rounded left end,
// straight top edge, taper to the tip point, straight bottom edge, back
// to the rounded end. Replaces stroking the eraser/ferrule/body/tip as
// four separate outlined shapes (what the web version does, and what
// reads as "chunks stuck together" up close): fills draw the color
// zones with NO stroke of their own, and this one path is stroked on
// top, once, as the pencil's only outline — same construction as the
// body (one silhouette, one stroke).
const PENCIL_CORNER_R = 6; // matches the eraser's original rx/ry

// The eraser's fill, rounded on the left (matching the silhouette's
// rounded end) but SHARP on the right where it's flush against the
// ferrule. A uniform-radius RoundedRect rounds all four corners, which
// pulls the fill inward at the right corners too — since nothing else
// fills that recess (the ferrule rect starts exactly at x=-22 with its
// own sharp corners), it shows as a small white gap at the eraser/
// ferrule seam. This path has no such gap: same shape as
// PENCIL_SILHOUETTE's left end, flat on the right.
export const PENCIL_ERASER_FILL = Skia.PathBuilder.Make()
  .moveTo(-35 + PENCIL_CORNER_R, PENCIL_TOP)
  .lineTo(-22, PENCIL_TOP)
  .lineTo(-22, PENCIL_TOP + PENCIL_H)
  .lineTo(-35 + PENCIL_CORNER_R, PENCIL_TOP + PENCIL_H)
  .arcToTangent(-35, PENCIL_TOP + PENCIL_H, -35, PENCIL_TOP + PENCIL_H - PENCIL_CORNER_R, PENCIL_CORNER_R)
  .lineTo(-35, PENCIL_TOP + PENCIL_CORNER_R)
  .arcToTangent(-35, PENCIL_TOP, -35 + PENCIL_CORNER_R, PENCIL_TOP, PENCIL_CORNER_R)
  .close()
  .build();

export const PENCIL_SILHOUETTE = Skia.PathBuilder.Make()
  .moveTo(-35 + PENCIL_CORNER_R, PENCIL_TOP)
  .lineTo(168, PENCIL_TOP)
  .lineTo(195, PENCIL_Y)
  .lineTo(168, PENCIL_TOP + PENCIL_H)
  .lineTo(-35 + PENCIL_CORNER_R, PENCIL_TOP + PENCIL_H)
  .arcToTangent(-35, PENCIL_TOP + PENCIL_H, -35, PENCIL_TOP + PENCIL_H - PENCIL_CORNER_R, PENCIL_CORNER_R)
  .lineTo(-35, PENCIL_TOP + PENCIL_CORNER_R)
  .arcToTangent(-35, PENCIL_TOP, -35 + PENCIL_CORNER_R, PENCIL_TOP, PENCIL_CORNER_R)
  .close()
  .build();
