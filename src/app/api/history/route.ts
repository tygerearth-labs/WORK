import { NextRequest, NextResponse } from 'next/server'
import {
  ensureDB, mutate, pushEvent, todayBangkok, dayBangkok, normLabel,
  upsertStockRow, findMasterByArtikel, addHist,
} from '@/lib/store'
import type { HistArtikelSummary, HistEntry, HistoryResponse } from '@/lib/types'

export const dynamic = 'force-dynamic'

/**
 * HISTORY STOCK — RINGKASAN PER ARTIKEL per hari, 3 kategori saja (kolom terpisah):
 *   1. MASUK REAL  — barang yang BENAR-BENAR sudah masuk stock real
 *                    (scan masuk, upload Excel, shipment/manual yang sudah DITERIMA;
 *                    dihitung pada receivedDate — tanggal masuk real, bukan tanggal dikirim)
 *   2. KELUAR      — SJ / retur (Stock Tidak Laku) — BUKAN penjualan
 *   3. PENJUALAN   — dari import Excel penjualan (salesImports, group per artikel+ukuran
 *                    dijumlahkan per artikel, ditempatkan pada periodFrom file)
 * Shipment/SJ yang masih DIKIRIM TIDAK masuk ringkasan — dikembalikan terpisah di `pending`.
 *
 * GET    ?date=YYYY-MM-DD&q=  → perArtikel (urut artikel) + pending + summary total
 * POST   { barcode|artikel, sizeCode?, qty, note? }  → catat SHIPMENT barang DIKIRIM dari prinsipal
 *          (status DIKIRIM — BELUM masuk stock real). Saat barang tiba, tandai DITERIMA
 *          lewat PATCH → baru masuk Stock Real Pop Up (receivedAt = kapan masuk real stock).
 * PATCH  { id, status: 'DITERIMA' } → tandai diterima. MASUK (SHIPMENT/MANUAL) = +stock real;
 *          KELUAR (SJ) = konfirmasi diterima tujuan (stock sudah dikurangi saat dikirim).
 * DELETE ?id= → hapus entri manual/shipment (bila sudah DITERIMA, stock real dikembalikan).
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const date = (sp.get('date') || todayBangkok()).slice(0, 10)
  const q = String(sp.get('q') || '').trim().toUpperCase()

  const db = await ensureDB()
  const hist = db.histLog || []

  // --- agregasi 3 kategori ke SATU map per artikel ---
  type Acc = { artikel: string; deptDetail?: string; masuk: number; keluar: number; jual: number }
  const acc = new Map<string, Acc>()

  // 1) MASUK REAL: barang yang benar-benar sudah masuk stock real (status DITERIMA)
  for (const h of hist) {
    if (h.type !== 'MASUK' || h.status !== 'DITERIMA') continue
    const d = h.receivedDate || h.date // scan/upload: hari yang sama; shipment: hari DITERIMA
    if (d !== date) continue
    const cur: Acc = acc.get(h.artikel) || { artikel: h.artikel, deptDetail: h.deptDetail, masuk: 0, keluar: 0, jual: 0 }
    cur.masuk += h.qty
    if (!cur.deptDetail && h.deptDetail) cur.deptDetail = h.deptDetail
    acc.set(h.artikel, cur)
  }

  // 2) KELUAR: SJ / retur (bukan penjualan) — stock sudah dikurangi di tanggal kejadian
  for (const h of hist) {
    if (h.type !== 'KELUAR' || h.date !== date) continue
    const cur: Acc = acc.get(h.artikel) || { artikel: h.artikel, deptDetail: h.deptDetail, masuk: 0, keluar: 0, jual: 0 }
    cur.keluar += h.qty
    if (!cur.deptDetail && h.deptDetail) cur.deptDetail = h.deptDetail
    acc.set(h.artikel, cur)
  }

  // 3) PENJUALAN: group import Excel penjualan yang sudah diposting (tanggal = periodFrom)
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied' || imp.periodFrom !== date) continue
    for (const g of imp.groups) {
      const cur: Acc = acc.get(g.a) || { artikel: g.a, deptDetail: findMasterByArtikel(db, g.a)?.deptDetail, masuk: 0, keluar: 0, jual: 0 }
      cur.jual += g.qty
      if (!cur.deptDetail) cur.deptDetail = findMasterByArtikel(db, g.a)?.deptDetail
      acc.set(g.a, cur)
    }
  }

  const perArtikel = [...acc.values()]
    .map((v) => ({ ...v, net: v.masuk - v.keluar - v.jual }))
    .filter((v) => !q || v.artikel.includes(q) || (v.deptDetail || '').toUpperCase().includes(q))
    .sort((a, b) => a.artikel.localeCompare(b.artikel))

  // summary total hari itu (sebelum filter pencarian)
  const masukQty = [...acc.values()].reduce((s, v) => s + v.masuk, 0)
  const keluarQty = [...acc.values()].reduce((s, v) => s + v.keluar, 0)
  const jualQty = [...acc.values()].reduce((s, v) => s + v.jual, 0)

  // shipment/SJ yang masih MENUNGGU konfirmasi — semua tanggal, terbaru duluan
  const pending = hist
    .filter((h) => h.status === 'DIKIRIM')
    .sort((a, b) => b.ts.localeCompare(a.ts))

  const res: HistoryResponse = {
    date,
    perArtikel,
    pending,
    summary: { masukQty, keluarQty, jualQty, netQty: masukQty - keluarQty - jualQty },
  }
  return NextResponse.json(res)
}

/** POST: catat barang DIKIRIM dari prinsipal (shipment) — belum masuk stock real */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const qty = Math.max(1, Math.min(500, Number(body?.qty) || 1))
  const note = String(body?.note ?? '').slice(0, 140)

  const db = await ensureDB()
  if (db.master.items.length === 0) {
    return NextResponse.json({ message: 'Master Stock belum diimport — upload MASTER STOCK.xlsx dulu di halaman Master.' }, { status: 400 })
  }

  let barcode = String(body?.barcode ?? '').trim().toUpperCase()
  let artikel = String(body?.artikel ?? '').toUpperCase().trim()
  let code = body?.sizeCode != null ? String(body.sizeCode).trim().toUpperCase() : undefined

  if (barcode && !artikel) {
    // 11 digit: artikel 9 + kode size 2; 9 digit: artikel saja
    if (barcode.length >= 11) {
      artikel = barcode.slice(0, 9)
      code = barcode.slice(9, 11)
    } else {
      artikel = barcode.slice(0, 9)
    }
  }
  if (!artikel) {
    return NextResponse.json({ message: 'Isi barcode (11 digit, contoh 12007261213) atau artikel (9 digit).' }, { status: 400 })
  }

  const masterItems = db.master.items.filter((i) => i.kode.startsWith(artikel))
  if (masterItems.length === 0) {
    return NextResponse.json({ message: `Artikel ${artikel} tidak ada di Master Stock.` }, { status: 404 })
  }
  if (code == null || code === '') {
    return NextResponse.json({
      needSize: true,
      artikel,
      master: { kode: masterItems[0].kode, dept: masterItems[0].dept, deptDetail: masterItems[0].deptDetail, modul: masterItems[0].modul, hjp: masterItems[0].hjp, disc: masterItems[0].disc, q: masterItems[0].q },
      sizes: db.sizes.rows.filter((r) => r.active),
    }, { status: 400 })
  }
  const sizeRow = db.sizes.rows.find((r) => r.active && r.code === code)
  if (!sizeRow) {
    return NextResponse.json({
      needSize: true,
      artikel,
      sizeCode: code,
      sizes: db.sizes.rows.filter((r) => r.active),
    }, { status: 400 })
  }

  const info = findMasterByArtikel(db, artikel)
  const now = new Date().toISOString()
  const entry: HistEntry = {
    id: crypto.randomUUID(),
    ts: now,
    date: todayBangkok(),
    type: 'MASUK',
    reason: 'SHIPMENT',
    barcode: barcode || `${artikel}${code}`,
    artikel,
    sizeCode: code,
    sizeLabel: sizeRow.label,
    qty,
    status: 'DIKIRIM',
    ref: note || 'SHIPMENT',
    dept: info?.dept,
    deptDetail: info?.deptDetail,
    hjp: info?.hjp,
    modul: info?.modul,
    note,
  }

  await mutate((d) => {
    addHist(d, entry)
    pushEvent(d, 'stock', 'Barang dikirim (shipment)', `${info?.kode || artikel} · ${sizeRow.label} — ${qty} pcs DIKIRIM dari prinsipal. Belum masuk stock real — tandai DITERIMA di halaman History setelah barang tiba.`)
  })

  return NextResponse.json({ ok: true, entry })
}

