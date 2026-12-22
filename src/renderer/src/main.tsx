import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './assets/index.css'

const renderStartMs = performance.now()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)

requestAnimationFrame(() => {
  console.info(`[startup] renderer first paint scheduled in ${Math.round(performance.now() - renderStartMs)}ms`)
})
