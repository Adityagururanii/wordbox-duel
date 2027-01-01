const endpoint =
  process.env.WORDBOX_PLAY_URL || 'https://wordbox-duel-7482.blondeparakeet512.chatgpt.site/play'
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'POST') return res.status(405).end()
  const body = JSON.stringify(req.body)
  if (!body || body.length > 2048) return res.status(400).json({ error: 'Invalid input' })
  try {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(6000),
    })
    return res.status(r.status).json(await r.json())
  } catch {
    return res.status(502).json({ error: 'Match server unavailable. Try again.' })
  }
}
