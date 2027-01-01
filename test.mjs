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
let now = b.end - 20000
Date.now = () => now + 21000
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
  while (c.run('busy')) await new Promise((r) => setImmediate(r))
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
// The Vercel function refuses unknown words before they reach the match server.
const { default: proxy } = await import('./api/play.mjs')
const realFetch = globalThis.fetch
let forwarded
globalThis.fetch = async (_, opts) => {
  forwarded = JSON.parse(opts.body)
  return Response.json({})
}
const viaProxy = async (body) => {
  let out
  forwarded = undefined
  const res = { setHeader() {}, status: () => res, json: (v) => (out = v), end() {} }
  await proxy({ method: 'POST', body }, res)
  return out
}
assert.match((await viaProxy({ action: 'guess', guess: 'AARGH' })).error, /dictionary/)
assert.equal(forwarded, undefined)
await viaProxy({ action: 'draft', guess: 'AARGH' })
assert.equal(forwarded.guess, 'AARG')
await viaProxy({ action: 'guess', guess: 'HOUSE' })
assert.equal(forwarded.guess, 'HOUSE')
globalThis.fetch = realFetch
const accepted = new Set(fs.readFileSync('dictionary/guesses.txt', 'utf8').trim().split(/\s+/))
for (const w of ['WHICH', 'THEIR', 'TREES', 'BOXES', 'FLIES']) assert(accepted.has(w), w)
for (const w of ['AARGH', 'ZHOMO', 'YRIVD', 'VIJAY']) assert(!accepted.has(w), w)
// An unknown word turns red only on Enter, and uses no try.
const red = "boards[0].tiles.some(t=>t.className.includes('bad'))"
y.run("for(let l of 'XZQZX')type(l)")
await settle(y)
assert.equal(y.run(red), false)
y.run("type('+')")
await settle(y)
assert.equal(y.run(red), true)
assert.equal(y.run('s.boxes[0].rows.length'), 1)
y.run("type('-')")
await settle(y)
assert.equal(y.run(red), false)
a = await send(1, 'create', { name: 'Aditya' })
id = a.id
b = await send(2, 'join')
assert.deepEqual(b.names, ['Aditya', 'Guest 2'])
assert.equal(b.end - b.now, 20000)
a = await send(1, 'guess', { index: 2, turn: b.end, guess: 'TABLE' })
assert.equal(a.end - a.now, 20000)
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
