'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, angka, rupiah, tanggalID, Badge, Button, Card, CardHeader, EmptyState, Icon, Input, cx, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import type { AnalisaResponse, AnalisaRow } from '@/lib/types'

/**
 * ANALISA STOCK — halaman khusus analisa penjualan & stock (window 7/14/30 hari):
 * - Produk PALING LARIS (retensi penjualan dalam window)
 * - Produk TIDAK LAKU: STOCK REAL Pop Up masih ada tapi TIDAK terjual dalam window →
 *   fitur RETUR: pilih barang → Proses Retur otomatis tercatat di Stock Keluar
 *   (barang keluar SJ/Retur, kurangi stock real, status DIKIRIM di History)
 * - Tab REQUEST PRODUK DIHAPUS — flow request sekarang pindah ke halaman STOCK REAL
 *   (filter Stock Real/Global, urut stok terendah, quick request by size di sana).
 * Stok per ukuran = KARTU STOCK BMC.XLSX (Stok Akhir) − Stock Real Pop Up,
 * lengkap dengan "kapan stock masuk" dari History Stock (status DITERIMA).
 */

type Tab = 'laris' | 'tidakLaku'

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'laris', label: 'Terlaris', icon: 'chart' },
  { id: 'tidakLaku', label: 'Tidak Laku', icon: 'warn' },
]

const WINDOWS = [7, 14, 30] // pilihan window analisa (hari)

/** Satu baris retur tidak-laku yang dipilih user — diproses ke /api/stock-out */
interface ReturItem {
  id: string // `${artikel}|${ukuran}`
  artikel: string
  kode: string
  ukuran: string
  sizeCode: string // kode size 2 digit utk POST /api/stock-out
  qty: number
  max: number // maksimal qty = stock real yang tersedia
  dept?: string
  disc?: string
  hjp?: number
}

function relDays(date: string | undefined, todayIso: string): string {
  if (!date) return '-'
  const d1 = new Date(date + 'T00:00:00Z').getTime()
  const d2 = new Date(todayIso + 'T00:00:00Z').getTime()
  const diff = Math.round((d2 - d1) / 86400000)
  if (diff <= 0) return 'hari ini'
  if (diff === 1) return 'kemarin'
  return `${diff} hari lalu`
}

function SizeChips({ row }: { row: AnalisaRow }) {
  return (
    <div className="flex flex-wrap gap-1">
      {row.sizes.map((c) => (
        <span
          key={c.ukuran}
          title={`${c.ukuran}: BMC ${c.stokBmc} − Real ${c.stokReal} = ${c.sisa}`}
          className={cx(
            'px-1.5 h-6 rounded-md text-[10px] font-bold flex items-center gap-1 border',
            c.sisa < 0
              ? 'bg-rose-500/15 border-rose-400/40 text-rose-200'
              : c.sisa === 0
                ? 'bg-white/10 border-white/10 text-zinc-400'
                : c.sisa <= 5
                  ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                  : 'bg-emerald-500/10 border-emerald-400/30 text-emerald-200',
          )}
        >
          {c.ukuran.slice(0, 5)} <span className="opacity-70">·</span> {c.sisa}
        </span>
      ))}
    </div>
  )
}

