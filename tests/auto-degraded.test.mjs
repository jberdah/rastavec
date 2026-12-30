// Auto on artwork under JPEG artifacts or noise: a cleaned copy is traced, so the result stays
// close to what the clean image gives instead of one path per ripple, and it is measured against
// the image as given. Clean images, textures and images with transparency are left as they are.
// Analysis only detects (cheap); the clean-up runs inside Auto, can be cancelled, keeps nothing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import init, { vectorize_rgba, vectorize_rgba_structured } from '../src/lib/engine/vtracer-next-wasm/vtracer_next.js'

const require = createRequire(new URL('../cli/package.json', import.meta.url))
const sharp = require('sharp')
const code = require('esbuild').buildSync({
  stdin: {
    contents: `export { vectorize, VectorizationCancelled } from './src/lib/engine/vectorize'
export { analyze, cleanSource, photographic, recommend } from './src/lib/engine/analyze'
export { marginal } from './src/lib/engine/degradation'
export { choose, computeMetrics } from './src/lib/engine/core'
export { flatColours, measureDegradation, restoreArtwork } from './src/lib/engine/degradation'
export { redrawEdges } from './src/lib/engine/edge-redraw'
export { DEFAULT_PARAMS } from './src/lib/engine/presets'
export { withVTracerNext, nextOptions } from './src/lib/engine/vtracer-next-trace'
export { parsePaths } from './src/lib/engine/trace-options'`,
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
}).outputFiles[0].text
const { vectorize, VectorizationCancelled, analyze, cleanSource, photographic, marginal, recommend, choose, computeMetrics, flatColours, redrawEdges, measureDegradation, restoreArtwork, DEFAULT_PARAMS, withVTracerNext, nextOptions, parsePaths } =
  await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
await init({ module_or_path: await readFile(new URL('../src/lib/engine/vtracer-next-wasm/vtracer_next_bg.wasm', import.meta.url)) })
// The product's own engine options (shape detection included) and both trace modes, as in the CLI.
const convert = async (image, params, binary, gradients) => {
  const rgba = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength)
  const options = nextOptions(params, binary, gradients)
  if (binary) return vectorize_rgba(rgba, image.width, image.height, options)
  const [svg, report] = vectorize_rgba_structured(rgba, image.width, image.height, options)
  return { svg, report }
}
const backend = withVTracerNext(
  { async rasterize(svg, width, height) { return { width, height, data: new Uint8ClampedArray(await sharp(Buffer.from(svg)).resize(width, height).ensureAlpha().raw().toBuffer()) } } },
  false,
  convert,
  async (image, params, binary) => {
    const result = await convert(image, params, binary, false)
    return parsePaths(typeof result === 'string' ? result : result.svg, params.compactPaths, params.pathPrecision)
  },
)
/** What Auto does to a degraded image before tracing it; null when it leaves the image alone. */
const cleanedSource = async (img) => { const found = analyze(img).degradation; return found ? cleanSource(img, found) : null }
const settings = { presetId: 'auto', params: DEFAULT_PARAMS, auto: { enabled: true, threshold: 3, maxKB: 0 } }

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="#f4f1ea"/>
  <circle cx="110" cy="120" r="78" fill="#1f6fd1"/><rect x="150" y="60" width="130" height="120" rx="18" fill="#f2912d"/>
  <path d="M60 200 L160 40 L260 200 Z" fill="#6a4fb3"/><circle cx="160" cy="150" r="22" fill="#ffffff"/></svg>`
const GRADIENT = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240">
  <defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#2a4d8f"/><stop offset="1" stop-color="#e9b48e"/></linearGradient></defs>
  <rect width="320" height="240" fill="url(#g)"/></svg>`

