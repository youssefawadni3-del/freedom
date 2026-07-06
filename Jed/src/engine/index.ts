/**
 * Partial Rendering Engine
 *
 * This module owns the custom rendering pipeline used to display
 * specialised UI elements (e.g. math expressions, interactive canvases).
 *
 * Structure:
 *   core/       — platform-agnostic engine logic (parser, layout, resolver)
 *   components/ — React Native components that consume engine output
 *   types.ts    — shared engine types
 *
 * The engine is deliberately kept outside `components/` because it is a
 * self-contained domain with its own parsing, layout, and rendering
 * pipeline — not a set of generic reusable UI primitives.
 */

export {};
