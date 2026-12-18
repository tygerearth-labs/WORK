import { NextRequest, NextResponse } from 'next/server'
import { mutate } from '@/lib/store'

export const dynamic = 'force-dynamic'

/** POST { scope: 'stock'|'sales'|'sizes'|'master'|'all', confirm: 'RESET' } */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const scope = String(body?.scope ?? '')
  const confirm = String(body?.confirm ?? '')
  if (confirm !== 'RESET') {
    return NextResponse.json({ message: 'Konfirmasi harus mengetik RESET' }, { status: 400 })
  }

  await mutate((db) => {
    if (scope === 'stock' || scope === 'all') {
      db.stockReal = []
      db.scanLog = []
    }
    if (scope === 'sales' || scope === 'all') {
      db.salesImports = []
      if (scope === 'sales') db.stockReal = db.stockReal.filter((r) => !r.auto)
    }
    if (scope === 'sizes' || scope === 'all') {
      db.sizes = { rows: [] }
    }
    if (scope === 'master' || scope === 'all') {
      db.master = { items: [] }
    }
  })

  return NextResponse.json({ ok: true, scope })
}