const image = ({ data, info }) => ({ width: info.width, height: info.height, data: new Uint8ClampedArray(data) })
const raw = (input) => sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true }).then(image)
const render = (svg) => raw(Buffer.from(svg))
const jpeg = async (svg, quality, chromaSubsampling = '4:2:0') => raw(await sharp(Buffer.from(svg)).jpeg({ quality, chromaSubsampling }).toBuffer())
/** Additive Gaussian noise per channel, from a fixed seed. */
function noisy(img, sigma, seed = 20261113) {
  let s = seed >>> 0
  const uniform = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296
  const out = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }
  for (let i = 0; i < out.data.length; i++) {
    if ((i & 3) === 3) continue
    out.data[i] = img.data[i] + sigma * Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform())
  }
  return out
}
function rmse(a, b) {
  let sum = 0
  for (let i = 0; i < a.data.length; i += 4) for (let c = 0; c < 3; c++) sum += (a.data[i + c] - b.data[i + c]) ** 2
  return Math.sqrt(sum / (a.width * a.height * 3))
}
/** Share (%) of pixels further than 32 levels from the reference in some channel. */
function visibleDiff(a, b) {
  let n = 0
  for (let i = 0; i < a.data.length; i += 4) if (Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2])) > 32) n++
  return (100 * n) / (a.width * a.height)
}

test('clean artwork is not taken for degraded', async () => {
  for (const svg of [LOGO, GRADIENT]) {
    const img = await render(svg)
    assert.equal(measureDegradation(img), null)
    assert.equal(analyze(img).degradation, null)
    assert.equal(await cleanedSource(img), null)
  }
  // Resampling (ringing of its own, softer edges) is not degradation either.
  const half = await raw(await sharp(Buffer.from(LOGO)).resize(160).png().toBuffer())
  assert.equal(measureDegradation(half), null)
})

test('JPEG artifacts are detected at any usual quality and the logo reads as flat again', async () => {
  const clean = analyze(await render(LOGO))
  assert.equal(clean.kind, 'flat')
  for (const [quality, chroma] of [[40, '4:2:0'], [75, '4:2:0'], [75, '4:4:4'], [92, '4:2:0']]) {
    const img = await jpeg(LOGO, quality, chroma)
    assert.ok(analyze(img).degradation, `q${quality} ${chroma} not detected`)
    const a = (await cleanedSource(img)).analysis
    assert.ok(a.cleanup)
    assert.equal(a.kind, 'flat', `q${quality} ${chroma}`)
    // Quality 40 leaves a few more shades along edges.
    assert.ok(a.dominantColors <= clean.dominantColors + (quality < 60 ? 4 : 1), `q${quality} ${chroma}: ${a.dominantColors} colours`)
    assert.deepEqual(recommend(a).notes.at(-1), 'cleaned')
  }
})

test('noise is detected and removed; the logo reads as flat, not as a photo', async () => {
  const clean = await render(LOGO)
  for (const sigma of [2, 5, 10]) {
    const img = noisy(clean, sigma)
    // Analysis describes the file as given: grain everywhere reads as a photo until Auto cleans it.
    assert.equal(analyze(img).kind, 'photo')
    const cleaned = await cleanedSource(img)
    assert.ok(cleaned, `sigma ${sigma} not detected`)
    assert.ok(Math.abs(cleaned.analysis.cleanup.sigma - sigma) < sigma * 0.35, `sigma ${sigma} estimated ${cleaned.analysis.cleanup.sigma}`)
    assert.equal(cleaned.analysis.kind, 'flat')
    assert.equal(cleaned.analysis.dominantColors, analyze(clean).dominantColors)
    assert.ok(rmse(cleaned.image, clean) < rmse(img, clean) * 0.6, `sigma ${sigma}: ${rmse(cleaned.image, clean)} vs ${rmse(img, clean)}`)
  }
})

test('cleaning brings a JPEG closer to the clean image and keeps its edges', async () => {
  const clean = await render(LOGO)
  for (const quality of [40, 75]) {
    const img = await jpeg(LOGO, quality)
    const cleaned = await cleanedSource(img)
    assert.ok(rmse(cleaned.image, clean) < rmse(img, clean), `q${quality}`)
    assert.ok(visibleDiff(cleaned.image, clean) <= visibleDiff(img, clean) + 0.05, `q${quality}: ${visibleDiff(cleaned.image, clean)} vs ${visibleDiff(img, clean)}`)
  }
})

