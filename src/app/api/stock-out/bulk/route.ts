import { NextRequest, NextResponse } from 'next/server'
import {
  ensureDB, mutate, todayBangkok, dayBangkok,
  upsertStockRow, flowMapsOf, findMasterByArtikel, findStockRow, addHist, BizError,
} from '@/lib/store'
import type { DB, MasterBrief, OutEntry } from '@/lib/types'

export const dynamic = 'force-dynamic'

function briefOf(db: DB, artikel: string): MasterBrief | null {
  const m = findMasterByArtikel(db, artikel)
  if (!m) return null
  return { kode: m.kode, dept: m.dept, deptDetail: m.deptDetail, modul: m.modul, hjp: m.hjp, disc: m.disc, q: m.q }
}

/** POST /api/stock-out/bulk — RETUR / KELUARKAN SEMUA stock real SATU ARTIKEL sekaligus
 *  (fitur halaman Stock Real → tab Stock Real, tombol Retur per baris artikel).
 *  body: { artikel: "101062514", items: [{ sizeCode: "13", qty: 2 }, …] }
 *  - qty per ukuran bebas diatur (default dari UI = sisa penuh = keluarkan semua)
 *  - validasi stock cukup per ukuran DI DALAM transaksi (aman balapan antar perangkat)
 *  - tiap ukuran tercatat sbg entri Stock Keluar (outLog) + History KELUAR ref RETUR-YYYYMMDD */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const artikel = String(body?.artikel ?? '').toUpperCase().trim()
  const itemsIn = Array.isArray(body?.items) ? body.items : []
  const db = await ensureDB()

  if (db.master.items.length === 0) {
    return NextResponse.json({
      ok: false,
      code: 'MASTER_KOSONG',
      message: 'Master Stock belum diimport. Upload MASTER STOCK.xlsx dulu di halaman Master.',
    }, { status: 400 })
  }
  if (!artikel) {
    return NextResponse.json({ ok: false, message: 'Artikel wajib diisi.' }, { status: 400 })
  }
  const info = briefOf(db, artikel)
  if (!info) {
    return NextResponse.json({
      ok: false,
      code: 'ARTIKEL_TIDAK_DITEMUKAN',
      artikel,
      message: `Artikel ${artikel} tidak ada di Master Stock.`,
    }, { status: 404 })
  }

  // normalisasi item: sizeCode harus dikenal, qty bulat 1..999, gabung duplikat, buang qty 0
  const wanted = new Map<string, { code: string; sizeLabel: string; qty: number }>()
  for (const it of itemsIn) {
    const code = String(it?.sizeCode ?? '').trim().toUpperCase()
    const qty = Math.floor(Number(it?.qty) || 0)
    if (!code || qty <= 0) continue
    const sizeRow = db.sizes.rows.find((r) => r.active && r.code === code)
    if (!sizeRow) {
      return NextResponse.json({
        ok: false,
        code: 'SIZE_TIDAK_DIKENAL',
        artikel,
        sizeCode: code,
        message: `Size code "${code}" tidak dikenal untuk ${info.kode}.`,
      }, { status: 400 })
    }
    const key = sizeRow.code
    const cur = wanted.get(key)
    wanted.set(key, { code: key, sizeLabel: sizeRow.label, qty: Math.min(999, (cur?.qty || 0) + qty) })
  }
  if (wanted.size === 0) {
    return NextResponse.json({
      ok: false,
      message: 'Tidak ada yang dikeluarkan — isi qty minimal 1 pada salah satu ukuran.',
    }, { status: 400 })
  }

  // pre-check cepat SEBELUM transaksi (umpan balik UX) — keputusan final di dalam mutate()
  for (const w of wanted.values()) {
    const row = findStockRow(db, artikel, w.sizeLabel)
    if (!row || row.qty <= 0) {
      return NextResponse.json({
        ok: false,
        code: 'STOCK_TIDAK_ADA',
        artikel,
        sizeLabel: w.sizeLabel,
        message: `Tidak ada stock real ${info.kode} size ${w.sizeLabel}.`,
      }, { status: 400 })
    }
    if (row.qty < w.qty) {
      return NextResponse.json({
        ok: false,
        code: 'STOCK_TIDAK_CUKUP',
        artikel,
        sizeLabel: w.sizeLabel,
        sisa: row.qty,
        message: `Stock real tidak cukup: ${info.kode} size ${w.sizeLabel} sisa ${row.qty} pcs (diminta ${w.qty}).`,
      }, { status: 400 })
    }
  }

  const ts = new Date().toISOString()
  const ref = `RETUR-${todayBangkok().replaceAll('-', '')}`

  try {
    const items = await mutate((d) => {
      const done: { sizeCode: string; sizeLabel: string; qtyOut: number; sisa: number }[] = []
      for (const w of wanted.values()) {
        const rowNow = findStockRow(d, artikel, w.sizeLabel)
        if (!rowNow || rowNow.qty <= 0) {
          throw new BizError('STOCK_TIDAK_ADA',
            `Tidak ada stock real ${info.kode} size ${w.sizeLabel}.`, { artikel, sizeLabel: w.sizeLabel })
        }
        if (rowNow.qty < w.qty) {
          throw new BizError('STOCK_TIDAK_CUKUP',
            `Stock real tidak cukup: ${info.kode} size ${w.sizeLabel} sisa ${rowNow.qty} pcs (diminta ${w.qty}).`,
            { artikel, sizeLabel: w.sizeLabel, sisa: rowNow.qty })
        }
        const r2 = upsertStockRow(d, artikel, w.code, w.sizeLabel, -w.qty, { kind: 'keluar', maps: flowMapsOf(d) })
        const entry: OutEntry = {
          id: crypto.randomUUID(),
          ts,
          barcode: `${artikel}${w.code}`,
          artikel,
          sizeCode: w.code,
          sizeLabel: w.sizeLabel,
          qty: w.qty,
          dept: info.dept,
          deptDetail: info.deptDetail,
          hjp: info.hjp,
          modul: info.modul,
        }
        d.outLog.push(entry)
        // HISTORY: retur = barang keluar gabungan (status DIKIRIM, ref RETUR-...) — konfirmasi
        // DITERIMA tetap lewat tombol halaman History bila barang kembali ke gudang
        addHist(d, {
          id: crypto.randomUUID(),
          ts,
          date: dayBangkok(ts),
          type: 'KELUAR',
          reason: 'SJ',
          barcode: entry.barcode,
          artikel,
          sizeCode: w.code,
          sizeLabel: w.sizeLabel,
          qty: w.qty,
          status: 'DIKIRIM',
          srcId: entry.id,
          ref,
          dept: info.dept,
          deptDetail: info.deptDetail,
          hjp: info.hjp,
          modul: info.modul,
        })
        done.push({ sizeCode: w.code, sizeLabel: w.sizeLabel, qtyOut: w.qty, sisa: r2.qty })
      }
      if (d.outLog.length > 2000) d.outLog = d.outLog.slice(-2000)
      return done
    })

    return NextResponse.json({
      ok: true,
      ref,
      totalQty: items.reduce((s, i) => s + i.qtyOut, 0),
      items,
    })
  } catch (e) {
    if (e instanceof BizError) {
      return NextResponse.json({ ok: false, code: e.code, message: e.message, ...e.payload }, { status: 400 })
    }
    throw e
  }
}
