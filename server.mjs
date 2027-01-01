function shuffle(list, start = 0) {
  for (let i = list.length - 1; i > start; i--) {
    const j = start + Math.floor(Math.random() * (i - start + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}
// Reserve four words in a single database write, including across worker instances.
async function draw(db) {
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS answer_deck (id INTEGER PRIMARY KEY, words TEXT NOT NULL, pos INTEGER NOT NULL, cycle INTEGER NOT NULL)',
    )
    .run()
  for (let attempt = 0; attempt < 8; attempt++) {
    const row = await db
      .prepare(
        'UPDATE answer_deck SET pos=pos+20 WHERE id=? AND pos+20<=length(words) RETURNING substr(words,pos-19,20) AS draw',
      )
      .bind(1)
      .first()
    if (row) return row.draw.match(/.{5}/g)
    const previous = await db
      .prepare('SELECT words,cycle FROM answer_deck WHERE id=?')
      .bind(1)
      .first()
    if (!previous) {
      await db
        .prepare('INSERT OR IGNORE INTO answer_deck VALUES(1,?,0,0)')
        .bind(shuffle(pool.slice()).join(''))
        .run()
    } else {
      // Hold back the most recent quarter during the first quarter of the next cycle.
      const quarter = Math.floor(pool.length / 16) * 4
      const recent = new Set(previous.words.slice(-quarter * 5).match(/.{5}/g))
      const next = shuffle(pool.filter((w) => !recent.has(w))).concat(
        pool.filter((w) => recent.has(w)),
      )
      shuffle(next, quarter)
      await db
        .prepare(
          'UPDATE answer_deck SET words=?,pos=0,cycle=cycle+1 WHERE id=1 AND cycle=? AND pos=length(words)',
        )
        .bind(next.join(''), previous.cycle)
        .run()
    }
  }
  throw Error('Please retry room creation')
}
function grade(w, g) {
  let a = [...w],
    r = a.map((l, i) => {
      if (l === g[i]) {
        a[i] = null
        return 3
      }
      return 1
    })
  return r.map((v, i) => {
    let j = a.indexOf(g[i])
    if (v === 1 && j >= 0) {
      a[j] = null
      return 2
    }
    return v
  })
}
// Rooms already in progress retain their private rows until expiry.
const historyFor = (b, p) => b.shared ?? b.rows[p]
const open = (b, p) => b.win === null && historyFor(b, p).length < 6
function advance(s, now) {
  s.draft = ''
  for (let i of [1 - s.turn, s.turn])
    if (s.boxes.some((b) => open(b, i))) {
      s.turn = i
      s.end = now + 20000
      if (!open(s.boxes[s.sel], i)) s.sel = s.boxes.findIndex((b) => open(b, i))
      return
    }
  s.done = true
  s.end = 0
}
function record(s, index, guess) {
  const p = s.turn,
    b = s.boxes[index],
    c = grade(b.word, guess)
  s.sel = index
  historyFor(b, p).push({ player: p, guess, c })
  s.points[p] += guess === b.word ? 100 : c.reduce((sum, v) => sum + (v - 1) * 5, 0)
  if (guess === b.word) b.win = p
}
async function play(db, { action, id, key, index, guess, turn, name }) {
  const display =
    typeof name === 'string'
      ? Array.from(name.replace(/[^\p{L}\p{M}\p{N} ._'-]/gu, '').trim())
          .slice(0, 14)
          .join('')
      : ''
  if (!/^[a-f0-9]{32}$/.test(key)) throw Error('Invalid player')
  let now = Date.now()
  if (action === 'create') {
    await db
      .prepare(
        'CREATE TABLE IF NOT EXISTS wordrooms (id TEXT PRIMARY KEY, data TEXT, rev INTEGER, expires INTEGER)',
      )
      .run()
    await db.prepare('DELETE FROM wordrooms WHERE expires < ?').bind(now).run()
    id = crypto.randomUUID().slice(0, 8).toUpperCase()
    let words = await draw(db),
      s = {
        names: [display || 'Guest 1'],
        points: [0, 0],
        players: [key],
        turn: 0,
        end: 0,
        sel: 0,
        done: false,
        boxes: Array.from({ length: 4 }, () => ({ word: words.pop(), shared: [], win: null })),
      }
    await db
      .prepare('INSERT INTO wordrooms VALUES(?,?,0,?)')
      .bind(id, JSON.stringify(s), now + 86400000)
      .run()
    action = 'poll'
  }
  if (!/^[A-F0-9]{8}$/.test(id)) throw Error('Enter an 8-character room code')
  for (let retry = 0; retry < 4; retry++) {
    let row = await db
      .prepare('SELECT * FROM wordrooms WHERE id=? AND expires>?')
      .bind(id, now)
      .first()
    if (!row) throw Error('Room not found or expired')
    let s = JSON.parse(row.data),
      p = s.players.indexOf(key),
      dirty = false
    if (p < 0) {
      if (s.players.length === 2) throw Error('Room is full')
      if (action !== 'join') throw Error('Join this room first')
      for (const b of s.boxes) b.shared ??= []
      s.names ??= ['Guest 1']
      s.names.push(display || 'Guest 2')
      s.players.push(key)
      p = 1
      s.end = now + 20000
      dirty = true
    }
    // Reclaim old timeout placeholders without disturbing submitted rows.
    if (!s.done)
      for (const b of s.boxes)
        if (b.shared?.includes(null)) {
          b.shared = b.shared.filter(Boolean)
          dirty = true
        }
    if (s.end && s.end <= now) {
      if (valid.has(s.draft) && open(s.boxes[s.sel], s.turn)) record(s, s.sel, s.draft)
      advance(s, s.end)
      dirty = true
    }
    if (s.end && s.end <= now) {
      // Skip whole pairs of idle turns in constant time.
      const missed = 1 + Math.floor((now - s.end) / 20000)
      s.end += 20000 * (missed - 1)
      if (missed % 2 === 0) s.turn = 1 - s.turn
      advance(s, s.end)
      dirty = true
    }
    if (
      !dirty &&
      s.end &&
      s.turn === p &&
      turn === s.end &&
      Number.isInteger(index) &&
      s.boxes[index] &&
      open(s.boxes[index], p)
    ) {
      if (action === 'select' || action === 'draft') {
        let draft = action === 'draft' ? guess : ''
        if (typeof draft === 'string' && /^[A-Z]{0,5}$/.test(draft)) {
          s.sel = index
          s.draft = draft
          dirty = true
        }
      }
      if (action === 'guess' && typeof guess === 'string' && /^[A-Z]{5}$/.test(guess)) {
        if (!valid.has(guess)) return { error: 'Word not in dictionary. Try another.' }
        record(s, index, guess)
        advance(s, now)
        dirty = true
      }
    }
    if (
      dirty &&
      !(
        await db
          .prepare('UPDATE wordrooms SET data=?,rev=rev+1 WHERE id=? AND rev=?')
          .bind(JSON.stringify(s), id, row.rev)
          .run()
      ).meta.changes
    )
      continue
    return {
      invalid: s.draft?.length === 5 && !valid.has(s.draft),
      names: s.names || ['Guest 1', 'Guest 2'],
      shared: !!s.boxes[0].shared,
      draft: s.boxes[0].shared ? s.draft || '' : '',
      points: s.points,
      id,
      p,
      now,
      waiting: s.players.length === 1,
      turn: s.turn,
      end: s.end,
      done: s.done,
      sel: s.sel,
      boxes: s.boxes.map((b) => ({
        win: b.win,
        answer: s.done || b.win !== null || (b.shared && b.shared.length >= 6) ? b.word : undefined,
        rows: historyFor(b, p),
      })),
    }
  }
  throw Error('Please retry')
}
export default {
  async fetch(req, env) {
    if (req.method === 'GET')
      return new Response(html, { headers: { 'content-type': 'text/html;charset=utf-8' } })
    try {
      return Response.json(await play(env.DB, await req.json()))
    } catch (e) {
      return Response.json({
        error: /D1|no such table/.test(e.message) ? 'Room unavailable. Check your code.' : e.message,
      })
    }
  },
}
