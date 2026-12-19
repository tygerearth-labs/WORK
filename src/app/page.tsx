'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, angka, jam, rupiah, tanggalID, cx, Badge, Button, Card, CardHeader, Icon, Input, useToast } from '@/components/ui'
import type { SummaryResponse } from '@/lib/types'

export default function DashboardPage() {
  const [data, setData] = useState<SummaryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const { toast } = useToast()

  // popover SKU Stock Menipis — posisi fixed mengikuti tile (clamp viewport),
  // pola sama dgn popover chip ukuran di halaman Stock Real: tutup via Esc / klik di luar / scroll / resize
  const [lowPop, setLowPop] = useState<{ x: number; y: number; place: 'down' | 'up' } | null>(null)
  const [lowQuery, setLowQuery] = useState('')
  const lowBtnRef = useRef<HTMLButtonElement>(null)
  const lowPopRef = useRef<HTMLDivElement>(null)

  const load = () => {
    setLoading(true)
    api<SummaryResponse>('/api/summary')
      .then(setData)
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setLoading(false))
  }

  useEffect(load, []) // eslint-disable-line react-hooks/exhaustive-deps

  // popover terbuka → Esc / klik di luar / SCROLL / resize menutup (posisi fixed)
  useEffect(() => {
    if (!lowPop) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setLowPop(null) }
    const onDown = (e: globalThis.MouseEvent | TouchEvent) => {
      const t = e.target as Node
      if (lowPopRef.current?.contains(t) || lowBtnRef.current?.contains(t)) return
      setLowPop(null)
    }
    const close = () => setLowPop(null)
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [lowPop])

  /** buka popover SKU menipis — hitung posisi dari tile, clamp supaya tidak keluar viewport */
  const openLowPop = () => {
    const el = lowBtnRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const W = Math.min(360, window.innerWidth - 16)
    const H = 400 // perkiraan tinggi popover utk menentukan arah buka (bawah/atas)
    const x = Math.min(Math.max(8, rect.left + rect.width / 2 - W / 2), Math.max(8, window.innerWidth - W - 8))
    const place: 'down' | 'up' = rect.bottom + H > window.innerHeight - 8 && rect.top - H - 8 > 8 ? 'up' : 'down'
    setLowPop({ x, y: place === 'down' ? rect.bottom + 8 : rect.top - 8, place })
  }

  const toggleLowPop = () => {
    if (lowPop) setLowPop(null)
    else {
      setLowQuery('')
      openLowPop()
    }
  }

  // daftar ARTIKEL menipis tampil di popover — bisa difilter artikel/ukuran
  const lowItems = data?.lowStock.items || []
  const lowFiltered = useMemo(() => {
    const q = lowQuery.trim().toLowerCase()
    if (!q) return lowItems
    return lowItems.filter((i) => i.artikel.toLowerCase().includes(q) || i.low.some((l) => l.sizeLabel.toLowerCase().includes(q)))
  }, [lowItems, lowQuery])

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg md:text-xl font-extrabold text-white">Dashboard</h1>
          <p className="text-xs text-zinc-400 mt-0.5">Ringkasan operasional pop up store</p>
        </div>
        <Button variant="secondary" size="sm" onClick={load}>
          <Icon name="refresh" className="w-4 h-4" /> Refresh
        </Button>
      </div>

      {/* Alert penjualan belum diterapkan */}
      {data && data.sales.pending > 0 && (
        <Card className="p-4 border-amber-400/40 bg-amber-500/10">
          <div className="flex items-start gap-3">
            <Icon name="warn" className="w-5 h-5 text-amber-300 mt-0.5 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="font-bold text-sm text-amber-200">
                {data.sales.pending} import penjualan belum diterapkan ke stock
              </div>
              {data.lastImport && data.lastImport.status === 'pending' && (
                <div className="text-xs text-amber-200 mt-1">
                  {data.lastImport.filename} ({tanggalID(data.lastImport.periodFrom)}
                  {data.lastImport.periodTo !== data.lastImport.periodFrom ? ` s/d ${tanggalID(data.lastImport.periodTo)}` : ''}) — omzet {rupiah(data.lastImport.omzet)}, {angka(data.lastImport.qty)} pcs.
                </div>
              )}
              <div className="mt-2">
                <Link href="/penjualan">
                  <Button size="sm" variant="primary">Buka halaman Penjualan</Button>
                </Link>
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* ===== MAIN PANEL — satu panel glassmorphism ringkasan operasional ===== */}
      <Card className="relative overflow-hidden">
        {/* glow dekoratif — di dalam panel (overflow hidden), tidak bikin halaman melebar */}
        <div aria-hidden className="pointer-events-none absolute -top-24 -right-16 w-72 h-72 rounded-full bg-rose-500/15 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-28 -left-20 w-80 h-80 rounded-full bg-sky-500/10 blur-3xl" />

        <div className="relative p-4 md:p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-white">Main Panel Operasional</div>
              <div className="text-[11px] text-zinc-400 mt-0.5">Stock &amp; penjualan pop up dalam satu panel</div>
            </div>
            <Badge tone="blue">{data ? `${angka(data.stock.rows)} baris artikel+size` : 'memuat…'}</Badge>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5">
            {/* TOTAL STOCK REAL — hero */}
            <div className="glass-tile rounded-2xl p-4 col-span-2 lg:col-span-2 relative overflow-hidden min-w-0">
              <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-sky-400/80 to-transparent" />
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-sky-200/80">
                <Icon name="box" className="w-4 h-4" /> Total Stock Real
              </div>
              <div className="mt-1.5 text-3xl md:text-4xl font-extrabold text-white tabular-nums leading-none" title="total qty stock real pop up sekarang">
                {data ? angka(data.stock.qty) : '-'}
              </div>
              <div className="text-[11px] text-zinc-400 mt-2">
                {data ? (
                  <>
                    pcs tersisa · adjust {data.stock.adjust > 0 ? '+' : ''}{angka(data.stock.adjust)}
                    {data.stock.negative > 0 && <span className="text-rose-300"> · {angka(data.stock.negative)} baris minus</span>}
                  </>
                ) : (
                  'pcs tersisa'
                )}
              </div>
            </div>

            {/* TOTAL STOCK MASUK + hari ini */}
            <div className="glass-tile rounded-2xl p-4 col-span-2 sm:col-span-1 lg:col-span-2 relative overflow-hidden min-w-0">
              <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-emerald-400/80 to-transparent" />
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-emerald-200/80">
                <Icon name="scan" className="w-4 h-4" /> Total Stock Masuk
              </div>
              <div className="mt-1.5 text-2xl md:text-3xl font-extrabold text-white tabular-nums leading-none" title="patokan total barang yang pernah masuk di Stock Real — tidak berubah walau catatan scan lama terpotong">
                {data ? angka(data.stock.masukTotal) : '-'}
              </div>
              <div className="text-[11px] text-zinc-400 mt-2">
                hari ini <b className="text-emerald-300">+{angka(data?.scan.todayQty || 0)} pcs</b> · {angka(data?.scan.todayCount || 0)} kali scan
              </div>
            </div>

            {/* TOTAL STOCK KELUAR + hari ini */}
            <div className="glass-tile rounded-2xl p-4 col-span-2 sm:col-span-1 lg:col-span-2 relative overflow-hidden min-w-0">
              <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-amber-400/80 to-transparent" />
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-amber-200/80">
                <Icon name="out" className="w-4 h-4" /> Total Stock Keluar
              </div>
              <div className="mt-1.5 text-2xl md:text-3xl font-extrabold text-white tabular-nums leading-none">
                {data ? angka(data.stockOut.qty) : '-'}
              </div>
              <div className="text-[11px] text-zinc-400 mt-2">
                hari ini <b className="text-amber-300">{angka(data?.stockOut.todayQty || 0)} pcs</b> · scan SJ/retur
              </div>
            </div>

            {/* NETTO PRODUK SETTLE & SPBOND — hero */}
            <div className="glass-tile rounded-2xl p-4 col-span-2 lg:col-span-4 relative overflow-hidden min-w-0">
              <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-rose-400/80 to-transparent" />
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-rose-200/80">
                <Icon name="cart" className="w-4 h-4" /> Netto Produk Settle &amp; Spbond
              </div>
              <div className="mt-1.5 text-2xl md:text-3xl font-extrabold text-white tabular-nums leading-none" title="total netto settle = produk (diluar SPBOND) + shopping bag SPBOND">
                {data ? rupiah(data.sales.omzetProduk + data.sales.omzetBag) : '-'}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold bg-rose-500/15 text-rose-200 border border-rose-400/30">
                  Produk {data ? rupiah(data.sales.omzetProduk) : '-'} · {angka(data?.sales.qtyProduk || 0)} pcs
                </span>
                <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold bg-amber-500/15 text-amber-200 border border-amber-400/30">
                  Spbond {data ? rupiah(data.sales.omzetBag) : '-'} · {angka(data?.sales.qtyBag || 0)} pcs
                </span>
                <span
                  className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold bg-white/10 text-zinc-300 border border-white/15"
                  title="pcs penjualan yang sudah diterapkan & mengurangi stock real"
                >
                  {angka(data?.sales.appliedQty || 0)} pcs mengurangi stock
                </span>
              </div>
            </div>

            {/* ARTIKEL STOCK MENIPIS — dihitung PER ARTIKEL (1 artikel = 1 hitungan, bukan per ukuran); klik tile → popover detail */}
            <button
              ref={lowBtnRef}
              type="button"
              onClick={toggleLowPop}
              aria-expanded={!!lowPop}
              className={cx(
                'glass-tile glass-hover rounded-2xl p-4 col-span-2 lg:col-span-2 relative overflow-hidden min-w-0 text-left cursor-pointer transition-colors',
                lowPop && 'border-amber-300/50 bg-amber-500/10',
              )}
            >
              <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-amber-400/80 to-transparent" />
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-amber-200/80">
                <Icon name="warn" className="w-4 h-4" /> Artikel Stock Menipis
                <Icon name={lowPop ? 'x' : 'expand'} className="w-3.5 h-3.5 ml-auto text-zinc-400" />
              </div>
              <div className="mt-1.5 text-2xl md:text-3xl font-extrabold text-white tabular-nums leading-none" title="dihitung per artikel — 1 artikel dihitung sekali walau banyak ukurannya menipis">
                {data ? angka(data.lowStock.artikels) : '-'} <span className="text-sm font-bold text-zinc-400">Artikel</span>
              </div>
              <div className="text-[11px] text-zinc-400 mt-2">
                ada ukuran sisa ≤ {data ? data.lowStock.threshold : 3} pcs · {angka(data?.lowStock.sizes || 0)} ukuran menipis
                {data && data.lowStock.habisArtikels > 0 && <span className="text-rose-300 font-semibold"> · {angka(data.lowStock.habisArtikels)} habis total</span>}
              </div>
            </button>
          </div>
        </div>
      </Card>

      {/* ===== POPOVER DETAIL ARTIKEL STOCK MENIPIS (per artikel + breakdown ukuran) ===== */}
      {lowPop && (
        <div
          ref={lowPopRef}
          role="dialog"
          aria-label="Detail artikel stock menipis"
          style={{ left: lowPop.x, top: lowPop.y, width: 'min(360px, calc(100vw - 16px))', transform: lowPop.place === 'up' ? 'translateY(-100%)' : undefined }}
          className="fixed z-[80] glass rounded-2xl shadow-2xl overflow-hidden"
        >
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b divider-glass">
            <div className="min-w-0">
              <div className="text-xs font-bold text-zinc-100">Artikel Stock Menipis{data ? ` · ${angka(data.lowStock.artikels)}` : ''}</div>
              <div className="text-[10px] text-zinc-400 mt-0.5">
                per artikel · ada ukuran sisa ≤ {data?.lowStock.threshold ?? 3} pcs (patokan Stock Real)
                {data && data.lowStock.truncated ? ` · tampil ${angka(data.lowStock.items.length)} teratas dari ${angka(data.lowStock.artikels)}` : ''}
              </div>
            </div>
            <button onClick={() => setLowPop(null)} className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 shrink-0" aria-label="Tutup">
              <Icon name="x" className="w-4 h-4" />
            </button>
          </div>
          {lowItems.length > 8 && (
            <div className="px-3 pt-2.5">
              <div className="relative">
                <Icon name="search" className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" />
                <Input value={lowQuery} onChange={(e) => setLowQuery(e.target.value)} placeholder="cari artikel / ukuran…" className="w-full pl-8 pr-2.5 py-1.5 text-xs" />
              </div>
            </div>
          )}
          <div className="max-h-[300px] overflow-y-auto scrollbar-thin py-1">
            {lowFiltered.length === 0 ? (
              <div className="px-3.5 py-4 text-center text-xs text-zinc-400">
                {lowItems.length === 0 ? 'Tidak ada artikel menipis — stock aman' : 'Tidak ada yang cocok dengan pencarian'}
              </div>
            ) : (
              lowFiltered.map((i) => (
                <div
                  key={i.artikel}
                  className="px-3.5 py-2 glass-row-hover"
                  title={`Total semua ukuran ${angka(i.totalQty)} pcs · ${i.low.length + i.lowMore} dari ${i.sizesTotal} ukuran menipis`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 truncate font-mono text-xs font-semibold text-zinc-100">{i.artikel}</div>
                    {i.totalQty <= 0 ? <Badge tone="red">HABIS</Badge> : <Badge tone="amber">{angka(i.totalQty)} pcs</Badge>}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {i.low.map((l) => (
                      <span
                        key={l.sizeLabel}
                        className={cx(
                          'inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold border',
                          l.qty <= 0 ? 'bg-rose-500/15 text-rose-200 border-rose-400/30' : 'bg-amber-500/15 text-amber-200 border-amber-400/30',
                        )}
                      >
                        {l.sizeLabel} · {l.qty <= 0 ? 'habis' : `${l.qty} pcs`}
                      </span>
                    ))}
                    {i.lowMore > 0 && <span className="text-[10px] text-zinc-400 self-center">+{i.lowMore} ukuran lagi</span>}
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="px-3.5 py-2 border-t divider-glass flex items-center justify-between gap-2">
            <span className="text-[10px] text-zinc-500">Badge = total sisa semua ukuran</span>
            <Link href="/stock"><Button size="sm" variant="secondary">Buka Stock Real</Button></Link>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Aksi cepat */}
        <Card>
          <CardHeader title="Aksi Cepat" desc="Alur harian pop up store" />
          <div className="p-4 grid grid-cols-2 gap-3">
            <Link href="/scan" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="scan" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Scan Stock Masuk</span>
              <span className="text-[11px] text-zinc-400">Barcode HP & scanner laptop</span>
            </Link>
            <Link href="/penjualan" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="cart" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Update Penjualan</span>
              <span className="text-[11px] text-zinc-400">Excel penjualan harian</span>
            </Link>
            <Link href="/stock" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="box" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Stock Real</span>
              <span className="text-[11px] text-zinc-400">Sisa per artikel & ukuran</span>
            </Link>
            <Link href="/report" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="chart" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Report</span>
              <span className="text-[11px] text-zinc-400">Penjualan & stock</span>
            </Link>
            <Link href="/panduan" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="book" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Panduan</span>
              <span className="text-[11px] text-zinc-400">Instruksi workflow WebApp</span>
            </Link>
            <Link href="/target" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="target" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Target Bulanan</span>
              <span className="text-[11px] text-zinc-400">Setting & achievement</span>
            </Link>
          </div>
        </Card>

        {/* Scan terakhir */}
        <Card>
          <CardHeader
            title="Scan Terakhir"
            desc={data?.scan.lastTs ? `terakhir ${jam(data.scan.lastTs)} WIB` : 'belum ada scan'}
            right={<Link href="/scan"><Button size="sm" variant="secondary">Buka Scan</Button></Link>}
          />
          {data && data.recentScans.length > 0 ? (
            <ul className="divide-y divide-white/8">
              {data.recentScans.map((s) => (
                <li key={s.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-zinc-100 truncate">
                      <span className="font-mono">{s.artikel}</span> <span className="text-zinc-400">·</span> <span className="text-rose-400">{s.sizeLabel}</span>
                      {s.kode && s.kode !== s.artikel && (
                        <>
                          <span className="text-zinc-500 font-normal mx-1.5">&rarr;</span>
                          <span className="font-mono text-emerald-300">{s.kode}</span> <span className="text-zinc-400">·</span> <span className="text-rose-400">{s.sizeLabel}</span>
                        </>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-400 truncate">{s.deptDetail || s.modul || '-'} · {jam(s.ts)} WIB</div>
                  </div>
                  <Badge tone="green">+{s.qty}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-4 py-6 text-center text-sm text-zinc-400">
              Belum ada aktivitas scan. Mulai dari <Link href="/scan" className="text-rose-400 font-semibold">halaman Scan</Link>.
            </div>
          )}
        </Card>
      </div>

      {/* Status file master */}
      <Card>
        <CardHeader title="Status File Master" desc="Sumber data aplikasi" />
        <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div className="rounded-xl bg-white/5 p-3">
            <div className="flex items-center gap-2">
              <Icon name="box" className="w-4 h-4 text-zinc-400" />
              <span className="font-semibold text-zinc-200">MASTER STOCK</span>
            </div>
            <div className="mt-2 text-xs text-zinc-400">
              {data?.master.importedAt ? (
                <>Tersimpan: {data.master.filename}<br />{angka(data.master.count)} baris · Q total {angka(data.master.qty)}</>
              ) : (
                <span className="text-rose-400 font-semibold">Belum diimport</span>
              )}
            </div>
          </div>
          <div className="rounded-xl bg-white/5 p-3">
            <div className="flex items-center gap-2">
              <Icon name="scan" className="w-4 h-4 text-zinc-400" />
              <span className="font-semibold text-zinc-200">MASTER SIZE</span>
            </div>
            <div className="mt-2 text-xs text-zinc-400">
              {data?.sizes.importedAt ? (
                <>Tersimpan: {data.sizes.filename}<br />{data.sizes.count} kode ukuran aktif</>
              ) : (
                <span className="text-rose-400 font-semibold">Belum diimport</span>
              )}
            </div>
          </div>
          <div className="rounded-xl bg-white/5 p-3">
            <div className="flex items-center gap-2">
              <Icon name="cart" className="w-4 h-4 text-zinc-400" />
              <span className="font-semibold text-zinc-200">Penjualan Harian</span>
            </div>
            <div className="mt-2 text-xs text-zinc-400">
              {data && data.sales.imports > 0 ? (
                <>{data.sales.imports} file diimport · {data.sales.pending} menunggu diterapkan</>
              ) : (
                <span className="text-zinc-400">Belum ada import</span>
              )}
            </div>
          </div>
        </div>
      </Card>

      {loading && <div className="text-center text-xs text-zinc-400 py-2">Memuat…</div>}
    </div>
  )
}
