import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, mutate, pushEvent, todayBangkok } from '@/lib/store'
import type { DailyInput, HarianDay, HarianMonthResponse } from '@/lib/types'

export const dynamic = 'force-dynamic'

function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number)
  if (!y || !m || m < 1 || m > 12) return 31
  return new Date(y, m, 0).getDate()
}

interface DayAgg {
  qty: number // total baris excel (merchandise + shopping bag)
  bruto: number
  netto: number
  disc: number
  tunai: number
  qris: number
  debit: number
  bagQty: number // shopping bag (kode extend SPBONDMED…)
  bagNetto: number
  bagBruto: number
  bagDisc: number
  trxIds: Set<string> // ID Penjualan unik (total struk)
  omsetLph: number
}

function emptyAgg(): DayAgg {
  return {
    qty: 0, bruto: 0, netto: 0, disc: 0, tunai: 0, qris: 0, debit: 0,
    bagQty: 0, bagNetto: 0, bagBruto: 0, bagDisc: 0,
    trxIds: new Set<string>(), omsetLph: 0,
  }
}

// agregasi penjualan per tanggal dihitung dari agregat import yang sudah diposting
// (buildAgg sudah mengklasifikasi tunai/qris/debit, shopping bag & ID Penjualan saat upload)

const NUM_FIELDS: (keyof Omit<DailyInput, 'updatedAt'>)[] = [
  'in', 'buy', 'bagQty', 'bagHarga', 'katalog', 'modal', 'modalBawaan', 'tunaiFisik', 'qrisFisik', 'debitFisik',
]

