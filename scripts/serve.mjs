#!/usr/bin/env node
/**
 * Tiny static file server for Booma. No dependencies, no network access needed.
 *
 *   npm start                 -> http://localhost:5757/        (identity site)
 *                                http://localhost:5757/app/    (the app)
 *   PORT=8080 npm start       -> choose another port (PowerShell: $env:PORT=8080; npm start)
 *
 * You do NOT need this: both the identity site and the app also work by double-clicking index.html,
 * because every script is a classic <script> and every asset is referenced by a relative path.
 */
import { createServer } from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const PORT = Number(process.env.PORT) || 5757
const HOST = process.env.HOST || '127.0.0.1'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  res.end(body)
}

const server = createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed')
  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  } catch {
    return send(res, 400, 'Bad request')
  }
  if (pathname.includes('\0')) return send(res, 400, 'Bad request')

  // Resolve inside ROOT only (blocks ../ traversal).
  let file = normalize(join(ROOT, pathname))
  if (file !== ROOT && !file.startsWith(ROOT + sep)) return send(res, 403, 'Forbidden')

  try {
    let st = statSync(file)
    if (st.isDirectory()) {
      if (!pathname.endsWith('/')) {
        res.writeHead(301, { Location: pathname + '/' })
        return res.end()
      }
      file = join(file, 'index.html')
      st = statSync(file)
    }
    const type = TYPES[extname(file).toLowerCase()] || 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-store' })
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).pipe(res)
  } catch {
    send(res, 404, 'Not found')
  }
})

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Try:  PORT=${PORT + 1} npm start`)
  } else {
    console.error(err.message)
  }
  process.exit(1)
})

server.listen(PORT, HOST, () => {
  console.log(`Booma is running`)
  console.log(`  Identity site  http://localhost:${PORT}/`)
  console.log(`  App            http://localhost:${PORT}/app/`)
  console.log(`Press Ctrl+C to stop.`)
})
