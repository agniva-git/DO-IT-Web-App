import { Capacitor } from '@capacitor/core'

export const LAST_ACTIVE_KEY = 'do_it_last_active'
export const CACHED_USER_KEY = 'do_it_cached_user'
export const TOKEN_KEY = 'do_it_token'
export const REFRESH_TOKEN_KEY = 'do_it_refresh_token'

export function isNativePlatform() {
  try {
    return (
      Capacitor.isNativePlatform() ||
      window.location.protocol === 'capacitor:' ||
      (window.location.protocol === 'http:' && window.location.hostname === 'localhost') ||
      Boolean(window.androidBridge) ||
      Boolean(window.DoItNative) ||
      window.navigator.userAgent.includes('wv')
    )
  } catch (_) {
    return false
  }
}

function readNativeVault() {
  try {
    if (typeof window === 'undefined' || !window.DoItNative?.getAuthSession) return null
    const raw = window.DoItNative.getAuthSession()
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function getStoredToken() {
  try {
    const local = localStorage.getItem(TOKEN_KEY)
    if (local) return local
    const vault = readNativeVault()
    if (vault?.token) {
      localStorage.setItem(TOKEN_KEY, vault.token)
      return vault.token
    }
  } catch {
    // ignore storage errors
  }
  return null
}

export function getStoredRefreshToken() {
  try {
    const local = localStorage.getItem(REFRESH_TOKEN_KEY)
    if (local) return local
    const vault = readNativeVault()
    if (vault?.refreshToken) {
      localStorage.setItem(REFRESH_TOKEN_KEY, vault.refreshToken)
      return vault.refreshToken
    }
  } catch {
    // ignore
  }
  return null
}

export function getStoredUser() {
  try {
    const local = localStorage.getItem(CACHED_USER_KEY)
    if (local) {
      const parsed = JSON.parse(local)
      if (parsed && parsed.id) return parsed
    }
    const vault = readNativeVault()
    if (vault?.userJson) {
      const parsed = JSON.parse(vault.userJson)
      if (parsed && parsed.id) {
        localStorage.setItem(CACHED_USER_KEY, vault.userJson)
        return parsed
      }
    }
  } catch {
    // ignore parse errors
  }
  return null
}

export function saveStoredAuth({ token, refreshToken, user } = {}) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    if (refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken)

    let sanitizedUserJson = null
    if (user) {
      // Never persist secret tokens inside the user profile JSON blob unnecessarily,
      // though keeping standard fields preserves all UI expectations.
      const { token: _t, refresh_token: _rt, ...safeUser } = user
      sanitizedUserJson = JSON.stringify(safeUser)
      localStorage.setItem(CACHED_USER_KEY, sanitizedUserJson)
    }

    if (window.DoItNative?.saveAuthSession) {
      window.DoItNative.saveAuthSession(
        token || localStorage.getItem(TOKEN_KEY) || '',
        refreshToken || localStorage.getItem(REFRESH_TOKEN_KEY) || '',
        sanitizedUserJson || localStorage.getItem(CACHED_USER_KEY) || ''
      )
    }
  } catch {
    // ignore
  }
}

export function clearStoredAuth() {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(REFRESH_TOKEN_KEY)
    localStorage.removeItem(CACHED_USER_KEY)
    localStorage.removeItem(LAST_ACTIVE_KEY)
    if (window.DoItNative?.clearAuthSession) {
      window.DoItNative.clearAuthSession()
    }
  } catch {
    // ignore
  }
}
