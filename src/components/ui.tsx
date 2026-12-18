'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { cacheGet, cachePut } from '@/lib/offline/idb'

// ---------- util ----------

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

export function rupiah(n: number | undefined | null): string {
  if (n == null || isNaN(n)) return 'Rp 0'
  return 'Rp ' + new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(n)
}

export function angka(n: number | undefined | null): string {
  if (n == null || isNaN(n)) return '0'
  return new Intl.NumberFormat('id-ID').format(n)
}

export function jam(iso: string | undefined): string {
  if (!iso) return ''
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Bangkok',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso))
  } catch {
    return iso.slice(11, 16)
  }
}

export function tanggalID(s: string | undefined): string {
  if (!s) return ''
  const d = s.slice(0, 10)
  const [y, m, dd] = d.split('-')
  if (!y || !m || !dd) return s
  const bulan = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  return `${dd} ${bulan[Number(m) - 1] || m} ${y}`
}

const SIZE_ORDER: Record<string, number> = {
  XS: 0, XXS: 0, S: 1, 'S-M': 2, M: 3, 'M-L': 3.5, 'L-XL': 4, L: 5, XL: 6, XXL: 7, '3XL': 8, XXXL: 8, FR: 9,
}

export function sizeOrderFn(a: string, b: string): number {
  const ia = SIZE_ORDER[a.toUpperCase()] ?? (isNum(a) ? 100 + parseFloat(a) : 1000 + a.localeCompare(''))
  const ib = SIZE_ORDER[b.toUpperCase()] ?? (isNum(b) ? 100 + parseFloat(b) : 1000 + b.localeCompare(''))
  return ia - ib
}

function isNum(s: string): boolean {
  return /^[\d.]+$/.test(s)
}

// ---------- API client: dedupe + cache singkat utk GET (hemat request ke Neon) ----------
// Setiap request API membukakan compute Neon & (server) mengunduh doc DB.
// Cache GET 10 detik + dedupe request identik paralel memangkas request yang
// tidak perlu saat berpindah halaman / komponen memuat bersamaan. Setiap
// request non-GET (mutasi data) menghapus cache supaya data tetap segar.
const API_CACHE_TTL = 10_000
const apiCache = new Map<string, { ts: number; data: unknown }>()
const apiInflight = new Map<string, Promise<unknown>>()

function apiCacheClear(): void {
  apiCache.clear()
}

