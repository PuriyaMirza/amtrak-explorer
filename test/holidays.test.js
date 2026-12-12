// Tests holidays.js: computed US federal holidays (PRD §7.1 B5, the strip's ring).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { usFederalHolidays, holidayMap } from '../holidays.js'

const dates = (year) => usFederalHolidays(year).map((h) => h.date)

test('2026: the eleven holidays, with Independence Day observed on Friday Jul 3', () => {
  const d = dates(2026)
  for (const day of ['2026-01-01', '2026-01-19', '2026-02-16', '2026-05-25', '2026-06-19',
    '2026-07-03', '2026-09-07', '2026-10-12', '2026-11-11', '2026-11-26', '2026-12-25']) {
    assert.ok(d.includes(day), `missing ${day}`)
  }
})

test('2027: Saturday holidays move to Friday, incl. New Year 2028 observed on Dec 31 2027', () => {
  const d = dates(2027)
  for (const day of ['2027-06-18', '2027-07-05', '2027-12-24', '2027-12-31']) {
    assert.ok(d.includes(day), `missing ${day}`)
  }
  const nye = usFederalHolidays(2027).find((h) => h.date === '2027-12-31')
  assert.match(nye.name, /New Year/)
  assert.match(nye.name, /observed/)
})

test('Juneteenth only from 2021', () => {
  assert.ok(!usFederalHolidays(2020).some((h) => /Juneteenth/.test(h.name)))
  assert.ok(usFederalHolidays(2021).some((h) => /Juneteenth/.test(h.name)))
})

test('every holiday falls in its year, sorted', () => {
  for (const year of [2026, 2027, 2028]) {
    const d = dates(year)
    assert.ok(d.every((x) => x.startsWith(String(year))))
    assert.deepEqual(d, [...d].sort())
  }
})

test('holidayMap: inclusive range across a year boundary', () => {
  const m = holidayMap('2026-12-20', '2027-01-20')
  assert.deepEqual([...m.keys()], ['2026-12-25', '2027-01-01', '2027-01-18'])
  assert.equal(m.get('2026-12-25'), 'Christmas Day')
})
