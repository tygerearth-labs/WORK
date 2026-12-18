import { NextResponse } from 'next/server'
import { ensureDB, normLabel, soldMapOf, outMapOf, findMasterByArtikel, globalQOf } from '@/lib/store'
import type { StockReport, StockReportArtikel } from '@/lib/types'

export const dynamic = 'force-dynamic'

export async function GET() {
  const db = await ensureDB()
  const sold = soldMapOf(db)
  const outM = outMapOf(db)

  const byArtikel = new Map<string, StockReportArtikel>()
  for (const r of db.stockReal) {
    const master = findMasterByArtikel(db, r.artikel)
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
    const s = sold.get(`${r.artikel}|${normLabel(r.sizeLabel)}`) || 0
    const o = outM.get(`${r.artikel}|${normLabel(r.sizeLabel)}`) || 0
    art.masuk += r.qty + s + o
    art.keluar += o
    art.real += r.qty
    art.sold += s
    art.sisa += r.qty
    art.sizes.push({ label: r.sizeLabel, masuk: r.qty + s + o, keluar: o, sold: s, sisa: r.qty })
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
