import { NextRequest, NextResponse } from 'next/server'
import { barcodeCandidates } from '@/lib/barcode'
import {
  ensureDB, mutate, todayBangkok, dayBangkok, normLabel,
  upsertStockRow, flowMapsOf, globalQOf, findMasterByArtikel, findStockRow, addHist, BizError,
} from '@/lib/store'
import type { DB, MasterBrief, OutEntry } from '@/lib/types'

export const dynamic = 'force-dynamic'

function briefOf(db: DB, artikel: string): MasterBrief | null {
  const m = findMasterByArtikel(db, artikel)
  if (!m) return null
  return { kode: m.kode, dept: m.dept, deptDetail: m.deptDetail, modul: m.modul, hjp: m.hjp, disc: m.disc, q: m.q }
}

/** POST: scan barcode barang keluar -> kurangi stock real (surat jalan) */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  // clamp qty 1..999 — retur dari halaman Analisa bisa banyak pcs sekaligus
  const qty = Math.max(1, Math.min(999, Number(body?.qty) || 1))
  const db = await ensureDB()

  if (db.master.items.length === 0) {
    return NextResponse.json({
      ok: false,
      code: 'MASTER_KOSONG',
      message: 'Master Stock belum diimport. Upload MASTER STOCK.xlsx dulu di halaman Master.',
    }, { status: 400 })
  }

  let barcode = String(body?.barcode ?? '').trim()
  let artikel = String(body?.artikel ?? '').toUpperCase().trim()
  let code = body?.sizeCode != null ? String(body.sizeCode).trim().toUpperCase() : undefined
  // Jenis barang keluar digabung jadi SATU (SJ + retur prinsipal tidak dibedakan lagi).
  // Entri lama yang masih punya jenis 'RETUR' tetap terbaca sebagai barang keluar biasa.

  if (barcode && !artikel) {
    const cands = barcodeCandidates(barcode)
    for (const c of cands) {
      if (db.master.items.some((i) => i.kode.startsWith(c.artikel))) {
        artikel = c.artikel
        code = c.code
        break
      }
    }
    if (!artikel && cands.length) {
      artikel = cands[0].artikel
      code = cands[0].code
    }
  }

  if (!artikel) {
    return NextResponse.json({
      ok: false,
      code: 'BARCODE_TIDAK_VALID',
      message: `Barcode tidak dikenali: "${barcode}". Format: 11 digit (artikel 9 + size 2), contoh 12007261213.`,
    }, { status: 400 })
  }

  const masterItems = db.master.items.filter((i) => i.kode.startsWith(artikel))
  if (masterItems.length === 0) {
    return NextResponse.json({
      ok: false,
      code: 'ARTIKEL_TIDAK_DITEMUKAN',
      artikel,
      message: `Artikel ${artikel} tidak ada di Master Stock. Periksa barcode atau update MASTER STOCK.xlsx.`,
    }, { status: 404 })
  }

  if (code == null || code === '') {
    return NextResponse.json({
      ok: false,
      needSize: true,
      code: 'SIZE_PERLU_DIPILIH',
      artikel,
      master: briefOf(db, artikel),
      sizes: db.sizes.rows.filter((r) => r.active),
    }, { status: 400 })
  }

  const sizeRow = db.sizes.rows.find((r) => r.active && r.code === code)
  if (!sizeRow) {
    return NextResponse.json({
      ok: false,
      needSize: true,
      code: 'SIZE_TIDAK_DIKENAL',
      artikel,
      sizeCode: code,
      master: briefOf(db, artikel),
      sizes: db.sizes.rows.filter((r) => r.active),
    }, { status: 400 })
  }

  const sizeLabel = sizeRow.label
  const info = briefOf(db, artikel)
  const row = findStockRow(db, artikel, sizeLabel)

  // Pengecekan cepat SEBELUM transaksi — hanya untuk umpan balik UX instan.
  // Keputusan final tetap DI DALAM mutate() di bawah: data yang dibaca di sini
  // bisa basi saat dua perangkat/request menulis hampir bersamaan.
  if (!row || row.qty <= 0) {
    return NextResponse.json({
      ok: false,
      code: 'STOCK_TIDAK_ADA',
      artikel,
      sizeLabel,
      message: `Tidak ada stock real untuk ${info?.kode || artikel} size ${sizeLabel}. Barang belum pernah discan masuk atau sudah habis.`,
    }, { status: 400 })
  }
  if (row.qty < qty) {
    return NextResponse.json({
      ok: false,
      code: 'STOCK_TIDAK_CUKUP',
      artikel,
      sizeLabel,
      sisa: row.qty,
      message: `Stock real tidak cukup: sisa ${row.qty} pcs untuk ${info?.kode || artikel} size ${sizeLabel} (diminta ${qty} pcs).`,
    }, { status: 400 })
  }

  const entry: OutEntry = {
    id: crypto.randomUUID(),
    ts: new Date().toISOString(),
    barcode: barcode || `${artikel}${code}`,
    artikel,
    sizeCode: code,
    sizeLabel,
    qty,
    dept: info?.dept,
    deptDetail: info?.deptDetail,
    hjp: info?.hjp,
    modul: info?.modul,
  }

  try {
    const sisa = await mutate((d) => {
      // VALIDASI DI DALAM TRANSAKSI: bila perangkat lain memotong stok lebih dulu
      // (versi doc berubah), retry memuat ulang doc terbaru dan cek ini dijalankan
      // ulang — stok tidak bisa minus karena balapan antar request/perangkat.
      const rowNow = findStockRow(d, artikel, sizeLabel)
      if (!rowNow || rowNow.qty <= 0) {
        throw new BizError('STOCK_TIDAK_ADA',
          `Tidak ada stock real untuk ${info?.kode || artikel} size ${sizeLabel}. Barang belum pernah discan masuk atau sudah habis.`,
          { artikel, sizeLabel })
      }
      if (rowNow.qty < qty) {
        throw new BizError('STOCK_TIDAK_CUKUP',
          `Stock real tidak cukup: sisa ${rowNow.qty} pcs untuk ${info?.kode || artikel} size ${sizeLabel} (diminta ${qty} pcs).`,
          { artikel, sizeLabel, sisa: rowNow.qty })
      }
      const r2 = upsertStockRow(d, artikel, code, sizeLabel, -qty, { kind: 'keluar', maps: flowMapsOf(d) })
      d.outLog.push(entry)
      if (d.outLog.length > 2000) d.outLog = d.outLog.slice(-2000)
      // HISTORY: barang keluar (SJ/retur digabung) — status DIKIRIM, konfirmasi DITERIMA di halaman History
      addHist(d, {
        id: crypto.randomUUID(),
        ts: entry.ts,
        date: dayBangkok(entry.ts),
        type: 'KELUAR',
        reason: 'SJ',
        barcode: entry.barcode,
        artikel,
        sizeCode: code,
        sizeLabel,
        qty,
        status: 'DIKIRIM',
        srcId: entry.id,
        ref: `SJ-${todayBangkok().replaceAll('-', '')}`,
        dept: info?.dept,
        deptDetail: info?.deptDetail,
        hjp: info?.hjp,
        modul: info?.modul,
      })
      return r2.qty
    })

    return NextResponse.json({
      ok: true,
      item: {
        kode: info?.kode || artikel,
        artikel,
        sizeCode: code,
        sizeLabel,
        qtyOut: qty,
        sisa,
        hjp: info?.hjp || 0,
        dept: info?.dept || '',
        deptDetail: info?.deptDetail || '',
      },
    })
  } catch (e) {
    // Penolakan bisnis dari dalam transaksi (stok habis/berkurang perangkat lain
    // di antara baca dan tulis) dijawab sebagai 400 biasa, bukan error 500.
    if (e instanceof BizError) {
      return NextResponse.json({ ok: false, code: e.code, message: e.message, ...e.payload }, { status: 400 })
    }
    throw e
  }
}

