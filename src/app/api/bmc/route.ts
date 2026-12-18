import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, mutate, pushEvent } from '@/lib/store'
import { parseBmcStock } from '@/lib/parse'
import type { BmcResponse } from '@/lib/types'

export const dynamic = 'force-dynamic'

/**
 * Stock BMC — data KARTU STOCK BMC.XLSX.
 *
 * GET  /api/bmc?q=&page=  → daftar baris (Kode Extend, Barcode, Ukuran, Stok Akhir) + summary.
 *                           Nama produk/dept/hjp dicocokkan dari Master Stock bila ada.
 * POST /api/bmc           → upload Excel (replace penuh). Kolom dicari fleksibel
 *                           (Kode Extend / Barcode / Ukuran / Stok Akhir — juga menerima
 *                           varian "Stok Akhir", "Stock Akhir", "Tok Akhir").
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const q = String(sp.get('q') || '').trim().toUpperCase()
  const page = Math.max(1, Number(sp.get('page')) || 1)
  const pageSize = Math.min(200, Math.max(10, Number(sp.get('pageSize')) || 25))

  const db = await ensureDB()
  const rows = db.bmc?.rows || []

  // cocokkan info master (produk, dept, hjp) — join by kodeExtend, fallback artikel9
  const byKode = new Map(db.master.items.map((i) => [i.kode, i]))
  const byArtikel = new Map<string, typeof db.master.items[number]>()
  for (const i of db.master.items) {
    if (!byArtikel.has(i.artikel)) byArtikel.set(i.artikel, i)
  }

  const filtered = q
    ? rows.filter((r) => r.kodeExtend.includes(q) || r.barcode.toUpperCase().includes(q) || r.ukuran.includes(q))
    : rows

  const items = filtered
    .slice((page - 1) * pageSize, page * pageSize)
    .map((r) => {
      const m = byKode.get(r.kodeExtend) || byArtikel.get(r.kodeExtend.slice(0, 9))
      return {
        ...r,
        deptDetail: m?.deptDetail || '',
        dept: m?.dept || '',
        hjp: m?.hjp || 0,
      }
    })

  const res: BmcResponse = {
    items,
    total: filtered.length,
    page,
    pageSize,
    summary: {
      sku: new Set(rows.map((r) => r.kodeExtend).filter(Boolean)).size,
      barcode: new Set(rows.map((r) => r.barcode).filter(Boolean)).size,
      stokAkhir: rows.reduce((s, r) => s + (r.stokAkhir || 0), 0),
      importedAt: db.bmc?.importedAt,
      filename: db.bmc?.filename,
    },
  }
  return NextResponse.json(res)
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ message: 'File Excel tidak ditemukan' }, { status: 400 })
    }
    const buf = await file.arrayBuffer()
    const rows = parseBmcStock(buf)
    if (rows.length === 0) {
      return NextResponse.json(
        { message: 'Tidak ada baris terbaca. Pastikan file berisi kolom Kode Extend, Barcode, Ukuran dan Stok Akhir (KARTU STOCK BMC.XLSX).' },
        { status: 400 },
      )
    }
    const res = await mutate((db) => {
      db.bmc = {
        rows,
        importedAt: new Date().toISOString(),
        filename: file.name,
      }
      const sku = new Set(rows.map((r) => r.kodeExtend).filter(Boolean)).size
      const stok = rows.reduce((s, r) => s + (r.stokAkhir || 0), 0)
      pushEvent(db, 'master', 'Stock BMC diupdate', `${rows.length} baris · ${sku} kode extend · stok akhir ${stok.toLocaleString('id-ID')} pcs.`, file.name)
      return { rows: rows.length, sku, stok, stokZero: rows.filter((r) => !r.stokAkhir).length }
    })
    return NextResponse.json({ count: res.rows, sku: res.sku, stok: res.stok, filename: file.name })
  } catch (e) {
    return NextResponse.json({ message: 'Gagal membaca file: ' + (e instanceof Error ? e.message : String(e)) }, { status: 500 })
  }
}
