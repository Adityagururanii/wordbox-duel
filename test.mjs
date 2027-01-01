import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import worker from './dist/server/index.js'
let db = new DatabaseSync(':memory:'),
  DB = {
    prepare(sql) {
      let q = db.prepare(sql)
      return {
        run: () => q.run(),
        bind: (...a) => ({ first: () => q.get(...a), run: () => ({ meta: q.run(...a) }) }),
      }
    },
  }
// A code entered before any room exists must not leak a database error.
const early = await worker.fetch(
  new Request('https://example.org/', {
    method: 'POST',
    body: JSON.stringify({ key: '1'.repeat(32), action: 'join', id: 'ABCDEF12' }),
  }),
  { DB },
)
assert.equal((await early.json()).error, 'Room unavailable. Check your code.')
let id,
  send = (p, action, extra = {}) =>
    worker
      .fetch(
        new Request('https://example.org/', {
          method: 'POST',
          body: JSON.stringify({ key: String(p).repeat(32), action, id, ...extra }),
        }),
        { DB },
      )
      .then((r) => r.json())
let a = await send(1, 'create')
id = a.id
assert(a.waiting)
let b = await send(2, 'join')
assert.equal(b.p, 1)
assert(!JSON.stringify(b).includes('word'))
assert((await send(3, 'join')).error)
let secret = JSON.parse(db.prepare('select data from wordrooms').get().data).boxes[3].word
a = await send(1, 'guess', { index: 3, guess: secret, turn: b.end })
assert.equal(a.boxes[3].win, 0)
assert.equal(a.points[0], 100)
b = await send(2, 'poll')
assert.deepEqual(b.boxes[3].rows, a.boxes[3].rows)
let target = JSON.parse(db.prepare('select data from wordrooms').get().data).boxes[0].word
let guess = target === 'HOUSE' ? 'PLANT' : 'HOUSE'
b = await send(2, 'guess', { index: 0, guess, turn: b.end })
assert.equal(
  b.points[1],
  b.boxes[0].rows[0].c.reduce((sum, c) => sum + 5 * (c - 1), 0),
)
const before = b
await send(1, 'draft', { turn: b.end, index: 0, guess: 'TEST' })
let now = b.end - 30000
Date.now = () => now + 31000
a = await send(1, 'poll')
assert.deepEqual(a.boxes, before.boxes)
assert.deepEqual(a.points, before.points)
assert.equal(a.draft, '')
assert.equal(a.turn, 1)
assert.deepEqual(
  (await send(1, 'guess', { index: 0, turn: before.end, guess: 'LATER' })).boxes,
  before.boxes,
)
b = await send(2, 'guess', { index: 0, turn: a.end, guess: 'HELLO' })
assert.equal(b.boxes[0].rows[1].guess, 'HELLO')
Date.now = () => now + 1600000
const idle = await send(1, 'poll')
assert.deepEqual(idle.boxes, b.boxes)
assert(!idle.done)
let finished = idle
while (!finished.done) {
  const i = finished.sel
  const answer = JSON.parse(db.prepare('select data from wordrooms where id=?').get(id).data).boxes[
    i
  ].word
  finished = await send(finished.turn + 1, 'guess', { index: i, turn: finished.end, guess: answer })
}
assert(finished.done)
assert(finished.boxes.every((b) => b.answer?.length === 5))
console.log('Match tests passed')
a = await send(1, 'create', { name: 'Aditya' })
id = a.id
b = await send(2, 'join')
let turn = b.end,
  index = 2
for (let guess of ['A', 'AP', 'APP', 'AP', '', 'APPLE']) {
  await send(1, 'draft', { turn, index, guess })
  b = await send(2, 'poll')
  assert.equal(b.sel, index)
  assert.equal(b.draft, guess)
  assert.equal(b.boxes[index].rows.length, 0)
}
assert.equal((await send(2, 'draft', { turn, index, guess: 'NO' })).draft, 'APPLE')
const miss =
  JSON.parse(db.prepare('select data from wordrooms where id=?').get(id).data).boxes[index].word ===
  'STONE'
    ? 'FRUIT'
    : 'STONE'
