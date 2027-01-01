// Regenerate offline with an-array-of-english-words@2.0.0, dictionary-en@4.0.0, nspell@2.1.5 and a
// checkouts of github.com/wordset/wordset-dictionary and github.com/dwyl/english-words:
// node dictionary/generate.mjs <wordset-dir> <english-words-dir>
import dictionary from 'dictionary-en'
import nspell from 'nspell'
import all from 'an-array-of-english-words' with { type: 'json' }
import fs from 'node:fs'
let spell = nspell(dictionary)
const [wordset, dwyl] = process.argv.slice(2)
if (!wordset || !dwyl)
  throw Error('Usage: node dictionary/generate.mjs <wordset-dir> <english-words-dir>')
// Answers must be defined headwords, which drops most plurals, past tenses and obscurities.
const defined = new Set()
for (const file of fs.readdirSync(wordset + '/data'))
  for (const [w, entry] of Object.entries(
    JSON.parse(fs.readFileSync(wordset + '/data/' + file, 'utf8')),
  ))
    if (entry.meanings?.length) defined.add(w)
let list = all.filter((w) => /^[a-z]{5}$/.test(w) && spell.correct(w))
const skip = new Set(
  'bedim fuggy trons bimbo bitch asses arses balls boobs boner cocks cunts dicks dildo fanny fucks horny jerks kikes negro nigga penis prick pussy raped rapes semen shits sluts spics sperm tits titty twats vulva whore wanks farts assed sucks skank queef jizzy faggy dykey spunk pubes coons homos gooks chink honky spick dykes pervs twink'.split(
    ' ',
  ),
)
list = [...new Set(list)].filter((w) => defined.has(w) && !skip.has(w))
list.length -= list.length % 4 // each room takes four
fs.writeFileSync(new URL('./answers.txt', import.meta.url), list.join(' ').toUpperCase() + '\n')
fs.writeFileSync(
  new URL('./guesses.txt', import.meta.url),
  // dwyl holds names and fragments, so take only its words that Wordset also defines.
  [
    ...new Set(
      all
        .concat(
            fs
              .readFileSync(dwyl + '/words_alpha.txt', 'utf8')
              .split(/\s+/)
              .filter((w) => defined.has(w)),
          )
        .filter((w) => /^[a-z]{5}$/.test(w)),
    ),
  ]
    .join(' ')
    .toUpperCase() + '\n',
)
