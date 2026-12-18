'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { api, cx, jam, Badge, Button, Icon, Modal, useToast } from './ui'
import type { AppEvent, EventsResponse } from '@/lib/types'

/**
 * Notifikasi antar perangkat — sinkronisasi /api/events saat aplikasi dibuka, kembali aktif, atau feed dibuka.
 * Bila perangkat lain mengupdate penjualan / master, perangkat ini menampilkan:
 *   1. Toast di dalam aplikasi (selalu)
 *   2. Web Notification OS (bila izin diberikan & aplikasi sedang tidak fokus)
 * Feed lengkap bisa dibuka lewat ikon lonceng di header/sidebar.
 */

const LS_LAST = 'popup.notif.lastId'
const LS_READ = 'popup.notif.readId'
const LS_ENABLED = 'popup.notif.enabled'

const KIND_META: Record<AppEvent['kind'], { icon: string; label: string; tone: string }> = {
  sales: { icon: 'cart', label: 'Penjualan', tone: 'text-rose-300 bg-rose-500/15 border-rose-400/30' },
  master: { icon: 'box', label: 'Master', tone: 'text-violet-300 bg-violet-500/15 border-violet-400/30' },
  sizes: { icon: 'box', label: 'Size', tone: 'text-violet-300 bg-violet-500/15 border-violet-400/30' },
  stock: { icon: 'box', label: 'Barang Masuk', tone: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30' },
  out: { icon: 'out', label: 'Barang Keluar', tone: 'text-amber-300 bg-amber-500/15 border-amber-400/30' },
  visitor: { icon: 'eye', label: 'Visitor', tone: 'text-sky-300 bg-sky-500/15 border-sky-400/30' },
  target: { icon: 'target', label: 'Setting Target', tone: 'text-fuchsia-300 bg-fuchsia-500/15 border-fuchsia-400/30' },
  validasi: { icon: 'check', label: 'Validasi Omset', tone: 'text-teal-300 bg-teal-500/15 border-teal-400/30' },
  controlling: { icon: 'search', label: 'Controlling', tone: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/30' },
}

interface NotifyCtxValue {
  feed: AppEvent[]
  unread: number
  permission: NotificationPermission | 'unsupported'
  enabled: boolean
  toggleEnabled: () => void
  requestPermission: () => Promise<void>
  markAllRead: () => void
  openPanel: () => void
}

const NotifyCtx = createContext<NotifyCtxValue>({
  feed: [],
  unread: 0,
  permission: 'unsupported',
  enabled: false,
  toggleEnabled: () => {},
  requestPermission: async () => {},
  markAllRead: () => {},
  openPanel: () => {},
})

export function useNotify(): NotifyCtxValue {
  return useContext(NotifyCtx)
}

function browserNotify(title: string, body: string): void {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    if (navigator.serviceWorker) {
      navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, { body, icon: '/icon-192.png', badge: '/icon-192.png', tag: 'popup-update' }))
        .catch(() => { new Notification(title, { body, icon: '/icon-192.png' }) })
    } else {
      new Notification(title, { body, icon: '/icon-192.png' })
    }
  } catch {
    /* notifikasi OS tidak tersedia — toast sudah cukup */
  }
}

