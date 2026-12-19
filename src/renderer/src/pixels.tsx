import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { PixelsWindow } from './PixelsWindow'
import './index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PixelsWindow />
  </StrictMode>
)