/** GET: data harian bulanan (Penjualan Pop Up, Data Daily, Validasi Omset) */
export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const month = (url.searchParams.get('month') || todayBangkok().slice(0, 7)).slice(0, 7)
  const db = await ensureDB()

  // agregasi penjualan per tanggal (hanya import yang sudah diposting) — dari agregat tersimpan
  const aggByDate = new Map<string, DayAgg>()
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    for (const [d, a] of Object.entries(imp.agg || {})) {
      if (!d.startsWith(month)) continue
      let agg = aggByDate.get(d)
      if (!agg) {
        agg = emptyAgg()
        aggByDate.set(d, agg)
      }
      agg.qty += a.qty
      agg.bruto += a.bruto
      agg.netto += a.netto
      agg.disc += a.disc
      agg.omsetLph += a.netto
      agg.tunai += a.tunai
      agg.qris += a.qris
      agg.debit += a.debit
      agg.bagQty += a.bagQty || 0
      agg.bagNetto += a.bagNetto || 0
      agg.bagBruto += a.bagBruto || 0
      agg.bagDisc += a.bagDisc || 0
      for (const id of a.trxIds || []) agg.trxIds.add(id)
    }
  }

  const daily = db.daily || {}
  const n = daysInMonth(month)
  const days: HarianDay[] = []
  let kumLippo = 0
  let kumTotal = 0

  for (let i = 1; i <= n; i++) {
    const date = `${month}-${String(i).padStart(2, '0')}`
    const agg = aggByDate.get(date) || emptyAgg()
    const rec: DailyInput = daily[date] || {}

    // penjualan LIPPO = merchandise saja (total excel dikurangi shopping bag SPBONDMED12)
    const lippoQty = agg.qty - agg.bagQty
    const lippoBruto = agg.bruto - agg.bagBruto
    const lippoNetto = agg.netto - agg.bagNetto
    const lippoDisc = agg.disc - agg.bagDisc

    // shopping bag: otomatis dari kode extend SPBONDMED12 di Excel; kalau tidak ada, input manual
    const bagAuto = agg.bagQty > 0
    const bagQty = bagAuto ? agg.bagQty : (rec.bagQty || 0)
    const bagHarga = bagAuto ? (agg.bagQty ? Math.round(agg.bagNetto / agg.bagQty) : 0) : (rec.bagHarga || (bagQty > 0 ? 5000 : 0))
    const bagNetto = bagAuto ? agg.bagNetto : bagQty * bagHarga
    const bagBruto = bagAuto ? agg.bagBruto : bagNetto

    // IN (visitor): otomatis dari Pop Up Visitor per jam; kalau belum ada, input manual
    const visitorSum = Object.values(rec.visitors || {}).reduce((s, v) => s + (Number(v) || 0), 0)
    const inAuto = visitorSum > 0
    const inV = inAuto ? visitorSum : (rec.in || 0)

    // BUY: otomatis = total struk unik (kolom ID Penjualan) dari Excel; kalau belum ada, input manual
    const buyAuto = agg.trxIds.size > 0
    const buyV = buyAuto ? agg.trxIds.size : (rec.buy || 0)

    const totalQty = lippoQty + bagQty
    const totalNetto = lippoNetto + bagNetto

    const tunaiFisik = rec.tunaiFisik || 0
    const qrisFisik = rec.qrisFisik || 0
    const debitFisik = rec.debitFisik || 0
    const modal = rec.modal || 0
    // TUNAI MODAL DIPISAH: tunaiFisik = uang tunai hasil penjualan SAJA (tanpa modal).
    // Modal dicatat terpisah (rec.modal) dan TIDAK dikurangi dari tunai lagi.
    const tunaiNet = tunaiFisik
    // TUNAI MODAL = uang kembalian customer (cash float). Pagi bawa modal (modalBawaan,
    // mis. 500.000), saat validasi dihitung uang modal yang tersisa (modal fisik, mis. 450.000).
    // Total dihitung OTOMATIS sama kyk validasi omset: fisik − bawaan → minus = modal terpakai
    // buat kembalian. Bawaan belum diisi → dianggap modal utuh (total 0), BUKAN −modal lagi.
    const modalBawaan = typeof rec.modalBawaan === 'number' ? rec.modalBawaan : modal
    const modalTotal = modal - modalBawaan
    const selisih = agg.omsetLph - tunaiNet - qrisFisik - debitFisik

    kumLippo += lippoNetto
    kumTotal += totalNetto

    days.push({
      date,
      day: i,
      hasData: aggByDate.has(date) || Object.keys(rec).some((k) => k !== 'updatedAt' && (rec as Record<string, unknown>)[k]),
      lippoQty,
      lippoBruto,
      lippoNetto,
      lippoDisc,
      bagQty,
      bagHarga,
      bagNetto,
      totalBruto: lippoBruto + bagBruto,
      totalNetto,
      kumLippo,
      kumTotal,
      in: inV,
      buy: buyV,
      noBuy: inV - buyV,
      buyingPower: buyV > 0 ? totalNetto / buyV : 0,
      basketSize: buyV > 0 ? totalQty / buyV : 0,
      pricePoint: totalQty > 0 ? totalNetto / totalQty : 0,
      conversion: inV > 0 ? (buyV / inV) * 100 : 0,
      katalog: rec.katalog || 0,
      inAuto,
      buyAuto,
      bagAuto,
      omsetLph: agg.omsetLph,
      tunaiLph: agg.tunai,
      qrisLph: agg.qris,
      debitLph: agg.debit,
      tunaiFisik,
      qrisFisik,
      debitFisik,
      modal,
      modalBawaan,
      modalTotal,
      tunaiNet,
      selisih,
    })
  }

  const totals = days.reduce(
    (t, d) => ({
      lippoQty: t.lippoQty + d.lippoQty,
      lippoBruto: t.lippoBruto + d.lippoBruto,
      lippoNetto: t.lippoNetto + d.lippoNetto,
      lippoDisc: t.lippoDisc + d.lippoDisc,
      bagQty: t.bagQty + d.bagQty,
      bagNetto: t.bagNetto + d.bagNetto,
      totalBruto: t.totalBruto + d.totalBruto,
      totalNetto: t.totalNetto + d.totalNetto,
      in: t.in + d.in,
      buy: t.buy + d.buy,
      noBuy: t.noBuy + d.noBuy,
      omsetLph: t.omsetLph + d.omsetLph,
      tunaiLph: t.tunaiLph + d.tunaiLph,
      qrisLph: t.qrisLph + d.qrisLph,
      debitLph: t.debitLph + d.debitLph,
    }),
    { lippoQty: 0, lippoBruto: 0, lippoNetto: 0, lippoDisc: 0, bagQty: 0, bagNetto: 0, totalBruto: 0, totalNetto: 0, in: 0, buy: 0, noBuy: 0, omsetLph: 0, tunaiLph: 0, qrisLph: 0, debitLph: 0 },
  )

  const monthSelisih = days.reduce((s, d) => s + d.selisih, 0)

  const res: HarianMonthResponse = { month, days, totals, monthSelisih }
  return NextResponse.json(res)
}

