'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { cx, Icon } from './ui'
import { NotifyBell } from './notify'
import { usePwa } from './pwa'
import VisitorFab from './visitor-fab'
import LookSizeFab from './look-size'

const NAV = [
  { href: '/', label: 'Home', icon: 'home' },
  { href: '/scan', label: 'Scan', icon: 'scan' },
  { href: '/stock', label: 'Stock Real', short: 'Stock', icon: 'box' },
  { href: '/stock-keluar', label: 'Stock Keluar', short: 'Keluar', icon: 'out' },
  { href: '/controlling', label: 'Controlling', short: 'Kontrol', icon: 'search' },
  { href: '/history', label: 'History Stock', short: 'History', icon: 'clock' },
  { href: '/master', label: 'Master', icon: 'upload' },
  { href: '/analisa', label: 'Analisa Stock', short: 'Analisa', icon: 'chart' },
  { href: '/penjualan', label: 'Penjualan', short: 'Jual', icon: 'cart' },
  { href: '/target', label: 'Target', icon: 'target' },
  { href: '/report', label: 'Report', icon: 'chart' },
  { href: '/panduan', label: 'Panduan', icon: 'book', hideBottom: true },
]

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const { canInstall, installed, promptInstall } = usePwa()
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/'))

  // Bottom nav mobile: 1 baris scroll horizontal (tidak menumpuk 2 baris)
  // (SEMUA hooks HARUS di atas early-return di bawah — aturan React hooks)
  const navRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<HTMLAnchorElement>(null)
  const [fadeR, setFadeR] = useState(false) // gradasi kanan = masih ada menu tersembunyi
  const syncNav = () => {
    const el = navRef.current
    if (!el) return
    setFadeR(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
    activeRef.current?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
  }
  useEffect(() => {
    syncNav()
    window.addEventListener('resize', syncNav)
    return () => window.removeEventListener('resize', syncNav)
  }, [pathname]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="min-h-screen md:flex">
      {/* Sidebar desktop — kaca */}
      <aside className="hidden md:flex md:flex-col w-60 shrink-0 sticky top-0 h-screen">
        <div className="flex flex-col h-full m-3 mr-0 rounded-2xl glass-strong border border-white/10 overflow-hidden">
          <div className="px-5 py-5 border-b divider-glass flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Logo Warga Ngawi" className="w-11 h-11 rounded-xl bg-white/8 border border-white/10 object-cover shrink-0" />
            <div className="min-w-0">
              <div className="text-lg font-extrabold text-white leading-tight">Warga Ngawi</div>
              <div className="text-[11px] text-zinc-400 mt-0.5">Stock, Penjualan &amp; Report</div>
            </div>
          </div>
          <nav className="flex-1 py-3 px-3 space-y-1 overflow-y-auto scrollbar-thin">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                className={cx(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                  isActive(n.href)
                    ? 'bg-gradient-to-r from-rose-500/90 to-red-600/80 text-white border border-rose-400/30 shadow-lg shadow-red-950/40'
                    : 'text-zinc-300 hover:bg-white/8 hover:text-white border border-transparent',
                )}
              >
                <Icon name={n.icon} className="w-5 h-5" />
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="p-3 space-y-2 border-t divider-glass">
            {canInstall && (
              <button
                type="button"
                onClick={promptInstall}
                className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-rose-200 bg-rose-500/15 border border-rose-400/30 hover:bg-rose-500/25 transition-colors"
                title="Install aplikasi di desktop (PWA)"
              >
                <Icon name="install" className="w-5 h-5" />
                Install App
              </button>
            )}
            <div className="flex items-center gap-2">
              <Link
                href="/settings"
                className={cx(
                  'flex-1 flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                  isActive('/settings') ? 'bg-gradient-to-r from-rose-500/90 to-red-600/80 text-white border border-rose-400/30' : 'text-zinc-300 hover:bg-white/8 hover:text-white border border-transparent',
                )}
              >
                <Icon name="cog" className="w-5 h-5" />
                Pengaturan
              </Link>
              <NotifyBell />
            </div>
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Header mobile — kaca */}
        <header className="md:hidden sticky top-0 z-40 glass-strong px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Logo Warga Ngawi" className="w-9 h-9 rounded-lg bg-white/8 border border-white/10 object-cover shrink-0" />
            <div className="min-w-0">
              <div className="font-extrabold leading-tight text-white">Warga Ngawi</div>
              <div className="text-[10px] text-zinc-400">Stock, Penjualan &amp; Report</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <NotifyBell />
            <Link
              href="/panduan"
              className={cx(
                'p-2 rounded-xl border transition-colors',
                isActive('/panduan') ? 'bg-rose-500/90 border-rose-400/40 text-white' : 'bg-white/5 border-white/10 text-zinc-200',
              )}
              aria-label="Panduan"
              title="Panduan & instruksi workflow"
            >
              <Icon name="book" className="w-5 h-5" />
            </Link>
            <Link
              href="/settings"
              className={cx(
                'p-2 rounded-xl border transition-colors',
                isActive('/settings') ? 'bg-rose-500/90 border-rose-400/40 text-white' : 'bg-white/5 border-white/10 text-zinc-200',
              )}
              aria-label="Pengaturan"
            >
              <Icon name="cog" className="w-5 h-5" />
            </Link>
          </div>
        </header>

        <main className="flex-1 px-3 md:px-6 py-4 md:py-6 max-w-6xl w-full mx-auto pb-24 md:pb-8">{children}</main>

        {/* Bottom nav mobile — kaca mengambang, 1 baris scroll horizontal biar tidak numpuk */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 glass-strong pb-[env(safe-area-inset-bottom)]">
          <div className="relative">
            <div ref={navRef} onScroll={syncNav} className="flex overflow-x-auto no-scrollbar snap-x">
              {NAV.filter((n) => !('hideBottom' in n && n.hideBottom)).map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  ref={isActive(n.href) ? activeRef : undefined}
                  className={cx(
                    'flex flex-col items-center justify-center gap-0.5 py-2.5 relative shrink-0 min-w-[66px] px-3 snap-start',
                    isActive(n.href) ? 'text-rose-300' : 'text-zinc-400',
                  )}
                >
                  {isActive(n.href) && <span className="absolute top-0 inset-x-3 h-[2px] rounded-full bg-rose-400/90" />}
                  <Icon name={n.icon} className="w-[22px] h-[22px] shrink-0" />
                  <span className="text-[9px] font-semibold leading-none whitespace-nowrap">{'short' in n && n.short ? n.short : n.label}</span>
                </Link>
              ))}
            </div>
            {/* gradasi kanan: penanda masih ada menu yang bisa digeser */}
            {fadeR && <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-black/35 to-transparent rounded-bl-xl" />}
          </div>
        </nav>
      </div>

      {/* FAB global — semua halaman */}
      <VisitorFab />
      <LookSizeFab />
    </div>
  )
}
