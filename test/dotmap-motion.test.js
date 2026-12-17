// The 3D dot map's camera (dotmap-motion.js). Only the pure parts: the WebGL drawing
// itself needs a browser and is checked by eye (depth-lab.html).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS, visibleWidth, camera, viewMatrix, project, floorOpacity, FADE, fadeStep, DEFAULT_VIEW, VIEW_LIMITS, unitsPerPixel, panView, fitView, WIDE_GLOBE_ZOOM, phoneView, PHONE_MAP_SCALE, alignTop, fillDown, PHONE_FILL_MAX_WIDTH, PHONE_FILL_MAX_ZOOM } from '../dotmap-motion.js'

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)

test('the settings are the ones picked in the depth lab', () => {
  assert.deepEqual(SETTINGS, { depth: 0.08, tiltDeg: 18, motion: 0.3, zoom: 1.3 })
})

test('visibleWidth follows the CSS box: cover on desktop, 940 map units on portrait', () => {
  assert.equal(visibleWidth(1440, 900), 1440)     // exactly the 1440x900 box
  assert.equal(visibleWidth(1920, 900), 1440)     // wider: the box grows with the width
  close(visibleWidth(1440, 1000), 1296)           // taller: the box covers the height (1.6 x 1000 wide)
  assert.equal(visibleWidth(390, 844), 940)       // phone: the whole region fits the width
})

test('looking straight down, the map fills the width as the CSS box does', () => {
  const m = viewMatrix(camera({ W: 1440, H: 900, tiltDeg: 0, motion: 0 }))
  const [cx, cy] = project(m, 720, 460, 20)        // the camera's target
  close(cx, 0); close(cy, 0)
  const [left] = project(m, 0, 460, 20), [right] = project(m, 1440, 460, 20)
  close(left, -1 / 1.05, 1e-3); close(right, 1 / 1.05, 1e-3)   // 5% margin from the 1.05 factor
})

test('with the tilt, north stays up and the stations stay on screen', () => {
  for (const [W, H] of [[1440, 900], [390, 844], [1920, 1080]]) {
    const m = viewMatrix(camera({ W, H, ...SETTINGS }))
    const [, north] = project(m, 720, 100, 20), [, south] = project(m, 720, 800, 20)
    assert.ok(north > south, `north above south at ${W}x${H}`)
    for (const [x, y] of [[704, 634], [628, 701], [894, 496], [510, 789]]) {
      const [sx, sy] = project(m, x, y, 30)
      assert.ok(Math.abs(sx) < 1 && Math.abs(sy) < 1, `station ${x},${y} on screen at ${W}x${H}`)
    }
  }
})

test('zoom 1.3 brings the camera 1.3x closer', () => {
  const a = camera({ W: 1440, H: 900, tiltDeg: 18, motion: 0 }), b = camera({ W: 1440, H: 900, tiltDeg: 18, motion: 0, zoom: 1.3 })
  close(a.dist / b.dist, 1.3)
})

test('motion 0 freezes the camera whatever the pointer does', () => {
  const a = camera({ W: 1440, H: 900, tiltDeg: 18, motion: 0, px: 1, py: 1, drift: 0.1 })
  const b = camera({ W: 1440, H: 900, tiltDeg: 18, motion: 0 })
  assert.deepEqual(a.eye, b.eye)
})

test('looking straight down still has a valid view (no NaN from the up vector)', () => {
  const m = viewMatrix(camera({ W: 390, H: 844, tiltDeg: 0, motion: 0 }))
  assert.ok(m.every(Number.isFinite))
})

test('background dots: off on every screen since 2026-12-15', () => {
  assert.equal(floorOpacity(390, 844), 0)
  assert.equal(floorOpacity(1440, 900), 0)
  assert.equal(floorOpacity(1024, 1366), 0)
})

