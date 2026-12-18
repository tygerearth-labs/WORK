import { NextRequest, NextResponse } from 'next/server'
import { mutate, pushEvent } from '@/lib/store'
import { parseMasterSize } from '@/lib/parse'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ message: 'File Excel tidak ditemukan' }, { status: 400 })
    }
    const buf = await file.arrayBuffer()
    const rows = parseMasterSize(buf)
    if (rows.length === 0) {
      return NextResponse.json({ message: 'Tidak ada baris size yang terbaca. Pastikan file berisi kolom KODE dan SIZE.' }, { status: 400 })
    }
    const activeCount = rows.filter((r) => r.active).length
    await mutate((db) => {
      db.sizes = {
        rows,
        importedAt: new Date().toISOString(),
        filename: file.name,
      }
      pushEvent(db, 'sizes', 'Master Size diupdate', `${activeCount} kode ukuran aktif.`, file.name)
    })
    return NextResponse.json({ count: rows.length, activeCount, filename: file.name })
  } catch (e) {
    return NextResponse.json({ message: 'Gagal membaca file: ' + (e instanceof Error ? e.message : String(e)) }, { status: 500 })
  }
}