for (let n = 1; n <= 6; n++) {
  const p = 1 + b.turn
  a = await send(p, 'guess', { turn: b.end, index, guess: miss })
  b = await send(3 - p, 'poll')
  assert.deepEqual(b.boxes, a.boxes)
  assert.equal(b.draft, '')
  assert.equal(b.boxes[index].rows.length, n)
  const actual = JSON.parse(db.prepare('select data from wordrooms where id=?').get(id).data).boxes[
    index
  ].word
  assert.equal(b.boxes[index].answer, n === 6 ? actual : undefined)
  assert.equal(b.boxes[0].answer, undefined)
  assert.equal(b.boxes[index].rows[n - 1].player, p - 1)
  assert.equal(b.turn, 2 - p)
}
assert.notEqual(b.sel, index)
assert.equal(
  (await send(1, 'guess', { turn: b.end, index, guess: 'PLANT' })).boxes[index].rows.length,
  6,
)
assert.equal(
  (await send(1, 'guess', { turn: b.end, index: 1, guess: 'PLANT' })).boxes[1].rows.length,
  1,
)
console.log('Live drafts and shared attempts passed')
import vm from 'node:vm'
import fs from 'node:fs'
const code = fs.readFileSync('public/index.html', 'utf8').split('<script>')[1].split('</script>')[0]
function client(player) {
  let elements = {},
    el = (name) => (elements[name] ??= { style: { setProperty() {} }, disabled: false, setAttribute() {} })
  let ctx = vm.createContext({
    location: { hash: '' },
    localStorage: { wordPlayer: String(player).repeat(32) },
    history: { replaceState() {} },
    document: {
      body: el('body'),
      querySelector: el,
      querySelectorAll: () => [el('one'), el('two')],
    },
    setInterval() {},
    setTimeout() {},
    Date,
    AbortSignal,
    crypto,
    fetch: (_, opts) => worker.fetch(new Request('https://example.org/play', opts), { DB }),
  })
  vm.runInContext(code, ctx)
  return { el, run: (script) => vm.runInContext(script, ctx) }
}
let x = client(1),
  y = client(2)
