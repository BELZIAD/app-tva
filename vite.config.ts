import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
  plugins: [react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    watch: { usePolling: env.CHOKIDAR_USEPOLLING === 'true' },
    hmr: { clientPort: 5173 },
    // Hors Docker (`npm run dev`), /api est relayé vers l'API FastAPI locale.
    // Dans Docker, c'est Nginx qui sert /api : ce proxy n'est alors pas sollicité.
    proxy: {
      '/api': {
        target: env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  }
})