function parseApiResult<T>(res: Response, j: unknown): T {
  if (!res.ok) {
    // payload dibawa ikut supaya pemanggil bisa membaca field tambahan (mis. needSize + daftar sizes)
    const err = new Error((j as { message?: string })?.message || `HTTP ${res.status}`) as Error & { payload?: unknown }
    err.payload = j
    throw err
  }
  return j as T
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase()

  if (method !== 'GET') {
    apiCacheClear()
    const isForm = init?.body instanceof FormData
    let res: Response
    try {
      res = await fetch(url, {
        ...init,
        headers: isForm ? init?.headers : { 'Content-Type': 'application/json', ...(init?.headers || {}) },
      })
    } catch (e) {
      // offline / jaringan drop saat MENULIS data — tidak ada salinan yang bisa
      // dilayani untuk mutasi; antrean offline (outbox) adalah Fase 2.
      if (e instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        throw new Error('Tidak ada internet — perubahan belum bisa disimpan. Sambungkan internet lalu coba lagi.')
      }
      throw e
    }
    const j = await res.json().catch(() => ({}))
    const out = parseApiResult<T>(res, j)
    apiCacheClear() // bersihkan sekali lagi — GET paralel yang resolve belakangan tak boleh menimpa
    return out
  }

  // cache: 'no-store' = bypass (dipakai tombol refresh manual yang butuh data segar)
  if (init?.cache === 'no-store') {
    const isForm = init?.body instanceof FormData
    const res = await fetch(url, {
      ...init,
      headers: isForm ? init?.headers : { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    })
    const j = await res.json().catch(() => ({}))
    return parseApiResult<T>(res, j)
  }

  const hit = apiCache.get(url)
  if (hit && Date.now() - hit.ts < API_CACHE_TTL) return hit.data as T

  const pending = apiInflight.get(url)
  if (pending) return pending as Promise<T>

  const p = fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } })
    .then(async (res) => {
      const j = await res.json().catch(() => ({}))
      const out = parseApiResult<T>(res, j)
      apiCache.set(url, { ts: Date.now(), data: out })
      // Salin ke IndexedDB (Fase 1): sumber data saat offline. Fire-and-forget —
      // kegagalan penyimpanan lokal tidak boleh mengganggu tampilan.
      void cachePut(url, out)
      return out
    })
    .catch(async (e) => {
      // Jaringan gagal (offline/drop) — layani salinan terakhir dari IndexedDB.
      // HTTP error (4xx/5xx) tetap dilempar: itu jawaban server, bukan kondisi offline.
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      const netErr = e instanceof TypeError
      if (!offline && !netErr) throw e
      const entry = await cacheGet(url)
      if (entry) {
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('pop-offline-hit'))
        apiCache.set(url, { ts: Date.now(), data: entry.data })
        return entry.data as T
      }
      throw offline
        ? new Error('Tidak ada internet dan belum ada salinan data untuk halaman ini. Sambungkan internet sekali agar halaman tersalin di perangkat.')
        : e
    })
    .finally(() => { apiInflight.delete(url) })
  apiInflight.set(url, p as Promise<unknown>)
  return p
}

// ---------- audio (beep scan) ----------

// AudioContext dibuat SEKALI dan dipakai ulang — kalau dibuat-ditutup per beep,
// browser HP sering menahan state "suspended" sehingga beep tidak terdengar.
let audioCtx: AudioContext | null = null

function audioOf(): AudioContext | null {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return null
    if (!audioCtx) audioCtx = new Ctx()
    if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {})
    return audioCtx
  } catch {
    return null
  }
}

/**
 * Siapkan audio DI DALAM gesture klik (panggil saat tombol Kamera / submit diklik).
 * Tanpa ini, beep yang dipicu callback kamera (bukan gesture) dibisukan browser.
 */
export function primeAudio() {
  audioOf()
}

export function beep(ok: boolean) {
  const ctx = audioOf()
  if (!ctx) return
  try {
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.connect(g)
    g.connect(ctx.destination)
    o.type = 'sine'
    const t = ctx.currentTime
    g.gain.setValueAtTime(0.25, t)
    if (ok) {
      o.frequency.setValueAtTime(1150, t)
      o.stop(t + 0.09)
    } else {
      o.frequency.setValueAtTime(300, t)
      o.frequency.setValueAtTime(210, t + 0.12)
      o.stop(t + 0.26)
    }
    o.start(t)
  } catch {
    /* audio tidak tersedia */
  }
}

// ---------- toast ----------

type ToastType = 'ok' | 'err' | 'warn' | 'info'
interface ToastItem { id: number; type: ToastType; message: string }

const ToastCtx = createContext<{ toast: (message: string, type?: ToastType) => void }>({ toast: () => {} })