await x.run("request('create')")
await y.run("id='" + x.run('id') + "';request('join')")
await x.run("request('poll')")
async function settle(c) {
  while (c.run('busy || submitting')) await new Promise((r) => setImmediate(r))
}
x.run("for(let l of 'BIRD')type(l)")
await settle(x)
await y.run("request('poll')")
assert.equal(y.run('draft'), 'BIRD')
assert.equal(y.run('boards[0].tiles[3].textContent'), 'D')
x.run("type('-');type('T');type('H');type('+')")
await settle(x)
await y.run("request('poll')")
assert.equal(y.run('s.boxes[0].rows[0].guess'), 'BIRTH')
assert.equal(y.run('mine()'), true)
const boardState = 'JSON.stringify(boards.map(b=>b.tiles.map(t=>[t.textContent,t.className])))'
assert.equal(x.run(boardState), y.run(boardState))
console.log('Two client scripts synced')
// Single mode: one box, six guesses, no clock, and play again gives a fresh board.
const z = client(9)
await z.run('loadWords()')
await z.run('soloStart()')
assert.equal(z.run('s.end'), Infinity)
const word = z.run('s.word')
const other = word === 'HOUSE' ? 'PLANT' : 'HOUSE'
for (let i = 0; i < 6; i++) z.run("for(let l of '" + other + "')type(l);type('+')")
assert.equal(z.run('s.done && s.boxes[0].rows.length === 6 && s.boxes[0].win === null'), true)
await z.run('soloStart()')
assert.equal(z.run('s.done || s.boxes[0].rows.length'), 0)
z.run("for(let l of s.word)type(l);type('+')")
assert.equal(z.run('s.boxes[0].win'), 0)
assert.equal(z.run('record().solved'), 1)
assert.equal(z.run("grade('APPLE','PAPER').join('')"), '22321')
// With the word list loaded, an unknown word turns red at once, without a request.
await y.run('loadWords()')
assert(y.run("dictionary.has('HOUSE') && !dictionary.has('XZQZX')"))
const accepted = new Set(fs.readFileSync('dictionary/guesses.txt', 'utf8').trim().split(/\s+/))
for (const w of ['WHICH', 'THEIR', 'TREES', 'BOXES', 'FLIES']) assert(accepted.has(w), w)
for (const w of ['AARGH', 'ZHOMO', 'YRIVD', 'VIJAY']) assert(!accepted.has(w), w)
// An unknown word turns red only on Enter, and uses no try.
const red = "boards[0].tiles.some(t=>t.className.includes('bad'))"
y.run("for(let l of 'XZQZX')type(l)")
await settle(y)
assert.equal(y.run(red), false)
y.run("type('+')")
assert.equal(y.run(red), true)
assert.equal(y.run('submitting'), false)
await settle(y)
assert.equal(y.run('s.boxes[0].rows.length'), 1)
y.run("type('-')")
await settle(y)
assert.equal(y.run(red), false)
a = await send(1, 'create', { name: 'Aditya' })
id = a.id
b = await send(2, 'join')
assert.deepEqual(b.names, ['Aditya', 'Guest 2'])
assert.equal(b.end - b.now, 30000)
a = await send(1, 'guess', { index: 2, turn: b.end, guess: 'TABLE' })
assert.equal(a.end - a.now, 30000)
assert(!x.el('#keys').innerHTML.includes('disabled'))
console.log('Names, guest mode, keyboard and timer passed')
a = await send(1, 'create')
id = a.id
b = await send(2, 'join')
for (const draft of ['', 'BIR', 'XZQZX', 'HELLO']) {
  let player = b.turn + 1
  b = await send(player, 'draft', { index: 1, turn: b.end, guess: draft })
  if (draft === 'XZQZX') {
    assert(b.invalid)
    assert((await send(player, 'guess', { index: 1, turn: b.end, guess: draft })).error)
  }
  const expiry = b.end
  Date.now = () => expiry + 1
  const views = await Promise.all([send(1, 'poll'), send(2, 'poll')])
  assert.deepEqual(views[0].boxes, views[1].boxes)
  b = views[0]
  assert.equal(b.turn, 2 - player)
  assert.equal(b.draft, '')
  assert.equal(b.boxes[1].rows.length, draft === 'HELLO' ? 1 : 0)
}
assert.equal(b.boxes[1].rows[0].guess, 'HELLO')
console.log('Auto-submit and pass tests passed')
const dictionary = fs.readFileSync('dictionary/answers.txt', 'utf8').trim().split(' ')
db.exec('DELETE FROM answer_deck')
let last = []
for (let cycle = 0; cycle < 2; cycle++) {
  let seen = []
  for (let i = 0; i < dictionary.length / 4; i += 12) {
    const rooms = await Promise.all(
      Array.from({ length: Math.min(12, dictionary.length / 4 - i) }, () => send(1, 'create')),
    )
    for (const room of rooms) {
      assert(room.waiting, room.error)
      const data = JSON.parse(db.prepare('select data from wordrooms where id=?').get(room.id).data)
      seen.push(...data.boxes.map((b) => b.word))
    }
  }
  assert.deepEqual(new Set(seen), new Set(dictionary))
  assert.equal(seen.length, dictionary.length)
  const quarter = Math.floor(dictionary.length / 16) * 4
  assert(!seen.slice(0, quarter).some((w) => last.includes(w)))
  last = seen.slice(-quarter)
  console.log('Cycle', cycle + 1, seen.length, 'distinct words')
}

// The word engine: its filters, and the server using what it stores.
const { find, SOURCES } = await import('./engine/rules.mjs')
const { gzipSync } = await import('node:zlib')
const entry = (word, definition = 'a thing', source = 'oewn') =>
  JSON.stringify({ word, definition, source })
