// Tests chips.js (PRD §7.1 B0). A tiny fake DOM stands in for the browser:
// just enough of document/element for createChip and chipGroup.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createChip, setPressed, isPressed, chipGroup } from '../chips.js'

function fakeDocument() {
  const doc = {
    createElement(tag) {
      const attrs = {}
      const listeners = {}
      const classes = new Set()
      const el = {
        tagName: tag.toUpperCase(),
        ownerDocument: doc,
        dataset: {},
        children: [],
        textContent: '',
        type: '',
        set className(v) { classes.clear(); v.split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)) },
        get className() { return [...classes].join(' ') },
        classList: { add: (c) => classes.add(c), contains: (c) => classes.has(c) },
        setAttribute: (k, v) => { attrs[k] = String(v) },
        getAttribute: (k) => (k in attrs ? attrs[k] : null),
        addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn) },
        appendChild: (child) => { el.children.push(child); return child },
        click: () => (listeners.click || []).forEach((fn) => fn()),
      }
      return el
    },
  }
  return doc
}

test('createChip: a non-submitting button with label, value and state', () => {
  const chip = createChip(fakeDocument(), { label: 'Skip Acela', value: 'skipAcela' })
  assert.equal(chip.tagName, 'BUTTON')
  assert.equal(chip.type, 'button')
  assert.equal(chip.className, 'chip')
  assert.equal(chip.textContent, 'Skip Acela')
  assert.equal(chip.dataset.value, 'skipAcela')
  assert.equal(chip.getAttribute('aria-pressed'), 'false')
  assert.equal(isPressed(createChip(fakeDocument(), { label: 'x', value: 'x', pressed: true })), true)
})

test('createChip: a label with markup stays text (set via textContent, never HTML)', () => {
  const attack = '<img src=x onerror=alert(1)>'
  const chip = createChip(fakeDocument(), { label: attack, value: attack })
  assert.equal(chip.textContent, attack)
  assert.equal(chip.dataset.value, attack)
  assert.equal(chip.innerHTML, undefined, 'createChip must not set innerHTML')
})

test('setPressed / isPressed round-trip', () => {
  const chip = createChip(fakeDocument(), { label: 'a', value: 'a' })
  setPressed(chip, true)
  assert.equal(isPressed(chip), true)
  setPressed(chip, false)
  assert.equal(isPressed(chip), false)
})

const REGIONS = [
  { label: 'New England', value: 'new-england' },
  { label: 'Midwest', value: 'midwest' },
  { label: 'West', value: 'west' },
]

test('chipGroup multi: each click toggles one chip; onChange gets the values that are on', () => {
  const row = fakeDocument().createElement('div')
  const seen = []
  const g = chipGroup(row, { options: REGIONS, onChange: (v) => seen.push(v) })
  assert.ok(row.classList.contains('chip-row'))
  assert.equal(row.children.length, 3)
  g.chips[0].click()
  g.chips[2].click()
  g.chips[0].click()
  assert.deepEqual(seen, [['new-england'], ['new-england', 'west'], ['west']])
  assert.deepEqual(g.values(), ['west'])
})

test('chipGroup single: exactly one on; pressing the selected chip keeps it on', () => {
  const row = fakeDocument().createElement('div')
  const lengths = [
    { label: 'Day trip', value: '0' },
    { label: '1 night', value: '1' },
    { label: '2 nights', value: '2', pressed: true },
  ]
  const g = chipGroup(row, { options: lengths, multi: false })
  assert.deepEqual(g.values(), ['2'])
  g.chips[0].click()
  assert.deepEqual(g.values(), ['0'])
  g.chips[0].click()
  assert.deepEqual(g.values(), ['0'])
})

test('chipGroup set(): turns chips on from code (Reset, URL state) without firing onChange', () => {
  const row = fakeDocument().createElement('div')
  let calls = 0
  const g = chipGroup(row, { options: REGIONS, onChange: () => calls++ })
  g.set(['midwest', 'west'])
  assert.deepEqual(g.values(), ['midwest', 'west'])
  g.set([])
  assert.deepEqual(g.values(), [])
  assert.equal(calls, 0)
})
