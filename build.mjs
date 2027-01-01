import fs from 'node:fs'
fs.mkdirSync('dist/server', { recursive: true })
const pool = fs.readFileSync('dictionary/answers.txt', 'utf8').trim().split(/\s+/)
if (
  pool.length % 4 ||
  pool.length < 5000 ||
  new Set(pool).size !== pool.length ||
  pool.some((w) => !/^[A-Z]{5}$/.test(w))
)
  throw Error('Invalid dictionary')
const guesses = new Set(fs.readFileSync('dictionary/guesses.txt', 'utf8').trim().split(/\s+/))
if (pool.some((w) => !guesses.has(w))) throw Error('Missing answer')
fs.writeFileSync(
  'dist/server/index.js',
  'const valid=new Set(' +
    JSON.stringify([...guesses]) +
    ');const pool=' +
    JSON.stringify(pool) +
    ';const html=' +
    JSON.stringify(fs.readFileSync('public/index.html', 'utf8')) +
    ';\n' +
    fs.readFileSync('server.mjs', 'utf8'),
)
