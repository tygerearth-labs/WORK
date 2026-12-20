'use client'

import { Fragment, useCallback, useEffect, useState } from 'react'
import { api, angka, cx, rupiah, tanggalID, Badge, Button, Card, CardHeader, Icon, Input, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import type { TargetConfig, TargetMonthResponse, TargetPeriodResponse, TargetPeriodSetting, TargetWeek } from '@/lib/types'
import { DAY_ORDER, DEFAULT_RATIOS } from '@/lib/target'
import { BULAN, StatCardMini, todayBangkokClient } from '@/app/report/report-ui'

const HARI_SHORT: Record<string, string> = {
  SENIN: 'SEN', SELASA: 'SEL', RABU: 'RAB', KAMIS: 'KAM', JUMAT: 'JUM', SABTU: 'SAB', MINGGU: 'MIN',
}

/** "2.500.000" / "2500000" → 2500000 (rupiah bulat) */
function parseIntFmt(s: string): number {
  const v = Number(String(s).replace(/[^\d]/g, ''))
  return Number.isFinite(v) ? v : 0
}

/** "105.500,50" / "105500.5" → desimal (price point) */
function parseDecFmt(s: string): number {
  const v = parseFloat(String(s).trim().replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(v) && v >= 0 ? v : 0
}

/** ratio/persen: "7,5" / "7.5" → 7.5 (boleh desimal) */
function parseRatio(s: string): number {
  const v = parseFloat(String(s).trim().replace(',', '.'))
  return Number.isFinite(v) && v >= 0 ? v : 0
}

function fmtPct(n: number): string {
  if (!Number.isFinite(n) || n === 0) return '0%'
  const s = n < 10 ? n.toFixed(1) : Math.round(n).toString()
  return `${s.replace('.', ',')}%`
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  if (!y || !m) return month
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function OuCell({ v, money = true }: { v: number; money?: boolean }) {
  const txt = money ? rupiah(Math.abs(Math.round(v))) : angka(Math.abs(Math.round(v * 10) / 10))
  if (v === 0) return <span className="text-zinc-300 whitespace-nowrap">0</span>
  return (
    <span className={cx('font-semibold whitespace-nowrap', v > 0 ? 'text-emerald-300' : 'text-rose-400')}>
      {v > 0 ? '+' : '−'}{txt}
    </span>
  )
}

function AcvCell({ v }: { v: number }) {
  if (!v) return <span className="text-zinc-300">0%</span>
  return (
    <span className={cx('font-semibold whitespace-nowrap', v >= 100 ? 'text-emerald-300' : v >= 80 ? 'text-amber-300' : 'text-rose-400')}>
      {fmtPct(v)}
    </span>
  )
}

/** Baris pita WEEK — sel warnanya mengikuti grup kolom di header */
function WeekBand({ w, kumEnd }: { w: TargetWeek; kumEnd: number }) {
  return (
    <tr className="bg-white/8 border-y border-white/15">
      <td colSpan={3} className="px-3 py-2 font-extrabold text-white text-xs whitespace-nowrap">
        WEEK {w.week}
      </td>
      <td colSpan={6} className="px-2 py-2 text-right text-[10px] font-bold text-sky-200 bg-sky-500/10 whitespace-nowrap">
        TARGET {rupiah(Math.round(w.value))} · {angka(Math.round(w.qty))} pcs
      </td>
      <td colSpan={2} className="px-2 py-2 text-right text-[10px] font-bold text-rose-200 bg-rose-500/10 whitespace-nowrap">
        SALES {rupiah(Math.round(w.salesNetto))}
      </td>
      <td colSpan={2} className="px-2 py-2 text-right text-[10px] font-bold bg-emerald-500/10"><OuCell v={w.ou} /></td>
      <td colSpan={2} className="px-2 py-2 text-right text-[10px] font-bold bg-emerald-500/10">ACV <AcvCell v={w.acv} /></td>
      <td className="px-2 py-2 text-right text-[10px] font-bold"><OuCell v={kumEnd} /></td>
    </tr>
  )
}

type Tab = 'setting' | 'breakdown' | 'periode'

/** Tabel breakdown TARGET PERIODE EVENT — kolom sama dgn breakdown bulanan; discount read-only
 *  (discount per tanggal diubah di tab Breakdown bulan kalendar). Week = Monday-start urut
 *  dari awal periode (bisa lintas bulan). */
function PeriodeBreakdown({ p }: { p: TargetPeriodResponse }) {
  const t = p.totals
  return (
    <>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <StatCardMini label="TARGET PERIODE" value={rupiah(p.targetValue)} tone="red" />
        <StatCardMini label="SALES PERIODE" value={rupiah(t.salesNetto)} tone="red" />
        <StatCardMini label="ACV PERIODE" value={fmtPct(t.acv)} tone={t.acv >= 100 ? 'green' : t.acv >= 80 ? 'amber' : 'red'} />
        <StatCardMini label="SISA TARGET" value={rupiah(Math.max(0, Math.round(t.sisa)))} tone={t.sisa > 0 ? 'amber' : 'green'} />
      </div>
      <Card>
        <CardHeader
          title={`Breakdown Periode Event — ${tanggalID(p.from).slice(0, 6)} → ${tanggalID(p.to).slice(0, 6)} (${p.days.length} hari)`}
          desc={
            p.targetSource === 'periode'
              ? `Target harian = TARGET PERIODE × rasio hari ÷ jumlah kemunculan hari itu DALAM periode (Σ = Target Periode). QTY = value ÷ price point ${rupiah(t.pricePoint)}.`
              : 'TARGET PERIODE kosong — fallback: nilai harian dari target BULANAN bulan kalendar tiap tanggal. Isi Target Periode di kartu Periode Event utk sesuai periode.'
          }
        />
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full text-xs min-w-[1040px]">
            <thead className="sticky top-0 z-10">
              <tr>
                <th rowSpan={2} className="px-3 py-2 bg-zinc-800 text-white text-left w-14">HARI</th>
                <th rowSpan={2} className="px-2 py-2 bg-zinc-800 text-white text-left w-24">TGL</th>
                <th rowSpan={2} className="px-2 py-2 bg-zinc-800 text-white text-left w-28">DISCOUNT</th>
                <th colSpan={6} className="px-2 py-1.5 bg-sky-700 text-white text-center">TARGET</th>
                <th colSpan={2} className="px-2 py-1.5 bg-rose-700 text-white text-center">SALES</th>
                <th colSpan={2} className="px-2 py-1.5 bg-emerald-800 text-white text-center">O/U HARIAN</th>
                <th colSpan={2} className="px-2 py-1.5 bg-emerald-700 text-white text-center">ACV HARIAN</th>
                <th rowSpan={2} className="px-2 py-2 bg-zinc-800 text-white text-center">O/U<br />AKUMULASI</th>
              </tr>
              <tr className="text-[10px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">% PERIODE</th>
                <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">VALUE</th>
                <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">% HARIAN</th>
                <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">PAGI</th>
                <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">SIANG</th>
                <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">QTY</th>
                <th className="px-1.5 py-1.5 bg-rose-500/10 text-right">QTY</th>
                <th className="px-1.5 py-1.5 bg-rose-500/10 text-right">NETTO</th>
                <th className="px-1.5 py-1.5 bg-emerald-500/10 text-right">QTY</th>
                <th className="px-1.5 py-1.5 bg-emerald-500/10 text-right">NETTO</th>
                <th className="px-1.5 py-1.5 bg-emerald-500/10 text-right">QTY</th>
                <th className="px-1.5 py-1.5 bg-emerald-500/10 text-right">NETTO</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/8">
              {p.weeks.map((w) => {
                const wDays = p.days.filter((d) => d.week === w.week)
                const kumEnd = wDays[wDays.length - 1]?.kumOu ?? 0
                return (
                  <Fragment key={`pw${w.week}`}>
                    <WeekBand w={w} kumEnd={kumEnd} />
                    {wDays.map((d, di) => (
                      <tr key={d.date} className={cx('hover:bg-white/5', di % 2 === 1 && 'bg-white/[0.03]', d.salesQty > 0 && 'bg-rose-500/[0.04]')}>
                        <td className="px-3 py-1.5 font-bold text-zinc-200">{HARI_SHORT[d.hari] || d.hari}</td>
                        <td className="px-2 py-1.5 text-zinc-400 whitespace-nowrap">{tanggalID(d.date).slice(0, 6)}</td>
                        <td className="px-2 py-1.5 text-zinc-300 whitespace-nowrap">{d.discount || <span className="text-zinc-600">—</span>}</td>
                        <td className="px-1.5 py-1.5 text-right text-zinc-400">{fmtPct(d.ratio)}</td>
                        <td className="px-1.5 py-1.5 text-right font-semibold text-zinc-100 whitespace-nowrap">{d.value ? rupiah(Math.round(d.value)) : <span className="text-zinc-300">0</span>}</td>
                        <td className="px-1.5 py-1.5 text-right text-zinc-400">{fmtPct(d.pct)}</td>
                        <td className="px-1.5 py-1.5 text-right text-zinc-300 whitespace-nowrap">{d.pagi ? rupiah(Math.round(d.pagi)) : <span className="text-zinc-300">0</span>}</td>
                        <td className="px-1.5 py-1.5 text-right text-zinc-300 whitespace-nowrap">{d.siang ? rupiah(Math.round(d.siang)) : <span className="text-zinc-300">0</span>}</td>
                        <td className="px-1.5 py-1.5 text-right text-zinc-300">{d.qty ? angka(Math.round(d.qty)) : <span className="text-zinc-300">0</span>}</td>
                        <td className="px-1.5 py-1.5 text-right font-bold text-rose-300">{d.salesQty ? angka(d.salesQty) : <span className="text-zinc-300">0</span>}</td>
                        <td className="px-1.5 py-1.5 text-right font-bold text-rose-300 whitespace-nowrap">{d.salesNetto ? rupiah(Math.round(d.salesNetto)) : <span className="text-zinc-300">Rp 0</span>}</td>
                        <td className="px-1.5 py-1.5 text-right"><OuCell v={d.ouQty} money={false} /></td>
                        <td className="px-1.5 py-1.5 text-right"><OuCell v={d.ouNetto} /></td>
                        <td className="px-1.5 py-1.5 text-right"><AcvCell v={d.acvQty} /></td>
                        <td className="px-1.5 py-1.5 text-right"><AcvCell v={d.acvNetto} /></td>
                        <td className="px-1.5 py-1.5 text-right"><OuCell v={d.kumOu} /></td>
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-white/20 font-bold text-white">
                <td className="px-3 py-2" colSpan={3}>TOTAL</td>
                <td className="px-1.5 py-2 text-right text-zinc-400">100%</td>
                <td className="px-1.5 py-2 text-right">{rupiah(Math.round(t.value))}</td>
                <td className="px-1.5 py-2 text-right text-zinc-400">100%</td>
                <td className="px-1.5 py-2 text-right" colSpan={2}>{rupiah(Math.round(t.value))}</td>
                <td className="px-1.5 py-2 text-right">{angka(Math.round(t.qty))}</td>
                <td className="px-1.5 py-2 text-right text-rose-300">{angka(t.salesQty)}</td>
                <td className="px-1.5 py-2 text-right text-rose-300">{rupiah(t.salesNetto)}</td>
                <td className="px-1.5 py-2 text-right" colSpan={2}><OuCell v={t.ou} /></td>
                <td className="px-1.5 py-2 text-right" colSpan={2}><AcvCell v={t.acv} /></td>
                <td className="px-1.5 py-2 text-right"><OuCell v={t.ou} /></td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="px-4 py-2.5 text-[10px] text-zinc-500 border-t divider-glass">
          Week dinomori urut dari awal periode (Monday-start, bisa lintas bulan). Kolom DISCOUNT read-only — ubah discount per tanggal di tab Breakdown (bulan kalendar). SALES otomatis dari import penjualan.
        </div>
      </Card>
    </>
  )
}

export default function TargetPage() {
  const today = todayBangkokClient()
  const [month, setMonth] = useState(today.slice(0, 7))
  const [tab, setTab] = useState<Tab>('setting')
  const [data, setData] = useState<TargetMonthResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  // form setting target (string utk input)
  const [fValue, setFValue] = useState('0')
  const [fPP, setFPP] = useState('')
  const [fRatios, setFRatios] = useState<Record<string, string>>({})
  const [fPagi, setFPagi] = useState('40')
  const [fSiang, setFSiang] = useState('60')
  const [fMPagi, setFMPagi] = useState('60')
  const [fMSiang, setFMSiang] = useState('40')
  const [discounts, setDiscounts] = useState<Record<string, string>>({})
  const [dirty, setDirty] = useState(false)

  // SETTING PERIODE EVENT (DB — sinkron semua perangkat; dipakai Report Omset & Panel Report Gambar)
  const [pSetting, setPSetting] = useState<TargetPeriodSetting | null>(null)
  const [pBreakdown, setPBreakdown] = useState<TargetPeriodResponse | null>(null)
  const [pStart, setPStart] = useState('')
  const [pEnd, setPEnd] = useState('')
  const [pTarget, setPTarget] = useState('0')
  const [pSaving, setPSaving] = useState(false)
  const [pLoading, setPLoading] = useState(true)

  const { toast } = useToast()

  const apply = useCallback((r: TargetMonthResponse) => {
    setData(r)
    setFValue(r.config.value ? String(r.config.value) : '0')
    setFPP(r.config.pricePoint ? String(r.config.pricePoint) : '')
    setFRatios(Object.fromEntries(DAY_ORDER.map((d) => [d, String(r.config.ratios[d] ?? 0)])))
    setFPagi(String(r.config.pagi ?? 40))
    setFSiang(String(r.config.siang ?? 60))
    setFMPagi(String(r.config.mingguPagi ?? 60))
    setFMSiang(String(r.config.mingguSiang ?? 40))
    setDiscounts(r.config.discounts || {})
  }, [])

  const load = useCallback((m: string, silent = false) => {
    if (!silent) setLoading(true)
    api<TargetMonthResponse>(`/api/target?month=${m}`)
      .then(apply)
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setLoading(false))
  }, [apply, toast])

  useEffect(() => { load(month) }, [month, load]) // eslint-disable-line react-hooks/exhaustive-deps

  // SETTING PERIODE EVENT — muat sekali saat halaman dibuka (setting + breakdown)
  const loadPeriod = useCallback((silent = false) => {
    if (!silent) setPLoading(true)
    api<{ setting: TargetPeriodSetting; breakdown: TargetPeriodResponse | null }>('/api/target-period')
      .then((r) => {
        setPSetting(r.setting)
        setPBreakdown(r.breakdown)
        setPStart(r.setting.startDate || '')
        setPEnd(r.setting.endDate || '')
        setPTarget(r.setting.targetValue ? String(r.setting.targetValue) : '0')
      })
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setPLoading(false))
  }, [toast])

  useEffect(() => { loadPeriod() }, [loadPeriod])

  const savePeriod = useCallback(async () => {
    setPSaving(true)
    try {
      await api('/api/target-period', {
        method: 'POST',
        body: JSON.stringify({ startDate: pStart, endDate: pEnd, targetValue: parseIntFmt(pTarget) }),
      })
      toast('Periode event tersimpan — Report Omset langsung ikut (sinkron semua perangkat)', 'ok')
      loadPeriod(true)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setPSaving(false)
    }
  }, [pStart, pEnd, pTarget, loadPeriod, toast])

  const buildConfig = useCallback((): TargetConfig => ({
    value: parseIntFmt(fValue),
    pricePoint: parseDecFmt(fPP),
    ratios: Object.fromEntries(DAY_ORDER.map((d) => [d, parseRatio(fRatios[d] || '0')])),
    pagi: parseRatio(fPagi),
    siang: parseRatio(fSiang),
    mingguPagi: parseRatio(fMPagi),
    mingguSiang: parseRatio(fMSiang),
    discounts,
  }), [fValue, fPP, fRatios, fPagi, fSiang, fMPagi, fMSiang, discounts])

  const save = useCallback(async (silent = false) => {
    setSaving(true)
    try {
      const cfg = buildConfig()
      await api('/api/target', { method: 'POST', body: JSON.stringify({ month, config: cfg, silent }) })
      if (!silent) toast(`Setting target tersimpan — VALUE ${rupiah(cfg.value)}`, 'ok')
      const r = await api<TargetMonthResponse>(`/api/target?month=${month}`)
      setData(r)
      setDiscounts(r.config.discounts || {})
      setDirty(false)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setSaving(false)
    }
  }, [month, buildConfig, toast])

  // AUTO-SAVE: 1,2 detik setelah terakhir mengubah field apa pun → tidak ada lagi
  // "sudah isi VALUE tapi lupa tekan Simpan" (penyebab target "tidak terbaca" di Report Omset)
  useEffect(() => {
    if (!dirty) return
    const t = setTimeout(() => { void save(true) }, 1200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, fValue, fPP, fRatios, fPagi, fSiang, fMPagi, fMSiang, discounts])

  const monthLabel = (() => {
    const [y, m] = month.split('-')
    return `${BULAN[Number(m) - 1] || m} ${y}`
  })()

  const t = data?.totals
  const ppEff = t?.pricePoint || 0
  const qtyTarget = ppEff > 0 ? parseIntFmt(fValue) / ppEff : 0
  const ratioSum = DAY_ORDER.reduce((s, d) => s + parseRatio(fRatios[d] || '0'), 0)
  const ratioOk = Math.abs(ratioSum - 100) < 0.01
  const days = data?.days || []
  const weeks = data?.weeks || []
  const firstDay = days[0]

  const setRatio = (d: string, v: string) => {
    setFRatios((c) => ({ ...c, [d]: v }))
    setDirty(true)
  }
  const presetDefault = () => {
    setFRatios(Object.fromEntries(DAY_ORDER.map((d) => [d, String(DEFAULT_RATIOS[d])])))
    setDirty(true)
  }
  const presetRata = () => {
    setFRatios(Object.fromEntries(DAY_ORDER.map((d) => [d, '14.29'])))
    setDirty(true)
  }

  return (
    <div className="space-y-4">
      {/* ===== HEADER: judul + aksi ===== */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg md:text-xl font-extrabold text-white">Target Bulanan</h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Breakdown target pop up — VALUE manual, QTY = VALUE ÷ PRICE POINT, rasio per hari, achievement otomatis dari penjualan
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button variant="secondary" onClick={() => window.open(`/api/export?type=sales&month=${month}`, '_blank')} title="Export penjualan + summary + achievement target">
            <Icon name="download" className="w-4 h-4" /> Export
          </Button>
          <Button onClick={() => save(false)} disabled={saving}>
            <Icon name="check" className="w-4 h-4" /> {saving ? 'Menyimpan…' : 'Simpan Target'}
          </Button>
        </div>
      </div>

      {/* ===== KONTROL BULAN ===== */}
      <Card className="p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs font-semibold text-zinc-300 block mb-1">Bulan</label>
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        <div className="flex gap-1.5">
          <Button variant="secondary" onClick={() => setMonth(shiftMonth(month, -1))} title="Bulan sebelumnya" className="px-3">
            <Icon name="minus" className="w-4 h-4" />
          </Button>
          <Button variant="secondary" onClick={() => setMonth(today.slice(0, 7))} title="Bulan ini" className="px-3">
            <Icon name="home" className="w-4 h-4" />
          </Button>
          <Button variant="secondary" onClick={() => setMonth(shiftMonth(month, 1))} title="Bulan berikutnya" className="px-3">
            <Icon name="plus" className="w-4 h-4" />
          </Button>
        </div>
        <Button variant="secondary" onClick={() => load(month)}>
          <Icon name="refresh" className="w-4 h-4" /> Refresh
        </Button>
        <div className="flex-1" />
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400 pb-1">
          {t && (
            <Badge tone={ratioOk ? 'green' : 'amber'}>Rasio {fmtPct(ratioSum)}</Badge>
          )}
          {/* status target tersimpan — biar kelihatan VALUE-nya benar-benar masuk */}
          {t && (data?.config.value || 0) > 0 && !dirty && (
            <Badge tone="blue">Tersimpan: Rp {angka(data?.config.value)}</Badge>
          )}
          {t && (data?.config.value || 0) === 0 && !dirty && (
            <Badge tone="amber">VALUE belum diisi</Badge>
          )}
          <span>{monthLabel}{t ? ` · ${t.daysData} hari ada penjualan` : ' · memuat…'}</span>
          {dirty && <Badge tone="amber">Menyimpan otomatis…</Badge>}
        </div>
      </Card>

      {/* ===== PERIODE EVENT — SETTING REPORT OMSET (DB, sinkron semua perangkat) ===== */}
      <Card>
        <CardHeader
          title="Periode Event — Setting Report Omset (sinkron semua perangkat)"
          desc="Mulai/Selesai + Target utk SELURUH pop up — dipakai Panel Report Gambar di tab Validasi: Target Today, Target Event Pop Up, Achievment & Forecast ikut periode ini. Tersimpan di DB, bukan per perangkat."
        />
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Mulai Periode</label>
              <Input type="date" value={pStart} onChange={(e) => setPStart(e.target.value)} className="w-40" />
            </div>
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Selesai Periode</label>
              <Input type="date" value={pEnd} onChange={(e) => setPEnd(e.target.value)} className="w-40" />
            </div>
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Target Periode (Rp)</label>
              <Input inputMode="numeric" value={pTarget} onChange={(e) => setPTarget(e.target.value)} className="w-44 text-right font-bold" placeholder="mis. 130000000" />
            </div>
            <Button onClick={() => savePeriod()} disabled={pSaving}>
              <Icon name="check" className="w-4 h-4" /> {pSaving ? 'Menyimpan…' : 'Simpan Periode'}
            </Button>
            {pStart && pEnd && pEnd < pStart && (
              <span className="text-[11px] text-amber-300 pb-1.5">Selesai lebih awal dari Mulai — dicek ulang ya</span>
            )}
          </div>
          <div className="text-[11px] text-zinc-400 leading-5">
            Target Periode disebar ke tiap hari pakai <b className="text-zinc-200">rasio hari</b> (Senin–Minggu dari Setting Target) dengan penyebut = jumlah hari itu dalam periode — total tepat = Target Periode.
            Selesai kosong → otomatis s/d akhir bulan Mulai. Target kosong → fallback Σ target harian bulanan dalam periode.
            Kosongkan <b className="text-zinc-200">Mulai Periode</b> + Simpan → report kembali ikut bulan kalendar. Detail harian ada di tab <b className="text-zinc-200">Periode Event</b>.
          </div>
          {pSetting && pSetting.startDate && pBreakdown && (
            <div className="text-xs text-zinc-300">
              Aktif sekarang: <b className="text-emerald-300">{tanggalID(pBreakdown.from).slice(0, 6)} → {tanggalID(pBreakdown.to).slice(0, 6)}</b> · {pBreakdown.days.length} hari · Target {rupiah(pBreakdown.targetValue)}
              {pBreakdown.targetSource === 'bulanan' ? ' (fallback bulanan — Target Periode kosong)' : ''}
            </div>
          )}
        </div>
      </Card>

      {/* ===== TAB: Setting Target / Breakdown & Achievement / Periode Event ===== */}
      <div className="inline-flex rounded-xl overflow-hidden border border-white/12 w-full sm:w-auto">
        <button
          type="button"
          onClick={() => setTab('setting')}
          className={cx(
            'flex-1 sm:flex-none px-4 py-2 text-xs font-bold transition-colors',
            tab === 'setting' ? 'bg-rose-600 text-white' : 'bg-white/5 text-zinc-300 hover:bg-white/10',
          )}
        >
          <Icon name="target" className="w-4 h-4 inline mr-1 -mt-0.5" /> Setting Target
        </button>
        <button
          type="button"
          onClick={() => setTab('breakdown')}
          className={cx(
            'flex-1 sm:flex-none px-4 py-2 text-xs font-bold transition-colors',
            tab === 'breakdown' ? 'bg-sky-600 text-white' : 'bg-white/5 text-zinc-300 hover:bg-white/10',
          )}
        >
          <Icon name="chart" className="w-4 h-4 inline mr-1 -mt-0.5" /> Breakdown &amp; Achievement
        </button>
        <button
          type="button"
          onClick={() => setTab('periode')}
          className={cx(
            'flex-1 sm:flex-none px-4 py-2 text-xs font-bold transition-colors',
            tab === 'periode' ? 'bg-emerald-600 text-white' : 'bg-white/5 text-zinc-300 hover:bg-white/10',
          )}
        >
          <Icon name="clock" className="w-4 h-4 inline mr-1 -mt-0.5" /> Periode Event
        </button>
      </div>

      {loading && !data ? (
        <LogoLoader label="Memuat target bulanan…" />
      ) : tab === 'setting' ? (
        <>
          {/* ===== 1. VALUE + PRICE POINT + ringkasan ===== */}
          <Card>
            <CardHeader
              title={`Target Utama — ${monthLabel}`}
              desc="Isi VALUE manual — tersimpan OTOMATIS ke DB. QTY = VALUE ÷ PRICE POINT · ACV & realisasi mengikuti penjualan bulan ini."
            />
            <div className="p-4 space-y-4">
              {/* VALUE — input besar, hero */}
              <div className="rounded-2xl bg-gradient-to-b from-rose-500/15 to-transparent border border-rose-400/25 p-4">
                <label className="text-xs font-bold uppercase tracking-wide text-rose-200/90 block mb-2">VALUE — Target Omset Bulanan (Rp)</label>
                <Input
                  inputMode="numeric"
                  value={fValue}
                  onChange={(e) => { setFValue(e.target.value); setDirty(true) }}
                  className="text-2xl md:text-3xl font-extrabold text-white w-full text-center tracking-wide"
                  placeholder="contoh 300000000"
                />
                <div className="text-[11px] text-zinc-300 mt-2 text-center">
                  {(data?.config.value || 0) > 0
                    ? <>Tersimpan di server: <b className="text-emerald-300">Rp {angka(data?.config.value)}</b> — dipakai Report Omset, panel gambar &amp; export.</>
                    : 'Belum tersimpan — isi VALUE, otomatis tersimpan 1 detik setelah selesai mengetik.'}
                </div>
              </div>

              {/* price point + qty */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-white/12 bg-white/5 p-4">
                  <label className="text-xs font-bold uppercase tracking-wide text-zinc-400 block mb-2">PRICE POINT (Rp)</label>
                  <Input
                    inputMode="decimal"
                    value={fPP}
                    onChange={(e) => { setFPP(e.target.value); setDirty(true) }}
                    placeholder="otomatis"
                    className="text-lg font-bold w-full"
                  />
                  {data && data.autoPricePoint > 0 && (
                    <button
                      type="button"
                      className="block w-full text-left text-[11px] text-sky-300 mt-2 hover:underline leading-5"
                      onClick={() => { setFPP(String(Math.round(data.autoPricePoint))); setDirty(true) }}
                    >
                      pakai otomatis dari penjualan bulan ini: Rp {Math.round(data.autoPricePoint).toLocaleString('id-ID')}
                    </button>
                  )}
                </div>
                <div className="rounded-2xl border border-white/12 bg-white/5 p-4">
                  <label className="text-xs font-bold uppercase tracking-wide text-zinc-400 block mb-2">TARGET QTY</label>
                  <div className="text-2xl font-extrabold text-white">{ppEff > 0 ? `${angka(Math.round(qtyTarget))} pcs` : '—'}</div>
                  <div className="text-[11px] text-zinc-500 mt-1">{ppEff > 0 ? `VALUE ÷ PRICE POINT (${rupiah(ppEff)})` : 'isi PRICE POINT dulu untuk melihat QTY'}</div>
                </div>
              </div>

              {/* realisasi: netto / sisa / acv */}
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                <StatCardMini label="NETTO (Sales Bulan Ini)" value={t ? rupiah(t.salesNetto) : 'Rp 0'} tone="red" />
                <StatCardMini label="SISA TARGET" value={t ? rupiah(Math.max(0, Math.round(t.sisa))) : 'Rp 0'} tone={(t?.sisa || 0) > 0 ? 'amber' : 'green'} />
                <StatCardMini label="ACV BULANAN" value={t ? fmtPct(t.acv) : '0%'} tone={(t?.acv || 0) >= 100 ? 'green' : (t?.acv || 0) >= 80 ? 'amber' : 'red'} />
              </div>
              {t && t.value > 0 && (
                <div>
                  <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={cx('h-full rounded-full', t.acv >= 100 ? 'bg-emerald-500' : t.acv >= 80 ? 'bg-amber-400' : 'bg-rose-500')}
                      style={{ width: `${Math.min(100, Math.max(0, t.acv))}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-zinc-500 mt-1">Realisasi vs target bulan ini — ACV = SALES ÷ TARGET × 100%</div>
                </div>
              )}
            </div>
          </Card>

          {/* ===== 2. RASIO HARI & PEMBAGIAN PAGI/SIANG (satu kartu) ===== */}
          <Card>
            <CardHeader
              title="Rasio Hari & Pembagian Pagi/Siang"
              desc="Rasio = share VALUE per hari (total harus 100% — nilai harian = VALUE × rasio ÷ jumlah hari tsb dalam bulan). Pagi/Siang = pembagian target tiap hari — MINGGU punya rasio sendiri."
            />
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-7 gap-1.5 md:gap-2">
                {DAY_ORDER.map((d) => (
                  <div key={d} className="min-w-0">
                    <label className="block text-center text-[10px] font-bold text-zinc-400 mb-1">{HARI_SHORT[d]}</label>
                    <Input
                      inputMode="decimal"
                      value={fRatios[d] ?? '0'}
                      onChange={(e) => setRatio(d, e.target.value)}
                      className="w-full min-w-0 text-center px-1 py-2 text-xs md:text-sm font-semibold"
                      aria-label={`Rasio ${d}`}
                    />
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className={cx('text-xs font-bold', ratioOk ? 'text-emerald-300' : 'text-amber-300')}>
                  Total: {fmtPct(ratioSum)} {ratioOk ? '— CLOP' : '— harus 100%'}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={presetDefault} title="Isi rasio default template (7,5/7,5/7,5/9,5/16/29/23)">Preset Default</Button>
                  <Button size="sm" variant="secondary" onClick={presetRata} title="Semua hari sama (14,29%)">Rata Sama</Button>
                  <button
                    type="button"
                    className="text-[11px] text-sky-300 hover:underline self-center"
                    onClick={() => { setFRatios(Object.fromEntries(DAY_ORDER.map((d) => [d, '0']))); setDirty(true) }}
                  >
                    reset semua
                  </button>
                </div>
              </div>

              <div className="border-t divider-glass pt-4">
                <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400 mb-2">Pembagian Target Harian — Pagi / Siang (%)</div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <label className="text-xs text-zinc-300 block">
                    PAGI (%)
                    <Input inputMode="decimal" value={fPagi} onChange={(e) => { setFPagi(e.target.value); setDirty(true) }} className="w-full mt-1" />
                  </label>
                  <label className="text-xs text-zinc-300 block">
                    SIANG (%)
                    <Input inputMode="decimal" value={fSiang} onChange={(e) => { setFSiang(e.target.value); setDirty(true) }} className="w-full mt-1" />
                  </label>
                  <label className="text-xs text-zinc-300 block">
                    MINGGU PAGI (%)
                    <Input inputMode="decimal" value={fMPagi} onChange={(e) => { setFMPagi(e.target.value); setDirty(true) }} className="w-full mt-1" />
                  </label>
                  <label className="text-xs text-zinc-300 block">
                    MINGGU SIANG (%)
                    <Input inputMode="decimal" value={fMSiang} onChange={(e) => { setFMSiang(e.target.value); setDirty(true) }} className="w-full mt-1" />
                  </label>
                </div>
                <div className="text-[10px] text-zinc-500 mt-2">
                  Default: PAGI 40 · SIANG 60 · MINGGU PAGI 60 · MINGGU SIANG 40 (sesuai template).
                </div>
              </div>
            </div>
          </Card>

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="text-[11px] text-zinc-500 leading-5 max-w-2xl">
              <b className="text-zinc-400">Rumus:</b> QTY = VALUE ÷ PRICE POINT · Nilai harian = VALUE × (% hari) ÷ jumlah hari tsb dalam bulan ·
              O/U = SALES − TARGET · ACV = SALES ÷ TARGET × 100% · SISA TARGET = VALUE − realisasi. Semua setting tersimpan otomatis ke DB.
            </div>
            {dirty && <Badge tone="amber">Ada perubahan — menyimpan otomatis…</Badge>}
          </div>
        </>
      ) : tab === 'breakdown' ? (
        <>
          {/* ===== BREAKDOWN MINGGUAN ===== */}
          <Card>
            <CardHeader
              title={`Breakdown Target & Achievement — ${monthLabel}`}
              desc="SALES otomatis dari import penjualan. O/U HARIAN = SALES − TARGET · ACV = SALES ÷ TARGET · O/U AKUMULASI = kumulatif selisih netto dalam bulan."
            />
            <div className="overflow-x-auto scrollbar-thin">
              <table className="w-full text-xs min-w-[1040px]">
                <thead className="sticky top-0 z-10">
                  <tr>
                    <th rowSpan={2} className="px-3 py-2 bg-zinc-800 text-white text-left w-14">HARI</th>
                    <th rowSpan={2} className="px-2 py-2 bg-zinc-800 text-white text-left w-24">TGL</th>
                    <th rowSpan={2} className="px-2 py-2 bg-zinc-800 text-white text-left w-28">DISCOUNT</th>
                    <th colSpan={6} className="px-2 py-1.5 bg-sky-700 text-white text-center">TARGET</th>
                    <th colSpan={2} className="px-2 py-1.5 bg-rose-700 text-white text-center">SALES</th>
                    <th colSpan={2} className="px-2 py-1.5 bg-emerald-800 text-white text-center">O/U HARIAN</th>
                    <th colSpan={2} className="px-2 py-1.5 bg-emerald-700 text-white text-center">ACV HARIAN</th>
                    <th rowSpan={2} className="px-2 py-2 bg-zinc-800 text-white text-center">O/U<br />AKUMULASI</th>
                  </tr>
                  <tr className="text-[10px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                    <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">% WEEK</th>
                    <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">VALUE</th>
                    <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">% HARIAN</th>
                    <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">PAGI</th>
                    <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">SIANG</th>
                    <th className="px-1.5 py-1.5 bg-sky-500/10 text-right">QTY</th>
                    <th className="px-1.5 py-1.5 bg-rose-500/10 text-right">QTY</th>
                    <th className="px-1.5 py-1.5 bg-rose-500/10 text-right">NETTO</th>
                    <th className="px-1.5 py-1.5 bg-emerald-500/10 text-right">QTY</th>
                    <th className="px-1.5 py-1.5 bg-emerald-500/10 text-right">NETTO</th>
                    <th className="px-1.5 py-1.5 bg-emerald-500/10 text-right">QTY</th>
                    <th className="px-1.5 py-1.5 bg-emerald-500/10 text-right">NETTO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/8">
                  {weeks.map((w) => {
                    const wDays = days.filter((d) => d.week === w.week)
                    const kumEnd = wDays[wDays.length - 1]?.kumOu ?? 0
                    return (
                      <Fragment key={`w${w.week}`}>
                        <WeekBand w={w} kumEnd={kumEnd} />
                        {wDays.map((d, di) => (
                          <tr key={d.date} className={cx('hover:bg-white/5', di % 2 === 1 && 'bg-white/[0.03]', d.salesQty > 0 && 'bg-rose-500/[0.04]')}>
                            <td className="px-3 py-1.5 font-bold text-zinc-200">{HARI_SHORT[d.hari] || d.hari}</td>
                            <td className="px-2 py-1.5 text-zinc-400 whitespace-nowrap">{tanggalID(d.date).slice(0, 6)}</td>
                            <td className="px-2 py-1.5">
                              <input
                                value={discounts[d.date] || ''}
                                onChange={(e) => { setDiscounts((c) => ({ ...c, [d.date]: e.target.value })); setDirty(true) }}
                                onBlur={() => { if (dirty) void save(true) }}
                                placeholder="isi discount…"
                                className="glass-input w-24 px-2 py-1 text-[11px]"
                              />
                            </td>
                            <td className="px-1.5 py-1.5 text-right text-zinc-400">{fmtPct(d.ratio)}</td>
                            <td className="px-1.5 py-1.5 text-right font-semibold text-zinc-100 whitespace-nowrap">{d.value ? rupiah(Math.round(d.value)) : <span className="text-zinc-300">0</span>}</td>
                            <td className="px-1.5 py-1.5 text-right text-zinc-400">{fmtPct(d.pct)}</td>
                            <td className="px-1.5 py-1.5 text-right text-zinc-300 whitespace-nowrap">{d.pagi ? rupiah(Math.round(d.pagi)) : <span className="text-zinc-300">0</span>}</td>
                            <td className="px-1.5 py-1.5 text-right text-zinc-300 whitespace-nowrap">{d.siang ? rupiah(Math.round(d.siang)) : <span className="text-zinc-300">0</span>}</td>
                            <td className="px-1.5 py-1.5 text-right text-zinc-300">{d.qty ? angka(Math.round(d.qty)) : <span className="text-zinc-300">0</span>}</td>
                            <td className="px-1.5 py-1.5 text-right font-bold text-rose-300">{d.salesQty ? angka(d.salesQty) : <span className="text-zinc-300">0</span>}</td>
                            <td className="px-1.5 py-1.5 text-right font-bold text-rose-300 whitespace-nowrap">{d.salesNetto ? rupiah(Math.round(d.salesNetto)) : <span className="text-zinc-300">Rp 0</span>}</td>
                            <td className="px-1.5 py-1.5 text-right"><OuCell v={d.ouQty} money={false} /></td>
                            <td className="px-1.5 py-1.5 text-right"><OuCell v={d.ouNetto} /></td>
                            <td className="px-1.5 py-1.5 text-right"><AcvCell v={d.acvQty} /></td>
                            <td className="px-1.5 py-1.5 text-right"><AcvCell v={d.acvNetto} /></td>
                            <td className="px-1.5 py-1.5 text-right"><OuCell v={d.kumOu} /></td>
                          </tr>
                        ))}
                      </Fragment>
                    )
                  })}
                </tbody>
                {t && (
                  <tfoot>
                    <tr className="border-t-2 border-white/20 font-bold text-white">
                      <td className="px-3 py-2" colSpan={3}>TOTAL</td>
                      <td className="px-1.5 py-2 text-right text-zinc-400">100%</td>
                      <td className="px-1.5 py-2 text-right">{rupiah(Math.round(t.value))}</td>
                      <td className="px-1.5 py-2 text-right text-zinc-400">100%</td>
                      <td className="px-1.5 py-2 text-right" colSpan={2}>{rupiah(Math.round(t.value))}</td>
                      <td className="px-1.5 py-2 text-right">{angka(Math.round(t.qty))}</td>
                      <td className="px-1.5 py-2 text-right text-rose-300">{angka(t.salesQty)}</td>
                      <td className="px-1.5 py-2 text-right text-rose-300">{rupiah(t.salesNetto)}</td>
                      <td className="px-1.5 py-2 text-right" colSpan={2}><OuCell v={t.ou} /></td>
                      <td className="px-1.5 py-2 text-right" colSpan={2}><AcvCell v={t.acv} /></td>
                      <td className="px-1.5 py-2 text-right"><OuCell v={t.ou} /></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {firstDay && !t?.daysData && (
              <div className="px-4 py-3 text-xs text-zinc-400">
                Belum ada penjualan bulan ini — kolom SALES akan terisi otomatis setelah Excel penjualan diimport &amp; diterapkan di halaman Penjualan.
              </div>
            )}
            {firstDay && (
              <div className="px-4 py-2.5 text-[10px] text-zinc-500 border-t divider-glass">
                Geser tabel ke samping bila kolom terpotong di layar kecil — di desktop semua 16 kolom tampil penuh. Isi kolom DISCOUNT langsung di tabel; tersimpan otomatis.
              </div>
            )}
          </Card>
        </>
      ) : (
        <>
          {/* ===== BREAKDOWN PERIODE EVENT ===== */}
          {pLoading ? (
            <LogoLoader label="Memuat target periode…" />
          ) : !pSetting?.startDate ? (
            <Card className="p-4 text-sm text-zinc-300 leading-6">
              Belum ada setting periode event — isi <b>Mulai Periode</b> (+ Selesai &amp; Target Periode) di kartu <b>Periode Event</b> di atas, lalu tekan <b>Simpan Periode</b>.
              Breakdown harian periode (rasio hari, pagi/siang, SALES, O/U, ACV) tampil di sini setelahnya.
            </Card>
          ) : pBreakdown ? (
            <PeriodeBreakdown p={pBreakdown} />
          ) : (
            <Card className="p-4 text-sm text-zinc-300">Setting periode belum lengkap — cek Mulai Periode di kartu Periode Event.</Card>
          )}
        </>
      )}
    </div>
  )
}
