// The word engine: a daily check, and a rebuild when a source dictionary changes.
import { DurableObject } from 'cloudflare:workers'
import guessText from '../dictionary/guesses.txt'
import answerText from '../dictionary/answers.txt'
import { find, signature } from './rules.mjs'

const set = (text) => new Set(text.trim().split(/\s+/))

// A Durable Object, because unpacking the dictionary needs far more CPU than a cron run gets.
export class Builder extends DurableObject {
  async fetch() {
    const db = this.env.DB
    await db.batch([
      db.prepare(
        'CREATE TABLE IF NOT EXISTS words (word TEXT PRIMARY KEY, answer INTEGER NOT NULL, added INTEGER NOT NULL)',
      ),
      db.prepare(
        'CREATE TABLE IF NOT EXISTS word_runs (id INTEGER PRIMARY KEY, signature TEXT NOT NULL, ran INTEGER NOT NULL, guesses INTEGER NOT NULL, answers INTEGER NOT NULL)',
      ),
    ])
    const current = await signature(fetch)
    const last = await db.prepare('SELECT signature FROM word_runs WHERE id=1').first()
    if (last?.signature === current) return new Response('unchanged')

    const found = await find(fetch, set(guessText), set(answerText))
    const now = Date.now()
    // One statement for all rows, to stay within the free plan's queries per run.
    const insert = db.prepare(
      "INSERT INTO words SELECT json_extract(value,'$.word'), json_extract(value,'$.answer'), ? FROM json_each(?)",
    )
    // One transaction: the server never sees a half-written list.
    await db.batch([
      db.prepare('DELETE FROM words'),
      insert.bind(now, JSON.stringify(found)),
      db
        .prepare('INSERT OR REPLACE INTO word_runs VALUES (1,?,?,?,?)')
        .bind(current, now, found.length, found.filter((w) => w.answer).length),
    ])
    return new Response('added ' + found.length)
  }
}

export default {
  async scheduled(event, env) {
    const builder = env.BUILDER.get(env.BUILDER.idFromName('words'))
    const res = await builder.fetch('https://engine/run')
    if (!res.ok) throw Error('Word engine failed: ' + res.status)
    console.log(await res.text())
  },
}
