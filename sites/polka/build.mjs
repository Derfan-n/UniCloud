import { readFileSync as read, writeFileSync as write, mkdirSync, readdirSync, cpSync, existsSync } from 'node:fs'
import { extname } from 'node:path'
import { createHash } from 'node:crypto'
const files = {},
  samples = {}
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
}
for (const file of readdirSync('.build', { recursive: true })) {
  if (types[extname(file)]) files['/' + file] = [types[extname(file)], read('.build/' + file, 'base64')]
}
for (const file of readdirSync('samples')) {
  const b = read('samples/' + file)
  samples['sample/' + file] = [createHash('sha256').update(b).digest('hex'), b.toString('base64')]
}
mkdirSync('dist/server', { recursive: true })
mkdirSync('dist/.openai', { recursive: true })
if (existsSync('.openai/hosting.json')) cpSync('.openai/hosting.json', 'dist/.openai/hosting.json')
cpSync('drizzle', 'dist/.openai/drizzle', { recursive: true })
write(
  'dist/server/index.js',
  'const files=' +
    JSON.stringify(files) +
    ', samples=' +
    JSON.stringify(samples) +
    ';\n' +
    read('worker.js', 'utf8'),
)