const FLAT = [[244, 241, 234], [31, 111, 209], [242, 145, 45], [106, 79, 179], [255, 255, 255]]
const near = (a, b, reach) => Math.max(...a.map((v, c) => Math.abs(v - b[c]))) <= reach

test('the flat colours of a logo are found under strong JPEG compression, a gradient has none', async () => {
  for (const quality of [75, 40, 25]) {
    const cleaned = await cleanedSource(await jpeg(LOGO, quality))
    const found = flatColours(cleaned.image.data, 320, 240).map(({ colour }) => colour)
    for (const colour of FLAT) assert.ok(found.some((c) => near(c, colour, 8)), `q${quality}: ${colour} missing from ${found.join(' ')}`)
  }
  for (const img of [await render(GRADIENT), await jpeg(GRADIENT, 75)]) {
    assert.deepEqual(flatColours(img.data, 320, 240), [])
    assert.equal(await redrawEdges(img), null)
  }
})

test('redrawn edges leave only the flat colours, where the clean image has them', async () => {
  const large = await raw(await sharp(Buffer.from(LOGO), { density: 144 }).png().toBuffer())
  for (const quality of [75, 40]) {
    const { image: cleaned } = await cleanedSource(await jpeg(LOGO, quality))
    const redrawn = await redrawEdges(cleaned)
    assert.deepEqual([redrawn.width, redrawn.height], [640, 480])
    let stray = 0
    for (let i = 0; i < redrawn.data.length; i += 4) if (!FLAT.some((c) => near([...redrawn.data.subarray(i, i + 3)], c, 8))) stray++
    assert.ok(stray < 640 * 480 * 0.01, `q${quality}: ${stray} pixels off the flat colours`)
    // Compared with the logo rendered at that size, only a thin line along the edges differs.
    assert.ok(visibleDiff(redrawn, large) < 2, `q${quality}: ${visibleDiff(redrawn, large)}%`)
  }
})

test('redrawing can be cancelled', async () => {
  const { image: cleaned } = await cleanedSource(await jpeg(LOGO, 75))
  await assert.rejects(redrawEdges(cleaned, async () => { throw new VectorizationCancelled() }), VectorizationCancelled)
})

test('Auto keeps a gradient one gradient under strong JPEG compression', async () => {
  for (const quality of [75, 40, 25]) {
    const result = await vectorize(await jpeg(GRADIENT, quality), settings, backend)
    const { metrics } = result.trials[result.chosen]
    assert.ok(metrics.paths <= 2 && metrics.pctDiff < 0.5, `q${quality}: ${metrics.paths} paths, ${metrics.pctDiff}%`)
  }
})

