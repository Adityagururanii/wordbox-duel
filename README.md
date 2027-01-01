# Wordbox Duel

[Play Wordbox Duel](https://wordbox-duel.vercel.app) · Online word game for two players

Find four hidden five-letter words together while competing for the highest score. Both players see the same boards, including letters as the other player types and erases them.

## Play a match

1. Choose a guest identity or enter a display name. Create a room and share the invite link or eight-character code.
2. Have a friend join from another device or browser profile. The host goes first.
3. Pick any open box, type five letters and press Enter. Each box has six attempts shared between both players. Yellow tiles and keys also carry a dot, so they do not rely on colour.
4. A complete dictionary word submits automatically when the 30-second timer expires. Empty, partial and invalid entries pass the turn without filling a row. If you submit an invalid word early, you can correct it until the deadline.
5. A solved box closes immediately. After six misses the answer appears above the box. When all four boxes close, the game displays the answers and final scores.

| Feedback | Meaning | Points |
| --- | --- | ---: |
| 🟩 Green | Right letter and position | 10 |
| 🟨 Yellow | Right letter in another position | 5 |
| ⬜ Grey | Absent letter or extra copy | 0 |
| Five greens | Solved word | 100 total |

Grey keys remain usable. Keyboard colours follow the selected box. Exact matches count before misplaced letters, so repeated letters cannot earn more matches than the answer contains.

## Friends

The home screen shows your friend code. Adding someone's code makes you friends on both sides. **Invite** creates a room, and your friend sees a Join banner while their home screen is open. There are no accounts: the code belongs to the browser you play in, and clearing its storage gives you a new one. The server keeps codes, display names, friend links and invites.

## Run locally

Use Node.js 24 or newer with npm. The game and tests use built-in Node modules and the committed word lists. No API keys or package installation are required for local play.

```sh
npm start
```

Open [the local game](http://127.0.0.1:3000) in two separate browser profiles, or use a regular window and a private window. Tabs in one profile share a player identity. The local server binds to loopback and keeps matches in memory until stopped. Set the PORT environment variable to change the port.

```sh
npm test
```

Tests cover two-client synchronization, hidden answers, scoring, dictionary validation, timeout behaviour, answer reveals, and two full answer rotations.

## Source map

| Path | Purpose |
| --- | --- |
| `public/index.html` | Responsive interface, keyboard, timer, invitations and live polling |
| `api/play.mjs` | Vercel function that forwards game requests to the match server |
| `engine/` | Word engine: a daily Cloudflare cron that adds new words to the database |
| `wrangler.jsonc` | Cloudflare Worker and D1 settings for the match server |
| `vercel.json` | Static output and the rewrite from /play to the function |
| `server.mjs` | Authoritative turn handling, validation, scoring, room state and answer selection |
| `build.mjs` | Bundles the HTML and dictionaries into a single Worker module |
| `local.mjs` | Local HTTP server and in-memory SQLite adapter |
| `test.mjs` | Match tests, simulated clients and dictionary rotation checks |
| `dictionary/` | Guess and answer lists, generator and licence notices |

## Hosting

The production frontend and API proxy run on Vercel. The match server runs on Cloudflare Workers with a D1 database. Deploying the frontend alone leaves server logic unchanged.

### Vercel

Import this repository at its root, or run `npx vercel --prod` from a linked checkout. The static output directory is `public`. Set `WORDBOX_PLAY_URL` in the project to the full HTTPS /play endpoint of your Worker; without it the proxy uses the original public match endpoint. Keep development traffic on the local server to avoid using production rooms.

### Match server

Sign in with `npx wrangler login`, then run `npm run deploy:worker`. For your own copy, first run `npx wrangler d1 create wordbox-duel` and put the returned ID in `wrangler.jsonc`. The server creates its tables on first room creation. Redeploy after changing the server or dictionaries.

The Workers free plan allows 100,000 requests a day. Each open game polls about once or twice a second per player.

A browser keeps its player key in local storage. Names are display labels, not verified accounts. Keep room links private. Rooms expire after 24 hours, and expired records are removed when a new room is created. The server processes deadlines when the next request arrives, using the latest draft received before expiry. Polling latency can delay what the other player sees.

## Word engine

`engine/` is a second Worker, deployed with `npm run deploy:words`. Each day at 03:00 UTC it checks its sources, and when one has changed it rebuilds the `words` table that the match server reads alongside the built-in lists:

- definitions from [CloudBytes English Dictionary](https://github.com/CloudBytes-Academy/English-Dictionary-Open-Source), using its [Open English WordNet](https://github.com/globalwordnet/english-wordnet) rows (CC BY 4.0);
- word frequency from [FrequencyWords](https://github.com/hermitdave/FrequencyWords) (CC BY-SA 4.0);
- US and British spelling from [wooorm/dictionaries](https://github.com/wooorm/dictionaries) (see each dictionary's licence there).

A new word needs a definition and has to be among the 30,000 most frequent. A new answer also has to be spelled in lower case, which leaves out names. Offensive and sexual words, plurals and Roman numerals are rejected. New answers join the deck at its next shuffle. To force a rebuild, run `DELETE FROM word_runs` on the database.

## Dictionaries

The game accepts 6,908 five-letter guesses and selects answers from a filtered set of 1,976 common words. The server reserves four words per room across all games, including rooms that nobody joins. One rotation covers 494 rooms. A new shuffle keeps the most recent quarter out of the first quarter of the next rotation.

The lists use [an-array-of-english-words](https://www.npmjs.com/package/an-array-of-english-words), filtered for answers with [dictionary-en](https://www.npmjs.com/package/dictionary-en) [nspell](https://www.npmjs.com/package/nspell) and the headwords in [Wordset](https://github.com/wordset/wordset-dictionary) (CC BY-SA 4.0). Every guess has a meaning: it is a Wordset word, a form of one, or in the spelling dictionary. Some come from [dwyl/english-words](https://github.com/dwyl/english-words) (public domain). The interface embeds the Fredoka font ([licence](licenses/Fredoka-OFL.txt)). See [MIT.txt](dictionary/MIT.txt), [SCOWL.txt](dictionary/SCOWL.txt) and [WORDSET.txt](dictionary/WORDSET.txt) for third-party notices.

To regenerate the lists from the repository root, run the following commands.

```sh
npm install --no-save --package-lock=false an-array-of-english-words@2.0.0 dictionary-en@4.0.0 nspell@2.1.5
git clone --depth 1 https://github.com/wordset/wordset-dictionary ../wordset-dictionary
git clone --depth 1 https://github.com/dwyl/english-words ../english-words
curl -o ../en_50k.txt https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt
node dictionary/generate.mjs ../wordset-dictionary ../english-words ../en_50k.txt
npm test
```

Review both generated files before committing. The answer count must be divisible by four. An active database retains its current rotation until the next shuffle.
