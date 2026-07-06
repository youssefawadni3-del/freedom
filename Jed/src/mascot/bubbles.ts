// Speech bubble geometry + layout — built ONCE per bubble, at runtime
// (not module scope like geometry.ts's BODY_PATH etc.), because bubble
// size depends on measuring actual laid-out text, which needs the font
// loaded first (async — see driver.ts's one-time build effect). Once
// built, a bubble's SkPath/SkParagraph never change again; only the pop
// scale, opacity, and each line's reveal-clip width animate per frame
// (see V2_ROADMAP.md workstream N).
//
// Reveal is PER-LINE (up to BUBBLE_MAX_LINES), not one rect for the whole
// box — a proper cascading typewriter wipe (line 1 finishes, then line 2
// starts, proportional to each line's own width) reads better than a
// single coordinated sweep once text can genuinely wrap to several lines
// (the stress test proved it can). Cost is still bounded and small: N
// STABLE rects (never rebuilt, just `.modify()`d — no PathBuilder, no
// per-frame allocation) and N Paragraph draws instead of 1, for text
// that's always short — a few extra sub-millisecond draws during the
// brief reveal window, not a per-frame concern for the rest of the
// session.
import {
  Skia,
  PathOp,
  TextAlign,
  vec,
  type SkParagraph,
  type SkPath,
  type SkTypefaceFontProvider,
} from '@shopify/react-native-skia';
import { COLORS } from './geometry';
import { HOST_BOX_H, MASCOT_SCALE, MASCOT_VIEWBOX, PIVOT_X } from './pose';

// The actual copy (BUBBLE1_TEXT/BUBBLE2_TEXT) and the reveal-pacing formula
// live in phases.ts, not here — this module is Skia-touching (useFonts,
// ParagraphBuilder, path ops) and phases.ts deliberately stays Skia/React-
// free (same rule pose.ts documents at its own top), so it can be
// simulated/tested standalone. This file only builds GENERIC layouts from
// whatever `text: string` it's given — it doesn't need to know what the
// mascot is actually saying.

export const BUBBLE_FONT_SIZE = 15;
export const BUBBLE_FILL = '#ffffff';
export const BUBBLE_STROKE = COLORS.ink;
export const BUBBLE_STROKE_WIDTH = 3;
// Deliberately its OWN token, not BUBBLE_STROKE (bugfix — Youssef asked
// for a UX opinion on reusing the stroke color, #0f608b, a saturated
// blue "ink", for text; this will also become the onboarding-instruction
// text color). Recommendation: decouple them. A near-black reads as
// neutral body copy — the convention nearly every chat-bubble UI
// (iMessage, WhatsApp, Duolingo's owl) follows: the outline/chrome can be
// brand-colored, but the actual words to READ stay neutral, which matters
// more here than in a one-line greeting once this same color carries
// longer onboarding instructional paragraphs. It also decouples two
// unrelated concerns that happened to be the same token by coincidence —
// retuning the character's illustration ink later shouldn't silently
// change instructional-text legibility elsewhere. #1a1a1a over pure
// #000000: softer on a white fill, avoids harsh pure-black-on-white
// halation, standard in most type systems for body text.
export const BUBBLE_TEXT_COLOR = '#1a1a1a';

// Max width available for text layout, per occurrence — fixed constants,
// not stage-derived: both bubbles sit in the same "motion band" canvas
// (workstream D) which is wide enough (full stage width) that a modest
// fixed cap reads fine on any real screen size without needing to thread
// `stage` into bubble-layout building. Tune on the scrubber once visible.
// Bumped 120 -> 160 (Youssef: "add some width so it contains well its
// text") — at 120, bubble 1's layout width (maxWidth - padding - inset)
// was ~90px, wrapping "Bienvenue 👋, je m'appelle Bluu !" (33 chars) to
// the very edge of BUBBLE_MAX_LINES (4); 160 gives ~130px, comfortably 3
// lines with margin to spare.
export const BUBBLE1_MAX_WIDTH = 160;
export const BUBBLE2_MAX_WIDTH = 190;

// Anchor = where the bubble's tail tip lands on screen, in stage-px
// relative to the HOST's own origin (top-left of the host box — see
// Rig.tsx, these are siblings of the FitBox, not children of it, so mascot-
// unit/tilt/FitBox scaling never applies to them). Bubble 1 sits above the
// mascot's head with a small gap (Youssef: "vertical, on top of mascot").
const BUBBLE_GAP = 10;
// Bugfix (Youssef: "more to the right so it's centered horizontally, and
// its vertical gap with mascot a bit smaller"). x used to be HOST_BOX_W/2
// — the widened viewbox's own geometric center, not necessarily the
// character's visual center. PIVOT_X is the actual body pivot already
// used elsewhere in the rig (the root tilt's rotation pivot) — the
// correct semantic reference for "horizontal center of the character".
// Gap above the head also halved (10 -> 5).
const BUBBLE1_TOP_GAP = 5;
const CHAR_CENTER_X = (PIVOT_X - MASCOT_VIEWBOX.x) * MASCOT_SCALE;
export const BUBBLE1_ANCHOR = { x: CHAR_CENTER_X, y: -BUBBLE1_TOP_GAP };

