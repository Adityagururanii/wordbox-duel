// Regenerate offline with an-array-of-english-words@2.0.0, dictionary-en@4.0.0 and nspell@2.1.5.
import dictionary from 'dictionary-en'
import nspell from 'nspell'
import all from 'an-array-of-english-words' with { type: 'json' }
import fs from 'node:fs'
let spell = nspell(dictionary)
let list = all.filter((w) => /^[a-z]{5}$/.test(w) && spell.correct(w))
const skip = new Set(
  'bedim fuggy trons bimbo bitch asses arses balls boobs boner cocks cunts dicks dildo fanny fucks horny jerks kikes negro nigga penis prick pussy raped rapes semen shits sluts spics sperm tits titty twats vulva whore wanks farts assed sucks skank queef jizzy faggy dykey spunk'.split(
    ' ',
  ),
)
list = [...new Set(list)].filter((w) => !skip.has(w))
fs.writeFileSync(new URL('./answers.txt', import.meta.url), list.join(' ').toUpperCase() + '\n')
fs.writeFileSync(
  new URL('./guesses.txt', import.meta.url),
  [...new Set(all.filter((w) => /^[a-z]{5}$/.test(w)))].join(' ').toUpperCase() + '\n',
)
