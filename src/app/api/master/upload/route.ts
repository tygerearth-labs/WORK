import { NextRequest, NextResponse } from 'next/server'
import { mutate, pushEvent } from '@/lib/store'
import { parseMasterStock } from '@/lib/parse'

export const dynamic = 'force-dynamic'

/**
 * POST: upload MASTER STOCK.xlsx.
 * QTY di-REPLACE per kode (upload harian): kode yang sudah ada qty-nya diganti
 * dengan nilai terbaru, kode baru ditambahkan, kode lain tidak dihapus.
 */
export async function POST(req: NextRequest) {
  try {
    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ message: 'File Excel tidak ditemukan' }, { status: 400 })
    }
    const buf = await file.arrayBuffer()
    const items = parseMasterStock(buf)
    if (items.length === 0) {
      return NextResponse.json({ message: 'Tidak ada baris master yang terbaca. Pastikan file berisi kolom kode_extend, dept, Q, hjp.' }, { status: 400 })
    }
    const res = await mutate((db) => {
      let updated = 0
      let added = 0
      const byKode = new Map(db.master.items.map((i) => [i.kode, i]))
      for (const it of items) {
        const cur = byKode.get(it.kode)
        if (cur) {
          // replace QTY + semua field dari file terbaru
          Object.assign(cur, it)
          updated++
        } else {
          db.master.items.push(it)
          byKode.set(it.kode, it)
          added++
        }
      }
      db.master.importedAt = new Date().toISOString()
      db.master.filename = file.name
      pushEvent(db, 'master', 'Master Stock diupdate', `${items.length} baris terbaca — ${updated} kode diupdate, ${added} baru. Total ${db.master.items.length} kode.`, file.name)
      const fileQty = items.reduce((s, i) => s + (i.q || 0), 0)
      return { total: db.master.items.length, updated, added, fileRows: items.length, fileQty }
    })
    return NextResponse.json({ count: res.total, filename: file.name, updated: res.updated, added: res.added, fileRows: res.fileRows, fileQty: res.fileQty })
  } catch (e) {
    return NextResponse.json({ message: 'Gagal membaca file: ' + (e instanceof Error ? e.message : String(e)) }, { status: 500 })
  }
}