/** Artwork on a gentle gradient, whose ends look like flat colours to a wide histogram search. */
const onGradient = (span, kind) => {
  const light = [245, 238, 225], dark = light.map((v) => v - span)
  const [tag, axis, start, end] = {
    down: ['linearGradient', 'x1="0" y1="0" x2="0" y2="1"', light, dark],
    across: ['linearGradient', 'x1="0" y1="0" x2="1" y2="1"', light, dark],
    radial: ['radialGradient', 'cx="0.5" cy="0.5" r="0.7"', dark, light],
  }[kind]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><defs><${tag} id="g" ${axis}>
    <stop offset="0" stop-color="rgb(${start})"/><stop offset="1" stop-color="rgb(${end})"/></${tag}></defs>
    <rect width="600" height="400" fill="url(#g)"/><circle cx="200" cy="200" r="90" fill="#1f5fbf"/><rect x="350" y="170" width="180" height="40" fill="#111"/></svg>`
}

test('a gentle gradient behind JPEG artwork is not taken for flat colours', async () => {
  for (const [span, kind, quality] of [[24, 'down', 90], [32, 'across', 60], [40, 'across', 60], [40, 'down', 90], [34, 'radial', 60]]) {
    const name = `${kind}, span ${span}, q${quality}`
    const img = await jpeg(onGradient(span, kind), quality), clean = await render(onGradient(span, kind))
    const { image: cleaned } = await cleanedSource(img)
    const background = flatColours(cleaned.data, 600, 400).filter(({ colour: [r, , b], radius }) => r > 180 && r > b && radius > 3)
    assert.deepEqual(background, [], name)
    const result = await vectorize(img, settings, backend)
    const { svg } = result.trials[result.chosen]
    assert.match(svg, /<(linear|radial)Gradient/, name)
    // A few levels everywhere stay under the visible-difference threshold: compare the means.
    const rendered = await backend.rasterize(svg, 600, 400)
    let error = 0
    for (let i = 0; i < clean.data.length; i++) error += Math.abs(rendered.data[i] - clean.data[i])
    assert.ok(error / (600 * 400 * 3) < 2.5, `${name}: ${error / (600 * 400 * 3)} levels off`)
  }
})

const BEAR = `<rect width="120" height="120" fill="#e9f5db"/><circle cx="30" cy="32" r="16" fill="#7f5539"/><circle cx="90" cy="32" r="16" fill="#7f5539"/>
  <circle cx="60" cy="64" r="44" fill="#9c6644"/><ellipse cx="60" cy="80" rx="20" ry="15" fill="#ede0d4"/><circle cx="44" cy="56" r="5" fill="#111"/>
  <circle cx="76" cy="56" r="5" fill="#111"/><ellipse cx="60" cy="73" rx="7" ry="5" fill="#111"/><path d="M60 78 V86 M50 88 Q60 95 70 88" stroke="#111" stroke-width="2" fill="none"/>`
const CHECK = `<rect width="120" height="120" fill="#fff"/><circle cx="60" cy="60" r="50" fill="#e63946"/><path d="M35 60 L55 80 L88 42" fill="none" stroke="#fff" stroke-width="9"/>`
const icon = (shapes, side) => `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}"><g transform="scale(${side / 120})">${shapes}</g></svg>`
const autoTrials = async (svg, quality) => {
  const { trials, chosen } = await vectorize(await jpeg(svg, quality), settings, backend)
  return { chosen: trials[chosen], base: trials[0], redrawn: trials.find((t) => t.traceMethod === 'edges-redrawn'), copies: trials.filter((t) => !t.traceMethod && t.traceScale > 1), trials }
}

test('a JPEG icon gives a few smooth shapes, close to the icon it was made from', async () => {
  const { chosen, redrawn, copies } = await autoTrials(icon(BEAR, 200), 75)
  assert.ok(redrawn, 'redrawn edges are still compared')
  assert.ok(chosen.metrics.paths <= 20 && chosen.metrics.pctDiff < 1, `${chosen.metrics.paths} paths, ${chosen.metrics.pctDiff}%`)
  assert.equal(copies.length, 0)
  const drawing = await render(icon(BEAR, 200)), traced = await backend.rasterize(chosen.svg, 200, 200)
  assert.ok(rmse(traced, drawing) <= 4, `${rmse(traced, drawing)} levels from the drawing`)
})

test('a small JPEG icon that redrawing rounds keeps its other trials', async () => {
  const { chosen, redrawn, copies, trials } = await autoTrials(icon(CHECK, 64), 50)
  assert.ok(redrawn.comparisonOnly)
  assert.notEqual(chosen, redrawn)
  // No enlarged copy, smooth or not: it would keep the ripples of the JPEG.
  assert.equal(copies.length, 0)
  assert.ok(!trials.some((t) => t.traceMethod === 'smoothly-enlarged'))
  assert.ok(trials.some((t) => t.traceMethod === 'antialias-resolved'))
  assert.ok(chosen.metrics.paths <= 10, `${chosen.metrics.paths} paths`)
})

