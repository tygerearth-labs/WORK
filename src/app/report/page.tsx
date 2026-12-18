'use client'

import { useCallback, useEffect, useState } from 'react'
import { api, angka, rupiah, tanggalID, Badge, Button, Card, CardHeader, EmptyState, Icon, Input, StatCard, cx, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import type { AggRow, SalesReport, StockReport } from '@/lib/types'
import HarianTab from './harian'
import ValidasiTab from './validasi'

function AggTable({ title, rows, nettoLabel = 'Netto' }: { title: string; rows: AggRow[]; nettoLabel?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.netto))
  return (
    <Card>
      <CardHeader title={title} />
      {rows.length === 0 ? (
        <EmptyState title="Tidak ada data" />
      ) : (
        <div className="p-4 space-y-2">
          {rows.map((r) => (
            <div key={r.label}>
              <div className="flex justify-between gap-2 text-xs">
                <span className="font-semibold text-zinc-200 truncate">{r.label}</span>
                <span className="text-zinc-400 whitespace-nowrap">{r.qty} pcs · {rupiah(r.netto)}</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 mt-1">
                <div className="h-full rounded-full bg-red-500" style={{ width: `${Math.round((r.netto / max) * 100)}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

export default function ReportPage() {
  const [tab, setTab] = useState<'sales' | 'stock' | 'harian' | 'validasi'>('sales')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sales, setSales] = useState<SalesReport | null>(null)
  const [stock, setStock] = useState<StockReport | null>(null)
  const [loading, setLoading] = useState(true)
  const { toast } = useToast()

  const load = useCallback(() => {
    if (tab === 'harian' || tab === 'validasi') return // HarianTab / ValidasiTab memuat data sendiri
    setLoading(true)
    const sp = new URLSearchParams()
    if (from) sp.set('from', from)
    if (to) sp.set('to', to)
    const p = tab === 'sales' ? api<SalesReport>(`/api/report/sales?${sp}`).then(setSales) : api<StockReport>('/api/report/stock').then(setStock)
    p.catch((e) => toast(e.message, 'err')).finally(() => setLoading(false))
  }, [tab, from, to, toast])

  useEffect(load, [load]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg md:text-xl font-extrabold text-white">Report</h1>
          <p className="text-xs text-zinc-400 mt-0.5">Laporan penjualan dan stock pop up store</p>
        </div>
        {/* tab digeser horizontal di smartphone — tidak melebarkan halaman */}
        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 py-0.5 min-w-0 max-w-full">
          <Button
            variant={tab === 'sales' ? 'primary' : 'secondary'}
            size="sm"
            className="shrink-0"
            onClick={() => setTab('sales')}
          >
            <Icon name="cart" className="w-4 h-4" /> Penjualan
          </Button>
          <Button
            variant={tab === 'stock' ? 'primary' : 'secondary'}
            size="sm"
            className="shrink-0"
            onClick={() => setTab('stock')}
          >
            <Icon name="box" className="w-4 h-4" /> Stock
          </Button>
          <Button
            variant={tab === 'harian' ? 'primary' : 'secondary'}
            size="sm"
            className="shrink-0"
            onClick={() => setTab('harian')}
          >
            <Icon name="chart" className="w-4 h-4" /> Harian
          </Button>
          <Button
            variant={tab === 'validasi' ? 'primary' : 'secondary'}
            size="sm"
            className="shrink-0"
            onClick={() => setTab('validasi')}
          >
            <Icon name="check" className="w-4 h-4" /> Validasi
          </Button>
        </div>
      </div>

      {tab === 'sales' && (
        <>
          <Card className="p-4 flex flex-wrap items-end gap-3">
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Dari</label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Sampai</label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <Button variant="secondary" onClick={() => { setFrom(''); setTo('') }}>Semua Periode</Button>
            <div className="flex-1" />
            <Button onClick={() => window.open(`/api/export?type=sales${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`, '_blank')}>
              <Icon name="download" className="w-4 h-4" /> Export Excel
            </Button>
          </Card>

          {loading ? (
            <LogoLoader label="Memuat report penjualan…" />
          ) : sales && sales.kpi.qty > 0 ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <StatCard label="Total Omzet (Netto)" value={rupiah(sales.kpi.omzet)} tone="red" />
                <StatCard label="Total Qty" value={angka(sales.kpi.qty)} />
                <StatCard label="Transaksi" value={angka(sales.kpi.trx)} />
                <StatCard label="Rata-rata / Transaksi" value={rupiah(sales.kpi.avg)} tone="blue" />
                <StatCard label="Total Potongan" value={rupiah(sales.kpi.discRp)} />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <AggTable title="Per Kasir" rows={sales.perKasir} />
                <AggTable title="Per Pembayaran" rows={sales.perPayment} />
                <AggTable title="Per Brand" rows={sales.perBrand} />
                <AggTable title="Per Dept" rows={sales.perDept} />
                <AggTable title="Per Promo" rows={sales.perPromo} />
                <AggTable title="Per Hari" rows={sales.perDay} />
              </div>

              <Card>
                <CardHeader title="Top Artikel" desc="berdasarkan qty terjual" />
                <div className="overflow-x-auto scrollbar-thin">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                        <th className="px-4 py-2 font-semibold">Artikel</th>
                        <th className="px-2 py-2 font-semibold">Dept</th>
                        <th className="px-2 py-2 font-semibold">Brand</th>
                        <th className="px-2 py-2 font-semibold text-right">Qty</th>
                        <th className="px-2 py-2 font-semibold text-right">Omzet</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/8">
                      {sales.topItems.map((t) => (
                        <tr key={t.artikel} className="hover:bg-white/5">
                          <td className="px-4 py-2 font-mono font-semibold text-zinc-100">{t.artikel}</td>
                          <td className="px-2 py-2 text-xs">{t.dept}</td>
                          <td className="px-2 py-2 text-xs">{t.brand}</td>
                          <td className="px-2 py-2 text-right font-bold">{t.qty}</td>
                          <td className="px-2 py-2 text-right">{rupiah(t.omzet)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          ) : (
            <Card><EmptyState title="Belum ada data penjualan" desc="Import file penjualan-harian terlebih dahulu di halaman Penjualan." /></Card>
          )}
        </>
      )}

      {tab === 'harian' && <HarianTab />}

      {tab === 'validasi' && <ValidasiTab />}

      {tab === 'stock' && (
        <>
          <div className="flex justify-end">
            <Button onClick={() => window.open('/api/export?type=stock', '_blank')}>
              <Icon name="download" className="w-4 h-4" /> Export Excel
            </Button>
          </div>
          {loading ? (
            <LogoLoader label="Memuat report stock…" />
          ) : stock && stock.kpi.scannedArtikel > 0 ? (
            <>
              {stock.pendingImports.length > 0 && (
                <Card className="p-4 border-amber-400/40 bg-amber-500/10">
                  <div className="text-sm font-bold text-amber-200">
                    {stock.pendingImports.length} import penjualan belum diterapkan — angka &quot;terjual&quot; di bawah hanya dari import yang sudah diterapkan.
                  </div>
                  <div className="text-xs text-amber-200 mt-1">
                    {stock.pendingImports.map((p) => `${p.filename} (${tanggalID(p.periodFrom)} s/d ${tanggalID(p.periodTo)})`).join(' · ')}
                  </div>
                </Card>
              )}

              <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
                <StatCard label="Artikel Discan" value={angka(stock.kpi.scannedArtikel)} />
                <StatCard label="Stock Global (Master)" value={angka(stock.kpi.globalQ)} />
                <StatCard label="Masuk (Scan)" value={angka(stock.kpi.masuk)} tone="blue" />
                <StatCard label="Keluar (SJ)" value={angka(stock.kpi.keluar)} tone="amber" />
                <StatCard label="Terjual" value={angka(stock.kpi.sold)} tone="red" />
                <StatCard label="Sisa Stock Real" value={angka(stock.kpi.sisa)} tone="green" />
                <StatCard label="Perlu Perhatian" value={angka(stock.kpi.issues)} sub="selisih / melebihi global" />
              </div>

              {stock.issues.length > 0 && (
                <Card>
                  <CardHeader title="Daftar Perhatian" desc="item terjual tapi tidak pernah discan masuk, atau stock real melebihi global" />
                  <div className="overflow-x-auto scrollbar-thin max-h-64">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-white/8">
                        <tr className="text-left text-zinc-400 border-b border-white/8">
                          <th className="px-4 py-2">Jenis</th>
                          <th className="px-2 py-2">Artikel</th>
                          <th className="px-2 py-2">Size</th>
                          <th className="px-2 py-2">Detail</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-50">
                        {stock.issues.map((iss, i) => (
                          <tr key={i}>
                            <td className="px-4 py-2">
                              <Badge tone={iss.type === 'SISA_MIN' ? 'red' : 'amber'}>{iss.type === 'SISA_MIN' ? 'SISA MINUS' : 'REAL > GLOBAL'}</Badge>
                            </td>
                            <td className="px-2 py-2 font-mono font-semibold">{iss.artikel}</td>
                            <td className="px-2 py-2">{iss.label}</td>
                            <td className="px-2 py-2 text-zinc-300">{iss.detail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}

              <AggTable title="Stock Real Per Dept" rows={stock.perDept} nettoLabel="Nilai" />

              <Card>
                <CardHeader title="Stock Per Artikel" desc="global (master) vs real (scan) vs terjual vs sisa" />
                <div className="overflow-x-auto scrollbar-thin">
                  <table className="w-full text-sm min-w-[640px]">
                    <thead>
                      <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                        <th className="px-4 py-2 font-semibold">Artikel</th>
                        <th className="px-2 py-2 font-semibold">Produk</th>
                        <th className="px-2 py-2 font-semibold text-right">Global Q</th>
                        <th className="px-2 py-2 font-semibold text-right">Masuk</th>
                        <th className="px-2 py-2 font-semibold text-right">Keluar</th>
                        <th className="px-2 py-2 font-semibold text-right">Terjual</th>
                        <th className="px-2 py-2 font-semibold text-right">Sisa</th>
                        <th className="px-2 py-2 font-semibold text-center">Per Size</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/8">
                      {stock.artikels.map((a) => (
                        <tr key={a.artikel} className="hover:bg-white/5">
                          <td className="px-4 py-2">
                            <div className="font-mono font-semibold text-zinc-100">{a.kode}</div>
                            <div className="text-[10px] text-zinc-400">{a.dept} · {rupiah(a.hjp)}</div>
                          </td>
                          <td className="px-2 py-2 text-xs text-zinc-300 max-w-[180px] truncate">{a.deptDetail || '-'}</td>
                          <td className="px-2 py-2 text-right text-zinc-400">{angka(a.globalQ)}</td>
                          <td className="px-2 py-2 text-right font-semibold">{angka(a.masuk)}</td>
                          <td className="px-2 py-2 text-right font-semibold text-amber-300">{a.keluar > 0 ? angka(a.keluar) : <span className="text-zinc-300">0</span>}</td>
                          <td className="px-2 py-2 text-right font-semibold text-rose-400">{angka(a.sold)}</td>
                          <td className={cx('px-2 py-2 text-right font-bold', a.sisa < 0 ? 'text-rose-400' : 'text-emerald-200')}>{angka(a.sisa)}</td>
                          <td className="px-2 py-2">
                            <div className="flex flex-wrap gap-1 justify-center">
                              {a.sizes.sort((x, y) => x.label.localeCompare(y.label)).map((s) => (
                                <span
                                  key={s.label}
                                  title={`${s.label}: masuk ${s.masuk}, keluar ${s.keluar}, terjual ${s.sold}, sisa ${s.sisa}`}
                                  className={cx(
                                    'px-1.5 h-7 min-w-8 rounded-md text-[11px] font-bold inline-flex items-center justify-center border',
                                    s.sisa < 0 ? 'bg-rose-500/10 border-rose-400/40 text-rose-200' : s.sisa === 0 ? 'bg-white/5 border-white/12 text-zinc-400' : 'bg-emerald-500/10 border-emerald-400/30 text-emerald-200',
                                  )}
                                >
                                  {s.label}:{s.sisa}
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          ) : (
            <Card><EmptyState title="Belum ada stock real" desc="Scan barang masuk terlebih dahulu di halaman Scan, lalu terapkan penjualan." /></Card>
          )}
        </>
      )}
    </div>
  )
}
