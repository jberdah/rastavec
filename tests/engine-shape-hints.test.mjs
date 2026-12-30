import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import init, { vectorize_rgba, vectorize_rgba_structured } from '../src/lib/engine/vtracer-next-wasm/vtracer_next.js'

const sharp = createRequire(new URL('../cli/package.json', import.meta.url))('sharp')
const { buildSync } = createRequire(new URL('../cli/package.json', import.meta.url))('esbuild')
const bundled = buildSync({ stdin: { contents: `export { runTrial } from './src/lib/engine/vectorize'; export { DEFAULT_PARAMS } from './src/lib/engine/presets'; export { editShape } from './src/lib/engine/shape-edits'; export { nextOptions, parseShapeHints, withVTracerNext } from './src/lib/engine/vtracer-next-trace'`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node', external: ['sharp'] }).outputFiles[0].text
const { runTrial, DEFAULT_PARAMS, nextOptions, parseShapeHints, withVTracerNext, editShape } = await import(`data:text/javascript;base64,${Buffer.from(bundled).toString('base64')}`)
await init({ module_or_path: await readFile(new URL('../src/lib/engine/vtracer-next-wasm/vtracer_next_bg.wasm', import.meta.url)) })

const base = { async rasterize(svg, width, height) {
  const data = await sharp(Buffer.from(svg)).resize(width, height).ensureAlpha().raw().toBuffer()
  return { width, height, data: new Uint8ClampedArray(data) }
} }
const convert = async (src, params, binary, gradients) => {
  const options = nextOptions(params, binary, gradients)
  if (binary) return vectorize_rgba(new Uint8Array(src.data), src.width, src.height, options)
  const [svg, report] = vectorize_rgba_structured(new Uint8Array(src.data), src.width, src.height, options)
  return { svg, report }
}
const backend = withVTracerNext(base, false, convert, () => { throw Error('unexpected binary route') })

function image(width, height, colour) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(colour(x + 0.5, y + 0.5), (y * width + x) * 4)
  return { width, height, data }
}

test('a color trace reports overlapping discs as exact circles, the hidden one completed', async () => {
  // A blue disc partly covering a red one, on white.
  const discs = image(200, 140, (x, y) => Math.hypot(x - 120, y - 75) <= 42 ? [40, 90, 200, 255] : Math.hypot(x - 75, y - 65) <= 45 ? [220, 60, 50, 255] : [255, 255, 255, 255])
  const trial = await runTrial(discs, { ...DEFAULT_PARAMS }, true, backend)
  const circles = (trial.shapes ?? []).filter((shape) => shape.kind === 'circle')
  assert.equal(circles.length, 2, JSON.stringify(trial.shapes))
  const red = circles.find((circle) => Math.abs(circle.cx - 75) < 1)
  assert.ok(red && Math.abs(red.cy - 65) < 1 && Math.abs(red.r - 45) < 1, 'the partly hidden disc is reported whole')
  // The hint index is the ordinal of the <path> in the SVG.
  const outlines = [...trial.svg.matchAll(/<path\b[^>]*\bd="([^"]*)"/g)].map((match) => match[1])
  for (const circle of circles) assert.equal((outlines[circle.index].match(/[Cc]/g) ?? []).length, 4, outlines[circle.index])
  assert.ok(trial.metrics.pctDiff < 1, `completion keeps the picture: ${trial.metrics.pctDiff}`)
})

test('the gradient route keeps a gentle ramp and reports its gradient paint', async () => {
  // Half a level per pixel: without band preservation the engine flattens it to one colour.
  const ramp = image(400, 80, (x) => [30 + x / 2, 225 - x / 2, 120, 255])
  const flat = await runTrial(ramp, { ...DEFAULT_PARAMS }, true, backend)
  const fitted = await runTrial(ramp, { ...DEFAULT_PARAMS }, false, backend, 1, true)
  assert.equal(fitted.traceMethod, 'experimental-gradients')
  assert.match(fitted.svg, /<linearGradient\b/)
  const gradients = (fitted.shapes ?? []).filter((shape) => shape.gradient)
  assert.ok(gradients.length >= 1, JSON.stringify(fitted.shapes))
  for (const shape of gradients) assert.ok(fitted.svg.includes(`id="${shape.gradient.id}"`))
  assert.ok(fitted.metrics.rgbWhite < flat.metrics.rgbWhite / 3, `fitted ${fitted.metrics.rgbWhite} vs flat ${flat.metrics.rgbWhite}`)
})

test('a tilted ellipse crossed by a bar is reported whole, with its axes and rotation', async () => {
  const [cx, cy, rx, ry, tilt] = [110, 80, 70, 32, 0.4]
  const scene = image(220, 160, (x, y) => {
    if (x > 150 && x < 186 && y > 20 && y < 141) return [30, 40, 60, 255]
    const dx = x - cx, dy = y - cy
    const u = (dx * Math.cos(tilt) + dy * Math.sin(tilt)) / rx, v = (-dx * Math.sin(tilt) + dy * Math.cos(tilt)) / ry
    return u * u + v * v <= 1 ? [240, 150, 40, 255] : [255, 255, 255, 255]
  })
  const trial = await runTrial(scene, { ...DEFAULT_PARAMS }, true, backend)
  const ellipse = (trial.shapes ?? []).find((shape) => shape.kind === 'ellipse')
  assert.ok(ellipse, JSON.stringify(trial.shapes))
  assert.ok(Math.abs(ellipse.cx - cx) < 1 && Math.abs(ellipse.cy - cy) < 1, JSON.stringify(ellipse))
  assert.ok(Math.abs(ellipse.rx - rx) < 1 && Math.abs(ellipse.ry - ry) < 1, JSON.stringify(ellipse))
  const turn = ((ellipse.rotation - tilt * 180 / Math.PI) % 180 + 180) % 180
  assert.ok(turn < 1 || turn > 179, JSON.stringify(ellipse))
  assert.ok(trial.metrics.pctDiff < 1, `completion keeps the picture: ${trial.metrics.pctDiff}`)
})

test('a crescent moon is reported as a crescent with both circles', async () => {
  // Outer disc (100, 100) r 70 minus inner disc (128, 82) r 58, dark on paper, 4×4 supersampled.
  const scene = image(220, 210, (x, y) => {
    let inked = 0
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const px = x - 0.5 + (sx + 0.5) / 4, py = y - 0.5 + (sy + 0.5) / 4
      if (Math.hypot(px - 100, py - 100) <= 70 && Math.hypot(px - 128, py - 82) > 58) inked++
    }
    const t = inked / 16
    return [Math.round(250 - 213 * t), Math.round(249 - 201 * t), Math.round(245 - 183 * t), 255]
  })
  const trial = await runTrial(scene, { ...DEFAULT_PARAMS }, true, backend)
  const crescent = (trial.shapes ?? []).find((shape) => shape.kind === 'crescent')
  assert.ok(crescent, JSON.stringify(trial.shapes))
  assert.ok(Math.abs(crescent.cx - 100) < 1.5 && Math.abs(crescent.cy - 100) < 1.5 && Math.abs(crescent.r - 70) < 1.5, JSON.stringify(crescent))
  assert.ok(Math.abs(crescent.innerCx - 128) < 1.5 && Math.abs(crescent.innerCy - 82) < 1.5 && Math.abs(crescent.innerR - 58) < 1.5, JSON.stringify(crescent))
  assert.ok(trial.metrics.pctDiff < 1, `the picture is kept: ${trial.metrics.pctDiff}`)
})

test('a donut is reported as a ring with both circles, its hole left unpainted', async () => {
  // Outer disc (100, 100) r 70 minus a concentric hole r 35, flat ink on paper, 4×4 supersampled.
  const scene = image(200, 200, (x, y) => {
    let inked = 0
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const px = x - 0.5 + (sx + 0.5) / 4, py = y - 0.5 + (sy + 0.5) / 4
      const d = Math.hypot(px - 100, py - 100)
      if (d <= 70 && d > 35) inked++
    }
    const t = inked / 16
    return [Math.round(250 - 220 * t), Math.round(249 - 139 * t), Math.round(245 - 10 * t), 255]
  })
  const trial = await runTrial(scene, { ...DEFAULT_PARAMS }, true, backend)
  const ring = (trial.shapes ?? []).find((shape) => shape.kind === 'ring')
  assert.ok(ring, JSON.stringify(trial.shapes))
  assert.ok(Math.abs(ring.cx - 100) < 1.5 && Math.abs(ring.cy - 100) < 1.5 && Math.abs(ring.r - 70) < 1.5, JSON.stringify(ring))
  assert.ok(Math.abs(ring.innerCx - 100) < 1.5 && Math.abs(ring.innerCy - 100) < 1.5 && Math.abs(ring.innerR - 35) < 1.5, JSON.stringify(ring))
  const d = [...trial.svg.matchAll(/<path\b[^>]*\bd="([^"]*)"/g)][ring.index]?.[1] ?? ''
  assert.equal((d.match(/M/gi) ?? []).length, 2, `one path, two subpaths: ${d}`)
  assert.ok(trial.metrics.pctDiff < 1, `the picture is kept: ${trial.metrics.pctDiff}`)
})

