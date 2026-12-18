import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, mutate } from '@/lib/store'
import type { SizeRow } from '@/lib/types'

export const dynamic = 'force-dynamic'

export async function GET() {
  const db = await ensureDB()
  return NextResponse.json({
    rows: db.sizes.rows,
    importedAt: db.sizes.importedAt,
    filename: db.sizes.filename,
  })
}

/** Edit satu baris mapping size */
export async function PUT(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const code = String(body.code ?? '').trim().toUpperCase()
  if (!code) return NextResponse.json({ message: 'Kode size wajib diisi' }, { status: 400 })
  const label = String(body.label ?? '').trim()
  const active = Boolean(body.active)

  const res = await mutate((db) => {
    const found = db.sizes.rows.find((r) => r.code === code)
    if (found) {
      if (label) found.label = label
      found.active = active
    } else {
      const row: SizeRow = { code, label: label || code, active }
      db.sizes.rows.push(row)
    }
    return db.sizes.rows.find((r) => r.code === code)
  })
  return NextResponse.json({ row: res })
}
