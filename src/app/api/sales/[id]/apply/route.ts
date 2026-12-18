import { NextRequest, NextResponse } from 'next/server'
import { applySalesGroups, mutate, pushEvent, restoreSalesGroups } from '@/lib/store'

type Ctx = { params: Promise<{ id: string }> }

export const dynamic = 'force-dynamic'

/**
 * POST { action: 'apply' }  -> kurangi stock real per artikel+ukuran (dari groups tersimpan)
 * POST { action: 'revert' } -> kembalikan pengurangan
 * Upload baru otomatis di-posting; endpoint ini untuk kompatibilitas & revert.
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  const body = await req.json().catch(() => ({}))
  const action = String(body?.action ?? 'apply')

  const result = await mutate((db) => {
    const imp = db.salesImports.find((i) => i.id === id)
    if (!imp) return { message: 'Import tidak ditemukan' as const }

    if (action === 'apply') {
      if (imp.status === 'applied') return { message: 'Import ini sudah diposting ke stock' as const }
      const posted = applySalesGroups(db, imp.groups)
      imp.status = 'applied'
      imp.appliedAt = new Date().toISOString()
      pushEvent(db, 'sales', `Penjualan diposting ke stock — ${imp.filename}`, `${posted.deducted} pcs dikurangi dari stock real.`, imp.periodFrom === imp.periodTo ? imp.periodFrom : `${imp.periodFrom} s/d ${imp.periodTo}`)
      return { ok: true as const, deducted: posted.deducted, createdCount: posted.created.length, created: posted.created.slice(0, 30), groups: imp.groups.length }
    }

    if (action === 'revert') {
      if (imp.status !== 'applied') return { message: 'Import ini belum diposting' as const }
      const restored = restoreSalesGroups(db, imp.groups)
      imp.status = 'pending'
      imp.appliedAt = undefined
      pushEvent(db, 'sales', `Posting penjualan dibatalkan — ${imp.filename}`, `${restored} pcs dikembalikan ke stock real.`, imp.periodFrom === imp.periodTo ? imp.periodFrom : `${imp.periodFrom} s/d ${imp.periodTo}`)
      return { ok: true as const, restored, groups: imp.groups.length }
    }

    return { message: 'Aksi tidak dikenal' as const }
  })

  if ('message' in result) return NextResponse.json(result, { status: 400 })
  return NextResponse.json(result)
}
