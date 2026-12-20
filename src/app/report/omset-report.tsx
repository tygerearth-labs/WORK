'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, angka, fitValueCls, Badge, Button, Card, CardHeader, Icon, Input, cx, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import OmsetImagePanel from './omset-image'
import type { OmsetReportResponse } from '@/lib/types'

/**
 * QUICK REPORT OMSET — muncul di tab Validasi ketika status validasi CLOP.
 *
 * Isi mengikuti template report WhatsApp user (DETAIL REPORT / BASKET SIZE /
 * PENJUALAN PRODUK / OMSET / REKAP STOCK DAN DATA / REKAP PENJUALAN) + panel
 * ringkas ala Excel (QTY, BRUTTO/NETTO, TARGET TODAY, ACHIEVMENT, SALES POP UP,
 * AVERAGE, FORECAST, ACV FORECAST). Tombol COPY menghasilkan teks siap tempel
 * ke WhatsApp (format *tebal* WhatsApp, tab pemisah label–nilai).
 */

const EVENT_KEY = 'wn_omset_event_name'
const PERIOD_START_KEY = 'wn_omset_period_start'
const PERIOD_END_KEY = 'wn_omset_period_end'
const PERIOD_TARGET_KEY = 'wn_omset_period_target'
const DEFAULT_EVENT = 'EVENT POP UP LIPPO FS PALANGKARAYA'

const BULAN_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const SEP = '='.repeat(32)

const fmtInt = (v: number): string => new Intl.NumberFormat('id-ID').format(Math.round(v))
const rp = (v: number): string => `Rp.${fmtInt(v)}`
/** utk Tunai Modal (boleh minus): minus ditulis eksplisit "Rp.-500.000" supaya jelas uang keluar */
const rpSigned = (v: number): string => (v < 0 ? `Rp.-${fmtInt(-v)}` : rp(v))
const dec = (v: number): string => v.toFixed(2).replace('.', ',')
const pct = (v: number | null | undefined): string => (v == null ? '#DIV/0!' : `${Math.round(v)}%`)
const rpOrDiv = (v: number | null | undefined): string => (v == null ? '#DIV/0!' : rp(v))
/** Price Point / Buying Power: tampil "000" saat kosong, ribuan Indonesia saat terisi (sesuai template) */
const ppTxt = (v: number): string => (v ? fmtInt(v) : '000')
const tglLabel = (date: string): string => {
  const [y, m, d] = date.split('-')
  return `${d}-${BULAN_EN[Number(m) - 1] || m}-${y}`
}
const periodeLabel = (date: string): string => {
  const [, m, d] = date.split('-')
  return `01 - ${d} ${BULAN_EN[Number(m) - 1] || m}`
}
/** label rentang pendek: "01 - 20 Dec" (sama bulan) / "26 Dec - 05 Jan" (lintas bulan) */
const rangeLabel = (a: string, b: string): string => {
  const [, am, ad] = a.split('-')
  const [, bm, bd] = b.split('-')
  const ma = BULAN_EN[Number(am) - 1] || am
  const mb = BULAN_EN[Number(bm) - 1] || bm
  const da = String(Number(ad))
  const db = String(Number(bd))
  return am === bm && a.slice(0, 4) === b.slice(0, 4) ? `${da} - ${db} ${mb}` : `${da} ${ma} - ${db} ${mb}`
}

// target/forecast EFEKTIF = periode event (setting Mulai/Selesai/Target Periode) bila diset,
// else bulan kalendar — dipakai tile "target event & forecast" + warning target kosong
const effTarget = (d: OmsetReportResponse): number => (d.eventPeriod ? d.eventPeriod.targetValue : d.period.eventTarget)
const effNetto = (d: OmsetReportResponse): number => (d.eventPeriod ? d.eventPeriod.netto : d.period.netto)
const effForecast = (d: OmsetReportResponse): number => (d.eventPeriod ? d.eventPeriod.forecast : d.period.forecast)
const effAcvForecast = (d: OmsetReportResponse): number | null => (d.eventPeriod ? d.eventPeriod.acvForecast : d.period.acvForecast)