/** PATCH: tandai DITERIMA — barang masuk ke stock real */
export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const id = String(body?.id ?? '')
  const status = String(body?.status ?? '').toUpperCase()

  if (status !== 'DITERIMA') {
    return NextResponse.json({ message: 'Status harus DITERIMA.' }, { status: 400 })
  }

  const out = await mutate((d) => {
    const h = (d.histLog || []).find((x) => x.id === id)
    if (!h) return { error: 'Entri history tidak ditemukan' }
    if (h.status === 'DITERIMA') return { error: 'Entri sudah DITERIMA sebelumnya' }
    const now = new Date().toISOString()
    h.status = 'DITERIMA'
    h.receivedAt = now
    h.receivedDate = todayBangkok()
    if (h.type === 'MASUK') {
      const row = upsertStockRow(d, h.artikel, h.sizeCode, h.sizeLabel, h.qty)
      pushEvent(d, 'stock', 'Shipment diterima', `${h.artikel} · ${h.sizeLabel} — +${h.qty} pcs masuk ke Stock Real Pop Up (sisa ${row.qty} pcs). Dikirim ${dayBangkok(h.ts)}, diterima hari ini.`)
      return { ok: true, type: h.type, sisa: row.qty }
    }
    pushEvent(d, 'out', 'Barang keluar diterima', `${h.artikel} · ${h.sizeLabel} — ${h.qty} pcs dikonfirmasi diterima tujuan (stock sudah dikurangi saat dikirim).`)
    return { ok: true, type: h.type }
  })

  if ('error' in out && out.error) {
    return NextResponse.json({ message: out.error }, { status: 400 })
  }
  return NextResponse.json(out)
}

/** DELETE: hapus entri manual/shipment (bila sudah DITERIMA, stock real dikembalikan) */
export async function DELETE(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const id = String(sp.get('id') ?? '')
  const out = await mutate((d) => {
    const list = d.histLog || []
    const idx = list.findIndex((x) => x.id === id)
    if (idx === -1) return { error: 'Entri history tidak ditemukan' }
    const h = list[idx]
    if (h.reason !== 'SHIPMENT' && h.reason !== 'MANUAL') {
      return { error: 'Entri otomatis (scan/upload/SJ) tidak bisa dihapus di sini — batalkan lewat undo di halaman Scan / Stock Keluar.' }
    }
    if (h.status === 'DITERIMA' && h.type === 'MASUK') {
      upsertStockRow(d, h.artikel, h.sizeCode, h.sizeLabel, -h.qty)
      pushEvent(d, 'stock', 'Shipment dibatalkan', `${h.artikel} · ${h.sizeLabel} — ${h.qty} pcs ditarik dari stock real (entri shipment dihapus).`)
    }
    list.splice(idx, 1)
    return { ok: true }
  })
  if ('error' in out && out.error) {
    return NextResponse.json({ message: out.error }, { status: 400 })
  }
  return NextResponse.json(out)
}
