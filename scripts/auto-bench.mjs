// How close does Auto come to the drawing an image was made from? Each SVG of the corpus is drawn
// at the asked size (and saved as JPEG if asked), Auto traces that image, and every trial, drawn
// four times larger, is compared with the original SVG at the same size. Auto never sees the
// drawing: this is an outside judge of its choice, unlike the measures it chooses with.
//
//   node scripts/auto-bench.mjs <svg or directory>... [--size 256] [--jpeg 75] [--part 0/4] [--out results.jsonl]
//
// Per image: the chosen trial and the trial nearest to the drawing. `--part` splits a long run
// between processes. Compare two versions of Auto by running each from its own checkout.
import { appendFileSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import init, { vectorize_rgba, vectorize_rgba_structured } from '../src/lib/engine/vtracer-next-wasm/vtracer_next.js'

const require = createRequire(new URL('../cli/package.json', import.meta.url))
const sharp = require('sharp')
const bundled = require('esbuild').buildSync({
  stdin: {
    contents: `export { vectorize } from './src/lib/engine/vectorize'; export { DEFAULT_PARAMS } from './src/lib/engine/presets'; export { nextOptions, withVTracerNext } from './src/lib/engine/vtracer-next-trace'; export { parsePaths } from './src/lib/engine/trace-options'`,
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', platform: 'node', external: ['sharp'],
}).outputFiles[0].text
const { vectorize, DEFAULT_PARAMS, nextOptions, withVTracerNext, parsePaths } = await import(`data:text/javascript;base64,${Buffer.from(bundled).toString('base64')}`)
await init({ module_or_path: readFileSync(new URL('../src/lib/engine/vtracer-next-wasm/vtracer_next_bg.wasm', import.meta.url)) })

const args = process.argv.slice(2)
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args.splice(i, 2)[1] }
const size = Number(option('--size', 256)), quality = Number(option('--jpeg', 0)), out = option('--out', null)
const [part, parts] = option('--part', '0/1').split('/').map(Number)
const files = args.flatMap((path) => statSync(path).isDirectory() ? readdirSync(path).filter((f) => f.endsWith('.svg')).sort().map((f) => join(path, f)) : [path])
  .filter((_, i) => i % parts === part)
if (!files.length) { console.error('usage: node scripts/auto-bench.mjs <svg or directory>... [--size 256] [--jpeg 75] [--part 0/4] [--out results.jsonl]'); process.exit(2) }

const SCALE = 4, DARK = 32
/** Drawn at that size, its curves included: librsvg is given the density, nothing is enlarged. */
async function draw(svg, width, height) {
  const source = Buffer.from(svg), meta = await sharp(source).metadata()
  const density = Math.min(2400, Math.max(1, 72 * width / meta.width))
  return new Uint8ClampedArray(await sharp(source, { density, limitInputPixels: false }).resize(width, height, { fit: 'fill' }).ensureAlpha().raw().toBuffer())
}
/** Mean (quadratic) difference in levels, on white and on dark. */
function difference(a, b) {
  let sum = 0
  for (let i = 0; i < a.length; i += 4) {
    const x = a[i + 3] / 255, y = b[i + 3] / 255
    for (let c = 0; c < 3; c++) {
      const v = a[i + c] * x - b[i + c] * y
      sum += (v + 255 * (y - x)) ** 2 + (v + DARK * (y - x)) ** 2
    }
  }
  return Math.sqrt(sum / (a.length / 4) / 6)
}
const convert = async (src, params, binary, gradients) => {
  const options = nextOptions(params, binary, gradients), rgba = new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.byteLength)
  if (binary) return vectorize_rgba(rgba, src.width, src.height, options)
  const [svg, report] = vectorize_rgba_structured(rgba, src.width, src.height, options)
  return { svg, report }
}
const rasterize = async (svg, width, height) => ({ width, height, data: new Uint8ClampedArray(await sharp(Buffer.from(svg), { limitInputPixels: false }).resize(width, height, { fit: 'fill' }).ensureAlpha().raw().toBuffer()) })
const backend = withVTracerNext({ rasterize }, false, convert, async (image, params, binary) => {
  const result = await convert(image, params, binary, false)
  return parsePaths(typeof result === 'string' ? result : result.svg, params)
})

const totals = { images: 0, chosen: 0, best: 0, paths: 0, ms: 0 }
for (const file of files) {
  try {
    const svg = readFileSync(file, 'utf8'), meta = await sharp(Buffer.from(svg)).metadata(), k = size / Math.max(meta.width, meta.height)
    const width = Math.max(8, Math.round(meta.width * k)), height = Math.max(8, Math.round(meta.height * k))
    let image = sharp(Buffer.from(await draw(svg, width, height)), { raw: { width, height, channels: 4 } })
    let drawing = await draw(svg, width * SCALE, height * SCALE)
    if (quality) {
      image = sharp(await image.flatten({ background: '#fff' }).jpeg({ quality }).toBuffer()).ensureAlpha()
      drawing = new Uint8ClampedArray(await sharp(Buffer.from(drawing), { raw: { width: width * SCALE, height: height * SCALE, channels: 4 } }).flatten({ background: '#fff' }).ensureAlpha().raw().toBuffer())
    }
    const src = { width, height, data: new Uint8ClampedArray(await image.raw().toBuffer()) }
    const started = performance.now()
    const result = await vectorize(src, { presetId: 'auto', params: { ...DEFAULT_PARAMS }, auto: { enabled: true, threshold: 3, maxKB: 0 } }, backend)
    const ms = Math.round(performance.now() - started), trials = []
    for (const trial of result.trials) trials.push({
      method: trial.traceMethod ?? 'trace', params: trial.params, score: trial.score, metrics: trial.metrics,
      error: difference(await draw(trial.svg, width * SCALE, height * SCALE), drawing),
    })
    const chosen = trials[result.chosen], best = trials.reduce((a, b) => b.error < a.error ? b : a)
    totals.images++; totals.chosen += chosen.error; totals.best += best.error; totals.paths += chosen.metrics.paths; totals.ms += ms
    console.log(`${basename(file).slice(0, 40).padEnd(40)} chosen ${chosen.error.toFixed(1).padStart(5)} ${String(chosen.metrics.paths).padStart(5)} paths ${chosen.method.padEnd(22)} | nearest ${best.error.toFixed(1).padStart(5)} ${String(best.metrics.paths).padStart(5)} paths ${best.method.padEnd(22)} ${ms} ms`)
    if (out) appendFileSync(out, JSON.stringify({ file, size, quality, width, height, ms, kind: result.analysis.kind, chosen: result.chosen, trials }) + '\n')
  } catch (error) { console.log(`${basename(file)}: ${error.message}`) }
}
const mean = (sum) => (sum / Math.max(1, totals.images)).toFixed(2)
console.log(`\n${totals.images} images: chosen ${mean(totals.chosen)}, nearest ${mean(totals.best)}, ${mean(totals.paths)} paths, ${mean(totals.ms)} ms`)