function buildReportText(r: OmsetReportResponse, eventName: string): string {
  const tgl = tglLabel(r.date)
  const d = r.day
  const g = r.grand
  const p = r.period
  const L: string[] = []

  L.push(`*DETAIL REPORT* *${tgl}*`)
  L.push(SEP)
  L.push(eventName)
  L.push('')
  L.push(`*BASKET SIZE* *${tgl}*`)
  L.push(SEP)
  L.push('')
  L.push(`Visitor :\t${fmtInt(d.in)}`)
  L.push(`Buy :\t${fmtInt(d.buy)}`)
  L.push(`No Buy :\t${fmtInt(d.noBuy)}`)
  L.push(`Basket Size :\t${dec(d.basketSize)}`)
  L.push(`Price Point :\t${ppTxt(d.pricePoint)}`)
  L.push(`Buying Power :\t${ppTxt(d.buyingPower)}`)
  L.push(`Convertion Rate :\t${Math.round(d.conversion)}%`)
  L.push(`Penyebaran Katalog Hari Ini :\t${fmtInt(d.katalog)}`)
  L.push('')
  L.push(`*PENJUALAN PRODUK* *${tgl}*`)
  L.push(SEP)
  L.push('')
  L.push(`Qty :\t${fmtInt(d.qty)} Pcs`)
  L.push(`Amount :\t${rp(d.bruto)}`)
  L.push(`Discount :\t${rp(d.disc)}`)
  L.push(`Netto :\t${rp(d.nettoTotal)}`)
  L.push(`Netto (Diluar Spbond) :\t${rp(d.netto)}`)
  L.push(`Target Harian :\t${rp(d.targetValue)}`)
  L.push(`Acv :\t${pct(d.acv)}`)
  L.push('')
  L.push(`*OMSET* *${tgl}*`)
  L.push(SEP)
  L.push('')
  L.push(`Debit BRI :\t${rp(d.debit)}`)
  L.push(`QRIS BRI :\t${rp(d.qris)}`)
  L.push(`Tunai :\t${rp(d.tunai)}`)
  // Tunai Modal — nilai MANUAL box kanan validasi (boleh minus, mis. −500.000);
  // fisik box kiri otomatis menyesuaikan box manual ini.
  L.push(`Tunai Modal :\t${rpSigned(d.modalTotal)}`)
  L.push('')
  L.push(`*REKAP STOCK DAN DATA ${tgl}*`)
  L.push(SEP)
  L.push('')
  L.push(`Stock Awal Hari Ini :\t${fmtInt(d.stockAwal)} Pcs`)
  L.push(`Barang Masuk :\t${fmtInt(d.masuk)} Pcs`)
  L.push(`Barang Keluar :\t${fmtInt(d.keluar)} Pcs`)
  L.push(`Penjualan :\t${fmtInt(d.penjualan)} Pcs`)
  L.push(`Stock Akhir :\t${fmtInt(d.stockAkhir)} Pcs`)
  L.push(`Konversi :\t${rp(d.konversi)}`)
  L.push('')
  L.push(`Grand Total Visitor :\t${fmtInt(g.visitor)}`)
  L.push(`Grand Total Buy :\t${fmtInt(g.buy)}`)
  L.push(`Grand Total No Buy :\t${fmtInt(g.noBuy)}`)
  L.push('')
  L.push(`*REKAP PENJUALAN DARI TANGGAL ${periodeLabel(r.date)}*`)
  L.push(SEP)
  L.push('')
  L.push(`Total Qty :\t${fmtInt(p.qty)} Pcs`)
  L.push(`Total Amount :\t${rp(p.bruto)}`)
  L.push(`Total Discount :\t${rp(p.disc)}`)
  L.push(`Total Netto :\t${rp(p.nettoTotal)}`)
  L.push(`Total Netto (Diluar Spbond) :\t${rp(p.netto)}`)
  L.push('')
  // Baris target & ACV = basis TARGET BULANAN (bulan penuh, dari halaman Target):
  //   Target Qty    = target QTY bulanan        → Acv Qty    = Total Qty ÷ Target Qty bulanan × 100
  //   Target Settle = target Settle BULANAN     → Acv Settle = Total Netto (Settle) ÷ Target bulanan × 100
  L.push(`Target Qty :\t${fmtInt(p.targetQtyMonth)} Pcs`)
  L.push(`Target Settle :\t${rp(p.eventTarget)}`)
  L.push(`Acv Qty :\t${pct(p.acvQty)}`)
  L.push(`Acv Settle :\t${pct(p.acvSettle)}`)
  L.push(`Average :\t${rpOrDiv(p.average)}`)
  return L.join('\n')
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'amber' | 'green' | 'blue' | 'rose'; big?: boolean }) {
  // Angka TIDAK BOLEH terpotong tengah (dulu "Rp.21.8 09.000" di tile sempit):
  // selalu satu baris, font menyesuaikan panjang nilai supaya muat di tile 2-kolom.
  const sizeCls = value.length >= 14 ? 'text-xs' : value.length >= 12 ? 'text-sm' : value.length >= 9 ? 'text-base' : 'text-lg'
  return (
    <div className="bg-sky-500/10 rounded-xl border border-sky-400/20 px-2.5 py-2.5 min-w-0 overflow-hidden">
      <div className="text-[10px] font-bold uppercase tracking-wide text-sky-200/80 leading-snug">{label}</div>
      <div
        className={cx(
          'mt-0.5 font-extrabold tracking-tight leading-tight whitespace-nowrap overflow-hidden text-ellipsis',
          sizeCls,
          tone === 'amber' && 'text-amber-300',
          tone === 'green' && 'text-emerald-300',
          tone === 'blue' && 'text-sky-300',
          tone === 'rose' && 'text-rose-300',
          !tone && 'text-white',
        )}
        title={value}
      >
        {value}
      </div>
      {sub && <div className="text-[10px] text-sky-200/70 mt-0.5 break-words">{sub}</div>}
    </div>
  )
}

