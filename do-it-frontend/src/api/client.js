import axios from 'axios'
import {
  clearStoredAuth,
  getStoredRefreshToken,
  getStoredToken,
  isNativePlatform,
  saveStoredAuth
} from '../utils/authStorage.js'

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000'

// withCredentials is required for cross-domain cookie support,
// and Authorization header is sent as primary persistent token.
const api = axios.create({
  baseURL: BASE_URL,
  withCredentials: true,
  timeout: 45000
})

let activeRequests = 0
const listeners = new Set()
const authListeners = new Set()
let refreshPromise = null

function notify() {
  const isLoading = activeRequests > 0
  listeners.forEach((fn) => fn(isLoading))
}

export function onLoadingChange(fn) {
  listeners.add(fn)
  fn(activeRequests > 0)
  return () => listeners.delete(fn)
}

export function onAuthEvent(fn) {
  authListeners.add(fn)
  return () => authListeners.delete(fn)
}

function emitAuthEvent(event) {
  authListeners.forEach((fn) => fn(event))
}

export async function refreshAuthSession() {
  if (refreshPromise) return refreshPromise

  const refreshToken = getStoredRefreshToken()
  if (!refreshToken) {
    return null
  }

  refreshPromise = axios
    .post(
      `${BASE_URL}/auth/refresh`,
      { refresh_token: refreshToken },
      { withCredentials: true, timeout: 45000 }
    )
    .then((res) => {
      const userData = res.data
      saveStoredAuth({
        token: userData.token,
        refreshToken: userData.refresh_token || refreshToken,
        user: userData
      })
      emitAuthEvent({ type: 'refreshed', user: userData })
      return userData
    })
    .catch((err) => {
      const status = err.response?.status
      if (status === 401 || status === 403) {
        clearStoredAuth()
        emitAuthEvent({ type: 'expired' })
      }
      throw err
    })
    .finally(() => {
      refreshPromise = null
    })

  return refreshPromise
}

api.interceptors.request.use(
  (config) => {
    const token = getStoredToken()
    if (token) {
      if (config.headers && typeof config.headers.set === 'function') {
        config.headers.set('Authorization', `Bearer ${token}`)
      } else {
        config.headers = config.headers || {}
        config.headers['Authorization'] = `Bearer ${token}`
      }
    }
    activeRequests++
    notify()
    return config
  },
  (error) => {
    activeRequests = Math.max(0, activeRequests - 1)
    notify()
    return Promise.reject(error)
  }
)

api.interceptors.response.use(
  (res) => {
    activeRequests = Math.max(0, activeRequests - 1)
    notify()
    return res
  },
  async (err) => {
    activeRequests = Math.max(0, activeRequests - 1)
    notify()

    const originalRequest = err.config
    const status = err.response?.status
    const url = originalRequest?.url || ''
    const isAuthMutation =
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/refresh') ||
      url.includes('/auth/logout')

    // Transparently refresh expired access JWT using persistent refresh token
    if (status === 401 && originalRequest && !originalRequest._retry && !isAuthMutation) {
      const hasRefresh = Boolean(getStoredRefreshToken())
      if (hasRefresh) {
        originalRequest._retry = true
        try {
          const refreshed = await refreshAuthSession()
          if (refreshed?.token) {
            if (originalRequest.headers && typeof originalRequest.headers.set === 'function') {
              originalRequest.headers.set('Authorization', `Bearer ${refreshed.token}`)
            } else {
              originalRequest.headers = originalRequest.headers || {}
              originalRequest.headers['Authorization'] = `Bearer ${refreshed.token}`
            }
            return api(originalRequest)
          }
        } catch (refreshErr) {
          return Promise.reject(refreshErr)
        }
      }

      // No refresh token available and server explicitly returned 401
      const isNative = isNativePlatform()
      const isUsersMe = url.includes('/users/me')
      if (!isUsersMe) {
        clearStoredAuth()
        emitAuthEvent({ type: 'expired' })
        if (!isNative) {
          window.location.href = '/login'
        }
      }
    }

    return Promise.reject(err)
  }
)

export default api
