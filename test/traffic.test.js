// Test-traffic tagging (2026-12-16): the browser's ?test switch and the server's tags.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { testFlag } from '../traffic.js'
import { tagMetadata, deploymentEnv, insertEvent, INSERTABLE_COLUMNS } from '../event-store.js'

test('?test switches test mode on, ?test=0 off; otherwise the remembered setting', () => {
  assert.equal(testFlag('?test', null), true)
  assert.equal(testFlag('?test=1', null), true)
  assert.equal(testFlag('?a=b&test', null), true)
  assert.equal(testFlag('?test=0', '1'), false)   // the URL wins over what was remembered
  assert.equal(testFlag('', '1'), true)
  assert.equal(testFlag('', null), false)
  assert.equal(testFlag('?other', 'yes'), false)  // only '1' counts as remembered
  assert.equal(testFlag(undefined, undefined), false)
})

test('deploymentEnv: only Vercel values, anything else is local', () => {
  assert.equal(deploymentEnv({ VERCEL_ENV: 'production' }), 'production')
  assert.equal(deploymentEnv({ VERCEL_ENV: 'preview' }), 'preview')
  assert.equal(deploymentEnv({ VERCEL_ENV: 'development' }), 'development')
  assert.equal(deploymentEnv({ VERCEL_ENV: 'prod; drop table' }), 'local')
  assert.equal(deploymentEnv({}), 'local')
  assert.equal(deploymentEnv(), 'local')
})

test('tagMetadata: the server env wins, test is only ever true or absent', () => {
  // a browser can't fake the env or set test to something else
  assert.deepEqual(tagMetadata({ out: 'x', env: 'production', test: 'maybe' }, { env: 'preview' }), { out: 'x', env: 'preview' })
  assert.deepEqual(tagMetadata({ out: 'x' }, { env: 'production', test: true }), { out: 'x', env: 'production', test: true })
  assert.deepEqual(tagMetadata({ out: 'x' }, { env: 'production', test: 'true' }), { out: 'x', env: 'production' })
  // odd metadata shapes become an object; nothing is changed in place
  assert.deepEqual(tagMetadata(null, { env: 'local' }), { env: 'local' })
  assert.deepEqual(tagMetadata([1, 2], {}), {})
  const m = { a: 1 }; tagMetadata(m, { env: 'local', test: true }); assert.deepEqual(m, { a: 1 })
})

test('insertEvent puts the tags in metadata', async () => {
  const calls = []
  const sql = { query: async (text, params) => { calls.push(params) } }
  await insertEvent(sql, { event_type: 'finder', device_id: 'd', session_id: 's', metadata: { nights: 2 } }, { env: 'production', test: true })
  assert.deepEqual(calls[0][INSERTABLE_COLUMNS.indexOf('metadata')], { nights: 2, env: 'production', test: true })
})
