'use client'

import { useEffect, useState } from 'react'
import { Icon } from './ui'

/**
 * Banner mode offline (Fase 1) — muncul HANYA saat navigator.onLine === false.
 * Menjelaskan bahwa data yang tampil adalah salinan terakhir per perangkat dan
 * penyimpanan perubahan menunggu internet (antrean offline = Fase 2).
 */
export default function OfflineBanner() {
  const [off, setOff] = useState(false)

  useEffect(() => {
    const upd = () => setOff(navigator.onLine === false)
    upd()
    window.addEventListener('online', upd)
    window.addEventListener('offline', upd)
    return () => {
      window.removeEventListener('online', upd)
      window.removeEventListener('offline', upd)
    }
  }, [])

  if (!off) return null
  return (
    <div className="mb-3 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 flex items-center gap-2 text-xs text-amber-200">
      <Icon name="warn" className="w-4 h-4 shrink-0" />
      <span>
        <b>Mode offline</b> — menampilkan salinan data terakhir di perangkat ini. Perubahan baru bisa disimpan setelah online.
      </span>
    </div>
  )
}
