/** File extension given to a pasted picture that has none, by MIME type. */
const EXTENSIONS = new Map([
  ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/gif', 'gif'],
  ['image/bmp', 'bmp'], ['image/x-ms-bmp', 'bmp'], ['image/tiff', 'tif'],
])
const IMAGE_NAME = /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i
// Names browsers make up for a picture that was copied, not a file.
const PLACEHOLDER = /^(image|blob|unknown|untitled|clipboard)?$/i

/**
 * Pictures to import from a paste, ready for the usual import.
 * Copied files keep their name. A copied picture has none worth showing, so it is called
 * "<label> 1", "<label> 2"… and counted once even when offered in several formats.
 * @param {Iterable<File>} files
 * @param {Iterable<string>} usedNames Names already in the batch, without extension.
 * @param {string} label
 * @returns {File[]}
 */
export function pastedImages(files, usedNames, label) {
  const used = new Set([...usedNames].map((name) => name.toLowerCase()))
  /** @type {File[]} */
  const named = []
  /** @type {File[]} */
  const bitmaps = []
  for (const file of files) {
    const extension = EXTENSIONS.get(file.type)
    if (!extension && !IMAGE_NAME.test(file.name)) continue
    if (PLACEHOLDER.test(file.name.replace(/\.[^.]+$/, ''))) bitmaps.push(file)
    else named.push(IMAGE_NAME.test(file.name) ? file : new File([file], `${file.name}.${extension}`, { type: file.type }))
  }
  const bitmap = bitmaps.find((file) => file.type === 'image/png') ?? bitmaps[0]
  if (!bitmap) return named
  for (const file of named) used.add(file.name.replace(/\.[^.]+$/, '').toLowerCase())
  let number = 1
  while (used.has(`${label} ${number}`.toLowerCase())) number++
  const extension = EXTENSIONS.get(bitmap.type) ?? bitmap.name.split('.').pop()
  return [...named, new File([bitmap], `${label} ${number}.${extension}`, { type: bitmap.type })]
}

/**
 * True when the focused element takes text, so a paste belongs to it.
 * @param {EventTarget | null} target
 */
export function takesText(target) {
  const element = /** @type {Partial<HTMLInputElement> | null} */ (target)
  if (!element) return false
  if (element.isContentEditable || element.tagName === 'TEXTAREA') return true
  return element.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'color', 'file'].includes(element.type ?? '')
}

/**
 * Copy text, also where the modern clipboard is missing or refused (some desktop web views).
 * @param {string} text
 */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    // Fall through to the older command.
  }
  const focused = document.activeElement
  const area = document.createElement('textarea')
  area.value = text
  area.readOnly = true
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
  document.body.append(area)
  try {
    area.select()
    if (!document.execCommand('copy')) throw new Error('Copy refused')
  } finally {
    area.remove()
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
  }
}
