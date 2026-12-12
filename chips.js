// Chips (PRD §7.1 B0, Figma sheet 09): on/off buttons for filters and segment
// controls. Styles are .chip / .chip-row in styles.css.
//
// A chip is a real <button>, so the keyboard works for free (Tab to it,
// Space or Enter presses it) and aria-pressed tells screen readers its state.
// Labels go in with textContent, never as HTML, so a label that came from the
// database (a station or route name) is always shown as text, never run.
//
// Pure DOM, no globals: every function takes the document or element it works
// on, so test/chips.test.js can drive it with a tiny fake DOM (no browser).

// One chip. `value` is what the code reads back; `label` is what people see.
export function createChip(doc, { label, value, pressed = false }) {
  const button = doc.createElement('button')
  button.type = 'button' // not "submit": a chip inside a <form> must not submit it
  button.className = 'chip'
  button.textContent = String(label)
  button.dataset.value = String(value)
  setPressed(button, pressed)
  return button
}

export function setPressed(button, pressed) {
  button.setAttribute('aria-pressed', pressed ? 'true' : 'false')
}

export function isPressed(button) {
  return button.getAttribute('aria-pressed') === 'true'
}

// A row of chips that behave as a group.
//   multi: true  → any number can be on (filters: Skip Acela, regions)
//   multi: false → exactly one is on (trip length); pressing the selected one keeps it on
// onChange(values) runs after every change, with the values that are now on.
export function chipGroup(container, { options, multi = true, onChange = () => {} }) {
  const doc = container.ownerDocument
  container.classList.add('chip-row')
  const chips = options.map((o) => createChip(doc, o))
  for (const chip of chips) {
    chip.addEventListener('click', () => {
      if (multi) setPressed(chip, !isPressed(chip))
      else for (const c of chips) setPressed(c, c === chip)
      onChange(values())
    })
    container.appendChild(chip)
  }
  const values = () => chips.filter(isPressed).map((c) => c.dataset.value)
  // set(values): turn chips on/off from code (e.g. Reset, or filters read from the URL).
  const set = (wanted) => {
    const on = new Set(wanted.map(String))
    for (const c of chips) setPressed(c, on.has(c.dataset.value))
  }
  return { chips, values, set }
}