const filler = Array.from({ length: 3000 }, (_, i) =>
  entry(
    'z' + [...i.toString(26).padStart(4, '0')].map((c) => 'abcdefghijklmnopqrstuvwxyz'[parseInt(c, 26)]).join(''),
    'vulgar',
  ),
)
const rows = [
  entry('qwert'),
  entry('metro', 'an offensive term'),
  entry('donna'),
  entry('Donna'),
  entry('bitch'),
  entry('xxxii'),
  entry('olden', 'a thing', 'webster1913'),
  ...filler,
]
const files = {
  [SOURCES.definitions]: gzipSync(rows.join('\n')),
  [SOURCES.frequency]: 'qwert 10\ndonna 9\n',
  [SOURCES.spellingUS]: 'qwert/S\n',
  [SOURCES.spellingGB]: '',
}
const found = await find(async (url) => new Response(files[url]), new Set(), new Set())
const words = new Map(found.filter((w) => !w.word.startsWith('Z')).map((w) => [w.word, w.answer]))
assert.deepEqual([...words], [['QWERT', 1]])

db.exec('CREATE TABLE words (word TEXT PRIMARY KEY, answer INTEGER, added INTEGER)')
db.exec("INSERT INTO words VALUES ('QWERT',1,0),('QWERU',0,0)")
db.exec('DELETE FROM answer_deck')
a = await send(1, 'create')
id = a.id
assert(a.waiting, a.error)
const deck = db.prepare('select words from answer_deck').get().words
assert.equal(deck.length % 20, 0)
b = await send(2, 'join')
const added = await send(1, 'guess', { index: 0, turn: b.end, guess: 'QWERU' })
assert.equal(added.boxes[0].rows[0]?.guess, 'QWERU', added.error)
console.log('Word engine passed')

// Friends: codes, mutual add, and an invite that disappears once the room fills.
const one = await send(1, 'friends', { name: 'Asha' })
const two = await send(2, 'friends', { name: 'Ben' })
assert.match(one.me, /^[A-F0-9]{8}$/)
assert.notEqual(one.me, two.me)
assert((await send(1, 'befriend', { friend: one.me })).error)
assert((await send(1, 'befriend', { friend: '00000000' })).error)
const mine = await send(1, 'befriend', { friend: two.me, name: 'Asha' })
assert.deepEqual(mine.friends, [{ code: two.me, name: 'Ben', online: true }])
assert.equal((await send(2, 'friends', { name: 'Ben' })).friends[0].name, 'Asha')
a = await send(1, 'create', { name: 'Asha' })
assert((await send(3, 'invite', { friend: two.me, id: a.id })).error)
await send(1, 'invite', { friend: two.me, id: a.id, name: 'Asha' })
let inbox = await send(2, 'friends', { name: 'Ben' })
assert.deepEqual(inbox.invites, [{ code: one.me, name: 'Asha', room: a.id }])
assert(!JSON.stringify(inbox).includes('1'.repeat(32)), 'a friend must never see your key')
id = a.id
await send(2, 'join')
assert.deepEqual((await send(2, 'friends', { name: 'Ben' })).invites, [])
assert.deepEqual((await send(1, 'unfriend', { friend: two.me, name: 'Asha' })).friends, [])
console.log('Friends passed')

// Play again: both players end up in the same new room.
const rm = (p, extra) => send(p, 'rematch', extra)
a = await send(1, 'create')
id = a.id
b = await send(2, 'join')
assert((await rm(1, {})).error, 'no rematch before the match ends')
const row = () => JSON.parse(db.prepare('select data from wordrooms where id=?').get(a.id).data)
const ended = { ...row(), done: true, end: 0 }
db.prepare('update wordrooms set data=? where id=?').run(JSON.stringify(ended), a.id)
const first = await rm(2)
assert.match(first.id, /^[A-F0-9]{8}$/)
assert.equal((await send(1, 'poll')).next, first.id)
const second = await rm(1)
assert.equal(second.id, first.id)
id = first.id
assert.equal((await send(2, 'poll')).waiting, false)
console.log('Single mode and rematch passed')
