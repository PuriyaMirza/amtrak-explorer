// B9: feed.js (feedInfo, feedModel), GET /api/feed and schedule.js legMiles.
// Fixture rows only, no network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { feedInfo, feedModel, shortDate, FEED_WARN_DAYS } from '../feed.js'
import { legMiles } from '../schedule.js'
import { createHandler } from '../api/feed.js'
import { fakeSql, mockRes } from './helpers.js'

// What the query returns: the feed_info row + calendar min/max (bigint YYYYMMDD).
const ROW = { loaded_on: '2026-10-11', source: 'Amtrak GTFS', note: 'copied', first_day: '20260906', last_day: '20270906' }
const INFO = { source: 'Amtrak GTFS', loadedOn: '2026-10-11', note: 'copied', coversFrom: '2026-09-06', coversTo: '2027-09-06' }

test('feedInfo: one query; covered dates come from the calendar, not typed in', async () => {
  const sql = fakeSql({ feed: ROW })
  assert.deepEqual(await feedInfo(sql), INFO)
  assert.equal(sql.calls.length, 1)
  assert.match(sql.calls[0].text, /min\(start_date\) from calendar/)
  assert.equal(await feedInfo(fakeSql()), null, 'no row')
})

test('feedModel: the line, and no "refreshed" claim', () => {
  const m = feedModel(INFO, '2026-12-13')
  assert.equal(m.line, 'Schedule data: Amtrak GTFS, loaded Oct 11, 2026 · covers Sep 6, 2026 – Sep 6, 2027')
  assert.equal(m.warning, null)
  assert.doesNotMatch(m.line, /refresh|updated|weekly/i)
  assert.equal(feedModel(null, '2026-12-13'), null)
})

test(`feedModel: a warning pill within ${FEED_WARN_DAYS} days of the end, and after it`, () => {
  assert.equal(feedModel(INFO, '2027-08-06').warning, null, '31 days left')
  assert.equal(feedModel(INFO, '2027-08-07').warning, 'Feed ends Sep 6, 2027', '30 days left')
  assert.equal(feedModel(INFO, '2027-09-06').warning, 'Feed ends Sep 6, 2027', 'last day')
  assert.equal(feedModel(INFO, '2027-09-07').warning, 'Feed ended Sep 6, 2027')
  assert.equal(shortDate('2026-10-11'), 'Oct 11, 2026')
})

test('api/feed: 200 + a day-long edge cache; 404 with no row; 500 on a DB error; 405 for POST', async () => {
  const call = async (sql, method = 'GET') => {
    const res = mockRes()
    await createHandler({ makeSql: () => sql })({ method, query: {} }, res)
    return res
  }
  const ok = await call(fakeSql({ feed: ROW }))
  assert.equal(ok.statusCode, 200)
  assert.deepEqual(ok.body, INFO)
  assert.match(ok.headers['cache-control'], /s-maxage=86400/)
  assert.equal((await call(fakeSql())).statusCode, 404)
  assert.equal((await call(fakeSql({ fail: 'db down' }))).statusCode, 500)
  assert.equal((await call(fakeSql({ feed: ROW }), 'POST')).statusCode, 405)
})

test('legMiles: rounded miles from the one query, ids bound; null when no train runs', async () => {
  const sql = fakeSql({ miles: { 'NYP>BOS': { train: '1168', stops: '14', miles: 207.1000651501843 } } })
  assert.deepEqual(await legMiles(sql, { from: 'NYP', to: 'BOS' }), { miles: 207, stops: 14, train: '1168' })
  assert.deepEqual(sql.calls[0].values, ['NYP', 'BOS'])
  assert.match(sql.calls[0].text, /lag\(lat\) over/)
  assert.equal(await legMiles(sql, { from: 'BOS', to: 'NYP' }), null)
})
