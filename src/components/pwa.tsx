'use client'

import { createContext, useCallback, useContext, useEffect, useState } from 'react'

/**
 * PWA — registrasi service worker + tombol "Install App" (beforeinstallprompt).
 * Install di desktop: tombol di sidebar / halaman Pengaturan.
 * Install di iOS Safari: ikon Share → "Add to Home Screen" (iOS tidak menyediakan prompt).
 */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

interface PwaCtxValue {
  canInstall: boolean
  installed: boolean
  promptInstall: () => Promise<void>
}

const PwaCtx = createContext<PwaCtxValue>({
  canInstall: false,
  installed: false,
  promptInstall: async () => {},
})

export function usePwa(): PwaCtxValue {
  return useContext(PwaCtx)
}

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)
  const [installed, setInstalled] = useState(false)

  useEffect(() => {
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true
    if (standalone) setInstalled(true)

    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferred(e as BeforeInstallPromptEvent)
    }
    const onInstalled = () => {
      setInstalled(true)
      setDeferred(null)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)

    // registrasi service worker (https atau localhost saja)
    if ('serviceWorker' in navigator) {
      const okProto = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname)
      if (okProto) {
        navigator.serviceWorker.register('/sw.js').catch(() => { /* SW gagal — aplikasi tetap jalan */ })
      }
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const promptInstall = useCallback(async () => {
    if (!deferred) return
    try {
      await deferred.prompt()
      const choice = await deferred.userChoice
      if (choice.outcome === 'accepted') setInstalled(true)
      setDeferred(null)
    } catch {
      /* pengguna batal */
    }
  }, [deferred])

  return (
    <PwaCtx.Provider value={{ canInstall: Boolean(deferred) && !installed, installed, promptInstall }}>
      {children}
    </PwaCtx.Provider>
  )
}