test('the report keeps rectangles that are objects, not the background or unknown kinds', () => {
  const rect = (index, x0, y0, x1, y1, more = {}) => ({ index, kind: 'rect', cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, width: x1 - x0, height: y1 - y0, radius: 0, rotation: 0, fill: '#ffffff', opacity: 1, bounds: [x0, y0, x1, y1], ...more })
  const gradient = { id: 'vtracer-gradient-4', type: 'linear', stops: 2, opaque: true }
  const report = JSON.stringify({ version: 1, width: 200, height: 100, shapes: [
    rect(0, 0, 0, 200, 100),
    rect(1, 20, 30, 80, 60, { radius: 5 }),
    { index: 3, kind: 'star', cx: 50, cy: 50, points: 5, fill: '#ff0000', opacity: 1, bounds: [40, 40, 60, 60] },
    rect(4, 0, 0, 200, 100, { gradient }),
    { index: 5, kind: 'star', gradient, bounds: [40, 40, 60, 60] },
    rect(6, 0, 0, 200, 100, { radius: 20 }),
    rect(7, 0, 60, 200, 100),
  ] })
  assert.deepEqual(parseShapeHints(report), [
    { index: 1, kind: 'rect', cx: 50, cy: 45, width: 60, height: 30, radius: 5, rotation: 0, bounds: [20, 30, 80, 60] },
    { index: 4, kind: 'path', gradient, bounds: [0, 0, 200, 100] },
    { index: 5, kind: 'path', gradient, bounds: [40, 40, 60, 60] },
    { index: 6, kind: 'rect', cx: 100, cy: 50, width: 200, height: 100, radius: 20, rotation: 0, bounds: [0, 0, 200, 100] },
    { index: 7, kind: 'rect', cx: 100, cy: 80, width: 200, height: 40, radius: 0, rotation: 0, bounds: [0, 60, 200, 100] },
  ])
  // In pixel art every pixel is a rectangle: none is an object.
  assert.deepEqual(parseShapeHints(report, { rects: false }).map((shape) => [shape.index, shape.kind]), [[4, 'path'], [5, 'path']])
  assert.deepEqual(parseShapeHints('not a report'), [])
})

