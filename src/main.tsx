import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/global.scss'
import App from './App.tsx'
import { registerServiceWorker } from './pwa/registerServiceWorker'
import { installRequestLog } from './api/requestLog'

// Observation only (dev, or opt-in with localStorage 'mdu:requestLog' = '1'); must run before the first request.
installRequestLog()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

registerServiceWorker()
