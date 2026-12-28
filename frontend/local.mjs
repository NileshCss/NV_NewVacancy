import { build } from 'vite'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const root = fileURLToPath(new URL('.', import.meta.url))
const originalDirectory = process.cwd()
// Tailwind resolves its content globs from the working directory.
process.chdir(root)
process.env.VITE_API_URL = '/api'
const pilot = resolve(root, '../../new-vacancy-pilot-local/frontend/src/career/Experience.jsx')
const demo = existsSync(pilot)
await build({
  root,
  resolve: { alias: { 'local-pilot-experience': pilot }, dedupe: ['react', 'react-dom'] },
  build: {
    outDir: 'node_modules/.local-dist',
    rollupOptions: { input: demo ? ['index.html', 'local-demo.html'] : ['index.html'] }
  }
})
process.chdir(originalDirectory)

process.env.LOCAL_APP = 'true'
process.env.WHATSAPP_ENABLED = 'false'
process.env.PORT ||= '5000'
await import('../backend/src/server.js')
