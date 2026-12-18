import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, mutate, normLabel, restoreSalesGroups, isBagKode, findBagStockRow } from '@/lib/store'
import { groupAggMap } from '@/lib/sales-agg'
import type { AggMap, DB, SalesDetailResponse, SalesImport, SalesImportSummary } from '@/lib/types'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

function mergeInto(target: AggMap, src: AggMap): void {
  for (const [k, [q, n]] of Object.entries(src || {})) {
    const cur = target[k]
    if (cur) {
      cur[0] += q
      cur[1] += n
    } else {
      target[k] = [q, n]
    }
  }
}

function summarize(db: DB, imp: SalesImport): SalesImportSummary {
  let shortagePreview = 0
  if (imp.status === 'pending') {
    for (const g of imp.groups) {
      const exists = isBagKode(g.a)
        ? !!findBagStockRow(db, g.a, g.u)
        : db.stockReal.some((r) => r.artikel === g.a && normLabel(r.sizeLabel) === g.u)
      if (!exists) shortagePreview += g.qty
    }
  }
  return {
    id: imp.id,
    filename: imp.filename,
    importedAt: imp.importedAt,
    periodFrom: imp.periodFrom,
    periodTo: imp.periodTo,
    status: imp.status,
    appliedAt: imp.appliedAt,
    lineCount: imp.lineCount,
    dupCount: imp.dupCount || 0,
    qty: imp.qty,
    omzet: imp.omzet,
    bagQty: Object.values(imp.agg || {}).reduce((s, a) => s + (a.bagQty || 0), 0),
    bagNetto: Object.values(imp.agg || {}).reduce((s, a) => s + (a.bagNetto || 0), 0),
    nonMasterCount: imp.nonMasterCount || 0,
    shortagePreview,
  }
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  const db = await ensureDB()
  const imp = db.salesImports.find((i) => i.id === id)
  if (!imp) return NextResponse.json({ message: 'Import tidak ditemukan' }, { status: 404 })

  // agregasi dari agg yang tersimpan (tanpa baris mentah)
  const kasir: AggMap = {}
  const payment: AggMap = {}
  const brand: AggMap = {}
  const dept: AggMap = {}
  const promo: AggMap = {}
  for (const day of Object.values(imp.agg || {})) {
    mergeInto(kasir, day.kasir)
    mergeInto(payment, day.payment)
    mergeInto(brand, day.brand)
    mergeInto(dept, day.dept)
    mergeInto(promo, day.promo)
  }

  // preview pengurangan stock per artikel+ukuran
  const deductionGroups = imp.groups.map((g) => ({
    artikel: g.a,
    ukuran: g.u,
    qty: g.qty,
    exists: isBagKode(g.a)
      ? !!findBagStockRow(db, g.a, g.u)
      : db.stockReal.some((r) => r.artikel === g.a && normLabel(r.sizeLabel) === g.u),
  }))
  const notScanned = deductionGroups.filter((g) => !g.exists).reduce((s, g) => s + g.qty, 0)

  const detail: SalesDetailResponse = {
    import: summarize(db, imp),
    agg: {
      perKasir: groupAggMap(kasir),
      perPayment: groupAggMap(payment),
      perBrand: groupAggMap(brand),
      perDept: groupAggMap(dept),
      perPromo: groupAggMap(promo),
    },
    deduction: {
      groups: deductionGroups,
      totalDeduced: deductionGroups.reduce((s, g) => s + g.qty, 0),
      notScanned,
    },
  }
  return NextResponse.json(detail)
}

/** DELETE: hapus import (revert dulu bila sudah diposting) */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  const res = await mutate((db) => {
    const idx = db.salesImports.findIndex((i) => i.id === id)
    if (idx === -1) return { message: 'Import tidak ditemukan' as const }
    const imp = db.salesImports[idx]
    if (imp.status === 'applied') restoreSalesGroups(db, imp.groups)
    db.salesImports.splice(idx, 1)
    return { ok: true as const }
  })
  if ('message' in res) return NextResponse.json(res, { status: 404 })
  return NextResponse.json(res)
}
