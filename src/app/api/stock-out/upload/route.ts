import { NextRequest, NextResponse } from 'next/server'
import {
  ensureDB, mutate, pushEvent, normLabel, dayBangkok, todayBangkok,
  upsertStockRow, globalQOf, findMasterByArtikel, findStockRow, addHist,
} from '@/lib/store'
import { parseStockRows } from '@/lib/stock-xlsx'
import type { DB, OutEntry, SizeRow } from '@/lib/types'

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
 * POST /api/stock-out/upload — upload Excel STOCK KELUAR (template BARCODE/ARTIKEL/KODE SIZE/QTY).
 * Setiap baris OK mengurangi Stock Real Pop Up (Surat Jalan / Retur). Gagal bila stock tidak cukup.
 */
export async function POST(req: NextRequest) {
  try {
    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ message: 'File Excel tidak ditemukan.' }, { status: 400 })
    }
    // SJ + Retur digabung jadi satu jenis "Barang Keluar" — param jenis dari client diabaikan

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
    const result = await mutate((d: DB) => {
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

        const st = findStockRow(d, row.artikel, sizeRow.label)
        if (!st || st.qty <= 0) {
          errors.push({ row: 0, input, message: `Tidak ada stock real ${masterItems[0]?.kode || row.artikel} size ${sizeRow.label} (belum discan masuk / sudah habis).` })
          continue
        }
        if (st.qty < row.qty) {
          errors.push({ row: 0, input, message: `Stock real tidak cukup: sisa ${st.qty} pcs untuk ${masterItems[0]?.kode || row.artikel} size ${sizeRow.label} (diminta ${row.qty} pcs).` })
          continue
        }

        const entry: OutEntry = {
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
        }
        const st2 = upsertStockRow(d, row.artikel, sizeRow.code, sizeRow.label, -row.qty)
        d.outLog.push(entry)
        // HISTORY: upload Excel keluar (SJ/retur digabung) — status DIKIRIM
        addHist(d, {
          id: crypto.randomUUID(),
          ts: entry.ts,
          date: dayBangkok(entry.ts),
          type: 'KELUAR',
          reason: 'SJ',
          barcode: entry.barcode,
          artikel: row.artikel,
          sizeCode: sizeRow.code,
          sizeLabel: sizeRow.label,
          qty: row.qty,
          status: 'DIKIRIM',
          srcId: entry.id,
          ref: `SJ-${todayBangkok().replaceAll('-', '')}`,
          dept: masterItems[0]?.dept,
          deptDetail: masterItems[0]?.deptDetail,
          hjp: masterItems[0]?.hjp,
          modul: masterItems[0]?.modul,
        })

        const key = `${row.artikel}|${normLabel(sizeRow.label)}`
        const cur = acc.get(key)
        if (cur) {
          cur.qty += row.qty
          cur.sisa = st2.qty
        } else {
          acc.set(key, {
            artikel: row.artikel,
            kode: findMasterByArtikel(d, row.artikel)?.kode || row.artikel,
            sizeLabel: sizeRow.label,
            sizeCode: sizeRow.code,
            qty: row.qty,
            sisa: st2.qty,
          })
        }
      }

      const list = [...acc.values()]
      const totalQty = list.reduce((s, g) => s + g.qty, 0)
      const nilai = list.reduce((s, g) => {
        const m = d.master.items.find((x) => x.kode.startsWith(g.artikel))
        return s + g.qty * (m?.hjp || 0)
      }, 0)
      const stockTotal = d.stockReal.reduce((s, r) => s + r.qty, 0)
      pushEvent(
        d,
        'out',
        'Barang keluar via Excel',
        `${file.name} — ${totalQty} pcs barang keluar (SJ/retur digabung) (${list.length} kombinasi artikel+size). Stock real total ${stockTotal} pcs.${errors.length ? ` ${errors.length} baris ditolak.` : ''}`,
        file.name,
      )

      if (d.outLog.length > 2000) d.outLog = d.outLog.slice(-2000)
      return { list, totalQty, stockTotal, nilai }
    })

    return NextResponse.json({
      ok: true,
      filename: file.name,
      totalRows: parsed.rows.length,
      errRows: errors.length,
      totalQty: result.totalQty,
      nilai: result.nilai,
      stockTotal: result.stockTotal,
      groups: result.list.sort((a, b) => (a.kode || a.artikel).localeCompare(b.kode || b.artikel)),
      errors: errors.slice(0, 40),
    })
  } catch (e) {
    return NextResponse.json({ message: 'Gagal memproses file: ' + (e instanceof Error ? e.message : String(e)) }, { status: 500 })
  }
}
