import { readFileSync } from 'node:fs'

// Checked here as well as on the match server, so a Vercel deploy is enough to tighten the list.
const words = new Set(
  readFileSync(new URL('../dictionary/guesses.txt', import.meta.url), 'utf8').trim().split(/\s+/),
)
const endpoint =
  process.env.WORDBOX_PLAY_URL || 'https://wordbox-duel-7482.blondeparakeet512.chatgpt.site/play'
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'POST') return res.status(405).end()
  const { action, guess } = req.body ?? {}
  const unknown = typeof guess === 'string' && guess.length === 5 && !words.has(guess)
  if (unknown && action === 'guess')
    return res.status(200).json({ error: 'Word not in dictionary. Try another.' })
  // Hold back the last letter of an unknown draft, so the timer cannot auto-submit it.
  const body = JSON.stringify(
    unknown && action === 'draft' ? { ...req.body, guess: guess.slice(0, 4) } : req.body,
  )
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
