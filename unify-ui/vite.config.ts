import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: '/ui/',
  plugins: [react()],
  build: {
    outDir: 'target/generated-resources/META-INF/resources/ui',
    emptyOutDir: true,
  },
  test: {
    environment: 'jsdom',
    testTimeout: 15000,
    coverage: {
      provider: 'v8',
      include: ['src/api/**', 'src/state/**'],
      thresholds: {
        'src/api/**': { branches: 80 },
        'src/state/**': { branches: 80 },
      },
    },
  },
})
