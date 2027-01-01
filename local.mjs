import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import worker from './dist/server/index.js'

const db = new DatabaseSync(':memory:')
const DB = {
  prepare(sql) {
    const stmt = db.prepare(sql)
    return {
      run: () => stmt.run(),
      bind: (...values) => ({
        first: () => stmt.get(...values),
        run: () => ({ meta: stmt.run(...values) }),
      }),
    }
  },
}
const port = Number(process.env.PORT || 3000)
createServer(async (req, res) => {
  try {
    let payload = ''
    for await (const chunk of req) {
      payload += chunk
      if (payload.length > 4096) {
        res.writeHead(413).end()
        return
      }
    }
    const request = new Request('http://localhost:' + port + req.url, {
      method: req.method,
      body: payload || undefined,
    })
    const response = await worker.fetch(request, { DB })
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(await response.text())
  } catch {
    res.writeHead(400).end('Invalid request')
  }
}).listen(port, '127.0.0.1', () => console.log('Wordbox running at http://127.0.0.1:' + port))
