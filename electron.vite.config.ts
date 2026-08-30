import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          'archiver',
          'adm-zip',
          'juice',
          'js-md5',
          'turndown',
          'marked',
          'markdown-draft-js',
        ],
      }),
    ],
    resolve: {
      alias: {
        '@sync': resolve('vendor/sync'),
        // linkedom optional peer — use built-in shim when canvas native module is absent
        canvas: resolve('node_modules/linkedom/commonjs/canvas-shim.cjs'),
      },
    },
    build: {
      rollupOptions: {
        external: ['linkedom'],
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
  },
  renderer: {
    resolve: {
      alias: [
        { find: '@sync', replacement: resolve('vendor/sync') },
        { find: '@', replacement: resolve('src/renderer/src') },
      ],
    },
    plugins: [tailwindcss(), vue()],
  },
})
