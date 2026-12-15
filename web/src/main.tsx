import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'motion/react'
import { App } from './app'
import { Toaster } from './toast'
import './styles.css'
import '@fontsource-variable/geist'

const root = document.getElementById('root')!
const stylesheet = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href*="/assets/"]')
if (stylesheet && !stylesheet.sheet) {
  const retry = document.createElement('button')
  retry.textContent = 'Обновить страницу'
  retry.onclick = () => location.reload()
  root.append('Не удалось загрузить оформление ', retry)
} else createRoot(root).render(
  <MotionConfig reducedMotion="user">
    <App />
    <Toaster />
  </MotionConfig>,
)
