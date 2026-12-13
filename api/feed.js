import { neon } from '@neondatabase/serverless'
import { feedInfo } from '../feed.js'

// GET /api/feed → feedInfo (feed.js): the schedule data's source, load date and
// covered dates, for the footer and the finder (B9). No input at all, so there
// is nothing to validate; no AI in the path. Edge-cached a day, like /api/stations.
export function createHandler({ makeSql }) {
  return async function handler(req, res) {
    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Use GET' })
    }
    try {
      const info = await feedInfo(makeSql())
      if (!info) return res.status(404).json({ error: 'No feed_info row' })
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=86400, stale-while-revalidate=3600')
      return res.status(200).json(info)
    } catch (err) {
      console.error('feed failed:', err)
      return res.status(500).json({ error: err.message })
    }
  }
}

export default createHandler({ makeSql: () => neon(process.env.DATABASE_URL) })
