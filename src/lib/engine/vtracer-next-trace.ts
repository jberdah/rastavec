import { composeSvg, type RunConverter } from './compose'
import type { RGBAImage, TraceBackend } from './core'
import { optionsFor } from './trace-options'
import type { EngineShapeHint, TraceParams } from './types'

/**
 * How a color trace treats gradients: not at all, fitted as closely as the color bands were
 * (`true`), or `'simple'`: fewer, simpler gradient shapes at some cost in fidelity.
 */
export type GradientMode = boolean | 'simple'

/** RMS color tolerance of the engine's `'simple'` gradient mode (its default is 4). */
export const SIMPLE_GRADIENT_TOLERANCE = 10

/** A converter returns the SVG, optionally with the engine's JSON shape report. */
export type NextConvert = (image: RGBAImage, params: TraceParams, binary: boolean, gradients: GradientMode) => Promise<string | { svg: string; report?: string }>

/**
 * Options for one VTracer-Next call. Gentle gradients are kept as bands, never flattened to one mean
 * color: a soft glow came out as a single flat patch (18 % visibly different, 2 % with bands), and
 * the gradient route needs the bands to fit anything. Shape detection only
 * replaces outlines the engine has verified as exact shapes, so every color trace asks for it,
 * except traces of pixel art (`detectShapes: false`), whose round blobs are pixel clusters.
 */
export const nextOptions = (params: TraceParams, binary: boolean, gradients: GradientMode) => ({
  ...optionsFor(params, binary),
  experimentalGradients: gradients !== false,
  preserveGradients: !binary,
  ...(gradients === 'simple' ? { gradientTolerance: SIMPLE_GRADIENT_TOLERANCE } : {}),
  detectShapes: !binary && params.detectShapes !== false,
})

const EXACT_KINDS = new Set<string>(['circle', 'ellipse', 'crescent', 'ring', 'rect'])

/** Smallest rectangle, in square pixels of the source, kept as a shape: less is a speck. */
const MIN_RECT_AREA = 16

/**
 * The shapes of a trace without the rectangles of a few source pixels: the engine calls every
 * outline of four straight sides at right angles a rectangle, so also stray pixels, and in a copy
 * enlarged `traceScale` times nearly each pixel. `undefined` when nothing is left.
 */
export function withoutSpecks(shapes: EngineShapeHint[] | undefined, traceScale: number): EngineShapeHint[] | undefined {
  const least = MIN_RECT_AREA * traceScale ** 2
  const kept = shapes?.flatMap((shape): EngineShapeHint[] => {
    if (shape.kind !== 'rect' || (shape.width ?? 0) * (shape.height ?? 0) >= least) return [shape]
    const { index, gradient, overlayOf, bounds } = shape
    if (!gradient && overlayOf === undefined) return []
    return [{ index, kind: 'path', ...(gradient ? { gradient } : {}), ...(overlayOf !== undefined ? { overlayOf } : {}), bounds }]
  })
  return kept?.length ? kept : undefined
}

/** Whether a rectangle is the plain background, which must stay out of the way of the shapes on it. */
function isBackground(rect: EngineShapeHint, canvasWidth: number, canvasHeight: number): boolean {
  const [x0, y0, x1, y1] = rect.bounds, slack = 0.5
  return !rect.radius && x0 <= slack && y0 <= slack && x1 >= canvasWidth - slack && y1 >= canvasHeight - slack
}

/**
 * Keep only the paths the engine has something to say about. A kind this version does not know is
 * taken for a path. `rects: false` ignores rectangles, for traces where they are only pixels.
 */
export function parseShapeHints(report: string, { rects = true } = {}): EngineShapeHint[] {
  try {
    const { shapes, width = 0, height = 0 } = JSON.parse(report) as { shapes?: EngineShapeHint[]; width?: number; height?: number }
    if (!Array.isArray(shapes)) return []
    return shapes
      .map((shape): EngineShapeHint => {
        const exact = EXACT_KINDS.has(shape.kind) && (shape.kind !== 'rect' || (rects && !isBackground(shape, width, height)))
        return exact ? shape : { ...shape, kind: 'path' }
      })
      .filter((shape) => shape.kind !== 'path' || shape.gradient !== undefined || shape.overlayOf !== undefined)
      .map(({ index, kind, cx, cy, r, rx, ry, rotation, width, height, radius, innerCx, innerCy, innerR, gradient, overlayOf, bounds }) => ({
        index, kind,
        ...(kind === 'circle' ? { cx, cy, r } : kind === 'ellipse' ? { cx, cy, rx, ry, rotation }
          : kind === 'rect' ? { cx, cy, width, height, radius, rotation }
          : kind === 'crescent' || kind === 'ring' ? { cx, cy, r, innerCx, innerCy, innerR } : {}),
        ...(gradient ? { gradient } : {}), ...(overlayOf !== undefined ? { overlayOf } : {}), bounds,
      }))
  } catch {
    return []
  }
}

function withViewport(svg: string, source: RGBAImage): string {
  const root = /<svg\b[^>]*>/.exec(svg)
  if (!root || !/<\/svg>\s*$/.test(svg)) throw new Error('VTracer-Next returned invalid SVG.')
  // Start at the root and retain its coordinates when a trial is traced at higher resolution.
  if (/\sviewBox=/.test(root[0])) return svg.slice(root.index)
  const end = root.index + root[0].length - 1
  return svg.slice(root.index, end) + ` viewBox="0 0 ${source.width} ${source.height}"` + svg.slice(end)
}

export function withVTracerNext(
  base: Pick<TraceBackend, 'rasterize'>,
  gradients: boolean,
  convert: NextConvert,
  binaryConverter: RunConverter,
): TraceBackend {
  // Hints are keyed by the exact SVG handed back, for the caller to pick up right after a trace.
  const hints = new Map<string, EngineShapeHint[]>()
  const colorTrace = async (source: RGBAImage, params: TraceParams, withGradients: GradientMode) => {
    const result = await convert(source, params, false, withGradients)
    const svg = withViewport(typeof result === 'string' ? result : result.svg, source)
    const shapes = typeof result === 'string' || !result.report ? [] : parseShapeHints(result.report, { rects: params.detectShapes !== false })
    if (shapes.length) {
      hints.set(svg, shapes)
      if (hints.size > 16) hints.delete(hints.keys().next().value!)
    }
    return svg
  }
  return {
    name: gradients ? 'VTracer-Next (experimental gradients)' : 'VTracer-Next',
    supportsHierarchyComparison: !gradients,
    rasterize: base.rasterize.bind(base),
    trace(prepared, params) {
      return composeSvg(prepared, params, binaryConverter)
    },
    gradientsByDefault: gradients,
    traceColorSource: (source, params) => colorTrace(source, params, gradients),
    traceColorSourceWithGradients: (source: RGBAImage, params: TraceParams, simple = false) => colorTrace(source, params, simple ? 'simple' : true),
    shapeHintsFor: (svg) => hints.get(svg),
  }
}
