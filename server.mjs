const TURN = 30000
function shuffle(list, start = 0) {
  for (let i = list.length - 1; i > start; i--) {
    const j = start + Math.floor(Math.random() * (i - start + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}
// The word engine adds to the built-in lists; before its first run the table does not exist.
async function extra(db, sql, ...values) {
  try {
    return await db.prepare(sql).bind(...values).first()
  } catch (e) {
    if (/no such table/.test(e.message)) return null
    throw e
  }
}
// A room's own answers always count, even if the engine later drops one.
const known = async (db, word, s) =>
  valid.has(word) ||
  s.boxes.some((b) => b.word === word) ||
  !!(await extra(db, 'SELECT 1 AS hit FROM words WHERE word=?', word))
async function answers(db) {
  const row = await extra(db, "SELECT group_concat(word,'') AS list FROM words WHERE answer=1")
  return [...new Set(pool.concat(row?.list?.match(/.{5}/g) ?? []))]
}
// Four words a room: a leftover would stop the deck ever reaching its end.
const whole = (list) => list.slice(0, list.length - (list.length % 4)).join('')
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
        .bind(whole(shuffle(await answers(db))))
        .run()
    } else {
      // Hold back the most recent quarter during the first quarter of the next cycle.
      const all = await answers(db)
      const quarter = Math.floor(all.length / 16) * 4
      const recent = new Set(previous.words.slice(-quarter * 5).match(/.{5}/g))
      const next = shuffle(all.filter((w) => !recent.has(w))).concat(
        all.filter((w) => recent.has(w)),
      )
      shuffle(next, quarter)
      await db
        .prepare(
          'UPDATE answer_deck SET words=?,pos=0,cycle=cycle+1 WHERE id=1 AND cycle=? AND pos=length(words)',
        )
        .bind(whole(next), previous.cycle)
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
      s.end = now + TURN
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
// Friends need no accounts: a public code is derived from the private player key.
const SOCIAL = ['friends', 'befriend', 'unfriend', 'invite', 'dismiss']
const ready = new WeakSet()
async function social(db, { action, key, id, friend }, name) {
  if (!ready.has(db)) {
    for (const table of [
      'players (code TEXT PRIMARY KEY, name TEXT, seen INTEGER)',
      'friends (code TEXT, friend TEXT, PRIMARY KEY (code, friend))',
      'invites (target TEXT, sender TEXT, room TEXT, expires INTEGER, PRIMARY KEY (target, sender))',
      'wordrooms (id TEXT PRIMARY KEY, data TEXT, rev INTEGER, expires INTEGER)',
    ])
      await db.prepare('CREATE TABLE IF NOT EXISTS ' + table).run()
    ready.add(db)
  }
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const me = Array.from(new Uint8Array(hash, 0, 4), (n) => n.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
  const now = Date.now()
  const label = name || 'Guest'
  // Write only when something changed or "online" is going stale, to spare the daily quota.
  await db
    .prepare(
      'INSERT INTO players VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET name=excluded.name, seen=excluded.seen WHERE name<>excluded.name OR seen<excluded.seen-20000',
    )
    .bind(me, label, now)
    .run()
  const linked = () =>
    db.prepare('SELECT 1 AS hit FROM friends WHERE code=? AND friend=?').bind(me, friend).first()

  if (action !== 'friends' && !/^[A-F0-9]{8}$/.test(friend)) throw Error('Enter an 8-character friend code')
  if (action === 'befriend') {
    if (friend === me) throw Error('That is your own code')
    if (!(await db.prepare('SELECT 1 AS hit FROM players WHERE code=?').bind(friend).first()))
      throw Error('No player has that code')
    const { n } = await db.prepare('SELECT count(*) AS n FROM friends WHERE code=?').bind(me).first()
    if (n >= 50) throw Error('Your friend list is full')
    await db.prepare('INSERT OR IGNORE INTO friends VALUES (?,?),(?,?)').bind(me, friend, friend, me).run()
  }
  if (action === 'unfriend') {
    await db
      .prepare('DELETE FROM friends WHERE (code=? AND friend=?) OR (code=? AND friend=?)')
      .bind(me, friend, friend, me)
      .run()
    await db
      .prepare('DELETE FROM invites WHERE (target=? AND sender=?) OR (target=? AND sender=?)')
      .bind(me, friend, friend, me)
      .run()
  }
  if (action === 'invite') {
    if (!(await linked())) throw Error('Add them as a friend first')
    const row = await db.prepare('SELECT data FROM wordrooms WHERE id=? AND expires>?').bind(String(id), now).first()
    const room = row && JSON.parse(row.data)
    if (!room || room.players[0] !== key || room.players.length > 1) throw Error('Create a room first')
    await db.prepare('INSERT OR REPLACE INTO invites VALUES (?,?,?,?)').bind(friend, me, id, now + 600000).run()
  }
  if (action === 'dismiss')
    await db.prepare('DELETE FROM invites WHERE target=? AND sender=?').bind(me, friend).run()

  const friends = await db
    .prepare(
      "SELECT json_group_array(json_object('code',p.code,'name',p.name,'seen',p.seen)) AS list FROM friends f JOIN players p ON p.code=f.friend WHERE f.code=?",
    )
    .bind(me)
    .first()
  // Only rooms still waiting for a second player can be joined.
  const invites = await db
    .prepare(
      "SELECT json_group_array(json_object('code',i.sender,'name',p.name,'room',i.room)) AS list FROM invites i JOIN players p ON p.code=i.sender JOIN wordrooms w ON w.id=i.room WHERE i.target=? AND i.expires>? AND w.expires>? AND json_extract(w.data,'$.players[1]') IS NULL",
    )
    .bind(me, now, now)
    .first()
  return {
    me,
    friends: JSON.parse(friends.list).map(({ code, name, seen }) => ({
      code,
      name,
      online: now - seen < 45000,
    })),
    invites: JSON.parse(invites.list),
  }
}
async function play(db, body) {
  let { action, id, key, index, guess, turn, name } = body
  const display =
    typeof name === 'string'
      ? Array.from(name.replace(/[^\p{L}\p{M}\p{N} ._'-]/gu, '').trim())
          .slice(0, 14)
          .join('')
      : ''
  if (!/^[a-f0-9]{32}$/.test(key)) throw Error('Invalid player')
  if (SOCIAL.includes(action)) return social(db, body, display)
  // The page checks words itself, so an unknown one turns red without waiting for a round trip.
  if (action === 'words') {
    const row = await extra(db, "SELECT group_concat(word,'') AS list FROM words")
    return { words: [...valid].join('') + (row?.list ?? ''), answers: (await answers(db)).join('') }
  }
  // Play again: the first to ask opens a new room, the second is seated in that same one.
  if (action === 'rematch') {
    for (let retry = 0; retry < 4; retry++) {
      const row = await db.prepare('SELECT * FROM wordrooms WHERE id=? AND expires>?').bind(String(id), Date.now()).first()
      const old = row && JSON.parse(row.data)
      const seat = old ? old.players.indexOf(key) : -1
      if (seat < 0 || !old.done) throw Error('Finish a match first')
      const who = display || old.names?.[seat]
      if (old.next) {
        const joined = await play(db, { action: 'join', id: old.next, key, name: who })
        return { id: joined.id }
      }
      const opened = await play(db, { action: 'create', key, name: who })
      old.next = opened.id
      const saved = await db
        .prepare('UPDATE wordrooms SET data=?,rev=rev+1 WHERE id=? AND rev=?')
        .bind(JSON.stringify(old), String(id), row.rev)
        .run()
      if (saved.meta.changes) return { id: opened.id }
    }
    throw Error('Please retry')
  }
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
      s.end = now + TURN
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
      if (s.draft.length === 5 && open(s.boxes[s.sel], s.turn) && (await known(db, s.draft, s)))
        record(s, s.sel, s.draft)
      advance(s, s.end)
      dirty = true
    }
    if (s.end && s.end <= now) {
      // Skip whole pairs of idle turns in constant time.
      const missed = 1 + Math.floor((now - s.end) / TURN)
      s.end += TURN * (missed - 1)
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
        if (!(await known(db, guess, s))) return { error: 'Word not in dictionary. Try another.' }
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
      invalid: s.draft?.length === 5 && !(await known(db, s.draft, s)),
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
      next: s.next,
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
