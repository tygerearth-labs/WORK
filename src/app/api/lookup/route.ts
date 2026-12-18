import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, normLabel } from '@/lib/store'
import { splitBarcode } from '@/lib/stock-xlsx'

export const dynamic = 'force-dynamic'

/**
 * GET /api/lookup?barcode=50410261214 atau ?artikel=504102612
 * LOOKING SIZE STOCK — cek stock tersedia per ukuran untuk satu artikel.
 * Barcode 11 digit → artikel 9 digit pertama + kode size 2 digit terakhir (dipakai sebagai info).
 * Tabel ukuran dibangun dari Stock Real Pop Up per artikel (+ semua ukuran aktif bila belum ada scan).
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const barcode = (sp.get('barcode') || '').trim()
  let artikel = (sp.get('artikel') || '').trim().toUpperCase()

  const db = await ensureDB()
  if (db.master.items.length === 0) {
    return NextResponse.json({ ok: false, message: 'Master Stock masih kosong — upload MASTER STOCK.xlsx dulu di halaman Master.' }, { status: 400 })
  }

  let sizeCodeHint = ''
  if (barcode && !artikel) {
    const s = splitBarcode(barcode)
    artikel = s.artikel
    sizeCodeHint = s.code || ''
    // pilih kandidat artikel yang ada di master
    if (artikel && !db.master.items.some((m) => m.kode.startsWith(artikel))) {
      // barcode tidak cocok — coba pola lain (mis. barcode memuat prefix/checkdigit)
      const alt = barcode.toUpperCase().replace(/[^0-9A-Z]/g, '')
      for (const len of [9, 8, 7, 6]) {
        const cand = alt.slice(0, len)
        if (db.master.items.some((m) => m.kode.startsWith(cand))) {
          artikel = cand
          break
        }
      }
    }
  }

  // dukung kode lengkap 11 digit (artikel+warna) — ambil 9 pertama
  if (artikel.length > 9) artikel = artikel.slice(0, 9)

  if (!artikel) {
    return NextResponse.json({ ok: false, message: 'Isi barcode / artikel terlebih dahulu.' }, { status: 400 })
  }

  const masterItems = db.master.items.filter((m) => m.kode.startsWith(artikel))
  if (masterItems.length === 0) {
    return NextResponse.json({ ok: false, message: `Artikel ${artikel} tidak ditemukan di Master Stock.` }, { status: 404 })
  }

  // representasi: kode dengan qty master terbesar (contoh 504102612HT)
  const rep = [...masterItems].sort((a, b) => b.q - a.q)[0]

  const rows = db.stockReal.filter((r) => r.artikel === artikel)
  const realByLabel = new Map<string, number>()
  for (const r of rows) {
    const k = normLabel(r.sizeLabel)
    realByLabel.set(k, (realByLabel.get(k) || 0) + r.qty)
  }

  const activeSizes = db.sizes.rows.filter((r) => r.active)
  let sizes: { sizeCode: string; sizeLabel: string; real: number }[]
  if (rows.length > 0) {
    // tampilkan ukuran yang pernah discan masuk (stock tersedia)
    sizes = rows.map((r) => ({ sizeCode: r.sizeCode, sizeLabel: r.sizeLabel, real: r.qty }))
  } else {
    // belum ada scan — tampilkan semua ukuran aktif dengan stock 0
    sizes = activeSizes.map((r) => ({ sizeCode: r.code, sizeLabel: r.label, real: 0 }))
  }
  // dedup label (gabungkan bila ukuran sama muncul dua kali)
  const merged = new Map<string, { sizeCode: string; sizeLabel: string; real: number }>()
  for (const s of sizes) {
    const k = normLabel(s.sizeLabel)
    const cur = merged.get(k)
    if (cur) cur.real += s.real
    else merged.set(k, { ...s })
  }

  return NextResponse.json({
    ok: true,
    barcode: barcode || `${artikel}${sizeCodeHint}`,
    artikel,
    kode: rep.kode,
    dept: rep.dept,
    deptDetail: rep.deptDetail,
    modul: rep.modul,
    hjp: rep.hjp,
    disc: rep.disc,
    colors: masterItems.map((m) => ({ kode: m.kode, q: m.q })).sort((a, b) => b.q - a.q),
    globalQ: masterItems.reduce((s, m) => s + (m.q || 0), 0),
    stockRealTotal: rows.reduce((s, r) => s + r.qty, 0),
    sizes: [...merged.values()],
  })
}
