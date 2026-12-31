import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import metadata from './us2027-meta.cjs'

export default defineConfig({
  // Never include AI provider or service-role keys in a client build.
  envPrefix: ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_API_URL', 'VITE_APP_NAME', 'VITE_APP_URL'],
  plugins: [react(), {
    name: 'us-2027-static-entry',
    apply: 'build',
    async writeBundle({ dir }) {
      const index = await readFile(join(dir, 'index.html'), 'utf8')
      await writeFile(join(dir, 'us-2027.html'), metadata.renderUs2027Html(index))
    },
  }],
  base: '/',
  server: {
    port: 5173,
    fs: { allow: ['.', '../shared'] },
    // Proxy /api to local Express backend during Vite dev (eliminates CORS & hardcoded localhost URLs)
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
})