// Bubble 2's anchor is NOT HOST_BOX_W-relative (bugfix — Youssef: "too much
// to the right with a big gap"). HOST_BOX_W is the full VIEWBOX width,
// which is widened ~50 mascot-units to the LEFT to cover the pencil's
// margin (see MASCOT_VIEWBOX's own comment in pose.ts) — it is NOT where
// the character's body actually ends. geometry.ts's BASE_POINTS has three
// consecutive points at x=186 (mascot units) forming the character's real
// right edge, roughly flat from y~51 to y~127 — anchoring off HOST_BOX_W
// left an extra ~35px of dead space between the bubble and the body.
const CHAR_RIGHT_EDGE_X = 186;
const CHAR_RIGHT_EDGE_PX = (CHAR_RIGHT_EDGE_X - MASCOT_VIEWBOX.x) * MASCOT_SCALE;
export const BUBBLE2_ANCHOR = { x: CHAR_RIGHT_EDGE_PX + BUBBLE_GAP, y: HOST_BOX_H * 0.35 };

const RADIUS = 10;
const TAIL_WIDTH = 10;
const TAIL_HEIGHT = 14;
const PADDING_H = 12;
const PADDING_V = 9;
// Stroke is centered on the path — inset the whole bubble so it (and its
// AA) isn't clipped by the canvas edge, same reasoning as the reference
// implementation this was adapted from.
const INSET = BUBBLE_STROKE_WIDTH;
// Identical for both bubble occurrences (same INSET/PADDING constants
// regardless of text/tailSide/maxWidth) — exported as plain constants so
// Rig.tsx can bind them as STATIC Paragraph props; only `width` (which
// differs — BUBBLE1_MAX_WIDTH != BUBBLE2_MAX_WIDTH) needs to live in a
// SharedValue, updated at swap time like everything else in BubbleLayout.
export const BUBBLE_TEXT_X = INSET + PADDING_H;
export const BUBBLE_TEXT_Y = INSET + PADDING_V;

// Max lines any bubble here supports — NOT a general-purpose rich-text
// system, just generous enough for these known, fixed French strings
// (the stress-test paragraph wraps to a handful of lines at
// BUBBLE2_MAX_WIDTH). A bubble whose actual text lays out to fewer lines
// simply leaves the unused slot(s) at width 0 (harmless — clipping an
// empty region costs nothing and draws nothing).
export const BUBBLE_MAX_LINES = 4;

export type BubbleLineLayout = { x: number; y: number; width: number; height: number };

export type BubbleLayout = {
  path: SkPath;
  paragraph: SkParagraph;
  textWidth: number;
  // Fixed-length (BUBBLE_MAX_LINES), padded with zero-width entries for
  // any unused line. Each line's fully-revealed target dimensions —
  // x/y/height written once at activation; width is what the cascading
  // per-line reveal scales every frame (see driver.ts).
  lines: BubbleLineLayout[];
  // Local-space coordinates of the tail tip — the pop transform's pivot,
  // so the bubble visibly grows out of that point (see driver.ts).
  tailTipX: number;
  tailTipY: number;
};

function buildParagraph(fontMgr: SkTypefaceFontProvider, text: string, layoutWidth: number): SkParagraph {
  const para = Skia.ParagraphBuilder.Make({ textAlign: TextAlign.Left }, fontMgr)
    .pushStyle({
      color: Skia.Color(BUBBLE_TEXT_COLOR),
      fontFamilies: ['Nunito-Bold'],
      fontSize: BUBBLE_FONT_SIZE,
    })
    .addText(text)
    .pop()
    .build();
  para.layout(layoutWidth);
  return para;
}

