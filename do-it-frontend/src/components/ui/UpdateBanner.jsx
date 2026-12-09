import { useEffect, useState } from 'react'
import { isNativePlatform } from '../../context/AuthContext.jsx'

const DISMISSED_VERSION_KEY = 'do_it_dismissed_apk_version'
const VERSION_JSON_URL =
  'https://github.com/agniva-git/DO-IT-Web-App/releases/download/latest-apk/version.json'
const GITHUB_RELEASE_API_URL =
  'https://api.github.com/repos/agniva-git/DO-IT-Web-App/releases/tags/latest-apk'
const DEFAULT_APK_URL =
  'https://github.com/agniva-git/DO-IT-Web-App/releases/download/latest-apk/DO-IT.apk'

function wasVersionDismissed(versionKey) {
  try {
    return localStorage.getItem(DISMISSED_VERSION_KEY) === String(versionKey)
  } catch {
    return false
  }
}

export default function UpdateBanner() {
  const isNative = isNativePlatform()
  const [releaseInfo, setReleaseInfo] = useState(null)
  const [dismissed, setDismissed] = useState(false)
  const [installState, setInstallState] = useState('idle') // idle | downloading | installing | permission_required | error
  const [progress, setProgress] = useState(0)
  const [statusMessage, setStatusMessage] = useState('')

  useEffect(() => {
    if (!isNative) return

    const nativeBridge = typeof window !== 'undefined' ? window.DoItNative : undefined

    const handleApkVersionEvent = (event) => {
      const info = event.detail
      if (!info || typeof info.versionCode !== 'number') return
      const installedCode = nativeBridge ? Number(nativeBridge.getVersionCode()) || 1 : 1
      if (info.versionCode > installedCode && !wasVersionDismissed(info.versionCode)) {
        setReleaseInfo({
          versionCode: info.versionCode,
          versionName: info.versionName || `build ${info.versionCode}`,
          downloadUrl: info.apkUrl || DEFAULT_APK_URL,
          isLegacyBridge: !nativeBridge
        })
      }
    }

    const handleApkUpdateEvent = (event) => {
      const detail = event.detail || {}
      if (detail.status === 'downloading') {
        setInstallState('downloading')
        setProgress(Number(detail.progress) || 0)
        setStatusMessage('')
      } else if (detail.status === 'installing') {
        setInstallState('installing')
        setProgress(100)
        setStatusMessage('Opening Android installer…')
      } else if (detail.status === 'permission_required') {
        setInstallState('permission_required')
        setStatusMessage('Enable "Allow from this source", then tap Retry.')
      } else if (detail.status === 'error') {
        setInstallState('error')
        setStatusMessage(detail.message || 'Download failed.')
      }
    }

    window.addEventListener('doit-apk-version', handleApkVersionEvent)
    window.addEventListener('doit-apk-update', handleApkUpdateEvent)

    const checkUpdates = async () => {
      // 1. If native updater bridge is available, check version.json natively (no CORS / rate limits)
      if (nativeBridge && typeof nativeBridge.checkApkUpdate === 'function') {
        nativeBridge.checkApkUpdate(VERSION_JSON_URL)
      }

      // 2. Also inspect GitHub release metadata as a fallback (and for legacy APKs without DoItNative)
      try {
        const res = await fetch(GITHUB_RELEASE_API_URL, {
          headers: { Accept: 'application/vnd.github.v3+json' },
          cache: 'no-store'
        })
        if (!res.ok) return
        const data = await res.json()
        const apkAsset = (data.assets || []).find((a) => a.name.endsWith('.apk'))
        const downloadUrl = apkAsset?.browser_download_url || DEFAULT_APK_URL

        // Legacy APK (compiled before DoItNative existed) — prompt once to upgrade to the auto-updating APK
        if (!nativeBridge) {
          const legacyKey = apkAsset?.updated_at || data.updated_at || 'legacy-upgrade'
          if (!wasVersionDismissed(legacyKey)) {
            setReleaseInfo({
              versionCode: legacyKey,
              versionName: 'latest',
              downloadUrl,
              isLegacyBridge: true
            })
          }
          return
        }

        // Parse versionCode from release body if version.json check didn't populate yet
        const match = (data.body || '').match(/versionCode\s+`?(\d+)`?/i)
        if (match) {
          const remoteCode = parseInt(match[1], 10)
          const installedCode = Number(nativeBridge.getVersionCode()) || 1
          if (remoteCode > installedCode && !wasVersionDismissed(remoteCode)) {
            setReleaseInfo((prev) =>
              prev || {
                versionCode: remoteCode,
                versionName: data.name || `build ${remoteCode}`,
                downloadUrl,
                isLegacyBridge: false
              }
            )
          }
        }
      } catch {
        // Silently ignore offline / rate-limit errors
      }
    }

    const timer = setTimeout(checkUpdates, 1500)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('doit-apk-version', handleApkVersionEvent)
      window.removeEventListener('doit-apk-update', handleApkUpdateEvent)
    }
  }, [isNative])

  const handleDismiss = () => {
    try {
      if (releaseInfo?.versionCode) {
        localStorage.setItem(DISMISSED_VERSION_KEY, String(releaseInfo.versionCode))
      }
    } catch {
      // ignore
    }
    setDismissed(true)
  }

  const handleUpdate = () => {
    if (!releaseInfo?.downloadUrl) return
    const nativeBridge = typeof window !== 'undefined' ? window.DoItNative : undefined

    if (nativeBridge && typeof nativeBridge.downloadAndInstallApk === 'function') {
      nativeBridge.downloadAndInstallApk(releaseInfo.downloadUrl)
      return
    }

    // Legacy APK fallback: trigger external browser/download
    const opened = window.open(releaseInfo.downloadUrl, '_blank', 'noopener,noreferrer')
    if (!opened) {
      window.location.href = releaseInfo.downloadUrl
    }
  }

  const handleOpenBrowser = () => {
    if (!releaseInfo?.downloadUrl) return
    const nativeBridge = typeof window !== 'undefined' ? window.DoItNative : undefined
    if (nativeBridge && typeof nativeBridge.openExternalUrl === 'function') {
      nativeBridge.openExternalUrl(releaseInfo.downloadUrl)
    } else {
      window.location.href = releaseInfo.downloadUrl
    }
  }

  if (!isNative || !releaseInfo || dismissed) return null

  return (
    <div className="bg-[#0B1D3A]/95 border-b border-focus/35 px-3.5 py-2.5 sm:px-6 flex flex-col gap-1.5 text-xs sm:text-sm">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex-shrink-0 text-base">🚀</span>
          <div className="min-w-0">
            <p className="text-paper truncate">
              <span className="font-semibold text-focus">
                {releaseInfo.isLegacyBridge
                  ? 'APK update available'
                  : /^\d/.test(releaseInfo.versionName)
                  ? `DO-IT v${releaseInfo.versionName} ready`
                  : `${releaseInfo.versionName} ready`}
              </span>
            </p>
            {statusMessage && (
              <p className="text-[11px] text-paper/75 truncate">{statusMessage}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {installState === 'error' ? (
            <button
              type="button"
              onClick={handleOpenBrowser}
              className="px-2.5 py-1 bg-focus text-ink font-semibold rounded-md shadow transition active:scale-95"
            >
              Open in Browser
            </button>
          ) : (
            <button
              type="button"
              onClick={handleUpdate}
              disabled={installState === 'downloading' || installState === 'installing'}
              className="px-2.5 py-1 bg-focus hover:bg-focus/90 disabled:opacity-60 active:scale-95 text-ink font-semibold rounded-md shadow transition"
            >
              {installState === 'downloading'
                ? `${progress}%`
                : installState === 'installing'
                ? 'Installing…'
                : installState === 'permission_required'
                ? 'Retry'
                : 'Update APK'}
            </button>
          )}
          <button
            type="button"
            onClick={handleDismiss}
            className="p-1 text-paper/50 hover:text-paper rounded transition"
            aria-label="Dismiss update notification"
          >
            ✕
          </button>
        </div>
      </div>

      {installState === 'downloading' && (
        <div className="w-full h-1 bg-[#1B4167]/50 rounded-full overflow-hidden">
          <div
            className="h-full bg-focus transition-all duration-200"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}
    </div>
  )
}
