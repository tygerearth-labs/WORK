import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, dayBangkok } from '@/lib/store'
import { buildTargetMonth } from '@/lib/target'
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
      targetValue,
      targetQty: targetQtyDay,
      acv: targetValue > 0 ? (dayNetto / targetValue) * 100 : null,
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
  }
  return NextResponse.json(res)
}