export function useToast() {
  return useContext(ToastCtx)
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const idRef = useRef(0)
  const toast = useCallback((message: string, type: ToastType = 'ok') => {
    const id = ++idRef.current
    setItems((cur) => [...cur, { id, type, message }])
    setTimeout(() => setItems((cur) => cur.filter((t) => t.id !== id)), 4200)
  }, [])
  return (
    <ToastCtx.Provider value={{ toast }}>
      {children}
      <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-[100] flex flex-col gap-2 w-[92%] max-w-md pointer-events-none" aria-live="polite" aria-atomic="false">
        {items.map((t) => (
          <div
            key={t.id}
            role={t.type === 'err' ? 'alert' : 'status'}
            className={cx(
              'animate-pop rounded-xl px-4 py-3 text-sm shadow-lg text-white flex items-start gap-2 backdrop-blur-xl border',
              t.type === 'ok' && 'bg-emerald-600/85 border-emerald-400/40',
              t.type === 'err' && 'bg-red-600/85 border-red-400/40',
              t.type === 'warn' && 'bg-amber-500/85 border-amber-300/40',
              t.type === 'info' && 'bg-zinc-800/85 border-white/20',
            )}
          >
            {t.type === 'ok' && <Icon name="check" className="w-4 h-4 mt-0.5 shrink-0" />}
            {t.type === 'err' && <Icon name="warn" className="w-4 h-4 mt-0.5 shrink-0" />}
            <span className="min-w-0 break-words">{t.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

// ---------- komponen dasar ----------

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'
  size?: 'sm' | 'md' | 'lg'
}

export function Button({ variant = 'primary', size = 'md', className, ...rest }: BtnProps) {
  return (
    <button
      {...rest}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors disabled:opacity-50 disabled:pointer-events-none select-none',
        size === 'sm' && 'px-2.5 py-1.5 text-xs',
        size === 'md' && 'px-4 py-2 text-sm',
        size === 'lg' && 'px-5 py-3 text-base',
        variant === 'primary' && 'bg-gradient-to-b from-rose-500 to-red-600 text-white shadow-lg shadow-red-900/40 border border-rose-400/40 hover:from-rose-400 hover:to-red-500 active:from-rose-600 active:to-red-700',
        variant === 'secondary' && 'glass-tile text-zinc-100 border border-white/12 hover:bg-white/10',
        variant === 'ghost' && 'text-zinc-300 hover:bg-white/10',
        variant === 'danger' && 'bg-gradient-to-b from-rose-500 to-red-600 text-white border border-rose-400/40 hover:from-rose-400 hover:to-red-500',
        variant === 'success' && 'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white border border-emerald-400/40 hover:from-emerald-400 hover:to-emerald-500',
        className,
      )}
    />
  )
}

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cx('glass rounded-2xl', className)}>{children}</div>
}

export function CardHeader({ title, desc, right }: { title: string; desc?: string; right?: React.ReactNode }) {
  return (
    // smartphone: judul di atas, blok aksi/filter di baris sendiri (tidak memaksa halaman melebar)
    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-3 px-4 py-3 border-b divider-glass">
      <div className="min-w-0">
        <div className="font-bold text-sm text-zinc-100">{title}</div>
        {desc && <div className="text-xs text-zinc-400 mt-0.5">{desc}</div>}
      </div>
      {right && <div className="shrink-0 max-w-full">{right}</div>}
    </div>
  )
}

export function Badge({ tone = 'zinc', className, children }: { tone?: 'zinc' | 'red' | 'green' | 'amber' | 'blue'; className?: string; children: React.ReactNode }) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold',
        tone === 'zinc' && 'bg-white/10 text-zinc-300 border border-white/15',
        tone === 'red' && 'bg-rose-500/15 text-rose-300 border border-rose-400/30',
        tone === 'green' && 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30',
        tone === 'amber' && 'bg-amber-500/15 text-amber-300 border border-amber-400/30',
        tone === 'blue' && 'bg-sky-500/15 text-sky-300 border border-sky-400/30',
        className,
      )}
    >
      {children}
    </span>
  )
}

export function Input(props: React.ComponentProps<'input'>) {
  const { className, ...rest } = props
  return (
    <input
      {...rest}
      className={cx('glass-input px-3 py-2 text-sm', className)}
    />
  )
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  const { className, children, ...rest } = props
  return (
    <select
      {...rest}
      className={cx('glass-input px-3 py-2 text-sm', className)}
    >
      {children}
    </select>
  )
}