export function NotifyProvider({ children }: { children: React.ReactNode }) {
  const { toast } = useToast()
  const [feed, setFeed] = useState<AppEvent[]>([])
  const [unread, setUnread] = useState(0)
  const [panel, setPanel] = useState(false)
  const [enabled, setEnabled] = useState(true)
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('unsupported')
  const lastIdRef = useRef<number>(0)
  const enabledRef = useRef(true)

  useEffect(() => {
    const ok = typeof window !== 'undefined' && 'Notification' in window
    setPermission(ok ? Notification.permission : 'unsupported')
    try { setEnabled(localStorage.getItem(LS_ENABLED) !== '0') } catch { /* abaikan */ }
  }, [])

  useEffect(() => { enabledRef.current = enabled }, [enabled])

  const processEvents = useCallback((events: AppEvent[], lastId: number, firstLoad: boolean) => {
    // feed selalu diganti dengan versi terbaru dari server
    setFeed(events)
    if (firstLoad && lastIdRef.current === 0) {
      // muat pertama kali: tandai semua yang sudah ada sebagai terlihat (jangan spam)
      lastIdRef.current = lastId
      try { localStorage.setItem(LS_LAST, String(lastId)) } catch { /* abaikan */ }
      const read = Number(localStorage.getItem(LS_READ) || 0)
      setUnread(events.filter((e) => e.id > read).length)
      return
    }
    const fresh = events.filter((e) => e.id > lastIdRef.current && Date.now() - new Date(e.ts).getTime() < 12 * 3600 * 1000)
    if (fresh.length > 0) {
      for (const ev of fresh.slice(0, 3)) {
        toast(ev.title + (ev.detail ? ` — ${ev.detail}` : ''), 'info')
      }
      if (fresh.length > 3) toast(`+${fresh.length - 3} pembaruan lain — cek ikon lonceng`, 'info')
      if (typeof document === 'undefined' || document.hidden) {
        const ev = fresh[0]
        browserNotify(`Warga Ngawi — ${ev.title}`, ev.detail || 'Ada pembaruan data baru.')
      }
      lastIdRef.current = fresh[0].id
      try { localStorage.setItem(LS_LAST, String(fresh[0].id)) } catch { /* abaikan */ }
    } else if (lastId > lastIdRef.current) {
      lastIdRef.current = lastId
      try { localStorage.setItem(LS_LAST, String(lastId)) } catch { /* abaikan */ }
    }
    const read = Number(localStorage.getItem(LS_READ) || 0)
    setUnread(events.filter((e) => e.id > read).length)
  }, [toast])

  const poll = useCallback((firstLoad = false) => {
    api<EventsResponse>('/api/events')
      .then((r) => processEvents(r.events || [], r.lastId || 0, firstLoad))
      .catch(() => { /* diam — jangan ganggu bila offline */ })
  }, [processEvents])

  useEffect(() => {
    poll(true)
    // Hindari polling berkala: setiap request GET tetap membangunkan Neon.
    // Sinkronisasi dilakukan saat pengguna kembali ke aplikasi atau membuka feed.
    const onVis = () => {
      if (document.visibilityState === 'visible') poll(false)
    }
    window.addEventListener('focus', onVis)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('focus', onVis)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [poll])

  const markAllRead = useCallback(() => {
    const max = lastIdRef.current
    try { localStorage.setItem(LS_READ, String(max)) } catch { /* abaikan */ }
    setUnread(0)
  }, [])

  const requestPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      toast('Browser ini tidak mendukung notifikasi', 'warn')
      return
    }
    try {
      const p = await Notification.requestPermission()
      setPermission(p)
      if (p === 'granted') {
        setEnabled(true)
        toast('Notifikasi diaktifkan — update penjualan & master akan muncul', 'ok')
        browserNotify('Warga Ngawi', 'Notifikasi berhasil diaktifkan. Anda akan diberi tahu saat ada update penjualan / master.')
      } else {
        toast('Izin notifikasi tidak diberikan — bisa diubah lewat pengaturan browser', 'warn')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }, [toast])

  const toggleEnabled = useCallback(() => {
    setEnabled((cur) => {
      const next = !cur
      try { localStorage.setItem(LS_ENABLED, next ? '1' : '0') } catch { /* abaikan */ }
      return next
    })
  }, [])

  const openPanel = useCallback(() => {
    setPanel(true)
    poll(false)
  }, [poll])

  return (
    <NotifyCtx.Provider value={{ feed, unread, permission, enabled, toggleEnabled, requestPermission, markAllRead, openPanel }}>
      {children}
      <Modal open={panel} onClose={() => setPanel(false)} title="Notifikasi Pembaruan Data">
        <div className="p-4 space-y-3">
          {/* kontrol */}
          <div className="glass-tile rounded-xl p-3 space-y-2">
            {permission === 'unsupported' ? (
              <div className="text-xs text-zinc-400">Browser ini tidak mendukung Web Notification — pembaruan tetap muncul sebagai toast di dalam aplikasi.</div>
            ) : permission !== 'granted' ? (
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs text-zinc-300">Notifikasi OS belum aktif. Aktifkan agar update muncul walaupun aplikasi di belakang jendela lain.</div>
                <Button size="sm" onClick={requestPermission}>Aktifkan</Button>
              </div>
            ) : (
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-xs text-zinc-300">Notifikasi OS aktif — muncul walaupun aplikasi tidak sedang aktif.</span>
                <button
                  type="button"
                  onClick={toggleEnabled}
                  className={cx('relative w-11 h-6 rounded-full transition-colors shrink-0', enabled ? 'bg-rose-500' : 'bg-white/15')}
                  aria-label="Hidup/matikan notifikasi"
                >
                  <span className={cx('absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all', enabled ? 'left-[22px]' : 'left-0.5')} />
                </button>
              </label>
            )}
          </div>

          {/* feed */}
          {feed.length === 0 ? (
            <div className="text-center text-sm text-zinc-400 py-8">Belum ada aktivitas pembaruan data.</div>
          ) : (
            <ul className="space-y-2 max-h-[55vh] overflow-y-auto scrollbar-thin pr-1">
              {feed.map((ev) => {
                const meta = KIND_META[ev.kind] || KIND_META.stock
                return (
                  <li key={ev.id} className="glass-tile rounded-xl p-3 flex items-start gap-3">
                    <span className={cx('w-8 h-8 rounded-lg border flex items-center justify-center shrink-0', meta.tone)}>
                      <Icon name={meta.icon} className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-zinc-100 leading-snug">{ev.title}</div>
                      {ev.detail && <div className="text-xs text-zinc-400 mt-0.5 break-words">{ev.detail}</div>}
                      <div className="text-[10px] text-zinc-500 mt-1 uppercase tracking-wide">{meta.label} · {jam(ev.ts)} WIB</div>
                    </div>
                    <Badge tone="blue">{ev.id}</Badge>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="flex justify-end">
            <Button variant="secondary" size="sm" onClick={markAllRead}>Tandai semua dibaca</Button>
          </div>
        </div>
      </Modal>
    </NotifyCtx.Provider>
  )
}

/** Tombol lonceng (dipakai di shell desktop & mobile) */
export function NotifyBell({ className }: { className?: string }) {
  const { unread, openPanel } = useNotify()
  return (
    <button
      type="button"
      onClick={openPanel}
      className={cx(
        'relative p-2 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-zinc-200 transition-colors',
        className,
      )}
      aria-label="Notifikasi pembaruan data"
      title="Notifikasi pembaruan penjualan & master"
    >
      <Icon name="bell" className="w-5 h-5" />
      {unread > 0 && (
        <span className="absolute -top-1.5 -right-1.5 min-w-[20px] px-1 h-5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold flex items-center justify-center border border-black/20 shadow animate-pop">
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </button>
  )
}