export default function OmsetReportCard({ date, unlocked }: { date: string; unlocked: boolean }) {
  const [data, setData] = useState<OmsetReportResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [eventName, setEventName] = useState(DEFAULT_EVENT)
  // setting PERIODE Panel Report Gambar (ala Excel) — start periode pop up sering beda-beda
  const [pStart, setPStart] = useState('')
  const [pEnd, setPEnd] = useState('')
  const [pTarget, setPTarget] = useState('')
  const [katalog, setKatalog] = useState('0')
  const [savingKatalog, setSavingKatalog] = useState(false)
  const [copied, setCopied] = useState(false)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const { toast } = useToast()

  // nama event & periode — bisa diubah, tersimpan di perangkat ini
  useEffect(() => {
    try {
      const v = localStorage.getItem(EVENT_KEY)
      if (v) setEventName(v)
      setPStart(localStorage.getItem(PERIOD_START_KEY) || '')
      setPEnd(localStorage.getItem(PERIOD_END_KEY) || '')
      setPTarget(localStorage.getItem(PERIOD_TARGET_KEY) || '')
    } catch { /* abaikan */ }
  }, [])
  const changeEventName = useCallback((v: string) => {
    setEventName(v)
    try { localStorage.setItem(EVENT_KEY, v) } catch { /* abaikan */ }
  }, [])
  const changePeriod = useCallback((kind: 'start' | 'end', v: string) => {
    if (kind === 'start') setPStart(v)
    else setPEnd(v)
    try {
      const key = kind === 'start' ? PERIOD_START_KEY : PERIOD_END_KEY
      if (v) localStorage.setItem(key, v)
      else localStorage.removeItem(key)
    } catch { /* abaikan */ }
  }, [])
  const changePeriodTarget = useCallback((v: string) => {
    setPTarget(v)
    try {
      if (v) localStorage.setItem(PERIOD_TARGET_KEY, v)
      else localStorage.removeItem(PERIOD_TARGET_KEY)
    } catch { /* abaikan */ }
  }, [])

  const load = useCallback((d: string) => {
    setLoading(true)
    const q = new URLSearchParams({ date: d })
    if (pStart) q.set('from', pStart)
    if (pEnd) q.set('to', pEnd)
    if (Math.round(Number(pTarget) || 0) > 0) q.set('target', String(Math.round(Number(pTarget) || 0)))
    api<OmsetReportResponse>(`/api/report/omset?${q}`)
      .then((r) => {
        setData(r)
        setKatalog(String(r.day.katalog || 0))
      })
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setLoading(false))
  }, [toast, pStart, pEnd, pTarget])

  useEffect(() => { if (date) load(date) }, [date, load]) // eslint-disable-line react-hooks/exhaustive-deps

  const saveKatalog = useCallback(async () => {
    setSavingKatalog(true)
    try {
      await api('/api/report/harian', {
        method: 'POST',
        body: JSON.stringify({ date, fields: { katalog: Math.max(0, Math.round(Number(katalog) || 0)) } }),
      })
      toast('Penyebaran katalog tersimpan', 'ok')
      load(date)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setSavingKatalog(false)
    }
  }, [date, katalog, load, toast])

  const text = useMemo(() => (data ? buildReportText(data, eventName.trim() || DEFAULT_EVENT) : ''), [data, eventName])

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast('Report Omset dikopi — tinggal paste ke WhatsApp', 'ok')
    } catch {
      const ta = taRef.current
      if (ta) {
        ta.focus()
        ta.select()
        const ok = document.execCommand('copy')
        toast(ok ? 'Report Omset dikopi — tinggal paste ke WhatsApp' : 'Gagal mengopi — salin manual dari kotak teks', ok ? 'ok' : 'err')
        setCopied(ok)
      }
    }
    setTimeout(() => setCopied(false), 2000)
  }, [text, toast])

  if (!date) return null

  return (
    <Card>
      <CardHeader
        title="Quick Report Omset"
        desc="Terbuka otomatis ketika status validasi tanggal ini CLOP. Salin lalu tempel langsung ke WhatsApp."
        right={
          unlocked ? (
            <Button size="sm" onClick={copy} disabled={!data}>
              <Icon name={copied ? 'check' : 'out'} className="w-4 h-4" /> {copied ? 'Terkopi!' : 'Copy Report'}
            </Button>
          ) : (
            <Badge tone="zinc" className="text-xs px-2 py-1">TERKUNCI — belum CLOP</Badge>
          )
        }
      />

      {!unlocked ? (
        <div className="p-4">
          <div className="rounded-xl border border-white/12 bg-white/5 p-4 flex items-start gap-3">
            <Icon name="warn" className="w-5 h-5 text-zinc-400 shrink-0 mt-0.5" />
            <div className="text-xs text-zinc-300 leading-5">
              <b className="text-zinc-100">Report Omset aktif ketika status validasi CLOP.</b>
              <br />
              Lengkapi SETTLE/FISIK di tabel Validasi Omset di atas sampai <b>Omset − Tunai − QRIS − Debit = 0</b> (banner hijau CLOP), lalu panel ini terbuka otomatis.
            </div>
          </div>
        </div>
      ) : loading || !data ? (
        <LogoLoader label="Menyusun report omset…" />
      ) : (
        <div className="p-4 space-y-4">
          {/* header ala Excel: nama event + periode + katalog — FULL WIDTH di atas (rapi di desktop & HP) */}
          <div className="rounded-xl bg-sky-900/50 border border-sky-400/25 px-4 py-3 flex flex-col gap-2">
                <div>
                  <div className="text-sm font-extrabold text-amber-300 tracking-wide uppercase break-words">{eventName.trim() || DEFAULT_EVENT}</div>
                  <div className="text-[11px] text-sky-200/80 mt-0.5">
                    {data.eventPeriod ? (
                      <>Periode {tglLabel(data.eventPeriod.fromDate)} – {tglLabel(data.eventPeriod.endDate || data.eventPeriod.toDate)} · Report {tglLabel(data.date)}</>
                    ) : (
                      <>Periode 01 – {data.period.daysElapsed} {BULAN_EN[Number(data.month.slice(5, 7)) - 1]} {data.month.slice(0, 4)} · Report {tglLabel(data.date)}</>
                    )}
                  </div>
                </div>
                <div className="flex items-end gap-2">
                  <div>
                    <label className="text-[10px] font-bold uppercase text-sky-200/80 block">Penyebaran Katalog</label>
                    <Input
                      type="number"
                      min={0}
                      value={katalog}
                      onChange={(e) => setKatalog(e.target.value)}
                      className="w-24 text-right py-1.5"
                    />
                  </div>
                  <Button size="sm" variant="secondary" onClick={saveKatalog} disabled={savingKatalog}>
                    {savingKatalog ? '…' : 'Simpan'}
                  </Button>
                </div>
              </div>

          <div className="grid md:grid-cols-2 gap-4 items-start">
            {/* ---- kolom kiri: ringkasan angka ---- */}
            <div className="space-y-4 min-w-0">
              {/* PERINGATAN target belum diisi — sebab angka target/achievment "tidak terbaca" (Rp.0 / #DIV/0!) */}
              {effTarget(data) <= 0 && (
                <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 flex items-start gap-3">
                  <Icon name="warn" className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-200 leading-5 min-w-0">
                    {data.eventPeriod ? (
                      <>
                        <b>Target Periode belum diisi (Rp 0).</b>
                        {' '}Isi <b>Target Periode</b> di kotak setting periode (di bawah, dekat Panel Report Gambar) supaya <b>Target Today</b>, <b>Achievment</b>, <b>Target Event Pop Up</b>, <b>Acv Forecast</b> dan <b>Forecast</b> terbaca sesuai periode event.
                      </>
                    ) : (
                      <>
                        <b>Target Bulanan belum diisi (Rp 0).</b>
                        {' '}Karena itu <b>Target Harian</b>, <b>Achievment harian</b>, <b>Target Qty</b>, <b>Target Settle</b>, <b>Acv Qty</b>, <b>Acv Settle</b>, <b>Target Event Pop Up</b>, <b>Achievment bulanan</b> dan <b>Acv Forecast</b> tampil Rp.0 / #DIV/0! — angkanya tidak bisa dihitung.
                      </>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Link
                        href="/target"
                        className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold bg-amber-400/20 border border-amber-300/40 text-amber-100 hover:bg-amber-400/30"
                      >
                        <Icon name="target" className="w-4 h-4" /> Isi Target Bulanan sekarang
                      </Link>
                      <span className="text-[11px] text-amber-200/80">Isi VALUE (+ PRICE POINT supaya Target Qty terhitung) → Simpan Target → panel ini otomatis terbaca.</span>
                    </div>
                  </div>
                </div>
              )}

              {/* hari ini */}
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400 mb-1.5">Hari Ini — {tglLabel(data.date)}</div>
                <div className="grid grid-cols-2 gap-2">
                  <Tile label="Qty" value={`${angka(data.day.qty)} Pcs`} />
                  <Tile label="Brutto" value={rp(data.day.bruto)} />
                  <Tile label="Netto" value={rp(data.day.nettoTotal)} tone="green" />
                  <Tile label="Netto (Diluar Spbond)" value={rp(data.day.netto)} tone="green" />
                  {/* Tunai Modal = kembalian customer: Total = fisik − bawaan pagi (auto, sama kyk validasi omset) */}
                  <Tile label="Tunai Modal (Kembalian)" value={rpSigned(data.day.modalTotal)} tone="rose" sub={`Fisik ${rp(data.day.modalFisik)} · Bawaan pagi ${rp(data.day.modalBawaan)}`} />
                  <Tile label="Modal Fisik Saat Validasi" value={rp(data.day.modalFisik)} tone="blue" sub={`Bawaan pagi ${rp(data.day.modalBawaan)}`} />
                  <Tile label="Target Today" value={rp(data.day.targetValue)} tone="amber" />
                  <Tile label="Achievment" value={pct(data.day.acv)} tone={data.day.acv == null ? undefined : (data.day.acv >= 100 ? 'green' : 'rose')} />
                </div>
              </div>

              {/* sales pop up — PERIODE PER BULAN (window bulan berjalan; setting Mulai/Selesai Periode di bawah) */}
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400 mb-1.5">
                  Sales Pop Up — {data.monthPeriod ? rangeLabel(data.monthPeriod.fromDate, data.monthPeriod.toDate) : periodeLabel(data.date)}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Tile label="Qty" value={`${angka(data.monthPeriod?.qty ?? 0)} Pcs`} />
                  <Tile label="Brutto" value={rp(data.monthPeriod?.bruto ?? 0)} />
                  <Tile label="Netto" value={rp(data.monthPeriod?.nettoTotal ?? 0)} tone="green" />
                  <Tile label="Netto (Diluar Spbond)" value={rp(data.monthPeriod?.netto ?? 0)} tone="green" />
                  <Tile label="Netto Spbond" value={rp(data.monthPeriod?.bagNetto ?? 0)} tone="amber" />
                  <Tile label="Average" value={rpOrDiv(data.monthPeriod?.average)} tone="blue" />
                </div>
              </div>

              {/* target event & forecast — pakai TARGET PERIODE EVENT bila diset, else bulan kalendar */}
              <div className="grid grid-cols-2 gap-2">
                <Tile label="Target Event Pop Up" value={rp(effTarget(data))} tone="amber" />
                <Tile label="Achievment" value={pct(effTarget(data) > 0 ? (effNetto(data) / effTarget(data)) * 100 : null)} tone="rose" />
                <Tile label="Forecast" value={rp(effForecast(data))} tone="blue" />
                <Tile label="Acv Forecast" value={pct(effAcvForecast(data))} tone="blue" />
              </div>

            </div>

            {/* ---- kolom kanan: teks WhatsApp + nama event ---- */}
            <div className="space-y-4 min-w-0">
              {/* teks report siap paste */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">Teks Report (format WhatsApp) — pilih tanggal validasi lain untuk report tanggal lain</div>
                  <Button size="sm" onClick={copy}>
                    <Icon name={copied ? 'check' : 'out'} className="w-4 h-4" /> {copied ? 'Terkopi!' : 'Copy'}
                  </Button>
                </div>
                <textarea
                  ref={taRef}
                  readOnly
                  value={text}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full h-80 rounded-xl bg-zinc-900/80 border border-white/12 p-3 font-mono text-[11px] leading-5 text-zinc-200 whitespace-pre overflow-auto scrollbar-thin"
                />
              </div>

              {/* nama event editable */}
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex-1 min-w-[240px]">
                  <label className="text-xs font-semibold text-zinc-300 block mb-1">Nama Event (muncul di baris DETAIL REPORT)</label>
                  <Input value={eventName} onChange={(e) => changeEventName(e.target.value)} placeholder={DEFAULT_EVENT} />
                </div>
              </div>
              {data.day.keluar > 0 && (
                <div className="text-[11px] text-amber-300">
                  * Barang Keluar (SJ + retur prinsipal digabung) {angka(data.day.keluar)} pcs ikut mengurangi Stock Akhir.
                </div>
              )}
            </div>
          </div>

          {/* ===== PERIODE PANEL REPORT GAMBAR (ala Excel) =====
              Pop up sering mulai bukan tanggal 1 — atur Mulai/Selesai Periode di sini.
              Section SALES POP UP di gambar = periode per bulan (bulan habis → otomatis mulai lagi
              dari 1 bulan depan); GRAND TOTAL bawah = kumulatif periode event. */}
          <div className="rounded-xl bg-white/5 border border-white/12 p-3 space-y-2">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="text-[10px] font-bold uppercase text-zinc-400 block mb-1">Mulai Periode</label>
                <Input type="date" value={pStart} onChange={(e) => changePeriod('start', e.target.value)} className="w-40" />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-zinc-400 block mb-1">Selesai Periode</label>
                <Input type="date" value={pEnd} onChange={(e) => changePeriod('end', e.target.value)} className="w-40" />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-zinc-400 block mb-1">Target Periode (Rp)</label>
                <Input
                  type="number"
                  min={0}
                  value={pTarget}
                  onChange={(e) => changePeriodTarget(e.target.value)}
                  placeholder="mis. 130000000"
                  className="w-44 text-right"
                />
              </div>
              {(pStart || pEnd || pTarget) && (
                <Button size="sm" variant="secondary" onClick={() => { changePeriod('start', ''); changePeriod('end', ''); changePeriodTarget('') }}>
                  Reset
                </Button>
              )}
              {pStart && pEnd && pEnd < pStart && (
                <span className="text-[11px] text-amber-300 pb-1.5">Selesai lebih awal dari Mulai — dicek ulang ya</span>
              )}
              {pTarget && Math.round(Number(pTarget) || 0) > 0 && !pStart && (
                <span className="text-[11px] text-amber-300 pb-1.5">Target Periode butuh Mulai Periode dulu ya</span>
              )}
            </div>
            <div className="text-[11px] text-zinc-400 leading-5">
              Setting periode <b className="text-zinc-200">Panel Report Gambar</b> (ala Excel — isi tanggalnya langsung), karena start periode pop up bisa beda-beda.
              Section <b className="text-zinc-200">SALES POP UP</b> = <b className="text-zinc-200">periode per bulan</b> — bulan habis otomatis mulai lagi dari tanggal 1 bulan depan;
              <b className="text-zinc-200">GRAND TOTAL</b> bawah = kumulatif periode event (Mulai → hari ini) + target &amp; forecast ke Selesai Periode.
              <b className="text-zinc-200">Target Periode</b> = target utk SELURUH periode event: <b>Target Today</b> disebar pakai rasio hari (Senin–Minggu dari halaman Target) dengan penyebut jumlah hari itu dalam periode — total tepat = Target Periode.
              Kosongkan = ikut bulan kalendar (1 → akhir bulan). Setting tersimpan di perangkat ini.
            </div>
          </div>

          {/* panel gambar ala Excel — full width di bawah, simpan PNG utk WhatsApp / IG Story */}
          <div className="min-w-0 flex flex-col items-center">
            <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400 mb-1.5 self-start">
              Panel Report Gambar (ala Excel) — simpan sebagai gambar untuk WhatsApp / IG Story
            </div>
            <OmsetImagePanel data={data} eventName={eventName.trim() || DEFAULT_EVENT} />
          </div>
        </div>
      )}
    </Card>
  )
}
