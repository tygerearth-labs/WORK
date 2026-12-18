import { NextResponse } from 'next/server'
import { ensureDB, stockViewRows, globalQOf } from '@/lib/store'
import type { StockReport, StockReportArtikel } from '@/lib/types'

export const dynamic = 'force-dynamic'

export async function GET() {
  const db = await ensureDB()
  // DEFINISI TUNGGAL stockViewRows — sama persis dgn halaman Stock Real, dashboard,
  // dan report-stock-popup.xlsx: masuk memakai counter/rekonstruksi yang sama
  // (masukTotal / qty + terjual + keluar − adjust), SEMUA baris tanpa penyembunyian.
  const vis = stockViewRows(db)

  const byArtikel = new Map<string, StockReportArtikel>()
  for (const v of vis) {
    const r = v.r
    const master = v.master
    const gq = globalQOf(db, r.artikel)
    let art = byArtikel.get(r.artikel)
    if (!art) {
      art = {
        artikel: r.artikel,
        kode: master?.kode || r.artikel,
        dept: master?.dept || '',
        deptDetail: master?.deptDetail || '',
        modul: master?.modul || '',
        hjp: master?.hjp || 0,
        globalQ: gq.q,
        masuk: 0,
        keluar: 0,
        real: 0,
        sold: 0,
        sisa: 0,
        sizes: [],
      }
      byArtikel.set(r.artikel, art)
    }
    art.masuk += v.masuk
    art.keluar += v.out
    art.real += r.qty
    art.sold += v.sold
    art.sisa += r.qty
    art.sizes.push({ label: r.sizeLabel, masuk: v.masuk, keluar: v.out, sold: v.sold, sisa: r.qty })
  }

  const artikels = [...byArtikel.values()].sort((a, b) => a.artikel.localeCompare(b.artikel))

  const deptMap = new Map<string, { label: string; qty: number; netto: number }>()
  for (const a of artikels) {
    const key = a.dept || 'TANPA DEPT'
    const cur = deptMap.get(key) || { label: key, qty: 0, netto: 0 }
    cur.qty += a.sisa
    cur.netto += a.sisa * a.hjp
    deptMap.set(key, cur)
  }

  const issues: StockReport['issues'] = []
  for (const a of artikels) {
    for (const s of a.sizes) {
      if (s.sisa < 0) issues.push({ type: 'SISA_MIN', artikel: a.artikel, label: s.label, detail: `Sisa ${s.sisa} (masuk ${s.masuk}, terjual ${s.sold}) — terjual lebih banyak dari yang discan masuk` })
    }
    if (a.globalQ > 0 && a.masuk > a.globalQ) {
      issues.push({ type: 'REAL_LEBIH', artikel: a.artikel, label: '-', detail: `Total masuk ${a.masuk} > stock global master ${a.globalQ}` })
    }
  }

  const pendingImports = db.salesImports
    .filter((i) => i.status === 'pending')
    .map((i) => ({ id: i.id, filename: i.filename, periodFrom: i.periodFrom, periodTo: i.periodTo }))

  const report: StockReport = {
    kpi: {
      globalQ: [...byArtikel.keys()].reduce((s, a) => s + globalQOf(db, a).q, 0),
      masuk: artikels.reduce((s, a) => s + a.masuk, 0),
      keluar: artikels.reduce((s, a) => s + a.keluar, 0),
      real: artikels.reduce((s, a) => s + a.real, 0),
      sold: artikels.reduce((s, a) => s + a.sold, 0),
      sisa: artikels.reduce((s, a) => s + a.sisa, 0),
      issues: issues.length,
      scannedArtikel: artikels.length,
    },
    perDept: [...deptMap.values()].map((d) => ({ label: d.label, qty: d.qty, netto: d.netto })).sort((x, y) => y.qty - x.qty),
    artikels,
    issues,
    pendingImports,
  }
  return NextResponse.json(report)
}