export function StatCard({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'red' | 'green' | 'blue' | 'amber' | 'plain' }) {
  return (
    <Card className="p-4 relative overflow-hidden min-w-0">
      <div className={cx(
        'absolute inset-x-0 top-0 h-[2px]',
        tone === 'red' && 'bg-gradient-to-r from-rose-500/80 to-transparent',
        tone === 'green' && 'bg-gradient-to-r from-emerald-400/80 to-transparent',
        tone === 'blue' && 'bg-gradient-to-r from-sky-400/80 to-transparent',
        tone === 'amber' && 'bg-gradient-to-r from-amber-400/80 to-transparent',
        (!tone || tone === 'plain') && 'bg-gradient-to-r from-white/40 to-transparent',
      )} />
      <div className="text-xs font-medium text-zinc-400">{label}</div>
      <div className={cx(
        'mt-1 font-extrabold tracking-tight leading-tight break-words',
        fitValueCls(value),
        tone === 'red' && 'text-rose-300',
        tone === 'green' && 'text-emerald-300',
        tone === 'blue' && 'text-sky-300',
        tone === 'amber' && 'text-amber-300',
        (!tone || tone === 'plain') && 'text-white',
      )}>
        {value}
      </div>
      {sub && <div className="text-[11px] text-zinc-400 mt-1">{sub}</div>}
    </Card>
  )
}

/**
 * Kelas ukuran font utk nilai angka (rupiah/pcs) supaya TIDAK overflow di layar smartphone:
 * nilai panjang (mis. "Rp.300.000.000") otomatis pakai font lebih kecil, tetap besar di desktop.
 */
export function fitValueCls(s: string, big?: boolean): string {
  const n = (s || '').length
  if (big) return n >= 12 ? 'text-lg md:text-2xl' : 'text-xl md:text-2xl'
  if (n >= 13) return 'text-sm md:text-xl'
  if (n >= 11) return 'text-base md:text-xl'
  return 'text-lg md:text-2xl'
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cx('animate-spin h-5 w-5 text-zinc-400', className)} viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  )
}

export function EmptyState({ title, desc, action }: { title: string; desc?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center py-10 px-6 text-center">
      <div className="w-12 h-12 rounded-full bg-white/8 border border-white/15 flex items-center justify-center text-zinc-400 mb-3">
        <Icon name="box" className="w-6 h-6" />
      </div>
      <div className="font-semibold text-sm text-zinc-200">{title}</div>
      {desc && <div className="text-xs text-zinc-400 mt-1 max-w-sm">{desc}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  const panelRef = useRef<HTMLDivElement>(null)
  const restoreRef = useRef<HTMLElement | null>(null)

  // aksesibilitas modal (WCAG 2.4.3 Focus Order A + 4.1.2 Name/Role/Value A):
  // role="dialog" + aria-modal, Esc menutup, fokus pindah ke panel saat buka,
  // Tab berputar di dalam panel (focus trap), fokus kembali ke pemicu saat tutup.
  useEffect(() => {
    if (!open) return
    restoreRef.current = document.activeElement as HTMLElement | null
    const panel = panelRef.current
    const aut = panel?.querySelector<HTMLElement>('[data-autofocus]')
    ;(aut || panel)?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
        return
      }
      if (e.key !== 'Tab' || !panel) return
      const list = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null)
      if (list.length === 0) {
        e.preventDefault()
        return
      }
      const first = list[0]
      const last = list[list.length - 1]
      const cur = document.activeElement
      if (e.shiftKey && (cur === first || !panel.contains(cur))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (cur === last || !panel.contains(cur))) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      const prev = restoreRef.current
      if (prev && document.contains(prev)) prev.focus()
    }
  }, [open, onClose])

  if (!open) return null
  return (
    <div className="fixed inset-0 z-[90] flex items-end md:items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cx(
          'relative glass rounded-t-2xl md:rounded-2xl w-full max-h-[92vh] md:max-h-[85vh] overflow-hidden flex flex-col outline-none',
          wide ? 'md:max-w-4xl' : 'md:max-w-lg',
        )}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b divider-glass shrink-0">
          <div className="font-bold text-sm text-zinc-100">{title}</div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400" aria-label="Tutup">
            <Icon name="x" className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto scrollbar-thin">{children}</div>
      </div>
    </div>
  )
}