test('redrawn edges do not take the place of a better trial on small JPEG icons', async () => {
  const card = `<rect width="120" height="120" fill="#fff"/><rect x="12" y="12" width="96" height="96" rx="10" fill="#2b6cb0"/>`
    + [30, 44, 59, 73, 88].map((y) => `<rect x="24" y="${y}" width="${y % 2 ? 72 : 54}" height="3.6" fill="#fff"/>`).join('')
  const resolved = await autoTrials(icon(card, 120), 90)
  assert.ok(resolved.redrawn && !resolved.redrawn.comparisonOnly)
  assert.ok(resolved.chosen.metrics.paths <= 10 && resolved.chosen.metrics.pctDiff < 1, `${resolved.chosen.metrics.paths} paths, ${resolved.chosen.metrics.pctDiff}%`)
  // Thin lines: the regular trace beats the redrawn one.
  const lines = `<rect width="120" height="120" fill="#fff"/><rect x="14" y="14" width="92" height="92" rx="14" fill="#ffd166" stroke="#073b4c" stroke-width="3"/>
    <path d="M30 40 H90 M30 60 H90 M30 80 H66" stroke="#073b4c" stroke-width="4"/><circle cx="84" cy="82" r="9" fill="#ef476f"/>`
  const thin = await autoTrials(icon(lines, 200), 90)
  assert.ok(thin.redrawn.score > thin.base.score && thin.chosen !== thin.redrawn)
  assert.ok(thin.chosen.metrics.pctDiff < 3, `${thin.chosen.metrics.pctDiff}%`)
})

test('redrawing keeps a faint shape away from edges', async () => {
  const width = 200, height = 160
  const img = { width, height, data: new Uint8ClampedArray(width * height * 4) }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const c = y < 40 ? [255, 255, 255] : (x - 100) ** 2 + (y - 110) ** 2 < 400 ? [170, 108, 62] : [161, 102, 57]
    img.data.set([...c, 255], (y * width + x) * 4)
  }
  const redrawn = await redrawEdges(img)
  assert.deepEqual([...redrawn.data.subarray((220 * 400 + 200) * 4, (220 * 400 + 200) * 4 + 3)], [170, 108, 62])
  assert.deepEqual([...redrawn.data.subarray((220 * 400 + 60) * 4, (220 * 400 + 60) * 4 + 3)], [161, 102, 57])
})

test('a noisy gradient stays a gradient: no bands, no flattening', async () => {
  const clean = await render(GRADIENT)
  const cleaned = await cleanedSource(noisy(clean, 4))
  assert.ok(cleaned)
  assert.notEqual(cleaned.analysis.kind, 'photo')
  assert.ok(cleaned.analysis.smoothRamps > 0.8, `ramps ${cleaned.analysis.smoothRamps}`)
  assert.ok(rmse(cleaned.image, clean) < 1.5, `rmse ${rmse(cleaned.image, clean)}`)
  let worst = 0
  const d = cleaned.image.data
  for (let y = 0; y < 240; y++) for (let x = 1; x < 320; x++) {
    const i = (y * 320 + x) * 4
    worst = Math.max(worst, Math.abs(d[i] - d[i - 4]), Math.abs(d[i + 1] - d[i - 3]), Math.abs(d[i + 2] - d[i - 2]))
  }
  assert.ok(worst <= 6, `largest step ${worst}`)
})

test('textures, photos and images with transparency are left alone', async () => {
  // A texture: strong, structured variation everywhere.
  const width = 256, height = 192
  const texture = { width, height, data: new Uint8ClampedArray(width * height * 4) }
  let s = 7
  const rand = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4
    const v = 128 + 60 * Math.sin(x / 3.1) * Math.cos(y / 2.3) + 50 * Math.sin((x + 2 * y) / 7.7) + 90 * (rand() - 0.5)
    texture.data[i] = v; texture.data[i + 1] = v * 0.8 + 30 * rand(); texture.data[i + 2] = 255 - v; texture.data[i + 3] = 255
  }
  // Not `equal`: a failure would print the whole image, for minutes.
  assert.ok(await cleanedSource(texture) === null)
  assert.equal(analyze(texture).kind, 'photo')
  assert.deepEqual(flatColours(texture.data, width, height), [])
  // Transparency: lossy formats that matter here have none.
  const cutout = noisy(await render(LOGO), 5)
  cutout.data[3] = 0
  assert.equal(measureDegradation(cutout), null)
  assert.equal(analyze(cutout).degradation, null)
})

