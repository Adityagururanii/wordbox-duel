// Finds words worth adding to the game. Pure logic, so it runs the same in Node and in a Worker.
const RAW = 'https://raw.githubusercontent.com/'
const DICT = RAW + 'CloudBytes-Academy/English-Dictionary-Open-Source/main/v2/'
export const SOURCES = {
  definitions: DICT + 'dictionary.jsonl.gz',
  checksums: DICT + 'SHA256SUMS',
  frequency: RAW + 'hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt',
  spellingUS: RAW + 'wooorm/dictionaries/main/dictionaries/en/index.dic',
  spellingGB: RAW + 'wooorm/dictionaries/main/dictionaries/en-GB/index.dic',
}
// Bump when the rules below change, so the list is rebuilt even if no source did.
export const RULES = '2'

// Nobody reviews these additions, so err on the side of leaving a word out.
const BLOCKED = new Set(
  (
    'bedim fuggy trons bimbo bitch asses arses balls boobs boner cocks cunts dicks dildo fanny fucks ' +
    'horny jerks kikes negro nigga penis prick pussy raped rapes semen shits sluts spics sperm tits ' +
    'titty twats vulva whore wanks farts assed sucks skank queef jizzy faggy dykey spunk pubes coons ' +
    'homos gooks chink honky spick dykes pervs perve twink gipsy gypsy shart ponce pommy pubic craps fatso'
  ).split(' '),
)
const UNSAFE =
  /offensive|slur\b|vulgar|obscene|derogatory|disparaging|penis|vagina|genital|sexual|breasts|buttock|feces|excrement|semen|masturbat|prostitut|urin/i
const ROMAN = /^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/

async function get(fetcher, url) {
  const res = await fetcher(url)
  if (!res.ok) throw Error(res.status + ' from ' + url)
  return res
}

// Changes whenever a source or the rules do. Cheap enough to check every day.
export async function signature(fetcher) {
  const parts = [RULES, (await (await get(fetcher, SOURCES.checksums)).text()).trim()]
  for (const url of [SOURCES.frequency, SOURCES.spellingUS, SOURCES.spellingGB]) {
    const res = await fetcher(url, { method: 'HEAD' })
    if (!res.ok) throw Error(res.status + ' from ' + url)
    parts.push(res.headers.get('etag') || res.headers.get('content-length'))
  }
  return parts.join('|')
}

async function* lines(stream) {
  let rest = ''
  for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
    const parts = (rest + chunk).split('\n')
    rest = parts.pop()
    yield* parts
  }
  if (rest) yield rest
}

// Returns the words the static lists lack: [{ word, answer }], upper case.
export async function find(fetcher, guesses, answers) {
  const text = async (url) => (await get(fetcher, url)).text()
  // Only words in real use: the 30,000 most frequent.
  const common = new Set(
    (await text(SOURCES.frequency))
      .split('\n')
      .slice(0, 30000)
      .map((line) => line.split(' ')[0]),
  )
  // Ordinary words are lower case in a spelling list; names are capitalised.
  const spelled = new Set()
  for (const url of [SOURCES.spellingUS, SOURCES.spellingGB])
    for (const line of (await text(url)).split('\n')) spelled.add(line.split('/')[0].trim())

  const safe = new Map() // five-letter word -> no sense is unsafe
  const plain = new Set()
  const proper = new Set()
  const short = /"word":\s*"[A-Za-z]{4,5}"/
  const body = (await get(fetcher, SOURCES.definitions)).body
  for await (const line of lines(body.pipeThrough(new DecompressionStream('gzip')))) {
    if (!short.test(line)) continue
    const row = JSON.parse(line)
    // Open English WordNet only: the 1913 Webster rows are full of archaic words.
    if (row.source !== 'oewn') continue
    const word = row.word.toLowerCase()
    if (row.word !== word) proper.add(word)
    else {
      plain.add(word)
      if (/^[a-z]{5}$/.test(word))
        safe.set(word, safe.get(word) !== false && !UNSAFE.test(row.definition))
    }
  }
  // A broken or truncated source must not wipe the list.
  if (safe.size < 3000) throw Error('Only ' + safe.size + ' defined words; keeping the old list')

  const found = []
  for (const [word, ok] of safe) {
    const upper = word.toUpperCase()
    const plural = word.endsWith('s') && !word.endsWith('ss') && plain.has(word.slice(0, -1))
    if (!ok || !common.has(word) || plural || proper.has(word)) continue
    if (ROMAN.test(word) || BLOCKED.has(word)) continue
    // A word that could already be guessed can still be promoted to an answer.
    const answer = !answers.has(upper) && spelled.has(word)
    if (answer || !guesses.has(upper)) found.push({ word: upper, answer: answer ? 1 : 0 })
  }
  if (found.length > 1000) throw Error('Suspiciously many new words: ' + found.length)
  return found
}
