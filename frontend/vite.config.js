import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // Never include AI provider or service-role keys in a client build.
  envPrefix: ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_API_URL', 'VITE_APP_NAME', 'VITE_APP_URL'],
  plugins: [react()],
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