test('restoring leaves flat areas far from edges untouched', async () => {
  const img = await jpeg(LOGO, 75)
  const restored = await restoreArtwork(img, measureDegradation(img))
  // The top-left corner is plain background, far from any shape.
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
    const i = (y * img.width + x) * 4
    assert.deepEqual([...restored.data.subarray(i, i + 4)], [...img.data.subarray(i, i + 4)])
  }
})

test('Auto on a JPEG or noisy logo gives about what the clean logo gives', async () => {
  const clean = await render(LOGO)
  const reference = await vectorize(clean, settings, backend)
  const best = reference.trials[reference.chosen]
  assert.equal(reference.analysis.cleanup, undefined)
  // The clean logo is 5 paths. Before the clean-up the JPEGs gave 315 and 429; quality 40 still
  // leaves specks along the edges.
  for (const [name, img, maxPaths, maxBytes] of [['jpeg q75', await jpeg(LOGO, 75), 8, 7168], ['jpeg q40', await jpeg(LOGO, 40), 15, 10240], ['noise 5', noisy(clean, 5), 8, 7168]]) {
    const result = await vectorize(img, settings, backend)
    const trial = result.trials[result.chosen]
    const redrawn = result.trials.find((t) => t.traceMethod === 'edges-redrawn')
    assert.ok(redrawn && !redrawn.comparisonOnly && redrawn.metrics.pctDiff < 3, name)
    assert.ok(result.analysis.cleanup, name)
    assert.ok(result.notes.includes('cleaned'), name)
    assert.equal(result.analysis.kind, 'flat', name)
    assert.ok(trial.metrics.paths <= maxPaths, `${name}: ${trial.metrics.paths} paths, clean ${best.metrics.paths}`)
    assert.ok(trial.metrics.bytes <= maxBytes, `${name}: ${trial.metrics.bytes} bytes, clean ${best.metrics.bytes}`)
    // Reported differences are against the image as given, not against the cleaned copy.
    const rendered = await backend.rasterize(trial.svg, clean.width, clean.height)
    assert.equal(trial.metrics.pctDiff, computeMetrics(img, rendered, trial.svg).pctDiff, name)
    // Against the clean image, the trace of the degraded one is about as close as the degraded image itself.
    assert.ok(visibleDiff(rendered, clean) <= visibleDiff(img, clean) + 1.5, `${name}: ${visibleDiff(rendered, clean)}% vs input ${visibleDiff(img, clean)}%`)
  }
})

test('a chosen preset traces the image as given and keeps its analysis', async () => {
  const img = await jpeg(LOGO, 75)
  const given = analyze(img)
  const result = await vectorize(img, { ...settings, presetId: 'flat' }, backend, { analysis: given })
  assert.equal(result.notes, undefined)
  assert.equal(result.analysis.cleanup, undefined)
  assert.equal(result.analysis.kind, given.kind)
  assert.equal(result.analysis.dominantColors, given.dominantColors)
  // Detection is still reported.
  assert.ok(result.analysis.degradation)
})

test('analysis detects without cleaning, and stays cheap on a large image', async () => {
  // 12 megapixels of noisy flat shapes.
  const width = 4000, height = 3000
  const big = { width, height, data: new Uint8ClampedArray(width * height * 4) }
  let s = 99
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const v = ((x >> 8) + (y >> 8)) & 1 ? 200 : 60
    big.data[i] = v + (s & 15) - 8; big.data[i + 1] = v + ((s >> 4) & 15) - 8; big.data[i + 2] = v + ((s >> 8) & 15) - 8; big.data[i + 3] = 255
  }
  analyze({ width: 64, height: 64, data: new Uint8ClampedArray(64 * 64 * 4).fill(255) })
  const started = performance.now()
  const a = analyze(big)
  const elapsed = performance.now() - started
  assert.ok(a.degradation, 'not detected')
  assert.equal(a.cleanup, undefined)
  // About 0.3 s on a quiet machine; the clean-up itself takes over ten.
  assert.ok(elapsed < 5000, `analysis took ${Math.round(elapsed)} ms`)
})