test('switching maps: fade out, wait for the next map at 0, swap, fade back in', () => {
  let fx = { phase: 'out', fade: 1 }
  fx = fadeStep(fx, FADE.out / 2, false); close(fx.fade, 0.5); assert.equal(fx.phase, 'out')
  fx = fadeStep(fx, 1, false); assert.deepEqual(fx, { phase: 'out', fade: 0 })      // next map not loaded yet: hold at 0
  fx = fadeStep(fx, 0.04, true); assert.deepEqual(fx, { phase: 'swap', fade: 0 })    // loaded: swap now
  fx = fadeStep({ phase: 'in', fade: 0 }, FADE.in / 2, false); close(fx.fade, 0.5); assert.equal(fx.phase, 'in')
  fx = fadeStep(fx, 1, false); assert.deepEqual(fx, { phase: 'idle', fade: 1 })
  assert.deepEqual(fadeStep({ phase: 'idle', fade: 1 }, 1, true), { phase: 'idle', fade: 1 })   // idle never moves
})

test('pan: the map follows the fingers, limits hold', () => {
  const W = 390, H = 844, upp = unitsPerPixel(W, H, SETTINGS.tiltDeg, SETTINGS.zoom)
  // drag 100 px right and down: the aim moves left and north by 100 px worth of map
  const p = panView(DEFAULT_VIEW, 100, 100, upp)
  close(p.x, -100 * upp); close(p.y, 100 * upp); assert.equal(p.z, 1)
  // limits
  const far = panView(DEFAULT_VIEW, 1e6, 0, upp); close(Math.hypot(far.x, far.y), VIEW_LIMITS.pan)
  // the camera honours the view: 2x zoom halves the distance, pan moves the aim
  const c1 = camera({ W, H, ...SETTINGS }), c2 = camera({ W, H, ...SETTINGS, view: { z: 2, x: 30, y: -20 } })
  close(c2.dist, c1.dist / 2); close(c2.target[0], 30); close(c2.target[1], c1.target[1] - 20)
  assert.deepEqual(camera({ W, H, ...SETTINGS, view: DEFAULT_VIEW }), c1)   // the default view changes nothing
})

test('fitView: a phone frames the land in the space under the title', () => {
  const W = 390, H = 844, top = 230, bottom = 664, box = { x0: 470, y0: 249, x1: 851, y1: 631 }   // Orlando's land
  const view = fitView({ W, H, box, top, bottom })
  const m = viewMatrix(camera({ W, H, ...SETTINGS, view }))
  const px = [[box.x0, box.y0], [box.x1, box.y0], [box.x0, box.y1], [box.x1, box.y1]]
    .map(([x, y]) => project(m, x, y, 20)).map(([x, y]) => [(x + 1) / 2 * W, (1 - y) / 2 * H])
  const xs = px.map((p) => p[0]), ys = px.map((p) => p[1])
  assert.ok(Math.min(...xs) >= 14 && Math.max(...xs) <= W - 14, `x ${Math.min(...xs)}..${Math.max(...xs)}`)
  assert.ok(Math.min(...ys) >= top + 14 && Math.max(...ys) <= bottom - 14, `y ${Math.min(...ys)}..${Math.max(...ys)}`)
  // it fills one direction (within a few px of the padding), so no big gap is left
  const fillsW = Math.max(...xs) - Math.min(...xs) > W - 2 * 16 - 6, fillsH = Math.max(...ys) - Math.min(...ys) > bottom - top - 2 * 16 - 6
  assert.ok(fillsW || fillsH)
  assert.ok(view.z >= VIEW_LIMITS.zMin && view.z <= 2)
})

test('fitView: no box or no room keeps the default view', () => {
  assert.deepEqual(fitView({ W: 390, H: 844, box: null, top: 200, bottom: 600 }), DEFAULT_VIEW)
  assert.deepEqual(fitView({ W: 390, H: 844, box: { x0: 500, y0: 300, x1: 900, y1: 700 }, top: 600, bottom: 610 }), DEFAULT_VIEW)
})