/** POST: simpan input harian (visitor, shopping bag, settle fisik, modal) — merge per field */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const date = String(body?.date ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ ok: false, message: 'Tanggal tidak valid (format YYYY-MM-DD).' }, { status: 400 })
  }
  const fields = (body?.fields ?? {}) as Record<string, unknown>

  const record = await mutate((d) => {
    d.daily ??= {}
    const cur: DailyInput = { ...(d.daily[date] || {}) }
    for (const f of NUM_FIELDS) {
      const v = fields[f]
      if (v !== undefined && v !== null && v !== '') {
        ;(cur as Record<string, number | undefined>)[f] = Math.max(0, Math.round(Number(v) || 0))
      }
    }
    // TUNAI MODAL: total TIDAK diinput manual lagi — selalu dihitung ulang otomatis
    // sama kyk validasi omset: Total = modal fisik − modal bawaan pagi.
    // (minus = modal terpakai buat kembalian customer, 0 = CLOP modal utuh)
    cur.modalTotal = (cur.modal || 0) - (typeof cur.modalBawaan === 'number' ? cur.modalBawaan : (cur.modal || 0))
    cur.updatedAt = new Date().toISOString()
    d.daily[date] = cur

    // Notifikasi summary validasi omset (hanya saat menyimpan validasi settle fisik)
    const isValidasi = ['tunaiFisik', 'qrisFisik', 'debitFisik', 'modal', 'modalBawaan'].some((k) => fields[k] !== undefined)
    if (isValidasi) {
      // omset LPH tanggal tsb dari agregat import yang sudah diposting
      let omsetLph = 0
      for (const imp of d.salesImports) {
        if (imp.status !== 'applied') continue
        omsetLph += imp.agg?.[date]?.netto || 0
      }
      const tunai = cur.tunaiFisik || 0
      const selisih = omsetLph - tunai - (cur.qrisFisik || 0) - (cur.debitFisik || 0)
      pushEvent(
        d,
        'validasi',
        selisih === 0 ? `Validasi omset ${date} — CLOP` : `Validasi omset ${date} tersimpan`,
        selisih === 0
          ? `Omset ${Math.round(omsetLph).toLocaleString('id-ID')} = Tunai ${tunai.toLocaleString('id-ID')} + QRIS ${(cur.qrisFisik || 0).toLocaleString('id-ID')} + Debit ${(cur.debitFisik || 0).toLocaleString('id-ID')} — tanpa selisih.`
          : `Omset LPH ${Math.round(omsetLph).toLocaleString('id-ID')} · Tunai ${tunai.toLocaleString('id-ID')} · QRIS ${(cur.qrisFisik || 0).toLocaleString('id-ID')} · Debit ${(cur.debitFisik || 0).toLocaleString('id-ID')} — selisih ${Math.round(selisih).toLocaleString('id-ID')}.`,
      )
    }
    return cur
  })

  return NextResponse.json({ ok: true, date, record })
}