export default function AnalisaPage() {
  const [tab, setTab] = useState<Tab>('laris')
  const [days, setDays] = useState(7) // window analisa: 7 / 14 / 30 hari
  const [data, setData] = useState<AnalisaResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [copied, setCopied] = useState(false)
  const [returItems, setReturItems] = useState<ReturItem[]>([])
  const [returLoading, setReturLoading] = useState(false)
  const { toast } = useToast()

  const load = useCallback(() => {
    setLoading(true)
    api<AnalisaResponse>(`/api/analisa?days=${days}`)
      .then(setData)
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setLoading(false))
  }, [days, toast])

  useEffect(load, [load]) // eslint-disable-line react-hooks/exhaustive-deps

  /** masukkan baris tidak-laku ke daftar retur (diproses ke Stock Keluar) */
  const addRetur = (r: AnalisaRow) => {
    const id = `${r.artikel}|${r.ukuran}`
    if (returItems.some((i) => i.id === id)) {
      toast('Sudah ada di daftar retur', 'err')
      return
    }
    if (!r.sizeCode) {
      toast(`${r.kode}: kode size tidak dikenal di MASTER SIZE — tidak bisa diretur`, 'err')
      return
    }
    setReturItems((prev) => [
      ...prev,
      {
        id,
        artikel: r.artikel,
        kode: r.kode,
        ukuran: r.ukuran,
        sizeCode: r.sizeCode,
        qty: Math.max(1, r.stokReal),
        max: Math.max(1, r.stokReal),
        dept: r.dept || r.deptDetail || undefined,
        disc: r.disc || undefined,
        hjp: r.hjp,
      },
    ])
    toast(`${r.kode} size ${r.ukuran} masuk daftar retur`, 'ok')
  }

  const setReturQty = (id: string, qty: number) => {
    setReturItems((prev) => prev.map((i) => (i.id === id ? { ...i, qty: Math.max(1, Math.min(i.max, qty || 1)) } : i)))
  }

  /** proses retur: kirim tiap baris ke /api/stock-out (barang keluar SJ/Retur, status DIKIRIM) */
  const prosesRetur = useCallback(async () => {
    if (returItems.length === 0) return
    setReturLoading(true)
    let ok = 0
    const errs: string[] = []
    for (const it of returItems) {
      try {
        await api('/api/stock-out', {
          method: 'POST',
          body: JSON.stringify({ artikel: it.artikel, sizeCode: it.sizeCode, qty: it.qty }),
        })
        ok++
      } catch (e) {
        errs.push((e as Error).message)
      }
    }
    setReturLoading(false)
    if (ok > 0) {
      toast(`Retur ${ok} baris berhasil dicatat di Stock Keluar — stock real berkurang & muncul di History (DIKIRIM)`, 'ok')
      setReturItems([])
      load()
    }
    if (errs.length) {
      toast(`${errs.length} baris gagal: ${errs[0]}${errs.length > 1 ? ` (+${errs.length - 1} lagi)` : ''}`, 'err')
    }
  }, [returItems, load, toast])

  // baris tabel sesuai tab — Terlaris urut penjualan terbesar (dari API), Tidak Laku urut stok real terbanyak
  const rows: AnalisaRow[] = useMemo(() => {
    if (!data) return []
    return tab === 'laris' ? data.laris : data.tidakLaku
  }, [data, tab])

  const returPcs = returItems.reduce((s, i) => s + i.qty, 0)
  const returNilai = returItems.reduce((s, i) => s + i.qty * (i.hjp || 0), 0)

  const copyList = useCallback(async () => {
    if (!data) return
    const label = tab === 'laris' ? `PRODUK PALING LARIS (${days} HARI)` : `PRODUK TIDAK LAKU (${days} HARI TIDAK TERJUAL)`
    const lines: string[] = [`*${label} — WARGA NGAWI*`, '--------------------------------']
    rows.forEach((r, i) => {
      lines.push(
        `${i + 1}. ${r.kode} | ${r.ukuran} | ${r.dept || r.deptDetail || '-'}${r.disc ? ` | disc ${r.disc}` : ''} | terjual ${days}h ${angka(r.sold7)} pcs | sisa ${angka(r.sisa)} pcs (BMC ${angka(r.stokBmc)} − Real ${angka(r.stokReal)})${r.masukTerakhir ? ` | masuk ${tanggalID(r.masukTerakhir)}` : ''}`,
      )
    })
    lines.push('--------------------------------')
    lines.push(`TOTAL ${rows.length} baris — terima kasih.`)
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setCopied(true)
      toast('Daftar dikopi — tinggal paste ke WhatsApp', 'ok')
    } catch {
      toast('Gagal mengopi — coba lagi', 'err')
    }
    setTimeout(() => setCopied(false), 2000)
  }, [data, rows, tab, days, toast])

  const windowLabel = useMemo(() => {
    if (!data) return ''
    return `${tanggalID(data.window.from)} – ${tanggalID(data.window.to)}`
  }, [data])

  const desc = useMemo(() => {
    switch (tab) {
      case 'laris':
        return `Artikel+ukuran dengan penjualan terbesar dalam ${days} hari terakhir — jaga stoknya jangan kosong. Request restock langsung dari halaman Stock Real (klik ukuran di kolom Quick Request).`
      case 'tidakLaku':
        return `Stock Real Pop Up masih ada tapi ${days} hari terakhir TIDAK terjual — pilih barang (tombol Retur) lalu Proses Retur untuk mencatat pengiriman ke prinsipal di Stock Keluar.`
    }
  }, [tab, days])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg md:text-xl font-extrabold text-white">Analisa Stock</h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Artikel terlaris &amp; tidak laku berdasarkan <b>retensi penjualan {days} hari terakhir</b> · stok per ukuran dari <b>KARTU STOCK BMC</b> dikurangi <b>Stock Real Pop Up</b> · kapan stock masuk dari History Stock
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-xl overflow-hidden border border-white/12" role="group" aria-label="Window analisa">
            {WINDOWS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={cx('px-3 py-2 text-xs font-bold transition-colors', days === d ? 'bg-sky-600 text-white' : 'bg-white/5 text-zinc-300 hover:bg-white/10')}
              >
                {d} Hari
              </button>
            ))}
          </div>
          <Button variant="secondary" size="sm" onClick={load}>
            <Icon name="refresh" className="w-4 h-4" /> <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={copyList} disabled={rows.length === 0}>
            <Icon name={copied ? 'check' : 'out'} className="w-4 h-4" /> Copy List
          </Button>
        </div>
      </div>

      {/* KPI */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <Card className="p-4">
          <div className="text-[10px] uppercase font-bold text-zinc-400">Stock Real Pop Up</div>
          <div className="text-xl font-extrabold text-sky-300 mt-1">{data ? `${angka(data.kpi.stokRealTotal)} pcs` : '-'}</div>
          <div className="text-[10px] text-zinc-400">fisik di pop up — patokan, sama dgn halaman Stock Real</div>
        </Card>
        <Card className="p-4">
          <div className="text-[10px] uppercase font-bold text-zinc-400">Terjual {days} Hari</div>
          <div className="text-xl font-extrabold text-rose-300 mt-1">{data ? `${angka(data.kpi.soldQty7)} pcs` : '-'}</div>
          <div className="text-[10px] text-zinc-400">{data ? `${angka(data.kpi.skuTerjual7)} kombinasi artikel+ukuran` : ''}</div>
        </Card>
        <Card className="p-4">
          <div className="text-[10px] uppercase font-bold text-zinc-400">Omzet {days} Hari</div>
          <div className="text-xl font-extrabold text-emerald-300 mt-1">{data ? rupiah(data.kpi.omzet7) : '-'}</div>
          <div className="text-[10px] text-zinc-400">{data ? `${data.salesDays.length} hari ada penjualan` : ''}</div>
        </Card>
        <Card className="p-4">
          <div className="text-[10px] uppercase font-bold text-zinc-400">Sisa Stok (BMC − Real)</div>
          <div className="text-xl font-extrabold text-sky-300 mt-1">{data ? `${angka(data.kpi.totalSisa)} pcs` : '-'}</div>
          <div className="text-[10px] text-zinc-400">{data ? `${angka(data.kpi.skuStok)} kombinasi ada stok` : ''}</div>
        </Card>
        <Card className="p-4">
          <div className="text-[10px] uppercase font-bold text-zinc-400">Tidak Laku</div>
          <div className="text-xl font-extrabold text-amber-300 mt-1">{data ? `${angka(data.kpi.skuTidakLaku)} baris` : '-'}</div>
          <div className="text-[10px] text-zinc-400">stock real ada, {days} hari kosong penjualan</div>
        </Card>
        <Card className="p-4 col-span-2 md:col-span-1">
          <div className="text-[10px] uppercase font-bold text-zinc-400">Sumber Stok BMC</div>
          <div className="text-xl font-extrabold text-white mt-1">{data ? `${angka(data.kpi.bmcRows)} baris` : '-'}</div>
          <div className="text-[10px] text-zinc-400">
            {data && data.kpi.bmcRows > 0 ? `KARTU STOCK BMC · ${data.kpi.bmcImportedAt ? tanggalID(data.kpi.bmcImportedAt.slice(0, 10)) : ''}` : 'BELUM DIUPLOAD'}
          </div>
        </Card>
      </div>

      {/* info window + peringatan */}
      {data && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
          <Badge tone="blue">Periode: {windowLabel}</Badge>
          {data.salesDays.length === 0 && (
            <Badge tone="amber">Tidak ada import penjualan dalam window — import Excel penjualan di halaman Penjualan</Badge>
          )}
          {data.kpi.bmcRows === 0 && (
            <Badge tone="red">KARTU STOCK BMC belum diupload — stok BMC tampil 0 (upload di halaman Master → tab Stock BMC)</Badge>
          )}
        </div>
      )}

      {/* tabs */}
      <div className="inline-flex rounded-xl overflow-hidden border border-white/12 w-full sm:w-auto">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cx(
              'flex-1 sm:flex-none px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap',
              tab === t.id ? 'bg-rose-600 text-white' : 'bg-white/5 text-zinc-300 hover:bg-white/10',
            )}
          >
            <Icon name={t.icon} className="w-4 h-4 inline mr-1 -mt-0.5" /> {t.label}
            {t.id === 'laris' && ` (${days} Hari)`}
            {t.id === 'tidakLaku' && returItems.length > 0 && (
              <span className="ml-1.5 inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-amber-500 text-[10px] text-white align-middle">{returItems.length}</span>
            )}
          </button>
        ))}
      </div>

      {/* RETUR PANEL — daftar barang tidak laku yang akan diretur via Stock Keluar */}
      {tab === 'tidakLaku' && returItems.length > 0 && (
        <Card>
          <CardHeader
            title="Retur Tidak Laku → Stock Keluar"
            desc="Proses Retur = catat barang keluar (SJ/Retur): stock real berkurang, tercatat status DIKIRIM di History Stock — klik Tandai Diterima setelah prinsipal konfirmasi. Surat Jalan bisa dicetak di halaman Stock Keluar."
            right={
              <Badge tone="amber">
                {returItems.length} baris · {angka(returPcs)} pcs{returNilai > 0 ? ` · ${rupiah(returNilai)}` : ''}
              </Badge>
            }
          />
          <div className="p-4 space-y-4">
            <div className="rounded-xl border border-white/10 overflow-hidden">
              <div className="divide-y divide-white/8">
                {returItems.map((i) => (
                  <div key={i.id} className="flex items-center gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-xs font-bold text-zinc-100 flex items-center gap-1.5 flex-wrap">
                        {i.kode} <Badge tone="blue">{i.ukuran}</Badge>
                      </div>
                      <div className="text-[10px] text-zinc-500 truncate">
                        {[i.dept, i.disc ? `disc ${i.disc}` : '', `stock real ${angka(i.max)} pcs`].filter(Boolean).join(' · ') || '-'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setReturQty(i.id, i.qty - 1)}
                        className="w-7 h-7 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-zinc-300 hover:bg-white/10"
                        aria-label="Kurangi QTY retur"
                      >
                        <Icon name="minus" className="w-3.5 h-3.5" />
                      </button>
                      <Input
                        type="number"
                        value={i.qty}
                        min={1}
                        max={i.max}
                        onChange={(e) => setReturQty(i.id, parseInt(e.target.value, 10))}
                        className="w-14 text-center qty-input tabular-nums"
                        aria-label="QTY retur"
                      />
                      <button
                        type="button"
                        onClick={() => setReturQty(i.id, i.qty + 1)}
                        className="w-7 h-7 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-zinc-300 hover:bg-white/10"
                        aria-label="Tambah QTY retur"
                      >
                        <Icon name="plus" className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setReturItems(returItems.filter((x) => x.id !== i.id))}
                        className="w-7 h-7 rounded-lg bg-rose-500/10 border border-rose-400/30 flex items-center justify-center text-rose-300 hover:bg-rose-500/20"
                        aria-label="Hapus dari daftar retur"
                      >
                        <Icon name="trash" className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="success" size="sm" onClick={prosesRetur} disabled={returLoading}>
                <Icon name={returLoading ? 'clock' : 'out'} className="w-4 h-4" /> {returLoading ? 'Memproses retur…' : 'Proses Retur ke Stock Keluar'}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setReturItems([])} disabled={returLoading}>
                <Icon name="trash" className="w-4 h-4" /> Kosongkan
              </Button>
            </div>
            <div className="text-[10px] text-zinc-500">
              QTY otomatis diisi semua stock real per barang (maksimal sesuai stock fisik yang ada). Setelah diproses, barang muncul di halaman Stock Keluar hari ini &amp; Report Omset baris Barang Keluar.
            </div>
          </div>
        </Card>
      )}

      {loading ? (
        <LogoLoader label={`Menganalisa stock ${days} hari terakhir…`} />
      ) : rows.length === 0 ? (
        <Card>
          <CardHeader title={TABS.find((t) => t.id === tab)?.label || ''} desc={desc} />
          <EmptyState
            title="Belum ada data"
            desc={
              tab === 'laris'
                ? `Tidak ada penjualan dalam ${days} hari terakhir — import Excel penjualan di halaman Penjualan.`
                : `Semua Stock Real bergerak dalam ${days} hari terakhir — atau belum ada stock real (discan masuk di halaman Scan / History Diterima).`
            }
          />
        </Card>
      ) : (
        <Card>
          <CardHeader
            title={TABS.find((t) => t.id === tab)?.label || ''}
            desc={desc}
            right={
              <Badge tone="blue">
                {tab === 'tidakLaku' ? 'klik tombol retur untuk masukkan ke daftar retur' : 'urut penjualan terbesar — jaga stoknya jangan kosong'}
              </Badge>
            }
          />
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full text-sm min-w-[900px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                  <th className="px-4 py-2 font-semibold">No</th>
                  <th className="px-2 py-2 font-semibold">Kode</th>
                  <th className="px-2 py-2 font-semibold">Produk</th>
                  <th className="px-2 py-2 font-semibold text-center">Size</th>
                  <th className="px-2 py-2 font-semibold text-right">Terjual {days}H</th>
                  <th className="px-2 py-2 font-semibold text-right hidden md:table-cell">Total Terjual</th>
                  <th className="px-2 py-2 font-semibold text-right">BMC</th>
                  <th className="px-2 py-2 font-semibold text-right hidden sm:table-cell">Real</th>
                  <th className="px-2 py-2 font-semibold text-right">Sisa</th>
                  <th className="px-2 py-2 font-semibold">Masuk Terakhir</th>
                  <th className="px-2 py-2 font-semibold">Per Ukuran (sisa)</th>
                  {tab === 'tidakLaku' && <th className="px-2 py-2 font-semibold text-center">Retur</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {rows.map((r, i) => (
                  <tr key={`${r.key}-${i}`} className="hover:bg-white/5">
                    <td className="px-4 py-2">
                      <span
                        className={cx(
                          'inline-flex w-6 h-6 items-center justify-center rounded-lg text-xs font-extrabold',
                          tab === 'laris' && i < 3 ? 'bg-emerald-500 text-white' : tab === 'tidakLaku' && i < 3 ? 'bg-amber-500 text-white' : 'bg-white/10 text-zinc-300',
                        )}
                      >
                        {i + 1}
                      </span>
                    </td>
                    <td className="px-2 py-2 font-mono font-semibold text-zinc-100 whitespace-nowrap">
                      {r.kode}
                      <span className="block text-[10px] text-zinc-500 font-sans">{r.artikel}</span>
                      {r.stokReal > 0 && (
                        <span
                          title={`Ukuran ${r.ukuran} sudah ada ${angka(r.stokReal)} pcs di Stock Real Pop Up`}
                          className="mt-0.5 inline-block text-[9px] font-bold px-1 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 font-sans"
                        >
                          Ada di Real {angka(r.stokReal)}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-xs text-zinc-300 max-w-[200px]" title={[r.dept, r.disc ? `disc ${r.disc}` : '', r.hjp ? rupiah(r.hjp) : ''].filter(Boolean).join(' · ')}>
                      <span className="block truncate">{r.dept || r.deptDetail || '-'}</span>
                      {r.disc ? (
                        <span title={`Diskon ${r.disc} diambil dari Master Stock`} className="inline-block mt-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/30 text-amber-200 whitespace-nowrap">
                          disc {r.disc}
                        </span>
                      ) : null}
                      {r.hjp ? <span className="block text-[10px] text-zinc-500">{rupiah(r.hjp)}</span> : null}
                    </td>
                    <td className="px-2 py-2 text-center"><Badge tone="red">{r.ukuran}</Badge></td>
                    <td className="px-2 py-2 text-right font-bold text-rose-300">{angka(r.sold7)} pcs</td>
                    <td className="px-2 py-2 text-right text-zinc-300 hidden md:table-cell">{angka(r.soldAll)} pcs</td>
                    <td className="px-2 py-2 text-right text-sky-200">{angka(r.stokBmc)}</td>
                    <td className="px-2 py-2 text-right text-zinc-300 hidden sm:table-cell">{angka(r.stokReal)}</td>
                    <td className={cx('px-2 py-2 text-right font-bold', r.sisa < 0 ? 'text-rose-400' : r.sisa === 0 ? 'text-zinc-400' : r.sisa <= 5 ? 'text-amber-300' : 'text-emerald-300')}>{angka(r.sisa)}</td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      {r.masukTerakhir ? (
                        <span className="text-xs">
                          {tanggalID(r.masukTerakhir)}
                          <span className="block text-[10px] text-zinc-500">
                            {relDays(r.masukTerakhir, data?.window.to || '')}
                            {r.masukQty7 > 0 ? ` · +${angka(r.masukQty7)} pcs 7 hari` : ''}
                          </span>
                        </span>
                      ) : (
                        <span className="text-xs text-zinc-500">belum tercatat</span>
                      )}
                    </td>
                    <td className="px-2 py-2"><SizeChips row={r} /></td>
                    {tab === 'tidakLaku' && (
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => addRetur(r)}
                          title={`Retur ${r.kode} size ${r.ukuran} ke Stock Keluar — stock real ${angka(r.stokReal)} pcs`}
                          className={cx(
                            'w-7 h-7 rounded-lg border flex items-center justify-center transition-colors',
                            returItems.some((i) => i.id === `${r.artikel}|${r.ukuran}`)
                              ? 'bg-amber-500 border-amber-400/50 text-white'
                              : 'bg-white/5 border-white/12 text-zinc-300 hover:bg-amber-600 hover:border-amber-400/40 hover:text-white',
                          )}
                          aria-label="Masukkan ke daftar retur"
                        >
                          <Icon name={returItems.some((i) => i.id === `${r.artikel}|${r.ukuran}`) ? 'check' : 'out'} className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 text-[10px] text-zinc-500 border-t divider-glass">
            Sisa = Stok Akhir KARTU STOCK BMC − Stock Real Pop Up · chip hijau sisa &gt; 5 · kuning ≤ 5 · merah minus (real melebihi BMC) ·
            &ldquo;Masuk Terakhir&rdquo; = waktu barang terakhir masuk real stock (History Stock, status DITERIMA) · label hijau &ldquo;Ada di Real&rdquo; = ukuran ini sudah ada di Stock Real Pop Up.
            {tab === 'tidakLaku' && ' Analisa tidak laku = dari STOCK REAL (barang fisik di pop up) yang tidak terjual dalam window — pakai tombol Retur untuk kirim balik ke prinsipal.'}
          </div>
        </Card>
      )}
    </div>
  )
}
