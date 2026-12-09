import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import { AuthProvider, isNativePlatform } from './context/AuthContext.jsx'
import './index.css'
import { registerSW } from 'virtual:pwa-register'

if (isNativePlatform()) {
  // Inside Capacitor Android WebView, never keep a PWA Service Worker cache:
  // the native shell loads live builds from Vercel so UI updates land immediately.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        registrations.forEach((reg) => reg.unregister())
      })
      .catch(() => {})
  }
} else {
  // On web browsers/PWA, auto-update and reload cleanly when a new worker activates.
  let refreshing = false
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return
      refreshing = true
      window.location.reload()
    })
  }
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      updateSW(true)
    }
  })
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
)