/** GET: log stock keluar hari ini + ringkasan */
export async function GET() {
  const db = await ensureDB()
  const today = todayBangkok()
  const todayEntries = db.outLog.filter((e) => dayBangkok(e.ts) === today)
  const recent = [...db.outLog].slice(-60).reverse()

  const groups = new Map<string, {
    artikel: string
    kode?: string
    dept?: string
    deptDetail?: string
    sizeLabel: string
    sizeCode: string
    qty: number
    hjp?: number
    lastTs: string
  }>()
  for (const e of todayEntries) {
    const key = `${e.artikel}|${normLabel(e.sizeLabel)}`
    const cur = groups.get(key)
    if (cur) {
      cur.qty += e.qty
      if (e.ts > cur.lastTs) cur.lastTs = e.ts
    } else {
      groups.set(key, {
        artikel: e.artikel,
        kode: findMasterByArtikel(db, e.artikel)?.kode,
        dept: e.dept,
        deptDetail: e.deptDetail,
        sizeLabel: e.sizeLabel,
        sizeCode: e.sizeCode,
        qty: e.qty,
        hjp: e.hjp,
        lastTs: e.ts,
      })
    }
  }

  const garr = [...groups.values()].sort((a, b) => b.lastTs.localeCompare(a.lastTs))

  return NextResponse.json({
    recent,
    today: {
      date: today,
      count: todayEntries.length,
      qty: todayEntries.reduce((s, e) => s + e.qty, 0),
      jenis: groups.size,
      nilai: garr.reduce((s, g) => s + g.qty * (g.hjp || 0), 0),
      groups: garr,
    },
  })
}
