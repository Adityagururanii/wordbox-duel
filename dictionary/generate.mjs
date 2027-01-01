// Regenerate offline with an-array-of-english-words@2.0.0, dictionary-en@4.0.0, nspell@2.1.5 and a
// checkouts of github.com/wordset/wordset-dictionary and github.com/dwyl/english-words, plus
// content/2018/en/en_50k.txt from github.com/hermitdave/FrequencyWords:
// node dictionary/generate.mjs <wordset-dir> <english-words-dir> <en_50k.txt>
import dictionary from 'dictionary-en'
import nspell from 'nspell'
import all from 'an-array-of-english-words' with { type: 'json' }
import fs from 'node:fs'
let spell = nspell(dictionary)
const [wordset, dwyl, frequency] = process.argv.slice(2)
if (!wordset || !dwyl || !frequency)
  throw Error('Usage: node dictionary/generate.mjs <wordset-dir> <english-words-dir> <en_50k.txt>')
// Answers have to be words people actually use: the 30,000 most frequent in film subtitles.
const common = new Set(
  fs
    .readFileSync(frequency, 'utf8')
    .split('\n')
    .slice(0, 30000)
    .map((line) => line.split(' ')[0]),
)
// Answers must be defined headwords, which drops most plurals, past tenses and obscurities.
const defined = new Set()
for (const file of fs.readdirSync(wordset + '/data'))
  for (const [w, entry] of Object.entries(
    JSON.parse(fs.readFileSync(wordset + '/data/' + file, 'utf8')),
  ))
    if (entry.meanings?.length) defined.add(w)
let list = all.filter((w) => /^[a-z]{5}$/.test(w) && spell.correct(w))
const skip = new Set(
  'bedim fuggy trons bimbo bitch asses arses balls boobs boner cocks cunts dicks dildo fanny fucks horny jerks kikes negro nigga penis prick pussy raped rapes semen shits sluts spics sperm tits titty twats vulva whore wanks farts assed sucks skank queef jizzy faggy dykey spunk pubes coons homos gooks chink honky spick dykes pervs twink ponce pommy pubic craps fatso'.split(
    ' ',
  ),
)
list = [...new Set(list)].filter((w) => defined.has(w) && common.has(w) && !skip.has(w))
list.length -= list.length % 4 // each room takes four
fs.writeFileSync(new URL('./answers.txt', import.meta.url), list.join(' ').toUpperCase() + '\n')
// A guess must mean something: a Wordset word, a form of one (trees, boxed, flies), or a word in the
// standard spelling dictionary, which covers what Wordset omits (which, their, froze).
const bases = (w) =>
  [
    [/s$/, ''],
    [/es$/, ''],
    [/ies$/, 'y'],
    [/d$/, ''],
    [/ed$/, ''],
    [/ied$/, 'y'],
    [/r$/, ''],
    [/er$/, ''],
  ]
    .filter(([end]) => end.test(w))
    .map(([end, put]) => w.replace(end, put))
    .filter((b) => b.length > 2)
const meant = (w) => defined.has(w) || spell.correct(w) || bases(w).some((b) => defined.has(b))
// dwyl holds names and fragments, so take only its words that Wordset itself defines.
const extra = fs
  .readFileSync(dwyl + '/words_alpha.txt', 'utf8')
  .split(/\s+/)
  .filter((w) => defined.has(w))
fs.writeFileSync(
  new URL('./guesses.txt', import.meta.url),
  [...new Set(all.concat(extra).filter((w) => /^[a-z]{5}$/.test(w) && meant(w)))]
    .join(' ')
    .toUpperCase() + '\n',
)
