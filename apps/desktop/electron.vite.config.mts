import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  main: {
    // @inkforge/core 是 ESM 包，打进主进程 bundle，避免 CJS require(ESM) 失败
    plugins: [externalizeDepsPlugin({ exclude: ['@inkforge/core'] })],
    build: {
      rollupOptions: { input: resolve('electron/main.ts') },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['@inkforge/core'] })],
    build: {
      rollupOptions: { input: resolve('electron/preload.ts') },
    },
  },
  renderer: {
    resolve: {
      alias: { '@renderer': resolve('src/renderer') },
    },
    plugins: [vue()],
  },
})
