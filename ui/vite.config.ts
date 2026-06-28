import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const apiTarget = process.env.WENSTAR_API_TARGET ?? 'http://localhost:3000'
  const outDir =
    mode === 'lightweight'
      ? 'dist-lightweight'
      : mode === 'interactive'
        ? 'dist-interactive'
        : 'dist'

  return {
    plugins: [react()],
    build: {
      outDir,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('pdfjs-dist')) return 'pdf-vendor'
            if (id.includes('@react-three/fiber')) return 'r3f-vendor'
            if (
              id.includes('/three/') ||
              id.includes('\\three\\')
            ) {
              return 'three-vendor'
            }
          },
        },
      },
    },

    server: {
      host: '0.0.0.0',
      port: 5174,
      strictPort: false,
      allowedHosts: true, // 允许任意Host（Cloudflare隧道需要）
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true },
        '/audio': { target: apiTarget, changeOrigin: true },
        '/events': { target: apiTarget, changeOrigin: true },
      },
    },

    clearScreen: false,
  }
})
