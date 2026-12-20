import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, mutate } from '@/lib/store'
import { buildTargetPeriod } from '@/lib/target'
import type { TargetPeriodResponse, TargetPeriodSetting } from '@/lib/types'

export const dynamic = 'force-dynamic'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** GET /api/target-period — setting periode event (DB, sinkron semua perangkat) + breakdown target
 *  periode (tab "Periode Event" halaman Target). breakdown null = Mulai Periode belum diisi. */
export async function GET() {
  const db = await ensureDB()
  const setting: TargetPeriodSetting = db.targetPeriod || { startDate: '', endDate: '', targetValue: 0 }
  if (!DATE_RE.test(setting.startDate)) {
    return NextResponse.json({ setting, breakdown: null } as { setting: TargetPeriodSetting; breakdown: TargetPeriodResponse | null })
  }
  return NextResponse.json({ setting, breakdown: buildTargetPeriod(db, setting) })
}

/** POST /api/target-period — simpan Mulai/Selesai Periode + Target Periode (dipakai halaman Target;
 *  Report Omset membaca setting ini dari DB, jadi otomatis sinkron semua perangkat). */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const startDate = String(body?.startDate || '').slice(0, 10)
  const endDate = String(body?.endDate || '').slice(0, 10)
  const targetValue = Math.max(0, Math.round(Number(body?.targetValue) || 0))

  if (startDate && !DATE_RE.test(startDate)) {
    return NextResponse.json({ ok: false, message: 'Mulai Periode tidak valid (format YYYY-MM-DD).' }, { status: 400 })
  }
  if (endDate && !DATE_RE.test(endDate)) {
    return NextResponse.json({ ok: false, message: 'Selesai Periode tidak valid (format YYYY-MM-DD).' }, { status: 400 })
  }
  if (startDate && endDate && endDate < startDate) {
    return NextResponse.json({ ok: false, message: 'Selesai Periode tidak boleh lebih awal dari Mulai Periode.' }, { status: 400 })
  }

  const saved = await mutate((db) => {
    db.targetPeriod = { startDate, endDate, targetValue, updatedAt: new Date().toISOString() }
    return db.targetPeriod
  })

  return NextResponse.json({ ok: true, setting: saved })
}
