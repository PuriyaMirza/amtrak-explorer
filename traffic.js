// Test mode (2026-12-16): marks this browser's events as test traffic, so usage analysis can drop
// them. Open the site with ?test to switch it on (remembered in this browser), ?test=0 to switch
// it off. events.js sends `test: true` with every event and index.html with every ask; the server
// stores it as metadata.test (event-store.js tagMetadata). A self-label, not a security check.
//
// Pure, no DOM, so test/traffic.test.js runs it in Node.
export const TEST_KEY = 'amtrak_test'

// search: location.search; stored: what localStorage holds under TEST_KEY (or null).
// The URL wins when it says anything; otherwise the remembered setting.
export function testFlag(search, stored) {
  const p = new URLSearchParams(search || '')
  if (p.has('test')) return p.get('test') !== '0'
  return stored === '1'
}