test('rectangles of a few source pixels are not shapes, whatever the copy they were traced from', async () => {
  // Noise: no outline of it is an object, but nearly each pixel is a rectangle, above all enlarged.
  let seed = 7
  const noise = image(24, 24, () => { seed = (seed * 16807) % 2147483647; return [seed % 4 * 80, (seed >> 4) % 4 * 80, (seed >> 8) % 4 * 80, 255] })
  const params = { ...DEFAULT_PARAMS, speckle: 0, colorPrecision: 8, layerDifference: 8 }
  for (const scale of [1, 4]) {
    const trial = await runTrial(noise, params, false, backend, scale)
    assert.ok(trial.metrics.paths > 100, `${trial.metrics.paths} paths`)
    assert.ok(!(trial.shapes ?? []).some((shape) => shape.kind === 'rect' && shape.width * shape.height < 16 * scale * scale))
    assert.ok((trial.metrics.editableShare ?? 0) < 0.1, `x${scale}: ${trial.metrics.editableShare}`)
  }
  // A box of the source is still one in its enlarged copy, and keeps the enlarged coordinates.
  const box = image(40, 30, (x, y) => x > 10 && x < 30 && y > 8 && y < 20 ? [31, 111, 235, 255] : [255, 255, 255, 255])
  const enlarged = await runTrial(box, params, false, backend, 4)
  assert.deepEqual((enlarged.shapes ?? []).map(({ kind, cx, cy, width, height }) => ({ kind, cx, cy, width, height })), [{ kind: 'rect', cx: 80, cy: 56, width: 80, height: 48 }])
})

