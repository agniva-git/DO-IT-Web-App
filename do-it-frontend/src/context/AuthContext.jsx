import { createContext, useContext, useEffect, useRef, useState } from 'react'
import api, { onAuthEvent, refreshAuthSession } from '../api/client.js'
import {
  clearStoredAuth,
  getStoredRefreshToken,
  getStoredToken,
  getStoredUser,
  isNativePlatform,
  LAST_ACTIVE_KEY,
  saveStoredAuth
} from '../utils/authStorage.js'

export { isNativePlatform }

const AuthContext = createContext(null)

const INACTIVITY_LIMIT_MS = 72 * 60 * 60 * 1000 // 72 hours (web browser only)
const THROTTLE_MS = 60 * 1000 // update timestamp at most once per minute

function getInitialState() {
  const isNative = isNativePlatform()
  const cachedUser = getStoredUser()

  if (!isNative) {
    const lastActive = parseInt(localStorage.getItem(LAST_ACTIVE_KEY) || '0', 10)
    if (lastActive > 0 && Date.now() - lastActive > INACTIVITY_LIMIT_MS) {
      clearStoredAuth()
      return { user: null, status: 'unauthenticated' }
    }
  }

  if (cachedUser) {
    return { user: cachedUser, status: 'authenticated' }
  }

  // On native, if refreshToken exists in vault without cached user, wait for restore() to fetch user
  if (isNative && getStoredRefreshToken()) {
    return { user: null, status: 'checking' }
  }

  return { user: null, status: 'checking' }
}

export function AuthProvider({ children }) {
  const initial = getInitialState()
  const [user, setUser] = useState(initial.user)
  const [status, setStatus] = useState(initial.status)
  const lastThrottleRef = useRef(0)

  // Keep React auth state synced with interceptor refreshes/expirations
  useEffect(() => {
    return onAuthEvent((event) => {
      if (event.type === 'refreshed' && event.user) {
        setUser(event.user)
        setStatus('authenticated')
      } else if (event.type === 'expired') {
        setUser(null)
        setStatus('unauthenticated')
      }
    })
  }, [])

  // ── Activity tracking (web browser only) ──────────────────────────────────
  useEffect(() => {
    if (isNativePlatform()) return // native app: never auto-logout

    const updateActivity = () => {
      const now = Date.now()
      if (now - lastThrottleRef.current > THROTTLE_MS) {
        lastThrottleRef.current = now
        localStorage.setItem(LAST_ACTIVE_KEY, String(now))
      }
    }

    const events = ['mousemove', 'keydown', 'touchstart', 'click', 'scroll']
    events.forEach((e) => window.addEventListener(e, updateActivity, { passive: true }))
    return () => events.forEach((e) => window.removeEventListener(e, updateActivity))
  }, [])

  // ── Session restore (with cold-start resilience & native persistence) ─────
  useEffect(() => {
    let timeoutId = null
    let mounted = true

    const restore = async (retryCount = 0) => {
      const isNative = isNativePlatform()

      // Web-only: if user has been inactive for >72 hours on a browser tab
      if (!isNative) {
        const lastActive = parseInt(localStorage.getItem(LAST_ACTIVE_KEY) || '0', 10)
        if (lastActive > 0 && Date.now() - lastActive > INACTIVITY_LIMIT_MS) {
          try {
            await api.post('/auth/logout', { refresh_token: getStoredRefreshToken() })
          } catch (_) {
            /* ignore */
          }
          clearStoredAuth()
          if (mounted) {
            setUser(null)
            setStatus('unauthenticated')
          }
          return
        }
        localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()))
      }

      try {
        // If access token is missing (e.g. WebView evicted localStorage) but refresh token survived, refresh first
        if (!getStoredToken() && getStoredRefreshToken()) {
          const refreshed = await refreshAuthSession()
          if (refreshed && mounted) {
            setUser(refreshed)
            setStatus('authenticated')
            return
          }
        }

        const res = await api.get('/users/me')
        if (!mounted) return
        setUser(res.data)
        setStatus('authenticated')
        saveStoredAuth({ user: res.data })

        // Upgrade legacy sessions (logged in before refresh_token existed) transparently
        if (!getStoredRefreshToken()) {
          api
            .post('/auth/session/upgrade', { persistent: isNative })
            .then((upRes) => {
              if (upRes.data?.token || upRes.data?.refresh_token) {
                saveStoredAuth({
                  token: upRes.data.token,
                  refreshToken: upRes.data.refresh_token,
                  user: upRes.data
                })
              }
            })
            .catch(() => {})
        }
      } catch (err) {
        if (!mounted) return

        const httpStatus = err.response?.status
        // If server explicitly returned 401/403 (after interceptor already tried refreshing if applicable),
        // the session is genuinely invalid/revoked — never leave a broken zombie session.
        if (httpStatus === 401 || httpStatus === 403) {
          clearStoredAuth()
          setUser(null)
          setStatus('unauthenticated')
          return
        }

        // Network failure / Render cold-start / offline: keep cached session active!
        const hasCachedSession = Boolean(getStoredUser() || getStoredToken() || getStoredRefreshToken())
        if (hasCachedSession) {
          setStatus('authenticated')
          if (retryCount < 3) {
            timeoutId = setTimeout(() => {
              if (mounted) restore(retryCount + 1)
            }, 4000)
          }
        } else {
          setUser(null)
          setStatus('unauthenticated')
        }
      }
    }

    restore()

    return () => {
      mounted = false
      if (timeoutId) clearTimeout(timeoutId)
    }
  }, [])

  const register = async (payload) => {
    const isNative = isNativePlatform()
    const res = await api.post('/auth/register', { ...payload, persistent: isNative })
    const userData = res.data
    setUser(userData)
    setStatus('authenticated')
    saveStoredAuth({
      token: userData.token,
      refreshToken: userData.refresh_token,
      user: userData
    })
    localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()))
    return userData
  }

  const login = async (identifier, password) => {
    const isNative = isNativePlatform()
    const res = await api.post('/auth/login', { identifier, password, persistent: isNative })
    const userData = res.data
    setUser(userData)
    setStatus('authenticated')
    saveStoredAuth({
      token: userData.token,
      refreshToken: userData.refresh_token,
      user: userData
    })
    localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()))
    return userData
  }

  const logout = async () => {
    const refreshToken = getStoredRefreshToken()
    try {
      await api.post('/auth/logout', refreshToken ? { refresh_token: refreshToken } : {})
    } catch (_) {
      /* ignore */
    }
    clearStoredAuth()
    setUser(null)
    setStatus('unauthenticated')
  }

  return (
    <AuthContext.Provider value={{ user, status, register, login, logout, isNative: isNativePlatform() }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
