import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, dayBangkok } from '@/lib/store'
import { buildTargetMonth, dayNameOf } from '@/lib/target'
import type { OmsetReportResponse } from '@/lib/types'

export const dynamic = 'force-dynamic'

/**
 * GET /api/report/omset?date=YYYY-MM-DD
 *
 * Data Quick Report Omset (ditampilkan di tab Validasi saat status CLOP).
 * Semua angka mengikuti template report WhatsApp user:
 *
 *  BASKET SIZE       : Visitor/IN (Pop Up Visitor per jam / manual), BUY (total struk Excel / manual),
 *                      NO BUY = IN − BUY, Basket Size = Qty ÷ Buy, Price Point = Netto ÷ Qty,
 *                      Buying Power = Netto ÷ Buy, Conversion = Buy ÷ Visitor × 100%,
 *                      Penyebaran Katalog = input manual harian.
 *  PENJUALAN PRODUK  : merchandise diluar SPBOND (Qty/Amount bruto/Discount),
 *                      Netto TOTAL & Netto (Diluar Spbond), Target Harian & ACV dari halaman Target.
 *  OMSET             : pembagian by LPH (Debit/QRIS/Tunai) dari Excel penjualan.
 *  REKAP STOCK       : Stock Awal diturunkan mundur dari stock real sekarang
 *                      (current + penjualan setelah tanggal + keluar setelah tanggal − masuk setelah tanggal),
 *                      Stock Akhir = Awal + Masuk − Retur − SJ − Penjualan.
 *  GRAND TOTAL       : kumulatif Visitor/Buy/No Buy tanggal 1 → tanggal report.
 *  REKAP PENJUALAN   : kumulatif 1 → tanggal + TARGET BULANAN (Qty & Settle — bulan penuh dari
 *                      halaman Target) + ACV vs TARGET BULANAN (Acv Qty = Total Qty ÷ Target Qty
 *                      bulanan; Acv Settle = Netto/Settle ÷ Target bulanan) + Average (Netto ÷ Qty)
 *                      + Forecast ((Settle ÷ hari berjalan) × jumlah hari bulan).
 *
 * SETTING PERIODE EVENT (ala Excel — diset di HALAMAN TARGET, tersimpan di DB → sinkron
 * semua perangkat; tidak lewat query param lagi):
 *  startDate & endDate = Mulai/Selesai Periode event → window periode per bulan (SALES POP UP) &
 *               window event (GRAND TOTAL bawah) mengikuti tanggal event, bukan bulan kalendar.
 *  targetValue = Target Periode (Rp) → TARGET EVENT POP UP = nilai ini; TARGET TODAY =
 *               distribusi rasio hari (SENIN..MINGGU) dengan penyebut jumlah kemunculan hari
 *               DALAM window event (Σ target harian event = target periode); ACHIEVMENT,
 *               FORECAST & ACV ikut target periode. Tanpa setting → target bulan kalendar.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const date = String(sp.get('date') || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ ok: false, message: 'Tanggal tidak valid (format YYYY-MM-DD).' }, { status: 400 })
  }
  const month = date.slice(0, 7)
  const dayN = Number(date.slice(8, 10))
  const db = await ensureDB()

  const dim = (() => {
    const [y, m] = month.split('-').map(Number)
    if (!y || !m || m < 1 || m > 12) return 30
    return new Date(Date.UTC(y, m, 0)).getUTCDate()
  })()

  // ---------- agregasi penjualan per tanggal (import applied) ----------
  interface Agg {
    qty: number; bruto: number; netto: number; disc: number
    tunai: number; qris: number; debit: number
    bagQty: number; bagNetto: number; bagBruto: number; bagDisc: number
    trx: number
  }
  const aggByDate = new Map<string, Agg>()
  const emptyAgg = (): Agg => ({ qty: 0, bruto: 0, netto: 0, disc: 0, tunai: 0, qris: 0, debit: 0, bagQty: 0, bagNetto: 0, bagBruto: 0, bagDisc: 0, trx: 0 })
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    for (const [d, a] of Object.entries(imp.agg || {})) {
      const cur = aggByDate.get(d) || emptyAgg()
      cur.qty += a.qty
      cur.bruto += a.bruto
      cur.netto += a.netto
      cur.disc += a.disc
      cur.tunai += a.tunai
      cur.qris += a.qris
      cur.debit += a.debit
      cur.bagQty += a.bagQty || 0
      cur.bagNetto += a.bagNetto || 0
      cur.bagBruto += a.bagBruto || 0
      cur.bagDisc += a.bagDisc || 0
      cur.trx += a.trxIds?.length || 0
      aggByDate.set(d, cur)
    }
  }

  // ---------- pergerakan stock: scan masuk & barang keluar ----------
  let masukDay = 0
  let masukAfter = 0
  for (const e of db.scanLog) {
    const d = dayBangkok(e.ts)
    if (d === date) masukDay += e.qty
    else if (d > date) masukAfter += e.qty
  }
  // barang keluar GABUNGAN (Surat Jalan + Retur Prinsipal jadi satu jenis) — per tanggal & setelahnya
  let keluarDay = 0
  let keluarAfter = 0
  for (const e of db.outLog) {
    const d = dayBangkok(e.ts)
    if (d === date) keluarDay += e.qty
    else if (d > date) keluarAfter += e.qty
  }

  // penjualan per tanggal — PENUH termasuk SPBOND (SPBONDLRG13/SPBONDMED12 sekarang
  // produk fisik: ada di LPH & stock real, penjualannya juga mengurangi stock real)
  const soldOf = (d: string): number => {
    const a = aggByDate.get(d)
    return a ? a.qty : 0
  }
  let soldAfter = 0
  for (const [d, _a] of aggByDate) {
    if (d > date) soldAfter += soldOf(d)
  }

  const stockNow = db.stockReal.reduce((s, r) => s + (r.qty || 0), 0)
  const penjualanDay = soldOf(date)
  // Stock sekarang SUDAH termasuk pergerakan pada tanggal report itu sendiri.
  // Stock Awal (tanggal report) = stock sekarang − penambahan (≥ tanggal) + pengurangan (≥ tanggal)
  const stockAwal = stockNow - (masukDay + masukAfter) + (penjualanDay + soldAfter) + (keluarDay + keluarAfter)
  const stockAkhir = stockAwal + masukDay - keluarDay - penjualanDay

  // ---------- input harian tanggal report ----------
  const rec = (db.daily || {})[date] || {}
  const visitorSum = Object.values(rec.visitors || {}).reduce((s, v) => s + (Number(v) || 0), 0)
  const inV = visitorSum > 0 ? visitorSum : (rec.in || 0)
  const aggDay = aggByDate.get(date)
  const buyV = (aggDay?.trx || 0) > 0 ? (aggDay?.trx || 0) : (rec.buy || 0)
  const katalog = rec.katalog || 0

  // TUNAI MODAL = uang kembalian customer (cash float). Pagi bawa modal (modalBawaan,
  // mis. 500.000), saat validasi dihitung uang modal tersisa (modal fisik, mis. 450.000).
  // Total dihitung OTOMATIS sama kyk validasi omset: fisik − bawaan → minus = modal terpakai
  // buat kembalian customer. Bawaan belum diisi → dianggap modal utuh (total 0), bukan −modal.
  const modalFisikDay = rec.modal || 0
  const modalBawaanDay = typeof rec.modalBawaan === 'number' ? rec.modalBawaan : modalFisikDay
  const modalTotalDay = modalFisikDay - modalBawaanDay

  const dayAgg: Agg = aggDay || emptyAgg()
  const dayQty = dayAgg.qty - dayAgg.bagQty
  // section PENJUALAN PRODUK = merchandise DILUAR SPBOND (konsisten dengan Qty)
  const dayBruto = dayAgg.bruto - dayAgg.bagBruto
  const dayDisc = dayAgg.disc - dayAgg.bagDisc
  const dayNetto = dayAgg.netto - dayAgg.bagNetto

  // shopping bag: otomatis dari kode extend SPBOND di Excel; kalau tidak ada, input manual (sama dengan tab Harian)
  const bagAuto = dayAgg.bagQty > 0
  const bagQtyEff = bagAuto ? dayAgg.bagQty : (rec.bagQty || 0)
  const bagHarga = bagAuto
    ? (dayAgg.bagQty ? Math.round(dayAgg.bagNetto / dayAgg.bagQty) : 0)
    : (rec.bagHarga || (bagQtyEff > 0 ? 5000 : 0))
  const bagNettoEff = bagAuto ? dayAgg.bagNetto : bagQtyEff * bagHarga
  const totalQty = dayQty + bagQtyEff
  const totalNetto = dayNetto + bagNettoEff
  // ---------- target (halaman Target) ----------
  const targetMonth = buildTargetMonth(db, month)
  const targetDay = targetMonth.days.find((d) => d.date === date)
  const targetValue = targetDay?.value || 0
  const targetQtyDay = targetDay?.qty || 0

  // ---------- periode 1 → tanggal (kumulatif) ----------
  const period = { qty: 0, bruto: 0, disc: 0, netto: 0, bagBruto: 0, bagDisc: 0, bagNetto: 0, targetQty: 0, targetValue: 0, in: 0, buy: 0 }
  for (let i = 1; i <= dayN; i++) {
    const d = `${month}-${String(i).padStart(2, '0')}`
    const a = aggByDate.get(d)
    if (a) {
      period.qty += a.qty - a.bagQty
      period.bruto += a.bruto
      period.disc += a.disc
      period.netto += a.netto - a.bagNetto
      period.bagBruto += a.bagBruto || 0
      period.bagDisc += a.bagDisc || 0
      period.bagNetto += a.bagNetto || 0
    }
    const rd = (db.daily || {})[d]
    const vSum = rd ? Object.values(rd.visitors || {}).reduce((s, v) => s + (Number(v) || 0), 0) : 0
    period.in += vSum > 0 ? vSum : (rd?.in || 0)
    const trx = aggByDate.get(d)?.trx || 0
    period.buy += trx > 0 ? trx : (rd?.buy || 0)
    const td = targetMonth.days.find((x) => x.date === d)
    if (td) {
      period.targetQty += td.qty
      period.targetValue += td.value
    }
  }

  const average = period.qty > 0 ? period.netto / period.qty : null
  const forecast = dayN > 0 ? (period.netto / dayN) * dim : 0
  // TARGET BULANAN (bulan penuh, dari halaman Target) — pembanding baris Target Settle & Acv di report:
  // eventTarget   = target VALUE bulanan (settle)
  // eventTargetQty= target QTY bulanan (VALUE ÷ price point)
  const eventTarget = targetMonth.totals.value
  const eventTargetQty = targetMonth.totals.qty

  // ---------- PERIODE EVENT (setting di HALAMAN TARGET → DB, sinkron semua perangkat) ----------
  // Pop up sering mulai bukan tanggal 1 — dengan setting ini window periode & TARGET mengikuti
  // tanggal event, bukan bulan kalendar. Tanpa setting: perilaku lama (bulan kalendar).
  const tp = db.targetPeriod
  const okDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s)
  const fromQ = tp && okDate(tp.startDate) ? tp.startDate : ''
  const toQ = tp && okDate(tp.endDate) ? tp.endDate : ''
  const targetQ = tp ? Number(tp.targetValue) || 0 : 0
  const hasPeriodSetting = !!fromQ || !!toQ
  const monthFirst = `${month}-01`
  const monthLast = `${month}-${String(dim).padStart(2, '0')}`

  // cache target per bulan (window event bisa lintas bulan)
  const targetCache = new Map<string, ReturnType<typeof buildTargetMonth>>()
  const targetOfMonth = (m: string) => {
    let t = targetCache.get(m)
    if (!t) {
      t = buildTargetMonth(db, m)
      targetCache.set(m, t)
    }
    return t
  }

  /** Σ penjualan (diluar & SPBOND dipisah) + target harian dari tanggal a → b (inklusif, lintas bulan) */
  const sumRange = (a: string, b: string) => {
    const out = { qty: 0, bruto: 0, bagBruto: 0, netto: 0, bagNetto: 0, targetQty: 0, targetValue: 0, days: 0 }
    if (b < a) return out
    const [ay, am, ad] = a.split('-').map(Number)
    const [by, bm, bd] = b.split('-').map(Number)
    let cur = Date.UTC(ay, am - 1, ad)
    const end = Date.UTC(by, bm - 1, bd)
    while (cur <= end) {
      const d = new Date(cur).toISOString().slice(0, 10)
      const x = aggByDate.get(d)
      if (x) {
        out.qty += x.qty - x.bagQty
        out.bruto += x.bruto
        out.bagBruto += x.bagBruto || 0
        out.netto += x.netto - x.bagNetto
        out.bagNetto += x.bagNetto || 0
      }
      const td = targetOfMonth(d.slice(0, 7)).days.find((t) => t.date === d)
      if (td) {
        out.targetQty += td.qty
        out.targetValue += td.value
      }
      out.days += 1
      cur += 86400000
    }
    return out
  }
  const daysInclusive = (a: string, b: string) => {
    const [ay, am, ad] = a.split('-').map(Number)
    const [by, bm, bd] = b.split('-').map(Number)
    return Math.max(1, Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000) + 1)
  }

  // WINDOW PER BULAN (section SALES POP UP di gambar): mulai dari awal bulan kalendar —
  // KECUALI event mulai di tengah bulan ini (pakai Mulai Periode) — s/d tanggal report
  // (dibatasi Selesai Periode). Bulan berganti → window OTOMATIS mulai lagi dari 1
  // (Desember habis → periode Januari dimulai lagi dari awal bulan).
  const mpFrom = okDate(fromQ) && fromQ > monthFirst ? fromQ : monthFirst
  const mpTo = okDate(toQ) && toQ < date ? toQ : date
  const mp = sumRange(mpFrom > mpTo ? mpTo : mpFrom, mpTo) // event belum mulai / sudah selesai di bulan ini → window kosong (0)

  // WINDOW EVENT (header PERIODE + GRAND TOTAL bawah): Mulai Periode → tanggal report (≤ Selesai)
  const evFrom = okDate(fromQ) ? fromQ : monthFirst
  const evTo = okDate(toQ) && toQ < date ? toQ : date
  const ev = sumRange(evFrom > evTo ? evTo : evFrom, evTo)
  // window penuh event (utk distribusi target & FORECAST): Mulai → Selesai Periode;
  // tanpa Selesai = s/d akhir bulan kalendar
  const evWinEnd = okDate(toQ) ? (toQ < evFrom ? evFrom : toQ) : monthLast
  const evWinStart = evFrom > evWinEnd ? evWinEnd : evFrom
  const evDaysTotal = daysInclusive(evWinStart, evWinEnd)
  const evAverage = ev.qty > 0 ? ev.netto / ev.qty : null
  const evForecast = ev.days > 0 ? (ev.netto / ev.days) * evDaysTotal : 0

  // TARGET PERIODE (ala Excel) — target diisi langsung utk window event. TARGET TODAY &
  // distribusinya mengikuti rasio hari (SENIN..MINGGU) dari config halaman Target, penyebut =
  // jumlah kemunculan hari itu DALAM WINDOW EVENT → Σ target harian seluruh event = target periode.
  const evTargetOverride = hasPeriodSetting && Number.isFinite(targetQ) && targetQ > 0 ? Math.round(targetQ) : 0
  let dayTargetOf: ((d: string) => number) | null = null
  if (evTargetOverride > 0) {
    const occ: Record<string, number> = {}
    {
      const [sy, sm, sd] = evWinStart.split('-').map(Number)
      const [ey, em, ed] = evWinEnd.split('-').map(Number)
      let cur = Date.UTC(sy, sm - 1, sd)
      const end = Date.UTC(ey, em - 1, ed)
      while (cur <= end) {
        const dn = dayNameOf(new Date(cur).toISOString().slice(0, 10))
        occ[dn] = (occ[dn] || 0) + 1
        cur += 86400000
      }
    }
    dayTargetOf = (d: string): number => {
      const ratios = targetOfMonth(d.slice(0, 7)).config.ratios || {}
      const ratio = Number(ratios[dayNameOf(d)]) || 0
      return (evTargetOverride * (ratio / 100)) / (occ[dayNameOf(d)] || 1)
    }
  }

  // TARGET EVENT efektif: Target Periode bila diisi, else Σ target harian bulanan dalam window
  const evEffTarget = evTargetOverride > 0 ? evTargetOverride : ev.targetValue
  const ppEv = targetMonth.config.pricePoint > 0 ? targetMonth.config.pricePoint : ev.qty > 0 ? ev.netto / ev.qty : 0
  const eventPeriod: OmsetReportResponse['eventPeriod'] = hasPeriodSetting
    ? {
        startDate: fromQ,
        fromDate: evFrom > evTo ? evTo : evFrom,
        toDate: evTo,
        endDate: okDate(toQ) ? toQ : '',
        daysElapsed: ev.days,
        daysTotal: evDaysTotal,
        qty: ev.qty,
        bruto: ev.bruto - ev.bagBruto,
        netto: ev.netto,
        nettoTotal: ev.netto + ev.bagNetto,
        bagNetto: ev.bagNetto,
        average: evAverage,
        targetValue: evEffTarget,
        targetQty: evTargetOverride > 0 ? (ppEv > 0 ? evTargetOverride / ppEv : 0) : ev.targetQty,
        acv: evEffTarget > 0 ? (ev.netto / evEffTarget) * 100 : null,
        forecast: evForecast,
        acvForecast: evEffTarget > 0 ? (evForecast / evEffTarget) * 100 : null,
      }
    : undefined

  // TARGET TODAY ikut periode event bila setting target periode aktif & tanggal report di window
  const dayTVal = dayTargetOf && date >= evWinStart && date <= evWinEnd ? dayTargetOf(date) : targetValue
  const dayAcv = dayTVal > 0 ? (dayNetto / dayTVal) * 100 : null

  const res: OmsetReportResponse = {
    date,
    month,
    day: {
      hasSales: !!aggDay && aggDay.qty > 0,
      in: inV,
      buy: buyV,
      noBuy: inV - buyV,
      basketSize: buyV > 0 ? totalQty / buyV : 0,
      pricePoint: totalQty > 0 ? totalNetto / totalQty : 0,
      buyingPower: buyV > 0 ? totalNetto / buyV : 0,
      conversion: inV > 0 ? (buyV / inV) * 100 : 0,
      katalog,
      qty: dayQty,
      bruto: dayBruto,
      disc: dayDisc,
      netto: dayNetto,
      nettoTotal: totalNetto,
      bagNetto: bagNettoEff,
      /** TARGET TODAY — target periode event (distribusi rasio hari dalam window event) bila
       *  setting target periode aktif & tanggal di window; else target harian bulan kalendar */
      targetValue: dayTVal,
      targetQty: targetQtyDay,
      acv: dayAcv,
      debit: dayAgg.debit,
      qris: dayAgg.qris,
      tunai: dayAgg.tunai,
      modalTotal: modalTotalDay,
      modalFisik: modalFisikDay,
      modalBawaan: modalBawaanDay,
      stockAwal,
      masuk: masukDay,
      keluar: keluarDay,
      penjualan: penjualanDay,
      stockAkhir,
      konversi: dayNetto,
    },
    grand: {
      visitor: period.in,
      buy: period.buy,
      noBuy: period.in - period.buy,
    },
    period: {
      fromDate: `${month}-01`,
      toDate: date,
      qty: period.qty,
      bruto: period.bruto - period.bagBruto,
      disc: period.disc - period.bagDisc,
      netto: period.netto,
      nettoTotal: period.netto + period.bagNetto,
      bagNetto: period.bagNetto,
      /** target qty kumulatif 1 → tanggal (periode) */
      targetQty: period.targetQty,
      /** target settle kumulatif 1 → tanggal (periode) */
      targetValue: period.targetValue,
      /** target QTY BULANAN — baris "Target Qty" di report & pembanding Acv Qty */
      targetQtyMonth: eventTargetQty,
      // ACV dihitung vs TARGET BULANAN (bukan target periode):
      //   Acv Qty    = Total Qty periode ÷ Target Qty bulanan × 100
      //   Acv Settle = Netto (Settle) periode ÷ Target bulanan × 100
      acvQty: eventTargetQty > 0 ? (period.qty / eventTargetQty) * 100 : null,
      acvSettle: eventTarget > 0 ? (period.netto / eventTarget) * 100 : null,
      average,
      daysElapsed: dayN,
      forecast,
      eventTarget,
      acvForecast: eventTarget > 0 ? (forecast / eventTarget) * 100 : null,
    },
    monthPeriod: {
      fromDate: mpFrom > mpTo ? mpTo : mpFrom,
      toDate: mpTo,
      qty: mp.qty,
      bruto: mp.bruto - mp.bagBruto,
      netto: mp.netto,
      nettoTotal: mp.netto + mp.bagNetto,
      bagNetto: mp.bagNetto,
      average: mp.qty > 0 ? mp.netto / mp.qty : null,
    },
    eventPeriod,
  }
  return NextResponse.json(res)
}
