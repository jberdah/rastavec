// Edge redrawing for flat artwork cleaned of JPEG artifacts or noise. Pure TS, no DOM.
//
// The clean-up (degradation.ts) puts flat areas back on their colour, but compression also
// smears the pixels between two areas, by different amounts along one edge: traced as they are,
// they come out as slivers of in-between shades and ragged outlines. Here the image is enlarged
// and every sub-pixel between flat colours takes the one it is closest to, so that the boundary
// falls where the transition is half-way and only the flat colours are left to trace.
import type { RGBAImage } from './core'
import { CONTRAST_WINDOW, flatColours, localContrast } from './degradation'

export const REDRAW_SCALE = 2
/** Largest source redrawn: the enlarged copy has REDRAW_SCALE² times the pixels to trace. */
export const REDRAW_MAX_PIXELS = 2_000_000
/** Half-width of the neighbourhood whose flat colours a pixel may take, and pixels each needs there. */
const REACH = 3, MIN_COMPANY = 4
/**
 * Largest distance of a pixel to its flat colour: what is left of the ripples grows with the
 * contrast of the edge next to it (RIPPLE_SHARE of it, within bounds), while away from edges a
 * few levels are a faint shape of the artwork. Under a contrast of FAINT nothing is redrawn.
 */
const ON_COLOUR = 3, ON_RIPPLED_COLOUR = 12, RIPPLE_SHARE = 0.3, FAINT = 24
/** A pixel this far from the only flat colour around it is a detail or a gradient: kept as it is. */
const DETAIL = 30
/** Share of the image that must be flat colours: less is shaded artwork, where edges are not all there is. */
const MIN_FLAT = 0.9
/** Share of the source pixels already on a flat colour under which redrawing is not even tried. */
const MIN_FLAT_SOURCE = 0.5
const MAJORITY_PASSES = 2
const BAND_PIXELS = 100_000
const NONE = 255

/** The enlarged image with its edges redrawn; null when the artwork is not made of flat colours. */
export async function redrawEdges(src: RGBAImage, pause: () => Promise<void> = async () => {}): Promise<RGBAImage | null> {
  const { data: d, width: w, height: h } = src
  const Z = REDRAW_SCALE, n = w * h, W = w * Z, H = h * Z
  if (n > REDRAW_MAX_PIXELS) return null
  const palette = flatColours(d, w, h)
  if (palette.length < 2) return null
  const contrast = await localContrast(d, w, h, CONTRAST_WINDOW, pause)
  const on = new Uint8Array(n).fill(NONE)
  let flat = 0
  for (let p = 0; p < n; p++) {
    const i = p * 4
    const reach = Math.max(ON_COLOUR, Math.min(ON_RIPPLED_COLOUR, RIPPLE_SHARE * contrast[p]))
    let best = Infinity
    for (let m = 0; m < palette.length; m++) {
      const c = palette[m].colour
      const distance = Math.max(Math.abs(d[i] - c[0]), Math.abs(d[i + 1] - c[1]), Math.abs(d[i + 2] - c[2]))
      if (distance <= reach && distance < best) { best = distance; on[p] = m }
    }
    if (on[p] !== NONE) flat++
  }
  await pause()
  if (flat < n * MIN_FLAT_SOURCE) return null

  let labels = new Uint8Array(W * H).fill(NONE)
  const seen = new Uint16Array(256)
  const near: number[] = []
  const band = Math.max(1, Math.round(BAND_PIXELS / w))
  for (let y = 0; y < h; y++) {
    if (y % band === 0) await pause()
    const y0 = Math.max(0, y - REACH), y1 = Math.min(h - 1, y + REACH)
    for (let x = 0; x < w; x++) {
      const own = on[y * w + x]
      if (own === NONE && contrast[y * w + x] < FAINT) continue
      const x0 = Math.max(0, x - REACH), x1 = Math.min(w - 1, x + REACH)
      let uniform = own !== NONE
      near.length = 0
      for (let Y = y0; Y <= y1; Y++) for (let q = Y * w + x0, e = Y * w + x1; q <= e; q++) {
        const m = on[q]
        if (m !== own) uniform = false
        if (m !== NONE && ++seen[m] === MIN_COMPANY) near.push(m)
      }
      for (let Y = y0; Y <= y1; Y++) for (let q = Y * w + x0, e = Y * w + x1; q <= e; q++) seen[on[q]] = 0
      if (!near.length) continue
      for (let k = 0; k < Z * Z; k++) {
        const sx = k % Z, sy = Math.floor(k / Z)
        const at = (y * Z + sy) * W + x * Z + sx
        if (uniform) { labels[at] = own; continue }
        const [r, g, b] = sample(src, x + (sx + 0.5) / Z - 0.5, y + (sy + 0.5) / Z - 0.5)
        let best = Infinity, label = NONE
        for (const m of near) {
          const c = palette[m].colour
          // Lightness places the boundary: lossy formats store hue at half resolution.
          const dr = r - c[0], db = b - c[2], luma = 0.299 * dr + 0.587 * (g - c[1]) + 0.114 * db
          const distance = 3 * luma * luma + (dr - luma) ** 2 + (db - luma) ** 2
          if (distance < best) { best = distance; label = m }
        }
        labels[at] = near.length === 1 && best > DETAIL * DETAIL ? NONE : label
      }
    }
  }

  // Majority of the 3 x 3 neighbourhood: drops what is thinner than a source pixel.
  for (let pass = 0; pass < MAJORITY_PASSES; pass++) {
    const out = new Uint8Array(labels)
    for (let y = 1; y < H - 1; y++) {
      if (y % band === 0) await pause()
      for (let x = 1; x < W - 1; x++) {
        const q = y * W + x, own = labels[q]
        if (own === labels[q - 1] && own === labels[q + 1] && own === labels[q - W] && own === labels[q + W]) continue
        let most = 0
        for (let Y = -W; Y <= W; Y += W) for (let X = -1; X <= 1; X++) {
          const m = labels[q + Y + X], count = ++seen[m]
          if (count > most || (count === most && m === own)) { most = count; out[q] = m }
        }
        for (let Y = -W; Y <= W; Y += W) for (let X = -1; X <= 1; X++) seen[labels[q + Y + X]] = 0
      }
    }
    labels = out
  }

  await pause()
  const data = new Uint8ClampedArray(W * H * 4)
  let labelled = 0
  for (let q = 0; q < W * H; q++) {
    const i = q * 4
    const c = labels[q] === NONE
      ? sample(src, ((q % W) + 0.5) / Z - 0.5, (Math.floor(q / W) + 0.5) / Z - 0.5)
      : (labelled++, palette[labels[q]].colour)
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255
  }
  return labelled >= W * H * MIN_FLAT ? { width: W, height: H, data } : null
}

/** Bilinear colour at a fractional position, clamped to the image. */
function sample({ data: d, width: w, height: h }: RGBAImage, x: number, y: number): [number, number, number] {
  const X = Math.max(0, Math.min(w - 1, x)), Y = Math.max(0, Math.min(h - 1, y))
  const x0 = Math.floor(X), y0 = Math.floor(Y), fx = X - x0, fy = Y - y0
  const a = (y0 * w + x0) * 4, b = x0 < w - 1 ? a + 4 : a, down = y0 < h - 1 ? w * 4 : 0
  const at = (c: number) => (d[a + c] * (1 - fx) + d[b + c] * fx) * (1 - fy) + (d[a + down + c] * (1 - fx) + d[b + down + c] * fx) * fy
  return [at(0), at(1), at(2)]
}
