import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pastedImages, takesText } from '../src/lib/clipboard.js'

const file = (name, type) => new File(['x'], name, { type })
const names = (files, used = []) => pastedImages(files, used, 'image collée').map((f) => f.name)

test('a copied picture gets a clear numbered name', () => {
  assert.deepEqual(names([file('image.png', 'image/png')]), ['image collée 1.png'])
  assert.deepEqual(names([file('', 'image/jpeg')]), ['image collée 1.jpg'])
})

test('numbering skips the names already in the batch, whatever their case', () => {
  assert.deepEqual(names([file('image.png', 'image/png')], ['Image Collée 1', 'logo', 'image collée 2']), ['image collée 3.png'])
})

test('copied files keep their names and all come in', () => {
  assert.deepEqual(names([file('logo.png', 'image/png'), file('Photo.JPG', 'image/jpeg'), file('scan.tiff', '')]), ['logo.png', 'Photo.JPG', 'scan.tiff'])
})

test('one picture offered in several formats is imported once, as PNG', () => {
  assert.deepEqual(names([file('image.tiff', 'image/tiff'), file('image.png', 'image/png')]), ['image collée 1.png'])
})

test('a file whose name has no extension gets the one of its type', () => {
  assert.deepEqual(names([file('logo', 'image/webp')]), ['logo.webp'])
})

test('anything the import cannot read is left out', () => {
  assert.deepEqual(names([file('notes.txt', 'text/plain'), file('logo.svg', 'image/svg+xml'), file('image.heic', 'image/heic')]), [])
  assert.deepEqual(names([]), [])
})

test('the pasted content is kept unchanged', async () => {
  const [pasted] = pastedImages([new File(['pixels'], 'image.png', { type: 'image/png' })], [], 'pasted image')
  assert.equal(await pasted.text(), 'pixels')
  assert.equal(pasted.type, 'image/png')
})

test('a paste belongs to text fields, not to sliders and buttons', () => {
  assert.equal(takesText({ tagName: 'INPUT', type: 'number' }), true)
  assert.equal(takesText({ tagName: 'TEXTAREA' }), true)
  assert.equal(takesText({ tagName: 'DIV', isContentEditable: true }), true)
  assert.equal(takesText({ tagName: 'INPUT', type: 'range' }), false)
  assert.equal(takesText({ tagName: 'BUTTON' }), false)
  assert.equal(takesText(null), false)
})
