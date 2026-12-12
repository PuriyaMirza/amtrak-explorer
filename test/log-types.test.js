// The browser event-type whitelist in api/log.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VALID_TYPES } from '../api/log.js'

test("api/log: accepts 'finder' (B5); never 'ask', which only the server writes", () => {
  assert.ok(VALID_TYPES.includes('finder'))
  assert.ok(!VALID_TYPES.includes('ask'))
})