// ---------- ikon (SVG inline) ----------

const PATHS: Record<string, React.ReactNode> = {
  home: <path d="M3 10.5 12 3l9 7.5M5 9.5V21h5v-6h4v6h5V9.5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />,
  scan: <>
    <path d="M4 7V5a1 1 0 011-1h2M17 4h2a1 1 0 011 1v2M20 17v2a1 1 0 01-1 1h-2M7 20H5a1 1 0 01-1-1v-2" strokeWidth="2" strokeLinecap="round" fill="none" stroke="currentColor" />
    <path d="M7 8v8M10.5 8v8M14 8v8M17 8v8" strokeWidth="1.6" strokeLinecap="round" fill="none" stroke="currentColor" />
  </>,
  box: <>
    <path d="M21 8.5 12 3 3 8.5M21 8.5v7L12 21m9-12.5L12 13.5m0 0L3 8.5m9 5V21M3 8.5v7L12 21" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />
  </>,
  cart: <path d="M3 4h2l2.6 11.5a2 2 0 002 1.5h6.9a2 2 0 002-1.6L20 8H6m4 13a1 1 0 100-2 1 1 0 000 2zm7 0a1 1 0 100-2 1 1 0 000 2z" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />,
  chart: <path d="M4 20V10m6 10V4m6 16v-7m4 7H2" strokeWidth="2" strokeLinecap="round" fill="none" stroke="currentColor" />,
  cog: <>
    <circle cx="12" cy="12" r="3.2" strokeWidth="1.8" fill="none" stroke="currentColor" />
    <path d="M19.4 15a1.7 1.7 0 00.34 1.87l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.7 1.7 0 00-1.87-.34 1.7 1.7 0 00-1 1.55V21a2 2 0 11-4 0v-.09a1.7 1.7 0 00-1-1.55 1.7 1.7 0 00-1.87.34l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.7 1.7 0 00.34-1.87 1.7 1.7 0 00-1.55-1H3a2 2 0 110-4h.09a1.7 1.7 0 001.55-1 1.7 1.7 0 00-.34-1.87l-.06-.06a2 2 0 112.83-2.83l.06.06a1.7 1.7 0 001.87.34h.01a1.7 1.7 0 001-1.55V3a2 2 0 114 0v.09a1.7 1.7 0 001 1.55h.01a1.7 1.7 0 001.87-.34l.06-.06a2 2 0 112.83 2.83l-.06.06a1.7 1.7 0 00-.34 1.87v.01a1.7 1.7 0 001.55 1H21a2 2 0 110 4h-.09a1.7 1.7 0 00-1.55 1z" strokeWidth="1.6" fill="none" stroke="currentColor" />
  </>,
  upload: <path d="M12 16V4m0 0 4 4m-4-4L8 8M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />,
  download: <path d="M12 4v12m0 0 4-4m-4 4-4-4M4 18v1a2 2 0 002 2h12a2 2 0 002-2v-1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />,
  camera: <>
    <path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" strokeWidth="1.8" strokeLinejoin="round" fill="none" stroke="currentColor" />
    <circle cx="12" cy="13.5" r="3.2" strokeWidth="1.8" fill="none" stroke="currentColor" />
  </>,
  trash: <path d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m-9 0 1 13a1 1 0 001 1h8a1 1 0 001-1l1-13M10 11v6m4-6v6" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />,
  plus: <path d="M12 5v14M5 12h14" strokeWidth="2.2" strokeLinecap="round" fill="none" stroke="currentColor" />,
  minus: <path d="M5 12h14" strokeWidth="2.2" strokeLinecap="round" fill="none" stroke="currentColor" />,
  search: <><circle cx="11" cy="11" r="7" strokeWidth="2" fill="none" stroke="currentColor" /><path d="m20 20-3.5-3.5" strokeWidth="2" strokeLinecap="round" stroke="currentColor" /></>,
  check: <path d="m4.5 12.5 5 5L19.5 7" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />,
  x: <path d="M6 6l12 12M18 6 6 18" strokeWidth="2.2" strokeLinecap="round" fill="none" stroke="currentColor" />,
  expand: <><path d="M4 9V5a1 1 0 011-1h4M20 9V5a1 1 0 00-1-1h-4M4 15v4a1 1 0 001 1h4M20 15v4a1 1 0 01-1 1h-4" strokeWidth="1.8" strokeLinecap="round" fill="none" stroke="currentColor" /></>,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" strokeWidth="1.8" fill="none" stroke="currentColor" /><path d="M8 11V7a4 4 0 018 0v4" strokeWidth="1.8" strokeLinecap="round" fill="none" stroke="currentColor" /></>,
  warn: <path d="M12 9v4m0 3.5v.01M10.3 3.9 1.9 18a2 2 0 001.7 3h16.8a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />,
  refresh: <path d="M20 11A8 8 0 0 0 5.6 6.6L4 8m0-4v4h4m-4 5a8 8 0 0 0 14.4 4.4L20 16m0 4v-4h-4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />,
  out: <><path d="M21 9v9a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2h6" strokeWidth="1.8" strokeLinecap="round" fill="none" stroke="currentColor" /><path d="M14 3h7v7" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" /><path d="M21 3l-9 9" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" strokeWidth="1.8" fill="none" stroke="currentColor" /><circle cx="12" cy="12" r="3" strokeWidth="1.8" fill="none" stroke="currentColor" /></>,
  bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" /><path d="M13.7 21a2 2 0 0 1-3.4 0" strokeWidth="1.8" strokeLinecap="round" fill="none" stroke="currentColor" /></>,
  install: <><path d="M12 3v11m0 0 4-4m-4 4-4-4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" strokeWidth="1.8" strokeLinecap="round" fill="none" stroke="currentColor" /></>,
  target: <><circle cx="12" cy="12" r="9" strokeWidth="1.8" fill="none" stroke="currentColor" /><circle cx="12" cy="12" r="5" strokeWidth="1.8" fill="none" stroke="currentColor" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /></>,
  book: <><path d="M4 5a2 2 0 0 1 2-2h14v18H6a2 2 0 0 0-2 2z" strokeWidth="1.8" strokeLinejoin="round" fill="none" stroke="currentColor" /><path d="M8 7h8M8 11h8" strokeWidth="1.8" strokeLinecap="round" stroke="currentColor" /></>,
  clock: <><circle cx="12" cy="12" r="9" strokeWidth="1.8" fill="none" stroke="currentColor" /><path d="M12 7v5l3.5 2" strokeWidth="1.8" strokeLinecap="round" fill="none" stroke="currentColor" /></>,
  last: <><path d="M7 5l7 7-7 7" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" /><path d="M17 5v14" strokeWidth="2.2" strokeLinecap="round" stroke="currentColor" /></>,
  left: <path d="m15 5-7 7 7 7" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />,
  right: <path d="m9 5 7 7-7 7" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />,
  first: <><path d="M17 5l-7 7 7 7" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" /><path d="M7 5v14" strokeWidth="2.2" strokeLinecap="round" stroke="currentColor" /></>,
  down: <path d="m5 9 7 7 7-7" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />,
}

export function Icon({ name, className }: { name: keyof typeof PATHS | string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cx('w-5 h-5', className)} aria-hidden="true">
      {PATHS[name] ?? PATHS.box}
    </svg>
  )
}
