'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { api, angka, rupiah, sizeOrderFn, Badge, Button, Card, CardHeader, EmptyState, Icon, Input, Modal, Select, StatCard, cx, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import RequestBuilder, { type RequestItem } from '@/components/request-builder'
import type { StockListResponse, StockRowApi, StockBrandRow, StockOutBulkResponse } from '@/lib/types'

/**
 * STOCK REAL POP UP — tabel produk = ANALISA PENJUALAN 7 HARI:
 * - kolom "Terjual 7H" = penjualan artikel dalam 7 hari terakhir (Asia/Bangkok)
 * - kolom STATUS per artikel: LAKU (ada penjualan 7 hari) / TIDAK LAKU (ada stok, 0 terjual) / HABIS (sisa 0 semua ukuran)
 * - TABEL ANALISA PER BRAND di atas matriks: terjual 7 hari + jumlah artikel laku/tidak laku per brand (prinsipal)
 * - FILTER STOCK: Stock Real (default) / Stock Global — mengubah urutan tabel & kolom yang disorot:
 *   Stock Real → urut sisa stock real PALING RENDAH di atas; Stock Global → urut total Stok BMC
 *   per artikel dgn toggle TERBANYAK ↓ (default) / TERSEDITIK ↑
 * - TAB STOCK GLOBAL: hanya menampilkan stock KARTU STOCK BMC yang BELUM PERNAH MASUK ke pop up
 *   (pasangan artikel+ukuran tanpa riwayat scan masuk / input Excel masuk) — daftar kandidat
 *   barang yang masih bisa dikirim/request; kolom Stok BMC = stok akhir kartu per ukuran.
 *   FILTER: Departemen, Range Stok (1–5 / 6–10 / 11–20 / 21–50 / >50 per ukuran) & Diskon.
 * - RETUR / KELUARKAN SEMUA (tab Stock Real): tombol per baris artikel → modal atur qty per
 *   ukuran (default terisi penuh = keluarkan semua) → stock real langsung berkurang, tiap
 *   ukuran tercatat sbg Stock Keluar + History (ref RETUR-…). Artikel yang sudah dikeluarkan
 *   SEMUA (sisa 0 + riwayat keluar) TIDAK ditampilkan lagi di tabel — toggle "Retur/Keluar"
 *   di baris filter menampilkannya lagi bila perlu dicek.
 * - HIGHLIGHT ROW: kuning = Stock Real sisa ≤ 3 (MENIPIS — segera request), merah = stock real habis/minus
 * - PATOKAN STOCK: tabel menampilkan SEMUA baris stock real tanpa penyembunyian — total
 *   StatCards selalu cocok dgn kenyataan DB (Sisa = Masuk − Keluar − Terjual + Adjust).
 *   Barang terjual tanpa pernah discan masuk tampil sbg baris minus (auto) = selisih yg
 *   perlu di-adjust, bukan disembunyikan.
 * - CHIP UKURAN: hanya ukuran yang ADA di KARTU STOCK BMC (baris kartu negatif = noise → bukan
 *   ukuran; badge = stock real; stok BMC 0 = nonaktif). Klik chip = POP OVER ADJUST QTY REQUEST
 *   yang muncul LANGSUNG di chip (hero = PATOKAN REQUEST = Sisa Stock BMC − Stock Real: fisik di
 *   pop up mengurangi kebutuhan request) → Tambah/Simpan/Hapus.
 * - MODAL request MINIMAL: Adjustment Ukuran + Catatan + Report (tabel request dihilangkan).
 * - REQUEST FLOW TANPA BOLAK-BALIK SCROLL: tidak ada panel request di atas tabel — satu-satunya
 *   tempat review & kirim = tombol Request MELAYANG (fixed, selalu terlihat, badge jumlah item)
 *   yang buka MODAL form; kirim via WhatsApp.
 * - QUICK REQUEST BY SIZE: tombol +REQ memasukkan SEMUA ukuran BMC stok > 0 sekali klik.
 */

type StatusFilter = '' | 'laku' | 'tidak'
/** filter stock panel: Stock Real (fisik pop up, default) / Stock Global (total Q Master Stock) */
type StokMode = 'real' | 'global'

/** POP OVER ADJUST QTY REQUEST — muncul saat chip ukuran diklik (posisi fixed mengikuti chip) */
interface PopState {
  artikel: string
  cell: StockRowApi // data baris ukuran — bmc = sisa stock BMC, sisa = stock real fisik
  qty: number
  x: number
  y: number
  place: 'down' | 'up'
}

