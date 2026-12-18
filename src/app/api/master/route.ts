import { NextRequest, NextResponse } from 'next/server'
import { ensureDB } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const db = await ensureDB()
  const sp = req.nextUrl.searchParams
  const q = (sp.get('q') || '').toLowerCase()
  const dept = sp.get('dept') || ''
  const page = Math.max(1, Number(sp.get('page')) || 1)
  const pageSize = Math.min(100, Math.max(10, Number(sp.get('pageSize')) || 25))

  let items = db.master.items
  if (q) {
    items = items.filter((i) =>
      i.kode.toLowerCase().includes(q) ||
      i.artikel.toLowerCase().includes(q) ||
      i.deptDetail.toLowerCase().includes(q) ||
      i.modul.toLowerCase().includes(q),
    )
  }
  if (dept) items = items.filter((i) => i.dept === dept)

  const depts = [...new Set(db.master.items.map((i) => i.dept).filter(Boolean))].sort()
  const total = items.length
  const start = (page - 1) * pageSize
  return NextResponse.json({
    items: items.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    depts,
    importedAt: db.master.importedAt,
    filename: db.master.filename,
    totalQty: db.master.items.reduce((s, i) => s + (i.q || 0), 0),
  })
}