// Rounded rect + triangular tail, built as two separate shapes and unioned
// into ONE silhouette (Skia.Path.MakeFromOp) — this is a one-time, JS-
// thread construction (never per-frame), so the simplicity of "two shapes,
// boolean union" beats hand-deriving arcToTangent tangent points for a
// tail notch: less arithmetic to get wrong, same visual result (one
// seamless outline, stroked once).
function buildBubblePath(
  w: number,
  h: number,
  tailSide: 'bottom' | 'left',
  tailCenterOffset: number
): { path: SkPath; tailTipX: number; tailTipY: number } {
  const rrect = Skia.RRectXY(Skia.XYWHRect(INSET, INSET, w, h), RADIUS, RADIUS);
  // Skia.Path.RRect(...), not Skia.Path.Make() + .addRRect() — the latter
  // is deprecated (react-native-skia's path-migration guide).
  const body = Skia.Path.RRect(rrect);

  let tailPoints: { x: number; y: number }[];
  let tailTipX: number;
  let tailTipY: number;
  if (tailSide === 'bottom') {
    const cx = INSET + tailCenterOffset;
    const baseY = INSET + h;
    tailTipX = cx;
    tailTipY = baseY + TAIL_HEIGHT;
    tailPoints = [
      { x: cx - TAIL_WIDTH / 2, y: baseY },
      { x: cx + TAIL_WIDTH / 2, y: baseY },
      { x: tailTipX, y: tailTipY },
    ];
  } else {
    const cy = INSET + tailCenterOffset;
    const baseX = INSET;
    tailTipX = baseX - TAIL_HEIGHT;
    tailTipY = cy;
    tailPoints = [
      { x: baseX, y: cy - TAIL_WIDTH / 2 },
      { x: baseX, y: cy + TAIL_WIDTH / 2 },
      { x: tailTipX, y: tailTipY },
    ];
  }
  const tail = Skia.Path.Polygon(
    tailPoints.map((p) => vec(p.x, p.y)),
    true
  );
  const merged = Skia.Path.MakeFromOp(body, tail, PathOp.Union) ?? body;
  return { path: merged, tailTipX, tailTipY };
}

// Builds everything a bubble needs to render, once, given the loaded font
// and the exact (known, fixed) text. `tailSide`/`tailCenterOffset` control
// orientation and where along that edge the tail sits — 'bottom' for
// bubble 1 (vertical, above the mascot, pointing down at its head),
// 'left' for bubble 2 (horizontal, beside the mascot, pointing at it).
export function buildBubbleLayout(
  fontMgr: SkTypefaceFontProvider,
  text: string,
  maxWidth: number,
  tailSide: 'bottom' | 'left'
): BubbleLayout {
  const layoutWidth = maxWidth - PADDING_H * 2 - INSET * 2;
  const paragraph = buildParagraph(fontMgr, text, layoutWidth);
  const paraHeight = paragraph.getHeight();
  const longestLine = paragraph.getLongestLine();

  const w = Math.min(Math.max(longestLine + PADDING_H * 2, RADIUS * 2 + TAIL_WIDTH), maxWidth - INSET * 2);
  const h = paraHeight + PADDING_V * 2;

  // Keeps the tail clear of the rounded corners on either side of whichever
  // edge it sits on (a corner rounding into the tail notch reads as a
  // visible seam/pinch, not a clean silhouette).
  const TAIL_MIN_MARGIN = RADIUS + TAIL_WIDTH / 2 + 2;
  const tailCenterOffset =
    tailSide === 'bottom'
      ? // Bubble 1: centered — it sits directly above the head, no reason
        // to grow asymmetrically.
        Math.max(TAIL_MIN_MARGIN, Math.min(w / 2, w - TAIL_MIN_MARGIN))
      : // Bubble 2 (bugfix — Youssef: "its height should evolve to the
        // bottom"): tail sits near the TOP of the bubble's height instead
        // of dead center, so as pop scales 0->1 around this pivot, the body
        // reads as growing DOWNWARD from a roughly fixed top edge (near
        // head height) rather than expanding symmetrically up and down.
        // Clamped so a short (single-line) bubble degrades gracefully
        // toward centered instead of violating the corner margin.
        Math.max(TAIL_MIN_MARGIN, Math.min(h * 0.25, h - TAIL_MIN_MARGIN));
  const { path, tailTipX, tailTipY } = buildBubblePath(w, h, tailSide, tailCenterOffset);

  const metrics = paragraph.getLineMetrics();
  const lines: BubbleLineLayout[] = [];
  for (let i = 0; i < BUBBLE_MAX_LINES; i++) {
    const m = metrics[i];
    if (!m) {
      lines.push({ x: BUBBLE_TEXT_X, y: BUBBLE_TEXT_Y, width: 0, height: 0 });
      continue;
    }
    lines.push({
      x: BUBBLE_TEXT_X + m.left,
      y: BUBBLE_TEXT_Y + (m.baseline - m.ascent),
      width: m.width,
      height: m.ascent + m.descent,
    });
  }

  return {
    path,
    paragraph,
    textWidth: layoutWidth,
    lines,
    tailTipX,
    tailTipY,
  };
}
