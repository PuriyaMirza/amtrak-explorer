// The 3D dot map's camera (dotmap-motion.js). Only the pure parts: the WebGL drawing
// itself needs a browser and is checked by eye (depth-lab.html).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS, visibleWidth, camera, viewMatrix, project, floorOpacity, FADE, fadeStep, focusX } from '../dotmap-motion.js'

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

test('background dots: 15% on phones (portrait), 7% on desktop like dots-bg.svg', () => {
  assert.equal(floorOpacity(390, 844), 0.15)
  assert.equal(floorOpacity(1440, 900), 0.07)
  assert.equal(floorOpacity(1024, 1366), 0.15)   // a portrait tablet counts as portrait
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

test('phones aim sideways only for a home near the edge; desktops never', () => {
  assert.equal(focusX([704, 634], 390, 844), 0)            // New York Penn: as before
  assert.equal(focusX(null, 390, 844), 0)
  assert.equal(focusX([894, 496], 390, 844), 0)            // Boston: close enough already
  assert.equal(focusX([1210, 572], 390, 844), 310)         // New Orleans on the Texas map
  assert.equal(focusX([159, 437], 390, 844), -381)         // El Paso
  assert.equal(focusX([1210, 572], 1440, 900), 0)          // landscape sees the whole map
  for (const home of [[1210, 572], [159, 437], [317, 560]]) {   // New Orleans, El Paso, Pittsburgh
    const m = viewMatrix(camera({ W: 390, H: 844, ...SETTINGS, focusX: focusX(home, 390, 844) }))
    const [sx] = project(m, home[0], home[1], 30); assert.ok(Math.abs(sx) < 0.7, `${home} well inside the screen (${sx})`)
  }
})