test('laptops: the globe camera starts WIDE_GLOBE_ZOOM closer (a bigger circle), within the zoom limits', () => {
  assert.ok(WIDE_GLOBE_ZOOM > 1 && WIDE_GLOBE_ZOOM <= VIEW_LIMITS.zMax)
  const base = { W: 1440, H: 900, tiltDeg: SETTINGS.tiltDeg, motion: 0, zoom: SETTINGS.zoom }
  const near = camera({ ...base, view: { ...DEFAULT_VIEW, z: WIDE_GLOBE_ZOOM } }).dist, far = camera(base).dist
  assert.ok(Math.abs(far / near - WIDE_GLOBE_ZOOM) < 1e-9)
})

test('phoneView: phones draw the framed land a little smaller, same aim, never below zMin', () => {
  assert.ok(PHONE_MAP_SCALE < 1 && PHONE_MAP_SCALE >= 0.8)
  const v = phoneView({ z: 1.5, x: 40, y: -20 })
  assert.equal(v.z, 1.5 * PHONE_MAP_SCALE)
  assert.deepEqual([v.x, v.y], [40, -20])
  assert.equal(phoneView({ z: VIEW_LIMITS.zMin, x: 0, y: 0 }).z, VIEW_LIMITS.zMin)
})

test('alignTop: a short land is moved so its top edge sits at y; zoom kept; taller land left alone', () => {
  const W = 390, H = 844, box = { x0: 300, y0: 450, x1: 1100, y1: 650 }
  const fit = phoneView(fitView({ W, H, box, top: 51, bottom: 844, pad: -90 }))
  const v = alignTop(fit, { W, H, box, y: 300, bottom: 844 })
  assert.equal(v.z, fit.z)
  const m = viewMatrix(camera({ W, H, ...SETTINGS, view: v }))
  const ys = [[box.x0, box.y0], [box.x1, box.y0], [box.x0, box.y1], [box.x1, box.y1]]
    .map(([x, y]) => (1 - project(m, x, y, 20)[1]) / 2 * H)
  assert.ok(Math.abs(Math.min(...ys) - 300) < 2, `top edge at ${Math.min(...ys)}`)
  assert.deepEqual(alignTop(fit, { W, H, box, y: 166, bottom: 170 }), fit)   // no room: unchanged
  assert.deepEqual(alignTop(fit, { W, H, box: null, y: 166, bottom: 844 }), fit)
})

test('fillDown: a short wide land grows down to bottom, top kept at y, within the width and zoom caps', () => {
  const W = 390, H = 844, box = { x0: 450, y0: 450, x1: 950, y1: 600 }
  const measure = (v) => {
    const m = viewMatrix(camera({ W, H, ...SETTINGS, view: v }))
    const p = [[box.x0, box.y0], [box.x1, box.y0], [box.x0, box.y1], [box.x1, box.y1]].map(([x, y]) => project(m, x, y, 20))
    const xs = p.map((q) => (q[0] + 1) / 2 * W), ys = p.map((q) => (1 - q[1]) / 2 * H)
    return { top: Math.min(...ys), h: Math.max(...ys) - Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) }
  }
  const start = alignTop(phoneView(fitView({ W, H, box, top: 51, bottom: 844, pad: -90 })), { W, H, box, y: 300, bottom: 690 })
  const v = fillDown(start, { W, H, box, y: 300, bottom: 690 })
  const a = measure(start), b = measure(v)
  assert.ok(v.z > start.z && v.z <= PHONE_FILL_MAX_ZOOM)
  assert.ok(b.h > a.h, 'land grew taller')
  assert.ok(b.w <= W * PHONE_FILL_MAX_WIDTH + 2, `width ${b.w}`)
  assert.ok(b.top + b.h <= 692, 'stays above bottom')
  assert.ok(Math.abs(b.top - 300) < 3 || v.y === start.y, `top at ${b.top}`)
  assert.deepEqual(fillDown(start, { W, H, box: null, y: 300, bottom: 690 }), start)
})
