import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['electron-store'] })]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve('src/renderer/src')
      }
    },
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined
            if (id.includes('@milkdown') || id.includes('prosemirror')) return 'vendor-milkdown'
            if (id.includes('@codemirror') || id.includes('@uiw/react-codemirror') || id.includes('@lezer')) return 'vendor-codemirror'
            if (id.includes('mermaid') || id.includes('cytoscape') || id.includes('dagre')) return 'vendor-mermaid'
            if (id.includes('highlight.js')) return 'vendor-hljs'
            if (id.includes('katex')) return 'vendor-katex'
            return undefined
          }
        }
      }
    }
  }
})