test('the clean-up can be cancelled while it runs, and Auto stops with it', async () => {
  const img = noisy(await render(LOGO), 5)
  let pauses = 0
  await assert.rejects(restoreArtwork(img, measureDegradation(img), async () => { if (++pauses === 3) throw new Error('stop') }), /stop/)
  let asked = 0
  await assert.rejects(vectorize(img, settings, backend, { shouldCancel: () => ++asked > 2 }), VectorizationCancelled)
})

test('a result that lost the drawing is never chosen over one that kept it', () => {
  const metrics = (extra) => ({ width: 100, height: 100, iou: 1, alphaDiff: 0, rgbWhite: 3, rgbDark: 3, pctDiff: 6.5, bytes: 20000, paths: 150, embeddedRaster: false, ...extra })
  const real = { metrics: metrics({ inkKept: 0.48 }), score: 41.9 }
  const empty = { metrics: metrics({ pctDiff: 6.8, bytes: 182, paths: 0, inkKept: 0 }), score: 40.8 }
  const faint = { metrics: metrics({ bytes: 6700, paths: 80, inkKept: 0.07 }), score: 40.9 }
  assert.equal(choose([empty, faint, real], 0, { preferSimplicity: true }), 2)
  // Nothing kept anything: the usual rules apply.
  assert.equal(choose([empty, { ...empty, score: 50 }], 0), 0)
  // Results without the measure (older sessions) are not penalised.
  assert.equal(choose([{ metrics: metrics({}), score: 30 }, real], 0), 0)
  // A result that draws too much does not set the bar: the faithful one stays in.
  const bloated = { metrics: metrics({ inkKept: 2.2 }), score: 45 }
  assert.equal(choose([bloated, { metrics: metrics({ inkKept: 0.95 }), score: 30 }], 0), 1)
})

test('a JPEG photograph is traced as it is', async () => {
  // A smooth, many-coloured scene with a horizon and a few hard shapes, saved as JPEG.
  const width = 480, height = 320
  const scene = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 3
    const sky = y < 170 + 12 * Math.sin(x / 40)
    const sun = (x - 350) ** 2 + (y - 70) ** 2 < 900
    scene[i] = sun ? 250 : sky ? 90 + y * 0.6 + 30 * Math.sin(x / 90) : 60 + (y - 170) * 0.5 + 25 * Math.sin(x / 23 + y / 31)
    scene[i + 1] = sun ? 235 : sky ? 130 + y * 0.4 : 110 + (y - 170) * 0.3 + 30 * Math.sin(x / 37)
    scene[i + 2] = sun ? 170 : sky ? 210 - y * 0.2 + 20 * Math.cos(x / 70) : 50 + 20 * Math.sin(y / 17 + x / 53)
  }
  const img = await raw(await sharp(scene, { raw: { width, height, channels: 3 } }).jpeg({ quality: 75 }).toBuffer())
  const a = analyze(img)
  assert.ok(a.degradation, 'artifacts not detected')
  assert.ok(photographic(a), `${a.kind}, ${a.dominantColors} colours, ramps ${a.smoothRamps}`)
  const result = await vectorize(img, settings, backend, { analysis: a })
  assert.equal(result.analysis.cleanup, undefined)
  assert.ok(!result.notes.includes('cleaned') && !result.notes.includes('uncleaned'), result.notes.join())
  // Artwork is not photographic, whatever JPEG did to it: a logo, a gradient.
  assert.ok(!photographic(analyze(await jpeg(LOGO, 40))))
  assert.ok(!photographic(analyze(await jpeg(GRADIENT, 75))))
})

test('thin evidence of artifacts is told from a JPEG, a block grid or noise', () => {
  const found = (extra) => ({ ringing: 0.5, grain: 0.004, blocks: 1, sigma: 0, reach: 0.1, ...extra })
  // A clean logo with a little ringing of its own measured 0.38; a JPEG of quality 95 0.40.
  assert.ok(marginal(found({ ringing: 0.38 })))
  assert.ok(!marginal(found({ ringing: 0.5 })))
  assert.ok(!marginal(found({ ringing: 0.3, blocks: 1.5 })))
  assert.ok(!marginal(found({ ringing: 0.4, grain: 0.15, sigma: 2 })))
})
