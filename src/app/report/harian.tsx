'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, angka, cx, rupiah, Button, Card, CardHeader, Icon, Input, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import type { HarianDay, HarianMonthResponse } from '@/lib/types'
import { BULAN, Money, Qty, StatCardMini, num, todayBangkokClient } from './report-ui'

export default function HarianTab() {
  const today = todayBangkokClient()
  const [month, setMonth] = useState(today.slice(0, 7))
  const [data, setData] = useState<HarianMonthResponse | null>(null)
  const [loading, setLoading] = useState(true)

  // modal input harian (visitor + shopping bag) — field otomatis dinonaktifkan
  const [editOpen, setEditOpen] = useState(false)
  const [editDate, setEditDate] = useState('')
  const [editAuto, setEditAuto] = useState<{ in: boolean; buy: boolean; bag: boolean }>({ in: false, buy: false, bag: false })
  const [fIn, setFIn] = useState('0')
  const [fBuy, setFBuy] = useState('0')
  const [fBagQty, setFBagQty] = useState('0')
  const [fBagHarga, setFBagHarga] = useState('5000')
  const [savingEdit, setSavingEdit] = useState(false)

  const { toast } = useToast()

  const load = useCallback((m: string, silent = false) => {
    if (!silent) setLoading(true)
    api<HarianMonthResponse>(`/api/report/harian?month=${m}`)
      .then(setData)
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setLoading(false))
  }, [toast])

  useEffect(() => { load(month) }, [month, load]) // eslint-disable-line react-hooks/exhaustive-deps

  const openEdit = useCallback((d: HarianDay) => {
    setEditDate(d.date)
    setEditAuto({ in: d.inAuto, buy: d.buyAuto, bag: d.bagAuto })
    setFIn(String(d.in || 0))
    setFBuy(String(d.buy || 0))
    setFBagQty(String(d.bagQty || 0))
    setFBagHarga(String(d.bagHarga || 5000))
    setEditOpen(true)
  }, [])

  const saveEdit = useCallback(async () => {
    if (!editDate) return
    setSavingEdit(true)
    try {
      // field yang otomatis (dari Pop Up Visitor / Excel) tidak dikirim
      const fields: Record<string, number> = {}
      if (!editAuto.in) fields.in = num(fIn)
      if (!editAuto.buy) fields.buy = num(fBuy)
      if (!editAuto.bag) {
        fields.bagQty = num(fBagQty)
        fields.bagHarga = num(fBagHarga)
      }
      await api('/api/report/harian', {
        method: 'POST',
        body: JSON.stringify({ date: editDate, fields }),
      })
      toast(`Input harian ${editDate} tersimpan`, 'ok')
      setEditOpen(false)
      load(month, true)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setSavingEdit(false)
    }
  }, [editDate, editAuto, fIn, fBuy, fBagQty, fBagHarga, month, load, toast])

  const monthLabel = useMemo(() => {
    const [y, m] = month.split('-')
    return `${BULAN[Number(m) - 1] || m} ${y}`
  }, [month])

  if (loading && !data) {
    return <LogoLoader label="Memuat report harian…" />
  }
  if (!data) return null

  const t = data.totals
  const rows = data.days

  return (
    <div className="space-y-4">
      {/* kontrol bulan */}
      <Card className="p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs font-semibold text-zinc-300 block mb-1">Bulan</label>
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        <Button variant="secondary" onClick={() => load(month)}>
          <Icon name="refresh" className="w-4 h-4" /> Refresh
        </Button>
        <div className="flex-1" />
        <div className="text-xs text-zinc-400">
          {monthLabel} · penjualan & shopping bag: otomatis dari import Excel · visitor: Pop Up Visitor per jam
        </div>
      </Card>

      {/* ringkasan bulan */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCardMini label="Omzet Netto (Pop Up)" value={rupiah(t.totalNetto)} tone="red" sub={`Bruto ${rupiah(t.totalBruto)}`} />
        <StatCardMini label="Total Qty" value={angka(t.lippoQty + t.bagQty)} sub={`LIPPO ${angka(t.lippoQty)} + Bag ${angka(t.bagQty)}`} />
        <StatCardMini label="Shopping Bag" value={rupiah(t.bagNetto)} sub={`${angka(t.bagQty)} pcs`} tone="amber" />
        <StatCardMini label="Omzet LPH (Sistem)" value={rupiah(t.omsetLph)} tone="blue" sub="dari import Excel" />
      </div>

      {/* ============ 1. DATA PENJUALAN POP UP ============ */}
      <Card>
        <CardHeader
          title={`Data Penjualan Pop Up — ${monthLabel}`}
          desc="PENJUALAN LIPPO = merchandise dari import Excel (tanpa shopping bag). SHOPPING BAG otomatis dari kode extend SPBONDMED12 di Excel penjualan (kalau tidak ada di Excel, input manual). Kumulatif = akumulasi netto dalam bulan."
          right={
            <Button size="sm" onClick={() => window.open(`/api/export?type=harian&month=${month}`, '_blank')}>
              <Icon name="download" className="w-4 h-4" /> Export
            </Button>
          }
        />
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full text-xs min-w-[920px]">
            <thead>
              <tr>
                <th rowSpan={2} className="px-3 py-2 bg-zinc-800 text-white text-left w-14">TGL</th>
                <th colSpan={4} className="px-2 py-1.5 bg-sky-700 text-white text-center">PENJUALAN LIPPO</th>
                <th colSpan={2} className="px-2 py-1.5 bg-amber-500 text-white text-center">SHOPPING BAG</th>
                <th colSpan={3} className="px-2 py-1.5 bg-orange-600 text-white text-center">TOTAL PENJUALAN</th>
              </tr>
              <tr className="text-[10px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                <th className="px-2 py-1.5 bg-sky-500/10 font-semibold text-right">Qty</th>
                <th className="px-2 py-1.5 bg-sky-500/10 font-semibold text-right">Bruto</th>
                <th className="px-2 py-1.5 bg-sky-500/10 font-semibold text-right">Netto</th>
                <th className="px-2 py-1.5 bg-sky-500/10 font-semibold text-right">Kumulatif</th>
                <th className="px-2 py-1.5 bg-amber-500/10 font-semibold text-right">Qty</th>
                <th className="px-2 py-1.5 bg-amber-500/10 font-semibold text-right">Netto</th>
                <th className="px-2 py-1.5 bg-orange-50 font-semibold text-right">Bruto</th>
                <th className="px-2 py-1.5 bg-orange-50 font-semibold text-right">Netto</th>
                <th className="px-2 py-1.5 bg-orange-50 font-semibold text-right">Kumulatif</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/8">
              {rows.map((d) => (
                <tr key={d.date} className={cx(d.hasData && 'bg-amber-50/50', 'hover:bg-white/5')}>
                  <td className="px-3 py-1.5 font-bold text-zinc-200">{d.day}</td>
                  <td className="px-2 py-1.5 text-right"><Qty v={d.lippoQty} /></td>
                  <td className="px-2 py-1.5 text-right"><Money v={d.lippoBruto} /></td>
                  <td className="px-2 py-1.5 text-right"><Money v={d.lippoNetto} bold /></td>
                  <td className="px-2 py-1.5 text-right text-zinc-400"><Money v={d.kumLippo} /></td>
                  <td className="px-2 py-1.5 text-right">
                    <span title={d.bagAuto ? 'Otomatis dari kode extend SPBONDMED12 (Excel penjualan)' : 'Input manual'}>
                      <Qty v={d.bagQty} />
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right"><Money v={d.bagNetto} /></td>
                  <td className="px-2 py-1.5 text-right"><Money v={d.totalBruto} /></td>
                  <td className="px-2 py-1.5 text-right"><Money v={d.totalNetto} bold /></td>
                  <td className="px-2 py-1.5 text-right text-zinc-400"><Money v={d.kumTotal} /></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-white/20 font-bold text-white">
                <td className="px-3 py-2">TOT</td>
                <td className="px-2 py-2 text-right">{angka(t.lippoQty)}</td>
                <td className="px-2 py-2 text-right">{rupiah(t.lippoBruto)}</td>
                <td className="px-2 py-2 text-right">{rupiah(t.lippoNetto)}</td>
                <td className="px-2 py-2 text-right text-zinc-400">{rupiah(rows[rows.length - 1]?.kumLippo || 0)}</td>
                <td className="px-2 py-2 text-right">{angka(t.bagQty)}</td>
                <td className="px-2 py-2 text-right">{rupiah(t.bagNetto)}</td>
                <td className="px-2 py-2 text-right">{rupiah(t.totalBruto)}</td>
                <td className="px-2 py-2 text-right">{rupiah(t.totalNetto)}</td>
                <td className="px-2 py-2 text-right text-zinc-400">{rupiah(rows[rows.length - 1]?.kumTotal || 0)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {/* ============ 2. DATA DAILY ============ */}
      <Card>
        <CardHeader
          title={`Data Daily — ${monthLabel}`}
          desc="IN otomatis = total Pop Up Visitor per jam · BUY otomatis = total struk unik kolom ID Penjualan (Excel penjualan) · SHOPPING BAG otomatis dari kode extend SPBONDMED12 · BUYING POWER = Netto ÷ BUY · BASKET SIZE = Qty ÷ BUY · PRICE POINT = Netto ÷ Qty · CONV. RATE = BUY ÷ Visitor × 100%."
        />
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full text-xs min-w-[980px]">
            <thead>
              <tr>
                <th rowSpan={2} className="px-3 py-2 bg-zinc-800 text-white text-left w-14">TGL</th>
                <th colSpan={3} className="px-2 py-1.5 bg-sky-700 text-white text-center">VISITOR</th>
                <th colSpan={6} className="px-2 py-1.5 bg-orange-600 text-white text-center">DATA</th>
                <th rowSpan={2} className="px-2 py-2 bg-white/8 w-10" />
              </tr>
              <tr className="text-[10px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                <th className="px-2 py-1.5 bg-sky-500/10 font-semibold text-right">IN</th>
                <th className="px-2 py-1.5 bg-sky-500/10 font-semibold text-right">BUY</th>
                <th className="px-2 py-1.5 bg-amber-400/15 font-semibold text-right">NO BUY</th>
                <th className="px-2 py-1.5 bg-orange-50 font-semibold text-right">Buying Power</th>
                <th className="px-2 py-1.5 bg-orange-50 font-semibold text-right">Basket Size</th>
                <th className="px-2 py-1.5 bg-orange-50 font-semibold text-right">Price Point</th>
                <th className="px-2 py-1.5 bg-orange-50 font-semibold text-right">Conv. Rate</th>
                <th className="px-2 py-1.5 bg-orange-50 font-semibold text-right">Qty</th>
                <th className="px-2 py-1.5 bg-orange-50 font-semibold text-right">Netto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/8">
              {rows.map((d) => (
                <tr key={d.date} className={cx(d.hasData && 'bg-amber-50/50', 'hover:bg-white/5')}>
                  <td className="px-3 py-1.5 font-bold text-zinc-200">{d.day}</td>
                  <td className="px-2 py-1.5 text-right">
                    <span title={d.inAuto ? 'Otomatis dari Pop Up Visitor per jam' : 'Input manual (klik ikon pensil)'}>
                      <Qty v={d.in} />
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <span title={d.buyAuto ? 'Otomatis = total struk unik (kolom ID Penjualan Excel)' : 'Input manual (klik ikon pensil)'}>
                      <Qty v={d.buy} />
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right"><Qty v={d.noBuy} /></td>
                  <td className="px-2 py-1.5 text-right"><Money v={d.buyingPower} /></td>
                  <td className="px-2 py-1.5 text-right">{d.basketSize ? <span className="text-zinc-100">{d.basketSize.toFixed(1)}</span> : <span className="text-zinc-300">0.0</span>}</td>
                  <td className="px-2 py-1.5 text-right"><Money v={d.pricePoint} /></td>
                  <td className="px-2 py-1.5 text-right">{d.conversion ? <span className="text-zinc-100 font-semibold">{d.conversion.toFixed(1)}%</span> : <span className="text-zinc-300">0%</span>}</td>
                  <td className="px-2 py-1.5 text-right"><Qty v={d.lippoQty + d.bagQty} bold /></td>
                  <td className="px-2 py-1.5 text-right"><Money v={d.totalNetto} bold /></td>
                  <td className="px-2 py-1.5 text-center">
                    <button
                      className="text-zinc-400 hover:text-rose-400 p-1"
                      title={`Input visitor / shopping bag ${d.date}`}
                      onClick={() => openEdit(d)}
                    >
                      <Icon name="cog" className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-white/20 font-bold text-white">
                <td className="px-3 py-2">TOT</td>
                <td className="px-2 py-2 text-right">{angka(t.in)}</td>
                <td className="px-2 py-2 text-right">{angka(t.buy)}</td>
                <td className="px-2 py-2 text-right">{angka(t.noBuy)}</td>
                <td className="px-2 py-2 text-right">{t.buy > 0 ? rupiah(t.totalNetto / t.buy) : <span className="text-zinc-300">Rp 0</span>}</td>
                <td className="px-2 py-2 text-right">{t.buy > 0 ? ((t.lippoQty + t.bagQty) / t.buy).toFixed(1) : <span className="text-zinc-300">0.0</span>}</td>
                <td className="px-2 py-2 text-right">{t.lippoQty > 0 ? rupiah(t.lippoNetto / t.lippoQty) : <span className="text-zinc-300">Rp 0</span>}</td>
                <td className="px-2 py-2 text-right">{t.in > 0 ? `${((t.buy / t.in) * 100).toFixed(1)}%` : <span className="text-zinc-300">0%</span>}</td>
                <td className="px-2 py-2 text-right">{angka(t.lippoQty + t.bagQty)}</td>
                <td className="px-2 py-2 text-right">{rupiah(t.totalNetto)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {/* modal input harian */}
      {editOpen && (
        <div className="fixed inset-0 z-[90] flex items-end md:items-center justify-center">
          <div className="absolute inset-0 bg-black/50" onClick={() => setEditOpen(false)} />
          <div className="relative bg-white/8 rounded-t-2xl md:rounded-2xl shadow-xl w-full md:max-w-md max-h-[92vh] overflow-y-auto scrollbar-thin">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/8">
              <div className="font-bold text-sm text-zinc-100">Input Data Daily — {editDate}</div>
              <button onClick={() => setEditOpen(false)} className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400" aria-label="Tutup">
                <Icon name="x" className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-4">
              <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 p-3">
                <div className="text-xs font-bold text-sky-200 uppercase mb-2">Visitor</div>
                {editAuto.in ? (
                  <div className="text-xs text-sky-200 bg-white/8 rounded-lg border border-sky-400/30 px-3 py-2">
                    <span className="font-bold">{angka(num(fIn))}</span> orang — <span className="text-sky-300">otomatis dari Pop Up Visitor per jam</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-xs text-zinc-300">IN (masuk)
                      <Input type="number" min={0} value={fIn} onChange={(e) => setFIn(e.target.value)} className="w-full mt-1" />
                    </label>
                    <div className="text-xs text-zinc-400 self-end pb-1">Gunakan Pop Up Visitor (kanan bawah) untuk input per jam.</div>
                  </div>
                )}
                {editAuto.buy ? (
                  <div className="text-xs text-sky-200 bg-white/8 rounded-lg border border-sky-400/30 px-3 py-2 mt-2">
                    <span className="font-bold">BUY {angka(num(fBuy))}</span> — <span className="text-sky-300">otomatis = total struk unik (kolom ID Penjualan Excel)</span>
                  </div>
                ) : (
                  <label className="text-xs text-zinc-300 block mt-2">BUY (beli)
                    <Input type="number" min={0} value={fBuy} onChange={(e) => setFBuy(e.target.value)} className="w-full mt-1" />
                  </label>
                )}
                <div className="text-[10px] text-sky-200 mt-2">NO BUY = IN − BUY = {num(fIn) - num(fBuy)}</div>
              </div>
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-3">
                <div className="text-xs font-bold text-amber-900 uppercase mb-2">Shopping Bag</div>
                {editAuto.bag ? (
                  <div className="text-xs text-amber-200 bg-white/8 rounded-lg border border-amber-400/30 px-3 py-2">
                    <span className="font-bold">{angka(num(fBagQty))} pcs × {rupiah(num(fBagHarga))} = {rupiah(num(fBagQty) * num(fBagHarga))}</span> — <span className="text-amber-300">otomatis dari kode extend SPBONDMED12 (Excel penjualan)</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-xs text-zinc-300">Qty
                      <Input type="number" min={0} value={fBagQty} onChange={(e) => setFBagQty(e.target.value)} className="w-full mt-1" />
                    </label>
                    <label className="text-xs text-zinc-300">Harga (Rp)
                      <Input type="number" min={0} value={fBagHarga} onChange={(e) => setFBagHarga(e.target.value)} className="w-full mt-1" />
                    </label>
                  </div>
                )}
                <div className="text-[10px] text-amber-200 mt-2">Netto bag = {num(fBagQty)} × {rupiah(num(fBagHarga))} = {rupiah(num(fBagQty) * num(fBagHarga))}</div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setEditOpen(false)}>Batal</Button>
                <Button onClick={saveEdit} disabled={savingEdit}>
                  <Icon name="check" className="w-4 h-4" /> {savingEdit ? 'Menyimpan…' : 'Simpan'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
