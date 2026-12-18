import { NextRequest, NextResponse } from 'next/server'
import {
  ensureDB, mutate, pushEvent, normLabel, dayBangkok,
  upsertStockRow, globalQOf, findMasterByArtikel, addHist,
} from '@/lib/store'
import { parseStockRows } from '@/lib/stock-xlsx'
import type { ScanEntry, SizeRow } from '@/lib/types'

export const dynamic = 'force-dynamic'

interface UploadGroup {
  artikel: string
  kode?: string
  sizeLabel: string
  sizeCode: string
  qty: number
  sisa: number
}

/**
 * POST /api/stock/upload — upload Excel STOCK MASUK (template BARCODE/ARTIKEL/KODE SIZE/QTY).
 * Setiap baris OK menambah Stock Real Pop Up + tercatat sebagai entri scan.
 */
export async function POST(req: NextRequest) {
  try {
    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ message: 'File Excel tidak ditemukan.' }, { status: 400 })
    }
    const db = await ensureDB()
    if (db.master.items.length === 0) {
      return NextResponse.json({ message: 'Master Stock belum diimport — upload MASTER STOCK.xlsx dulu di halaman Master.' }, { status: 400 })
    }
    if (db.sizes.rows.length === 0) {
      return NextResponse.json({ message: 'Master Size belum diimport — upload MASTER SIZE.xlsx dulu di halaman Master.' }, { status: 400 })
    }

    const buf = await file.arrayBuffer()
    const parsed = parseStockRows(buf)
    if (parsed.rows.length === 0 && parsed.errors.length === 0) {
      return NextResponse.json({ message: 'Tidak ada baris terbaca. Pastikan file memakai template (kolom BARCODE / ARTIKEL / KODE SIZE / QTY).' }, { status: 400 })
    }

    const activeSizes = db.sizes.rows.filter((r) => r.active)
    const sizeCodeMap = new Map<string, SizeRow>(activeSizes.map((r) => [r.code, r]))
    const sizeLabelMap = new Map<string, SizeRow>(activeSizes.map((r) => [normLabel(r.label), r]))

    const errors: { row: number; input: string; message: string }[] = [...parsed.errors]
    const result = await mutate((d) => {
      const acc = new Map<string, UploadGroup>()
      for (const row of parsed.rows) {
        const input = `${row.artikel}${row.sizeCode || row.sizeLabel}`
        const masterItems = d.master.items.filter((m) => m.kode.startsWith(row.artikel))
        if (masterItems.length === 0) {
          errors.push({ row: 0, input, message: `Artikel ${row.artikel} tidak ada di Master Stock.` })
          continue
        }
        const sizeRow = row.sizeCode
          ? sizeCodeMap.get(row.sizeCode)
          : sizeLabelMap.get(normLabel(row.sizeLabel))
        if (!sizeRow) {
          errors.push({ row: 0, input, message: `Kode size "${row.sizeCode || row.sizeLabel}" tidak dikenal di MASTER SIZE.` })
          continue
        }

        const entry: ScanEntry = {
          id: crypto.randomUUID(),
          ts: new Date().toISOString(),
          barcode: row.barcode || `${row.artikel}${sizeRow.code}`,
          artikel: row.artikel,
          sizeCode: sizeRow.code,
          sizeLabel: sizeRow.label,
          qty: row.qty,
          dept: masterItems[0]?.dept,
          deptDetail: masterItems[0]?.deptDetail,
          hjp: masterItems[0]?.hjp,
          modul: masterItems[0]?.modul,
          masterQ: globalQOf(d, row.artikel).q,
        }
        const st = upsertStockRow(d, row.artikel, sizeRow.code, sizeRow.label, row.qty)
        d.scanLog.push(entry)
        // HISTORY: upload Excel masuk = barang sudah diterima di toko
        addHist(d, {
          id: crypto.randomUUID(),
          ts: entry.ts,
          date: dayBangkok(entry.ts),
          type: 'MASUK',
          reason: 'UPLOAD',
          barcode: entry.barcode,
          artikel: row.artikel,
          sizeCode: sizeRow.code,
          sizeLabel: sizeRow.label,
          qty: row.qty,
          status: 'DITERIMA',
          receivedAt: entry.ts,
          receivedDate: dayBangkok(entry.ts),
          srcId: entry.id,
          ref: file.name,
          dept: masterItems[0]?.dept,
          deptDetail: masterItems[0]?.deptDetail,
          hjp: masterItems[0]?.hjp,
          modul: masterItems[0]?.modul,
        })

        const key = `${row.artikel}|${normLabel(sizeRow.label)}`
        const cur = acc.get(key)
        if (cur) {
          cur.qty += row.qty
          cur.sisa = st.qty
        } else {
          acc.set(key, {
            artikel: row.artikel,
            kode: findMasterByArtikel(d, row.artikel)?.kode || row.artikel,
            sizeLabel: sizeRow.label,
            sizeCode: sizeRow.code,
            qty: row.qty,
            sisa: st.qty,
          })
        }
      }

      const list = [...acc.values()]
      const totalQty = list.reduce((s, g) => s + g.qty, 0)
      const stockTotal = d.stockReal.reduce((s, r) => s + r.qty, 0)
      pushEvent(
        d,
        'stock',
        'Barang masuk via Excel',
        `${file.name} — ${totalQty} pcs masuk (${list.length} kombinasi artikel+size). Stock real total ${stockTotal} pcs.${errors.length ? ` ${errors.length} baris ditolak.` : ''}`,
        file.name,
      )

      // log besar tetap dibatasi
      if (d.scanLog.length > 1000) d.scanLog = d.scanLog.slice(-1000)
      return { list, totalQty, stockTotal }
    })

    return NextResponse.json({
      ok: true,
      filename: file.name,
      totalRows: parsed.rows.length,
      okRows: result.totalQty,
      errRows: errors.length,
      totalQty: result.totalQty,
      stockTotal: result.stockTotal,
      groups: result.list.sort((a, b) => (a.kode || a.artikel).localeCompare(b.kode || b.artikel)),
      errors: errors.slice(0, 40),
    })
  } catch (e) {
    return NextResponse.json({ message: 'Gagal memproses file: ' + (e instanceof Error ? e.message : String(e)) }, { status: 500 })
  }
}