test('sharp, round and turned boxes are reported as rectangles and redrawn as the engine wrote them', async () => {
  const boxes = [
    { cx: 60, cy: 50, width: 80, height: 50, radius: 0, tilt: 0, ink: [31, 111, 235] },
    { cx: 180, cy: 50, width: 90, height: 56, radius: 14, tilt: 0, ink: [220, 60, 50] },
    { cx: 75, cy: 145, width: 90, height: 40, radius: 8, tilt: 20, ink: [30, 140, 80] },
    { cx: 185, cy: 145, width: 90, height: 30, radius: 15, tilt: 0, ink: [120, 60, 160] },
  ]
  const inside = (box, x, y) => {
    const a = box.tilt * Math.PI / 180, dx = x - box.cx, dy = y - box.cy
    const u = Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) - box.width / 2 + box.radius, v = Math.abs(dy * Math.cos(a) - dx * Math.sin(a)) - box.height / 2 + box.radius
    return Math.min(Math.max(u, v), 0) + Math.hypot(Math.max(u, 0), Math.max(v, 0)) <= box.radius
  }
  // On white, 4×4 supersampled.
  const scene = image(250, 200, (x, y) => {
    const sum = [0, 0, 0]
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const px = x - 0.5 + (sx + 0.5) / 4, py = y - 0.5 + (sy + 0.5) / 4
      const ink = boxes.find((box) => inside(box, px, py))?.ink ?? [255, 255, 255]
      for (let c = 0; c < 3; c++) sum[c] += ink[c] / 16
    }
    return [...sum.map(Math.round), 255]
  })
  const trial = await runTrial(scene, { ...DEFAULT_PARAMS }, true, backend)
  const shapes = trial.shapes ?? []
  assert.equal(shapes.length, boxes.length, `the background is not listed: ${JSON.stringify(shapes)}`)
  for (const box of boxes) {
    const found = shapes.find((shape) => shape.kind === 'rect' && Math.hypot(shape.cx - box.cx, shape.cy - box.cy) < 1)
    assert.ok(found, JSON.stringify(shapes))
    for (const key of ['width', 'height', 'radius']) assert.ok(Math.abs(found[key] - box[key]) < 1, `${key}: ${JSON.stringify(found)}`)
    assert.ok(Math.abs(found.rotation - box.tilt) < 1, JSON.stringify(found))
    // Rewriting the shape with the values it already has draws the same picture.
    const same = editShape(trial.svg, shapes, found.index, { cx: found.cx, cy: found.cy })
    const before = await base.rasterize(trial.svg, 500, 400), after = await base.rasterize(same.svg, 500, 400)
    let worst = 0
    for (let k = 0; k < before.data.length; k++) worst = Math.max(worst, Math.abs(before.data[k] - after.data[k]))
    assert.ok(worst <= 12, `redrawing the box changes a pixel by ${worst}`)
  }
  assert.ok(trial.metrics.pctDiff < 1, `the picture is kept: ${trial.metrics.pctDiff}`)
  // The same scene traced as pixel art has no shapes.
  const pixels = await runTrial(scene, { ...DEFAULT_PARAMS, mode: 'pixel', detectShapes: false }, true, backend)
  assert.ok(!(pixels.shapes ?? []).some((shape) => shape.kind !== 'path'), JSON.stringify(pixels.shapes?.slice(0, 5)))
})
