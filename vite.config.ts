import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      // Separate pages: the public site, the student LMS at /learn/ and the staff portal at /admin/
      // (its own bundle, so the public site and its Meta Pixel are unaffected)
      input: {
        main: resolve(__dirname, 'index.html'),
        learn: resolve(__dirname, 'learn/index.html'),
        // Staff portal (username + password login)
        admin: resolve(__dirname, 'admin/index.html'),
      },
    },
  },
  server: {
    // Same-origin API in development too, so the LMS session cookie works
    proxy: { '/api': 'http://localhost:3000' },
  },
})
