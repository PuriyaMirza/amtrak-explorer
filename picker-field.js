// A date or time field that reads as words: "Fri, Jan 8", "Leave after 11:00 AM" (PRD §7.2 B11).
//
// The browser's own <input> does the work. It lies invisible over the words (.picker in
// styles.css), so a tap opens the phone's own picker, and the keyboard and screen readers get a
// normal form field. On a laptop the input itself shows while it has the focus, because there
// people type in it.
//
//   pickerField(doc, { type, label, onChange }) → { node, set({ value, words, min, max }) }
//     type       'date' | 'time'
//     label      its name for screen readers, e.g. 'Day of travel'
//     onChange   gets 'YYYY-MM-DD' or 'HH:MM', or '' when a time is cleared
//
// A date that is cleared, half typed or outside min/max changes nothing; the field returns to
// the last good one when the focus leaves it.
export function pickerField(doc, { type, label, onChange }) {
  const node = doc.createElement('span')
  node.className = 'picker'
  const words = doc.createElement('span')
  words.setAttribute('aria-hidden', 'true') // the input says the same
  const input = doc.createElement('input')
  input.type = type
  input.setAttribute('aria-label', label)
  if (type === 'date') input.required = true // there is always a day: clearing it is not a choice
  node.append(words, input)

  let current = ''
  input.addEventListener('change', () => {
    if (input.value !== current && input.validity?.valid !== false) onChange(input.value)
  })
  input.addEventListener('blur', () => { input.value = current })

  return {
    node,
    set({ value, words: text, min, max }) {
      current = value
      words.textContent = text
      if (min) input.min = min
      if (max) input.max = max
      // Not while someone types in it: that would wipe a date that is half typed
      if (doc.activeElement !== input) input.value = value
    },
  }
}