export default function StockPage() {
  const [data, setData] = useState<StockListResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [dept, setDept] = useState('')
  const [status, setStatus] = useState<StatusFilter>('')
  const [stokMode, setStokMode] = useState<StokMode>('real') // filter stock: Stock Real (default) / Stock Global
  const [gSort, setGSort] = useState<'desc' | 'asc'>('desc') // urut tab global: Terbanyak ↓ (default) / Tersedikit ↑ — total Stok BMC per artikel
  const [range, setRange] = useState('') // filter Range Stok BMC per ukuran (tab global): '' | '1-5' | '6-10' | '11-20' | '21-50' | '51+'
  const [disc, setDisc] = useState('') // filter Diskon (tab global) — nilai persis dari Master Stock
  const [showKeluar, setShowKeluar] = useState(false) // tab real: tampilkan juga artikel yang sudah diretur/dikeluarkan SEMUA
  const [issues, setIssues] = useState(false)
  const [page, setPage] = useState(1)
  const [lastSync, setLastSync] = useState<Date | null>(null)
  const [reqItems, setReqItems] = useState<RequestItem[]>([])
  const [reqOpen, setReqOpen] = useState(false) // MODAL form Buat Request Produk
  const [pop, setPop] = useState<PopState | null>(null) // popover Adjust QTY request (chip ukuran di tabel)
  const popRef = useRef<HTMLDivElement>(null)
  // MODAL RETUR / KELUARKAN SEMUA STOCK per artikel (tab Stock Real) — qty per ukuran diatur
  const [returArt, setReturArt] = useState<{ artikel: string; kode: string; sizes: { sizeCode: string; sizeLabel: string; sisa: number }[] } | null>(null)
  const [returQty, setReturQty] = useState<Record<string, number>>({})
  const [returSaving, setReturSaving] = useState(false)
  const { toast } = useToast()

  // modal terbuka → tombol Esc juga menutup (selain klik backdrop & tombol X)
  useEffect(() => {
    if (!reqOpen) return
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setReqOpen(false) }
    document.addEventListener('keydown', h)
    return () => document.removeEventListener('keydown', h)
  }, [reqOpen])

  // popover terbuka → Esc / klik di luar / SCROLL menutup (posisi fixed, jadi scroll tabel harus menutup)
  useEffect(() => {
    if (!pop) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPop(null) }
    const onDown = (e: globalThis.MouseEvent | TouchEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) setPop(null)
    }
    const close = () => setPop(null)
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    document.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
      document.removeEventListener('scroll', close, true)
    }
  }, [pop])

  const load = useCallback((silent = false) => {
    if (!silent) setLoading(true)
    const sp = new URLSearchParams({ q, dept, page: String(page), pageSize: '50' })
    // urut STOK server-side (total per artikel) — sesuai filter Stock Real/Global:
    // Stock Real → stock real terendah duluan; Stock Global → total Stok BMC per artikel
    // (Terbanyak ↓ default / Tersedikit ↑)
    sp.set('sort', stokMode === 'global' ? (gSort === 'desc' ? 'globalq-desc' : 'globalq-asc') : 'sisa-asc')
    // TAB STOCK GLOBAL → mode=global: hanya stock yang belum pernah masuk Pop Up (scan masuk)
    // + filter Range Stok & Diskon
    if (stokMode === 'global') {
      sp.set('mode', 'global')
      if (range) sp.set('range', range)
      if (disc) sp.set('disc', disc)
    } else if (showKeluar) {
      sp.set('showKeluar', '1') // tab real: tampilkan juga artikel yang sudah diretur/dikeluarkan SEMUA
    }
    if (issues) sp.set('issues', '1')
    if (status) sp.set('status', status)
    api<StockListResponse>(`/api/stock?${sp}`)
      .then((d) => {
        setData(d)
        setLastSync(new Date())
      })
      .catch((e) => { if (!silent) toast(e.message, 'err') })
      .finally(() => { if (!silent) setLoading(false) })
  }, [q, dept, status, stokMode, gSort, range, disc, showKeluar, issues, page, toast])

  useEffect(() => { load() }, [load]) // eslint-disable-line react-hooks/exhaustive-deps

  // Hemat compute Neon: TIDAK ada reload tiap fokus/alt-tab — tiap request API
  // membukakan compute & transfer Neon. Reload otomatis maksimal 1x per 60 detik
  // saat kembali aktif; refresh manual (tombol) tetap tersedia kapan saja.
  const lastAutoLoad = useRef(0)
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== 'visible') return
      const now = Date.now()
      if (now - lastAutoLoad.current < 60_000) return
      lastAutoLoad.current = now
      load(true)
    }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', onVis)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('focus', onVis)
    }
  }, [load])

  // kelompokkan baris per artikel -> matriks size
  const matrix = useMemo(() => {
    const rows = data?.rows || []
    const map = new Map<string, { info: StockRowApi; cells: Map<string, StockRowApi> }>()
    for (const r of rows) {
      let cur = map.get(r.artikel)
      if (!cur) {
        cur = { info: r, cells: new Map() }
        map.set(r.artikel, cur)
      }
      cur.cells.set(r.sizeLabel, r)
    }
    const sizes = [...new Set(rows.map((r) => r.sizeLabel))].sort(sizeOrderFn)
    return { groups: [...map.entries()], sizes }
  }, [data])

  /** status analisa 7 hari per ARTIKEL: LAKU / TIDAK LAKU / HABIS */
  const statusOf = (sold7: number, sisa: number): { label: string; cls: string } =>
    sold7 > 0
      ? { label: 'LAKU', cls: 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200' }
      : sisa > 0
        ? { label: 'TIDAK LAKU', cls: 'bg-amber-500/15 border-amber-400/40 text-amber-200' }
        : { label: 'HABIS', cls: 'bg-white/10 border-white/10 text-zinc-400' }

  /** TOMBOL CEPAT REQUEST (+REQ): SEMUA ukuran yang ada di KARTU STOCK BMC dengan stok BMC > 0
   *  langsung masuk daftar request (qty 1) — ukuran tanpa BMC / stok BMC 0 dilewati */
  const addReq = (artikel: string, g: { info: StockRowApi; cells: Map<string, StockRowApi> }) => {
    const sizes = [...g.cells.values()].filter((c) => c.bmcAda && c.bmc > 0)
    if (sizes.length === 0) {
      toast(`${g.info.kode}: tidak ada ukuran di KARTU STOCK BMC dengan stok > 0 — tidak bisa di-request`, 'err')
      return
    }
    const exist = new Set(reqItems.map((i) => i.id))
    const baru = sizes.filter((c) => !exist.has(`${artikel}|${c.sizeLabel}`))
    if (baru.length === 0) {
      toast(`${g.info.kode}: semua ukuran BMC-nya sudah ada di daftar request`, 'err')
      return
    }
    setReqItems((prev) => [
      ...prev,
      ...baru.map((c) => ({
        id: `${artikel}|${c.sizeLabel}`,
        artikel,
        kode: c.kode,
        ukuran: c.sizeLabel,
        qty: 1,
        brand: c.brand || undefined,
        dept: c.dept || c.deptDetail || undefined,
        disc: c.disc || undefined,
        hjp: c.hjp,
        stokBmc: c.bmc,
        stokReal: c.sisa,
        sisa: c.bmc - c.sisa, // sisa = BMC − Real
      })),
    ])
    toast(`${g.info.kode}: ${baru.length} ukuran masuk daftar request`, 'ok')
  }

  const reqIds = useMemo(() => new Set(reqItems.map((i) => i.id)), [reqItems])
  const reqQtyOf = (id: string) => reqItems.find((i) => i.id === id)?.qty || 0

  /** POP OVER ADJUST QTY REQUEST — chip ukuran diklik → popover menampilkan PATOKAN REQUEST =
   *  Sisa Stock BMC − Stock Real ukuran tsb, atur QTY, lalu Tambah / Simpan / Hapus di daftar */
  const openPop = (artikel: string, c: StockRowApi, e: ReactMouseEvent<HTMLButtonElement>) => {
    const id = `${artikel}|${c.sizeLabel}`
    const rect = e.currentTarget.getBoundingClientRect()
    const W = 264
    const H = 270 // perkiraan ukuran popover utk clamp viewport
    const x = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - W - 8))
    const place: 'down' | 'up' = rect.bottom + H > window.innerHeight - 8 && rect.top - H - 6 > 8 ? 'up' : 'down'
    const y = place === 'down' ? rect.bottom + 6 : rect.top - 6
    const ex = reqItems.find((i) => i.id === id)
    setPop({ artikel, cell: c, qty: ex?.qty || 1, x, y, place })
  }

  const setQtyReq = (id: string, qty: number) =>
    setReqItems((prev) => prev.map((i) => (i.id === id ? { ...i, qty: Math.max(1, Math.min(999, qty || 1)) } : i)))

  /** tambah 1 ukuran (dari popover Adjust QTY) ke daftar request dengan QTY pilihan user */
  const addOne = (p: PopState) => {
    const c = p.cell
    setReqItems((prev) => [
      ...prev,
      {
        id: `${p.artikel}|${c.sizeLabel}`,
        artikel: p.artikel,
        kode: c.kode,
        ukuran: c.sizeLabel,
        qty: p.qty,
        brand: c.brand || undefined,
        dept: c.dept || c.deptDetail || undefined,
        disc: c.disc || undefined,
        hjp: c.hjp,
        stokBmc: c.bmc,
        stokReal: c.sisa,
        sisa: c.bmc - c.sisa, // sisa = BMC − Real
      },
    ])
    toast(`${c.kode} size ${c.sizeLabel} masuk daftar request (${p.qty} pcs)`, 'ok')
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  /** MODAL RETUR / KELUARKAN SEMUA STOCK per artikel — default qty = sisa penuh tiap ukuran
   *  (keluarkan semua), user bisa adjust per ukuran (0 = tetap di pop up) sebelum submit */
  const openRetur = (artikel: string, g: { info: StockRowApi; cells: Map<string, StockRowApi> }) => {
    const sizes = [...g.cells.values()]
      .filter((c) => c.sisa > 0)
      .map((c) => ({ sizeCode: c.sizeCode, sizeLabel: c.sizeLabel, sisa: c.sisa }))
    if (sizes.length === 0) {
      toast(`${g.info.kode}: stock real 0 di semua ukuran — tidak ada yang bisa dikeluarkan`, 'err')
      return
    }
    setReturArt({ artikel, kode: g.info.kode, sizes })
    setReturQty(Object.fromEntries(sizes.map((s) => [s.sizeLabel, s.sisa])))
  }

  const submitRetur = async () => {
    if (!returArt) return
    const items = returArt.sizes
      .filter((s) => (returQty[s.sizeLabel] || 0) > 0)
      .map((s) => ({ sizeCode: s.sizeCode, qty: returQty[s.sizeLabel] || 0 }))
    if (items.length === 0) {
      toast('Isi qty minimal 1 pada salah satu ukuran', 'err')
      return
    }
    setReturSaving(true)
    try {
      const r = await api<StockOutBulkResponse>('/api/stock-out/bulk', {
        method: 'POST',
        body: JSON.stringify({ artikel: returArt.artikel, items }),
      })
      toast(`${returArt.kode}: ${r.totalQty} pcs (${r.items.length} ukuran) dikeluarkan dari stock real — ref ${r.ref}`, 'ok')
      setReturArt(null)
      load(true)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setReturSaving(false)
    }
  }

  // judul modal: jumlah artikel unik + total pcs daftar request
  const reqPcs = reqItems.reduce((s, i) => s + i.qty, 0)
  const reqArtikel = new Set(reqItems.map((i) => i.artikel)).size

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg md:text-xl font-extrabold text-white">Stock Real Pop Up</h1>
          <p className="text-xs text-zinc-400 mt-0.5">Tabel menampilkan <b>SEMUA stock real</b> — total StatCards selalu cocok dgn kenyataan (Sisa = Masuk − Keluar − Terjual + Adjust). Diurut <b>stock paling rendah duluan</b> (ikut filter Stock Real/Global) — baris kuning = Stock Real sisa ≤ 3 (MENIPIS), merah = habis/minus (selisih import — terjual tanpa pernah discan masuk; lakukan Adjust opname). <b>Artikel yang sudah diretur/dikeluarkan semua tidak ditampilkan</b> — tombol "Retur/Keluar" di baris filter menampilkannya lagi. Chip ukuran <b>hanya untuk size yang ada di KARTU STOCK BMC</b> (badge = stock real, stok BMC 0 = nonaktif) — <b>klik chip</b> → popover Adjust QTY muncul langsung di chip (hero = <b>patokan request = Sisa Stock BMC − Stock Real</b> — fisik di pop up mengurangi kebutuhan request). Kumpulkan barang lewat chip / <b>+REQ</b>, lalu buka <b>tombol Request di kiri bawah</b> (selalu terlihat) untuk atur &amp; kirim via WhatsApp — tanpa perlu scroll bolak-balik.{lastSync && <span className="ml-1">Diperbarui {lastSync.toLocaleTimeString('id-ID')}.</span>}</p>
          <p className="text-[11px] text-zinc-500 mt-1">Persamaan stock per artikel+ukuran: <b className="text-zinc-300">Sisa = Masuk (stock awal) − Keluar (SJ) − Terjual + Adjust</b>. Adjust opname/manual tercatat ber-keterangan — angka Masuk tetap acuan scan masuk, tidak ikut berubah.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => load(true)} title="Muat ulang sekarang">
            <Icon name="refresh" className="w-4 h-4" /> <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={() => window.open('/api/export?type=stock', '_blank')}>
            <Icon name="download" className="w-4 h-4" /> Excel
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <StatCard label="Masuk (Scan)" value={data ? angka(data.totals.masuk) : '-'} sub="STOCK AWAL — sisa + keluar + terjual − adjust" tone="blue" />
        <StatCard label="Keluar (SJ)" value={data ? angka(data.totals.keluar) : '-'} sub="pcs keluar / surat jalan" tone="amber" />
        <StatCard label="Terjual (total)" value={data ? angka(data.totals.sold) : '-'} sub="pcs dikurangi dari stock" tone="red" />
        <StatCard label="Adjust (Selisih)" value={data ? (data.totals.adj > 0 ? `+${angka(data.totals.adj)}` : angka(data.totals.adj)) : '-'} sub="opname / manual — selalu ber-keterangan" tone={data && data.totals.adj !== 0 ? 'amber' : undefined} />
        <StatCard label="Terjual 7 Hari" value={data ? angka(data.sold7Total) : '-'} sub={data ? `analisa ${tanggalWindow(data.window)}` : 'penjualan 7 hari terakhir'} tone="red" />
        <StatCard label="Sisa Stock Real" value={data ? angka(data.totals.sisa) : '-'} sub="masuk − keluar − terjual + adjust" tone="green" />
        <StatCard label="Perlu Perhatian" value={data ? angka(data.totals.issues) : '-'} sub="sisa minus / real > global" />
      </div>

      {/* ---------- TABEL ANALISA PER BRAND (7 hari) ---------- */}
      <Card className="border-sky-400/20 bg-sky-500/[0.03]">
        <CardHeader
          title={`Analisa per Brand (7 Hari)${data ? ` — ${data.brands.length} brand` : ''}`}
          desc="Terjual 7 hari terakhir + jumlah artikel LAKU (ada penjualan 7 hari) dan TIDAK LAKU (ada stok tapi 0 terjual) per brand prinsipal. Mengikuti filter pencarian & departemen di tabel bawah."
        />
        {loading ? (
          <LogoLoader label="Menghitung analisa brand…" />
        ) : data && data.brands.length > 0 ? (
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full text-sm min-w-[640px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                  <th className="px-4 py-2 font-semibold">Brand</th>
                  <th className="px-2 py-2 font-semibold text-right">Produk</th>
                  <th className="px-2 py-2 font-semibold text-right">Sisa</th>
                  <th className="px-2 py-2 font-semibold text-right">Terjual 7H</th>
                  <th className="px-2 py-2 font-semibold text-right">Laku</th>
                  <th className="px-2 py-2 font-semibold text-right">Tidak Laku</th>
                  <th className="px-2 py-2 font-semibold">Proporsi Penjualan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {data.brands.map((b) => {
                  const max = data.brands[0]?.sold7 || 0
                  return (
                    <tr key={b.brand} className="hover:bg-white/5">
                      <td className="px-4 py-2 font-bold text-zinc-100 whitespace-nowrap">{b.brand}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{angka(b.produk)}</td>
                      <td className="px-2 py-2 text-right tabular-nums text-emerald-200 font-semibold">{angka(b.sisa)}</td>
                      <td className="px-2 py-2 text-right tabular-nums text-rose-300 font-bold">{angka(b.sold7)}</td>
                      <td className="px-2 py-2 text-right tabular-nums"><Badge tone="green">{angka(b.laku)}</Badge></td>
                      <td className="px-2 py-2 text-right tabular-nums">{b.tidakLaku > 0 ? <Badge tone="amber">{angka(b.tidakLaku)}</Badge> : <span className="text-zinc-500">0</span>}</td>
                      <td className="px-2 py-2 min-w-[140px]">
                        <div className="h-2.5 rounded-full bg-white/8 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-rose-500 to-rose-400"
                            style={{ width: `${max > 0 ? Math.max(2, Math.round((b.sold7 / max) * 100)) : 0}%` }}
                            title={`${b.brand}: ${angka(b.sold7)} pcs terjual 7 hari`}
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="Belum ada data brand" desc="Brand muncul otomatis begitu ada stock yang pernah masuk (scan masuk / input stock masuk) dan artikel ditemukan di Master Stock." />
        )}
      </Card>

      <Card>
        <CardHeader
          title={
            stokMode === 'global'
              ? `Stock Global — Belum Pernah Masuk Pop Up (${data ? data.total : 0} baris)`
              : `Analisa Penjualan 7 Hari (${data ? data.total : 0} baris)`
          }
          desc={
            stokMode === 'global'
              ? 'Hanya stock KARTU STOCK BMC yang BELUM PERNAH masuk ke pop up (tanpa riwayat scan masuk / input Excel masuk untuk pasangan artikel+ukuran). Kolom Stok BMC = stok akhir kartu per ukuran — kandidat barang yang masih bisa dikirim/request. Urutan & filter: Terbanyak/Tersedikit (total Stok BMC per artikel), Departemen, Range Stok & Diskon. StatCards & analisa brand di atas tetap menggambarkan fisik pop up.'
              : 'Terjual 7 hari terakhir (Asia/Bangkok) + status LAKU / TIDAK LAKU / HABIS per artikel, diurut stock paling rendah duluan. Artikel yang sudah DIRETUR / DIKELUARKAN SEMUA disembunyikan — toggle "Retur/Keluar" menampilkannya lagi.'
          }
        />
        {/* ---------- BARIS FILTER — semua kontrol dalam satu baris rapi ---------- */}
        <div className="flex flex-wrap items-center gap-2 px-4 pt-1 pb-3 border-b border-white/8">
          <div className="inline-flex rounded-xl overflow-hidden border border-white/12" role="group" aria-label="Filter stock">
            {([
              ['real', 'Stock Real'],
              ['global', 'Stock Global'],
            ] as const).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => { setStokMode(m); setPage(1) }}
                title={m === 'real' ? 'Tampilkan & urut berdasarkan Stock Real (fisik pop up) — default' : 'Tampilkan & urut berdasarkan total Stok BMC per artikel'}
                className={cx('px-3 py-2 text-xs font-bold transition-colors', stokMode === m ? 'bg-emerald-600 text-white' : 'bg-white/5 text-zinc-300 hover:bg-white/10')}
              >
                {label}
              </button>
            ))}
          </div>
          <Input
            placeholder="Cari artikel / brand…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setPage(1)
            }}
            className="w-44 md:w-56"
          />
          <Select value={dept} onChange={(e) => { setDept(e.target.value); setPage(1) }} className="w-36">
            <option value="">Semua Dept</option>
            {data?.depts.map((d) => <option key={d} value={d}>{d}</option>)}
          </Select>
          {stokMode === 'real' ? (
            <>
              <Select value={status} onChange={(e) => { setStatus(e.target.value as StatusFilter); setPage(1) }} className="w-36" aria-label="Filter status analisa">
                <option value="">Semua Status</option>
                <option value="laku">Laku (7 Hari)</option>
                <option value="tidak">Tidak Laku</option>
              </Select>
              <Button variant={issues ? 'primary' : 'secondary'} size="sm" onClick={() => { setIssues(!issues); setPage(1) }}>
                <Icon name="warn" className="w-4 h-4" /> Masalah
              </Button>
              <Button
                variant={showKeluar ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => { setShowKeluar(!showKeluar); setPage(1) }}
                title="Tampilkan juga artikel yang sudah DIRETUR / DIKELUARKAN SEMUA (stock real 0 dengan riwayat keluar) — sembunyi default biar tabel rapi"
              >
                <Icon name="out" className="w-4 h-4" /> Retur/Keluar
              </Button>
            </>
          ) : (
            <>
              <div className="inline-flex rounded-xl overflow-hidden border border-white/12" role="group" aria-label="Urutkan stock">
                {([
                  ['desc', 'Terbanyak ↓'],
                  ['asc', 'Tersedikit ↑'],
                ] as const).map(([d, label]) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => { setGSort(d); setPage(1) }}
                    title={d === 'desc' ? 'Stock terbanyak di atas — urut total Stok BMC per artikel (descending)' : 'Stock tersedikit di atas — urut total Stok BMC per artikel (ascending)'}
                    className={cx('px-3 py-2 text-xs font-bold transition-colors', gSort === d ? 'bg-emerald-600 text-white' : 'bg-white/5 text-zinc-300 hover:bg-white/10')}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <Select value={range} onChange={(e) => { setRange(e.target.value); setPage(1) }} className="w-40" aria-label="Filter range stok">
                <option value="">Semua Range Stok</option>
                <option value="1-5">Stok 1–5 pcs</option>
                <option value="6-10">Stok 6–10 pcs</option>
                <option value="11-20">Stok 11–20 pcs</option>
                <option value="21-50">Stok 21–50 pcs</option>
                <option value="51+">Stok &gt; 50 pcs</option>
              </Select>
              <Select value={disc} onChange={(e) => { setDisc(e.target.value); setPage(1) }} className="w-40" aria-label="Filter diskon">
                <option value="">Semua Diskon</option>
                {data?.discs.map((d) => <option key={d} value={d}>{d}</option>)}
              </Select>
            </>
          )}
        </div>
        {loading ? (
          <LogoLoader label="Memuat analisa stock real…" />
        ) : data && data.rows.length > 0 ? (
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full text-sm min-w-[1040px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                  <th className="px-4 py-2 font-semibold sticky left-0 bg-white/8">Artikel</th>
                  <th className="px-2 py-2 font-semibold">Produk</th>
                  {stokMode !== 'global' && (
                    <>
                      <th className="px-2 py-2 font-semibold text-right">Terjual 7H</th>
                      <th className="px-2 py-2 font-semibold text-center">Status</th>
                      <th className="px-2 py-2 font-semibold text-right">Masuk</th>
                      <th className="px-2 py-2 font-semibold text-right">Keluar</th>
                      <th className="px-2 py-2 font-semibold text-right">Jual</th>
                    </>
                  )}
                  {stokMode === 'global' ? (
                    <th className="px-2 py-2 font-semibold text-right text-emerald-300" title="Stok Akhir KARTU STOCK BMC (semua ukuran artikel) — stock yang belum pernah masuk ke pop up. Diurut Terbanyak ↓ / Tersedikit ↑ berdasarkan total per artikel">Stok BMC{gSort === 'desc' ? ' ↓' : ' ↑'}</th>
                  ) : (
                    <th className="px-2 py-2 font-semibold text-right text-sky-300" title="Sisa Stock Real (fisik pop up) — filter aktif">Sisa</th>
                  )}
                  <th className={cx('px-2 py-2 font-semibold text-right', stokMode === 'global' ? 'text-emerald-300' : 'text-zinc-400')} title="Stock Global = total Q Master Stock artikel (semua warna & size)">Global Q</th>
                  <th className="px-2 py-2 font-semibold text-center" title={stokMode === 'global' ? 'Quick Request — masukkan semua ukuran BMC stok > 0' : 'Quick Request + tombol Retur / Keluarkan Semua stock artikel'}>+REQ</th>
                  <th className="px-2 py-2 font-semibold text-center" title="Quick Request — klik ukuran untuk Adjust QTY">Quick Request (klik ukuran)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {matrix.groups.map(([artikel, g]) => {
                  const i = g.info
                  const cells = [...g.cells.values()]
                  const masuk = cells.reduce((s, c) => s + c.masuk, 0)
                  const keluar = cells.reduce((s, c) => s + c.keluar, 0)
                  const sold = cells.reduce((s, c) => s + c.sold, 0)
                  const adj = cells.reduce((s, c) => s + c.adj, 0)
                  const adjNotes = cells
                    .filter((c) => c.adj !== 0)
                    .map((c) => `${c.sizeLabel}: ${c.adj > 0 ? '+' : ''}${c.adj}${c.lastAdjNote ? ` — ${c.lastAdjNote}` : ''}`)
                    .join('\n')
                  const sisa = cells.reduce((s, c) => s + c.sisa, 0)
                  const sold7 = cells.reduce((s, c) => s + c.sold7, 0)
                  const st = statusOf(sold7, sisa)
                  const issue = sisa < 0 || (i.globalQ > 0 && masuk > i.globalQ)
                  // Σ Stok Akhir KARTU STOCK BMC artikel (kolom Stok BMC di tab Stock Global)
                  const bmcTotal = cells.reduce((s, c) => s + c.bmc, 0)
                  // HIGHLIGHT ROW: merah = stock real habis/minus · kuning = sisa ≤ 3 (MENIPIS — segera request)
                  // tab global: baris netral — angka di tabel bukan fisik pop up
                  const rowCls = stokMode === 'global'
                    ? 'hover:bg-white/5'
                    : sisa <= 0 ? 'bg-rose-500/10 hover:bg-rose-500/20' : sisa <= 3 ? 'bg-amber-500/10 hover:bg-amber-500/20' : 'hover:bg-white/5'
                  return (
                    <tr key={artikel} className={cx('transition-colors', rowCls)}>
                      <td className="px-4 py-2 sticky left-0 bg-inherit">
                        <div className="font-mono font-semibold text-zinc-100 whitespace-nowrap">{i.kode}</div>
                        <div className="text-[10px] text-zinc-400 whitespace-nowrap">{i.dept} · {rupiah(i.hjp)}</div>
                      </td>
                      <td className="px-2 py-2 text-xs text-zinc-300 max-w-[200px] truncate" title={[i.deptDetail, i.brand].filter(Boolean).join(' · ')}>{i.deptDetail || i.brand || '-'}</td>
                      {stokMode !== 'global' && (
                        <>
                          <td className={cx('px-2 py-2 text-right font-bold tabular-nums', sold7 > 0 ? 'text-rose-300' : 'text-zinc-500')} title={`Penjualan ${angka(sold7)} pcs dalam 7 hari terakhir`}>
                            {angka(sold7)}
                          </td>
                          <td className="px-2 py-2 text-center">
                            <span title={st.label === 'LAKU' ? 'Ada penjualan dalam 7 hari terakhir' : st.label === 'TIDAK LAKU' ? 'Stock real masih ada tapi TIDAK terjual dalam 7 hari terakhir' : 'Sisa stock real 0 di semua ukuran'} className={cx('inline-block text-[10px] font-bold px-2 py-1 rounded-lg border whitespace-nowrap', st.cls)}>
                              {st.label}
                            </span>
                          </td>
                          <td className="px-2 py-2 text-right font-semibold">
                            {angka(masuk)}
                            {adj !== 0 && (
                              <span
                                className="ml-1.5 inline-block align-middle text-[9px] font-extrabold px-1.5 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/40 text-sky-200"
                                title={`Adjust (selisih) ${adj > 0 ? '+' : ''}${adj} pcs${adjNotes ? '\n' + adjNotes : ''}`}
                              >
                                adj {adj > 0 ? '+' : ''}{adj}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-right font-semibold text-amber-300">{keluar > 0 ? angka(keluar) : <span className="text-zinc-300">0</span>}</td>
                          <td className="px-2 py-2 text-right text-zinc-400" title="Total terjual sejak awal (semua waktu)">{angka(sold)}</td>
                        </>
                      )}
                      <td
                        title={stokMode === 'global' ? 'Stok Akhir KARTU STOCK BMC artikel ini (semua ukuran) — belum pernah masuk ke pop up' : sisa <= 3 ? `Stock real artikel ini tinggal ${angka(sisa)} pcs — segera request` : 'Sisa stock real artikel ini (semua ukuran)'}
                        className={cx(
                          'px-2 py-2 text-right font-bold',
                          stokMode === 'global'
                            ? 'text-emerald-200'
                            : sisa < 0 ? 'text-rose-400' : sisa === 0 ? 'text-zinc-400' : sisa <= 3 ? 'text-amber-300' : stokMode === 'real' ? 'text-sky-200' : 'text-emerald-200',
                        )}
                      >
                        {stokMode === 'global' ? angka(bmcTotal) : angka(sisa)}
                        {stokMode !== 'global' && sisa > 0 && sisa <= 3 && (
                          <span className="ml-1.5 inline-block align-middle text-[9px] font-extrabold px-1.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-200" title="MENIPIS — segera request">
                            MENIPIS
                          </span>
                        )}
                      </td>
                      <td
                        title={`Stock Global = total Q Master Stock artikel ${artikel} (semua warna & size)`}
                        className={cx('px-2 py-2 text-right', stokMode === 'global' ? 'text-emerald-300 font-bold' : 'text-zinc-400')}
                      >
                        {angka(i.globalQ)}
                        {issue && <Icon name="warn" className="w-3.5 h-3.5 inline text-amber-500 ml-1 -mt-0.5" />}
                      </td>
                      <td className="px-2 py-2 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {stokMode !== 'global' && (
                            <button
                              type="button"
                              onClick={() => openRetur(artikel, g)}
                              disabled={sisa <= 0}
                              title={sisa <= 0 ? 'Stock real 0 — tidak ada yang bisa dikeluarkan' : 'RETUR / KELUARKAN SEMUA stock real artikel ini — atur qty per ukuran di modal (tercatat sbg Stock Keluar + History, ref RETUR-…)'}
                              aria-label={`Retur ${i.kode}`}
                              className="w-8 h-8 rounded-lg bg-amber-500/10 border border-amber-400/30 text-amber-300 hover:bg-amber-500/20 hover:text-amber-200 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center transition-colors"
                            >
                              <Icon name="out" className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => addReq(artikel, g)}
                            title="TOMBOL CEPAT REQUEST — masukkan SEMUA ukuran KARTU STOCK BMC stok > 0 artikel ini ke daftar request; QTY diatur lewat chip ukuran (popover Adjust QTY) atau di modal Request (tombol Request di kiri bawah)"
                            aria-label={`Request ${i.kode} semua ukuran`}
                            className="w-8 h-8 rounded-lg bg-rose-500/10 border border-rose-400/30 text-rose-300 hover:bg-rose-500/20 hover:text-rose-200 flex items-center justify-center transition-colors"
                          >
                            <Icon name="plus" className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex flex-wrap gap-1.5">
                          {matrix.sizes.map((s) => {
                            const c = g.cells.get(s)
                            // ukuran tidak ada di KARTU STOCK BMC → tidak ditampilkan sama sekali
                            if (!c || !c.bmcAda) return null
                            const chipId = `${artikel}|${s}`
                            const picked = reqIds.has(chipId)
                            const qty = picked ? reqQtyOf(chipId) : 0
                            const off = c.bmc === 0 // ada di BMC tapi stok BMC 0 → tombol nonaktif
                            return (
                              <button
                                key={s}
                                type="button"
                                disabled={off}
                                onClick={(e) => openPop(artikel, c, e)}
                                title={off ? `${s}: stock BMC 0 — tombol request nonaktif` : stokMode === 'global' ? `${s}: klik untuk Adjust QTY request (Stok BMC ${c.bmc} — belum pernah masuk pop up)` : `${s}: klik untuk Adjust QTY request (BMC ${c.bmc} · real ${c.sisa})`}
                                aria-label={`Request ${i.kode} ukuran ${s} — BMC ${c.bmc}, real ${c.sisa}`}
                                className={cx(
                                  'w-12 rounded-lg font-bold flex flex-col items-center justify-center gap-0.5 py-1 transition-colors',
                                  off
                                    ? 'bg-white/5 border border-white/10 text-zinc-600 cursor-not-allowed'
                                    : picked
                                      ? 'bg-rose-600 border border-rose-400 text-white cursor-pointer hover:bg-rose-500'
                                      : 'bg-white/5 border border-white/12 text-zinc-200 cursor-pointer hover:bg-white/15',
                                )}
                              >
                                <span className="text-[10px] leading-none flex items-center gap-0.5">
                                  {picked && <Icon name="check" className="w-2.5 h-2.5" />}
                                  {s.slice(0, 3)}
                                </span>
                                {/* BADGE STOCK — tab real: stock real fisik (warna ikut tingkat ketersediaan);
                                    tab global: Stok Akhir BMC (emerald — belum pernah masuk pop up) */}
                                <span
                                  className={cx(
                                    'min-w-[26px] px-1 rounded-md text-[10px] leading-4 tabular-nums border',
                                    picked
                                      ? 'bg-white/20 border-white/30 text-white'
                                      : stokMode === 'global'
                                        ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-200'
                                        : c.sisa < 0
                                          ? 'bg-rose-500/15 border-rose-400/40 text-rose-300'
                                          : c.sisa === 0
                                            ? 'bg-white/10 border-white/15 text-zinc-400'
                                            : c.sisa <= 3
                                              ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                                              : 'bg-emerald-500/10 border-emerald-400/30 text-emerald-200',
                                  )}
                                >
                                  {stokMode === 'global' ? c.bmc : c.sisa}
                                </span>
                                {qty > 1 && <span className="text-[8px] leading-none font-extrabold text-white/90">req ×{qty}</span>}
                              </button>
                            )
                          })}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : stokMode === 'global' ? (
          <EmptyState
            title={range || disc || q || dept ? 'Tidak ada yang cocok dengan filter' : 'Tidak ada stock global yang belum masuk'}
            desc={range || disc || q || dept
              ? 'Coba longgarkan filter Range Stok / Diskon / Departemen atau hapus kata kunci pencarian.'
              : 'Semua pasangan artikel+ukuran di KARTU STOCK BMC sudah pernah discan masuk ke pop up (atau kartu BMC belum diupload / stok akhirnya 0).'}
          />
        ) : (
          <EmptyState
            title="Belum ada stock real"
            desc="Belum ada baris stock real — scan barcode barang masuk di halaman Scan atau input stock masuk terlebih dulu."
          />
        )}
        {data && data.total > data.pageSize && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-white/8 text-sm">
            <span className="text-xs text-zinc-400">Halaman {data.page} dari {totalPages} · {angka(data.total)} baris</span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Sebelumnya</Button>
              <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Berikutnya</Button>
            </div>
          </div>
        )}
        {data && data.rows.length > 0 && stokMode === 'global' && (
          <div className="px-4 py-3 border-t border-white/8 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-zinc-400">
            <span><b className="text-emerald-300">Stok BMC</b> = Stok Akhir KARTU STOCK BMC (yang belum pernah masuk pop up) · <b className="text-zinc-200">klik ukuran</b> = popover Adjust QTY request (patokan = Stok BMC − Stock Real)</span>
            <span><b className="text-emerald-300">Terbanyak ↓ / Tersedikit ↑</b> = urutan berdasarkan total Stok BMC per artikel · <b className="text-zinc-200">Range Stok</b> menyaring per ukuran (1–5 / 6–10 / 11–20 / 21–50 / &gt;50) · <b className="text-zinc-200">Diskon &amp; Departemen</b> sesuai Master Stock</span>
            <span>Baris hilang dari daftar ini begitu barangnya discan masuk (scan / input Excel masuk / shipment diterima) — cek fisik pop up di tab <b className="text-sky-300">Stock Real</b>.</span>
          </div>
        )}
        {data && data.rows.length > 0 && stokMode !== 'global' && (
          <div className="px-4 py-3 border-t border-white/8 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-zinc-400">
            <span className="flex items-center gap-1.5"><span className="w-3.5 h-3.5 rounded bg-emerald-500/10 border border-emerald-400/30 inline-block" /> sisa &gt; 3</span>
            <span className="flex items-center gap-1.5"><span className="w-3.5 h-3.5 rounded bg-amber-500/15 border border-amber-400/40 inline-block" /> sisa 1–3 (menipis)</span>
            <span className="flex items-center gap-1.5"><span className="w-3.5 h-3.5 rounded bg-white/10 inline-block" /> sisa 0</span>
            <span className="flex items-center gap-1.5"><span className="w-3.5 h-3.5 rounded bg-rose-500/15 border border-rose-400/40 inline-block" /> sisa minus (kurang)</span>
            <span><b className="text-amber-300">baris kuning</b> = Stock Real sisa ≤ 3 (segera request) · <b className="text-rose-400">baris merah</b> = habis/minus · <b className="text-emerald-200">LAKU</b> = ada penjualan 7 hari · <b className="text-amber-200">TIDAK LAKU</b> = ada stok, 0 terjual · <b className="text-zinc-300">HABIS</b> = sisa 0 semua ukuran</span>
            <span><b className="text-rose-300">chip merah</b> = sudah di daftar request · <b className="text-zinc-200">klik ukuran</b> = popover Adjust QTY langsung di chip (hero = patokan request = Sisa Stock BMC − Stock Real) · chip abu-abu nonaktif = stok BMC 0 · ukuran tidak ada di KARTU STOCK BMC tidak ditampilkan</span>
            <span><b className="text-amber-300">tombol Retur</b> (ikon keluar di kolom +REQ) = keluarkan SEMUA stock real artikel — qty per ukuran bisa diatur di modal; tercatat sbg Stock Keluar + History (ref RETUR-…)</span>
            <span><b className="text-zinc-200">artikel yang sudah diretur/dikeluarkan semua</b> (sisa 0 + riwayat keluar) tidak ditampilkan di tabel — toggle <b className="text-amber-300">Retur/Keluar</b> di baris filter menampilkannya lagi</span>
          </div>
        )}
      </Card>

      {/* ---------- MODAL FORM REQUEST PRODUK — tombol +REQ di tabel memasukkan barang ke sini ---------- */}
      {/* tombol melayang: MOBILE kiri bawah (kanan bawah dipakai Look Size & Visitor) · DESKTOP menggantung di atas tombol Look Size kanan */}
      <button
        type="button"
        onClick={() => setReqOpen(true)}
        className={cx(
          'fixed bottom-20 left-4 md:bottom-[10rem] md:left-auto md:right-6 z-[60] flex items-center gap-2 h-12 px-4 rounded-full text-sm font-bold shadow-lg border transition active:scale-95',
          reqItems.length > 0 ? 'bg-rose-600 border-rose-400/50 text-white hover:bg-rose-500' : 'bg-zinc-900/90 border-white/15 text-zinc-200 hover:bg-zinc-800',
        )}
        title="Buka ringkasan Request (Adjustment Ukuran + Catatan + Report) — kirim via WhatsApp. Barang masuk daftar lewat chip ukuran di tabel / tombol +REQ"
        aria-label="Buat Request Produk"
      >
        <Icon name="cart" className="w-5 h-5" />
        <span>Request</span>
        {reqItems.length > 0 && (
          <span className="min-w-[22px] h-[22px] px-1 rounded-full bg-white text-rose-600 text-[11px] font-extrabold flex items-center justify-center tabular-nums" title={`${reqArtikel} artikel · ${angka(reqPcs)} pcs`}>
            {reqItems.length}
          </span>
        )}
      </button>
      <Modal
        open={reqOpen}
        onClose={() => setReqOpen(false)}
        wide
        title={`Buat Request Produk${reqItems.length > 0 ? ` — ${reqArtikel} artikel · ${angka(reqPcs)} pcs` : ''}`}
      >
        <RequestBuilder items={reqItems} onChange={setReqItems} variant="bare" />
      </Modal>

      {/* ---------- MODAL RETUR / KELUARKAN SEMUA STOCK per artikel (tab Stock Real) ----------
          Default qty = sisa penuh tiap ukuran (keluarkan SEMUA); adjust per ukuran (0 = tetap
          di pop up). Submit → POST /api/stock-out/bulk: stock real langsung berkurang, tiap
          ukuran tercatat sbg entri Stock Keluar + History KELUAR ref RETUR-YYYYMMDD. */}
      <Modal
        open={!!returArt}
        onClose={() => { if (!returSaving) setReturArt(null) }}
        title="Retur / Keluarkan Stock"
      >
        {returArt && (() => {
          const total = returArt.sizes.reduce((s, x) => s + (returQty[x.sizeLabel] || 0), 0)
          const nSize = returArt.sizes.filter((x) => (returQty[x.sizeLabel] || 0) > 0).length
          const sisaTotal = returArt.sizes.reduce((s, x) => s + x.sisa, 0)
          return (
            <div className="p-4 space-y-3">
              {/* HEADER RINGKAS — kode artikel + total pcs keluar saat ini */}
              <div className="rounded-xl border border-amber-400/30 bg-amber-500/[0.07] px-3 py-3 flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-mono font-bold text-zinc-100 text-sm truncate">{returArt.kode}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">Stock real artikel ini dikeluarkan dari Pop Up (retur ke gudang)</div>
                </div>
                <div className="text-right shrink-0">
                  <div className={cx('text-xl font-extrabold tabular-nums leading-6', total > 0 ? 'text-amber-300' : 'text-zinc-400')}>{angka(total)}</div>
                  <div className="text-[10px] text-zinc-400">pcs keluar · {nSize}/{returArt.sizes.length} ukuran</div>
                </div>
              </div>

              <p className="text-[11px] text-zinc-400 leading-5">
                Default semua ukuran terisi penuh — ubah qty per ukuran bila hanya sebagian yang keluar
                (<b className="text-zinc-200">0 = tetap di pop up</b>). Tiap ukuran tercatat sbg <b className="text-zinc-200">Stock Keluar</b> +
                History (ref <span className="font-mono">RETUR-…</span>) dan stock real langsung berkurang.
              </p>

              {/* AKSI CEPAT — isi semua sisa / kosongkan semua */}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => setReturQty(Object.fromEntries(returArt.sizes.map((s) => [s.sizeLabel, s.sisa])))} title="Semua ukuran terisi sisa penuh (keluarkan semua)">
                  <Icon name="check" className="w-3.5 h-3.5" /> Isi Semua
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setReturQty(Object.fromEntries(returArt.sizes.map((s) => [s.sizeLabel, 0])))} title="Semua qty 0 (tidak ada yang keluar)">
                  <Icon name="x" className="w-3.5 h-3.5" /> Kosongkan
                </Button>
                <div className="flex-1" />
                <span className="text-[11px] text-zinc-400">sisa total <b className="text-sky-200 tabular-nums">{angka(sisaTotal)}</b> pcs</span>
              </div>

              {/* DAFTAR UKURAN — chip size + bar proporsi keluar + stepper qty */}
              <div className="rounded-xl border border-white/10 divide-y divide-white/8 max-h-[40vh] overflow-y-auto scrollbar-thin">
                {returArt.sizes.map((s) => {
                  const qty = Math.min(s.sisa, Math.max(0, returQty[s.sizeLabel] ?? 0))
                  const pct = s.sisa > 0 ? Math.round((qty / s.sisa) * 100) : 0
                  return (
                    <div key={s.sizeLabel} className={cx('flex items-center gap-3 px-3 py-2.5 transition-colors', qty > 0 && 'bg-amber-500/[0.05]')}>
                      <div className="w-12 shrink-0 rounded-lg bg-white/5 border border-white/12 py-1 text-center font-mono text-xs font-bold text-zinc-100">{s.sizeLabel}</div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[11px] text-zinc-400">
                          sisa <b className="text-sky-200 tabular-nums">{s.sisa}</b> · keluar <b className={cx('tabular-nums', qty > 0 ? 'text-amber-300' : 'text-zinc-500')}>{qty}</b>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-white/8 overflow-hidden" aria-hidden="true">
                          <div className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-400 transition-all" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setReturQty((c) => ({ ...c, [s.sizeLabel]: Math.max(0, qty - 1) }))}
                          disabled={qty <= 0}
                          aria-label={`Kurangi qty ukuran ${s.sizeLabel}`}
                          className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-zinc-300 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Icon name="minus" className="w-4 h-4" />
                        </button>
                        <Input
                          type="number"
                          min={0}
                          max={s.sisa}
                          value={qty}
                          onChange={(e) => setReturQty((c) => ({ ...c, [s.sizeLabel]: Math.max(0, Math.min(s.sisa, Math.floor(Number(e.target.value) || 0))) }))}
                          className="w-14 text-center tabular-nums px-1"
                          aria-label={`Qty keluar ukuran ${s.sizeLabel}`}
                        />
                        <button
                          type="button"
                          onClick={() => setReturQty((c) => ({ ...c, [s.sizeLabel]: Math.min(s.sisa, qty + 1) }))}
                          disabled={qty >= s.sisa}
                          aria-label={`Tambah qty ukuran ${s.sizeLabel}`}
                          className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-zinc-300 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Icon name="plus" className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* SUBMIT — ringkasan ikut di tombol */}
              <Button variant="primary" className="w-full" disabled={returSaving || total <= 0} onClick={submitRetur}>
                <Icon name="out" className="w-4 h-4" /> {returSaving ? 'Memproses…' : `Keluarkan ${angka(total)} pcs dari ${nSize} ukuran`}
              </Button>
            </div>
          )
        })()}
      </Modal>

      {/* ---------- POP OVER ADJUST QTY REQUEST — muncul saat chip ukuran di tabel diklik ---------- */}
      {pop && (() => {
        const c = pop.cell
        const id = `${pop.artikel}|${c.sizeLabel}`
        const picked = reqIds.has(id)
        // PATOKAN REQUEST = Sisa Stock BMC − Stock Real: fisik di pop up mengurangi kebutuhan
        // request (kartu BMC bilang X, yang sudah ada fisik Y → tinggal minta X − Y). Min 0.
        const patokan = Math.max(0, c.bmc - c.sisa)
        return (
          <div
            ref={popRef}
            role="dialog"
            aria-label={`Adjust QTY request ${c.kode} ukuran ${c.sizeLabel}`}
            className="fixed z-[80] w-[264px] rounded-xl border border-white/15 bg-zinc-900/95 backdrop-blur-xl shadow-2xl p-3"
            style={{ left: pop.x, top: pop.y, transform: pop.place === 'up' ? 'translateY(-100%)' : undefined }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">Adjust QTY Request</span>
              <button
                type="button"
                onClick={() => setPop(null)}
                aria-label="Tutup popover"
                className="w-5 h-5 rounded-md bg-white/5 border border-white/10 flex items-center justify-center text-zinc-400 hover:bg-white/10"
              >
                <Icon name="x" className="w-3 h-3" />
              </button>
            </div>
            <div className="font-mono text-xs font-bold text-zinc-100 mt-1 truncate">
              {c.kode} <span className="text-zinc-400 font-sans font-normal">· size {c.sizeLabel}</span>
            </div>
            {/* HERO — PATOKAN REQUEST = Sisa Stock BMC − Stock Real: fisik di pop up mengurangi
                kebutuhan request (kartu BMC X, sudah ada fisik Y → tinggal minta X − Y) */}
            <div className="mt-2 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2 py-2 text-center">
              <div className="text-[9px] font-bold uppercase tracking-wide text-zinc-400">Patokan Request — Sisa Stock BMC − Stock Real</div>
              <div className="text-xl font-extrabold text-emerald-200 tabular-nums leading-7">{angka(patokan)}</div>
              <div className="mt-0.5 text-[10px] text-zinc-400">
                <span title="Sisa Stock BMC = Stok Akhir KARTU STOCK BMC ukuran ini">Stock BMC <b className="text-emerald-200 tabular-nums">{angka(c.bmc)}</b></span>
                <span className="mx-0.5">−</span>
                <span title="Stock Real = fisik yang benar-benar ada di pop up sekarang (hasil scan masuk − keluar − terjual)">
                  Stock Real <b className={cx('tabular-nums', c.sisa <= 3 ? 'text-amber-300' : 'text-sky-200')}>{angka(c.sisa)}</b>
                </span>
              </div>
            </div>
            {c.sisa >= c.bmc && (
              <div className="mt-1 text-[10px] text-amber-300 text-center" title="Fisik di pop up sudah sama/lebih banyak dari kartu BMC — kebutuhan request ukuran ini 0">
                Stock Real sudah menutup stock BMC — patokan 0
              </div>
            )}
            <div className="mt-2 flex items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => setPop({ ...pop, qty: Math.max(1, pop.qty - 1) })}
                className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-zinc-300 hover:bg-white/10"
                aria-label="Kurangi QTY request"
              >
                <Icon name="minus" className="w-4 h-4" />
              </button>
              <Input
                type="number"
                value={pop.qty}
                min={1}
                onChange={(e) => setPop({ ...pop, qty: Math.max(1, Math.min(999, parseInt(e.target.value, 10) || 1)) })}
                className="w-16 text-center qty-input tabular-nums"
                aria-label="QTY request"
              />
              <button
                type="button"
                onClick={() => setPop({ ...pop, qty: Math.min(999, pop.qty + 1) })}
                className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-zinc-300 hover:bg-white/10"
                aria-label="Tambah QTY request"
              >
                <Icon name="plus" className="w-4 h-4" />
              </button>
            </div>
            {pop.qty > patokan && (
              <div className="mt-1.5 text-[10px] text-amber-300 text-center" title="QTY request melebihi patokan request = Sisa Stock BMC − Stock Real ukuran ini">
                QTY ({pop.qty}) lebih besar dari patokan ({angka(patokan)})
              </div>
            )}
            {picked ? (
              <div className="mt-3 flex gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  className="flex-1"
                  onClick={() => {
                    setQtyReq(id, pop.qty)
                    toast(`${c.kode} size ${c.sizeLabel} QTY request diubah jadi ${pop.qty}`, 'ok')
                    setPop(null)
                  }}
                >
                  <Icon name="check" className="w-4 h-4" /> Simpan
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setReqItems((prev) => prev.filter((x) => x.id !== id))
                    toast(`${c.kode} size ${c.sizeLabel} dihapus dari daftar request`, 'ok')
                    setPop(null)
                  }}
                >
                  <Icon name="trash" className="w-4 h-4" /> Hapus
                </Button>
              </div>
            ) : (
              <Button
                variant="primary"
                size="sm"
                className="mt-3 w-full"
                onClick={() => {
                  addOne(pop)
                  setPop(null)
                }}
              >
                <Icon name="plus" className="w-4 h-4" /> Tambah ke Request
              </Button>
            )}
          </div>
        )
      })()}
    </div>
  )
}

/** "04 Des – 10 Des" untuk sub StatCard window analisa */
function tanggalWindow(w: { from: string; to: string; days: number }): string {
  const f = new Date(w.from + 'T00:00:00Z')
  const t = new Date(w.to + 'T00:00:00Z')
  const bulan = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  return `${f.getUTCDate()} ${bulan[f.getUTCMonth()]} – ${t.getUTCDate()} ${bulan[t.getUTCMonth()]}`
}
