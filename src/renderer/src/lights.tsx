import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { LightsWindow } from './LightsWindow'
import './index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LightsWindow />
  </StrictMode>
)
