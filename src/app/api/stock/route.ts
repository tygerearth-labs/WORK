import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, normLabel, stockViewRows, globalQOf, findMasterByArtikel, todayBangkok, dayBangkok } from '@/lib/store'
import type { StockRowApi, StockBrandRow } from '@/lib/types'

export const dynamic = 'force-dynamic'

/** Window analisa penjualan halaman Stock Real — 7 hari terakhir (Asia/Bangkok) */
const ANALISA_DAYS = 7

export async function GET(req: NextRequest) {
  const db = await ensureDB()
  const sp = req.nextUrl.searchParams
  const q = (sp.get('q') || '').toLowerCase()
  const dept = sp.get('dept') || ''
  const issuesOnly = sp.get('issues') === '1'
  const status = sp.get('status') || '' // '' | 'laku' | 'tidak' — status per ARTIKEL (analisa 7 hari)
  const mode = sp.get('mode') || '' // 'global' = TAB STOCK GLOBAL — hanya stock yang belum pernah masuk Pop Up
  const sort = sp.get('sort') || '' // '' alfabetis | 'sisa-asc' stock real terendah duluan | 'globalq-asc'/'globalq-desc' urut total Stok BMC per artikel (tab global)
  const range = sp.get('range') || '' // filter RANGE STOK BMC per ukuran (tab global): '1-5' | '6-10' | '11-20' | '21-50' | '51+'
  const disc = sp.get('disc') || '' // filter DISKON persis seperti di Master Stock (tab global)
  const showKeluar = sp.get('showKeluar') === '1' // tab real: tampilkan juga artikel yang sudah DIRETUR/DIKELUARKAN SEMUA (default: disembunyikan)
  const page = Math.max(1, Number(sp.get('page')) || 1)
  const pageSize = Math.min(200, Math.max(10, Number(sp.get('pageSize')) || 50))

  // ---------- window 7 hari (Asia/Bangkok) ----------
  const today = todayBangkok()
  const from = dayBangkok(new Date(Date.now() - (ANALISA_DAYS - 1) * 86400000).toISOString())
  const inWindow = (d: string) => d >= from && d <= today

  // ---------- penjualan 7 HARI terakhir per artikel9|UKURAN (dari import penjualan yang diterapkan) ----------
  const sold7 = new Map<string, number>()
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    for (const [d, a] of Object.entries(imp.agg || {})) {
      if (!inWindow(d)) continue
      for (const [key, qty] of Object.entries(a.size || {})) {
        const k = key.toUpperCase()
        sold7.set(k, (sold7.get(k) || 0) + qty)
      }
    }
  }

  const soldOf = (m: Map<string, number>, artikel: string, sizeLabel: string): number => {
    const u = normLabel(sizeLabel)
    const v = m.get(`${artikel}|${u}`)
    if (v !== undefined) return v
    if (/^SPBOND/.test(artikel)) return m.get(`${artikel.slice(0, 9)}|${u}`) || 0
    return 0
  }

  // ---------- Stok Akhir KARTU STOCK BMC per artikel9|UKURAN ----------
  // ATURAN SAMA dengan /api/bmc/artikel (panel KARTU STOCK BMC): baris dgn stok akhir
  // NEGATIF = baris koreksi/selisih di kartu (bukan barang utk di-request) — DIBUANG.
  // Tanpa ini chip ukuran bisa muncul dr baris noise kartu: contoh kasus produk topi
  // yg di kartu BMC cuma ada ukuran FR, tapi chip ukuran lain tetap muncul karena
  // kartu juga berisi baris negatif utk ukuran lain — chip & panel kartu harus konsisten.
  const bmcBySize = new Map<string, number>()
  for (const r of db.bmc?.rows || []) {
    const a9 = (r.barcode || r.kodeExtend || '').toUpperCase().slice(0, 9)
    if (!a9 || /^0{4,}/.test(a9)) continue
    if (/^SPBOND/.test(r.kodeExtend.toUpperCase())) continue
    if ((r.stokAkhir || 0) < 0) continue
    const key = `${a9}|${normLabel(r.ukuran)}`
    bmcBySize.set(key, (bmcBySize.get(key) || 0) + (r.stokAkhir || 0))
  }

  // ---------- baris = DEFINISI TUNGGAL stockViewRows (store.ts) ----------
  // SEMUA baris stock real dihitung & ditampilkan (tanpa penyembunyian) supaya total
  // StatCards = kenyataan DB: Sisa = Masuk − Keluar − Terjual + Adjust. DIPAKAI BERSAMA
  // /api/summary (kartu dashboard). Jangan duplikasi filter penyembunyi di sini.
  const viewRows = stockViewRows(db)
  let rows: StockRowApi[] = viewRows.map(({ r, masuk, sold: s, out: o, adj, note, master }) => {
    const gq = globalQOf(db, r.artikel)
    return {
      artikel: r.artikel,
      kode: master?.kode || r.artikel,
      sizeCode: r.sizeCode,
      sizeLabel: r.sizeLabel,
      masuk,
      keluar: o,
      real: r.qty,
      sold: s,
      sisa: r.qty,
      adj,
      lastAdjNote: note,
      updatedAt: r.updatedAt,
      auto: r.auto,
      dept: master?.dept || '',
      deptDetail: master?.deptDetail || '',
      modul: master?.modul || '',
      hjp: master?.hjp || 0,
      disc: master?.disc || '',
      globalQ: gq.q,
      colorCount: gq.colors,
      brand: (master?.prinsipal || '').toUpperCase(),
      sold7: soldOf(sold7, r.artikel, r.sizeLabel),
      bmc: bmcBySize.get(`${r.artikel}|${normLabel(r.sizeLabel)}`) || 0,
      bmcAda: bmcBySize.has(`${r.artikel}|${normLabel(r.sizeLabel)}`),
    }
  })

  // daftar dept utk filter — dihitung sebelum filter q/dept/status
  // supaya opsi dept tetap stabil saat user sedang mencari/memfilter
  // (tab global: dihitung ulang dari baris global + daftar DISKON ikut diisi)
  let depts = [...new Set(rows.map((r) => r.dept).filter(Boolean))].sort()
  let discs: string[] = []

  if (q) {
    rows = rows.filter((r) =>
      r.artikel.toLowerCase().includes(q) ||
      r.kode.toLowerCase().includes(q) ||
      r.deptDetail.toLowerCase().includes(q) ||
      r.modul.toLowerCase().includes(q) ||
      r.brand.toLowerCase().includes(q),
    )
  }
  if (dept) rows = rows.filter((r) => r.dept === dept)
  if (issuesOnly) rows = rows.filter((r) => r.sisa < 0 || (r.globalQ > 0 && r.masuk > r.globalQ))

  // ---------- totals (StatCards) & TABEL ANALISA PER BRAND — dihitung SEBELUM filter status ----------
  const totals = {
    masuk: rows.reduce((s, r) => s + r.masuk, 0),
    keluar: rows.reduce((s, r) => s + r.keluar, 0),
    real: rows.reduce((s, r) => s + r.real, 0),
    sold: rows.reduce((s, r) => s + r.sold, 0),
    adj: rows.reduce((s, r) => s + r.adj, 0),
    sisa: rows.reduce((s, r) => s + r.sisa, 0),
    issues: rows.filter((r) => r.sisa < 0 || (r.globalQ > 0 && r.masuk > r.globalQ)).length,
  }
  const sold7Total = rows.reduce((s, r) => s + r.sold7, 0)

  // ---------- tabel ANALISA PER BRAND (7 hari) ----------
  // kelompokkan per ARTIKEL dulu (status = laku/tidak laku level artikel), lalu agregat per brand
  interface ArtAgg { brand: string; sisa: number; sold7: number; keluar: number }
  const artAgg = new Map<string, ArtAgg>()
  for (const r of rows) {
    let a = artAgg.get(r.artikel)
    if (!a) {
      a = { brand: r.brand || '(tanpa brand)', sisa: 0, sold7: 0, keluar: 0 }
      artAgg.set(r.artikel, a)
    }
    a.sisa += r.sisa
    a.sold7 += r.sold7
    a.keluar += r.keluar
  }
  const brandMap = new Map<string, StockBrandRow & { habis: number }>()
  for (const a of artAgg.values()) {
    let b = brandMap.get(a.brand)
    if (!b) {
      b = { brand: a.brand, produk: 0, sisa: 0, sold7: 0, laku: 0, tidakLaku: 0, habis: 0 }
      brandMap.set(a.brand, b)
    }
    b.produk++
    b.sisa += a.sisa
    b.sold7 += a.sold7
    if (a.sold7 > 0) b.laku++
    else if (a.sisa > 0) b.tidakLaku++
    else b.habis++
  }
  const brands = [...brandMap.values()]
    .sort((a, b) => b.sold7 - a.sold7 || b.laku - a.laku || a.brand.localeCompare(b.brand))
    .map(({ habis: _habis, ...rest }) => rest)

  // ---------- TAB STOCK REAL: sembunyikan artikel yang sudah DIRETUR / DIKELUARKAN SEMUA ----------
  // Artikel dgn total sisa <= 0 tapi punya riwayat keluar (retur/SJ) tidak ditampilkan lagi di
  // tabel — barangnya sudah tidak ada di pop up, biar tabel rapi. Toggle "Retur/Keluar"
  // (showKeluar=1) menampilkannya lagi; tombol Masalah (issuesOnly) juga tetap memperlihatkan
  // baris minus yang perlu di-adjust. Totals StatCards & analisa brand di atas dihitung SEBELUM
  // filter ini → patokan angka tidak berubah.
  if (mode !== 'global' && !showKeluar && !issuesOnly) {
    const keluarHabis = new Set(
      [...artAgg.entries()].filter(([, a]) => a.sisa <= 0 && a.keluar > 0).map(([art]) => art),
    )
    if (keluarHabis.size > 0) rows = rows.filter((r) => !keluarHabis.has(r.artikel))
  }

  // ---------- TAB STOCK GLOBAL: hanya stock yang BELUM PERNAH MASUK ke Pop Up ----------
  // Sumber = KARTU STOCK BMC (stok akhir > 0, aturan noise sama dgn chip ukuran) — pasangan
  // artikel|size yang SUDAH ADA di pop up DIKECUALIKAN (pernah scan/Excel masuk, masih ada
  // fisiknya, atau pernah di-adjust). StatCards & analisa brand di atas tetap dihitung dari
  // STOCK REAL (menggambarkan fisik pop up). Filter status & masalah tidak berlaku di tab ini.
  if (mode === 'global') {
    // pasangan artikel|size yang SUDAH ADA di pop up — dikecualikan dari tab global:
    // pernah discan masuk / input Excel masuk (counter masuk > 0), ATAU masih ada fisiknya
    // (qty > 0 — termasuk masuk via shipment DITERIMA), ATAU pernah di-adjust (opname/manual)
    const masukSet = new Set<string>()
    for (const v of viewRows) {
      if (v.masuk > 0 || v.r.qty > 0 || v.adj > 0) masukSet.add(`${v.r.artikel}|${normLabel(v.r.sizeLabel)}`)
    }
    const sizeCodeByLabel = new Map(db.sizes.rows.filter((r) => r.active).map((r) => [normLabel(r.label), r.code]))
    rows = [...bmcBySize.entries()]
      .filter(([k, stok]) => stok > 0 && !masukSet.has(k))
      .map(([key, stok]): StockRowApi => {
        const [a9, lbl] = key.split('|')
        const master = findMasterByArtikel(db, a9)
        const gq = globalQOf(db, a9)
        return {
          artikel: a9,
          kode: master?.kode || a9,
          sizeCode: sizeCodeByLabel.get(lbl) || '',
          sizeLabel: lbl,
          masuk: 0,
          keluar: 0,
          real: 0,
          sold: 0,
          sisa: 0,
          adj: 0,
          updatedAt: '',
          auto: false,
          dept: master?.dept || '',
          deptDetail: master?.deptDetail || '',
          modul: master?.modul || '',
          hjp: master?.hjp || 0,
          disc: master?.disc || '',
          globalQ: gq.q,
          colorCount: gq.colors,
          brand: (master?.prinsipal || '').toUpperCase(),
          sold7: soldOf(sold7, a9, lbl),
          bmc: stok,
          bmcAda: true,
        }
      })
    if (q) {
      rows = rows.filter((r) =>
        r.artikel.toLowerCase().includes(q) ||
        r.kode.toLowerCase().includes(q) ||
        r.deptDetail.toLowerCase().includes(q) ||
        r.modul.toLowerCase().includes(q) ||
        r.brand.toLowerCase().includes(q),
      )
    }
    // daftar opsi filter tab global: Departemen + Diskon dihitung dari baris global
    // (sebelum filter diterapkan, supaya opsi tetap stabil saat memfilter)
    depts = [...new Set(rows.map((r) => r.dept).filter(Boolean))].sort()
    discs = [...new Set(rows.map((r) => r.disc).filter(Boolean))].sort()
    // filter RANGE STOK BMC per ukuran: '1-5' | '6-10' | '11-20' | '21-50' | '51+'
    if (range) {
      const [min, max] = range.endsWith('+')
        ? [Number(range.slice(0, -1)) || 0, Infinity]
        : range.split('-').map((n) => Number(n)) as [number, number]
      rows = rows.filter((r) => r.bmc >= (min || 0) && r.bmc <= (Number.isFinite(max) ? max : Infinity))
    }
    // filter DISKON persis seperti tercantum di Master Stock
    if (disc) rows = rows.filter((r) => r.disc === disc)
    if (dept) rows = rows.filter((r) => r.dept === dept)
  } else if (status === 'laku' || status === 'tidak') {
    // ---------- filter STATUS per artikel (analisa 7 hari — tab Stock Real) ----------
    // laku  = ada penjualan dalam 7 hari terakhir
    // tidak = stock real masih ada tapi 0 terjual dalam 7 hari (kandidat perhatian/retur)
    rows = rows.filter((r) => {
      const a = artAgg.get(r.artikel)!
      return status === 'laku' ? a.sold7 > 0 : a.sold7 === 0 && a.sisa > 0
    })
  }

  // ---------- urutan baris ----------
  // default: alfabetis per artikel+ukuran.
  // sort=sisa-asc: STOK REAL PALING RENDAH DI ATAS — total per ARTIKEL (bukan per ukuran)
  // dipakai sebagai kunci utama, jadi semua ukuran 1 artikel tetap ngumpul & paging tetap benar.
  // sort=globalq-asc/desc (tab Stock Global): urut berdasarkan TOTAL STOK BMC per artikel —
  // asc = tersedikit duluan, desc = TERBANYAK DULUAN (kunci = angka yang tampil di kolom Stok BMC).
  const totSisaOf = (a: string) => artAgg.get(a)?.sisa ?? 0
  const bmcTot = new Map<string, number>()
  if (mode === 'global') for (const r of rows) bmcTot.set(r.artikel, (bmcTot.get(r.artikel) || 0) + r.bmc)
  const bmcTotOf = (a: string) => bmcTot.get(a) ?? 0
  if (sort === 'sisa-asc') {
    rows.sort((a, b) => totSisaOf(a.artikel) - totSisaOf(b.artikel) || a.artikel.localeCompare(b.artikel) || a.sizeLabel.localeCompare(b.sizeLabel))
  } else if (sort === 'globalq-asc') {
    rows.sort((a, b) => bmcTotOf(a.artikel) - bmcTotOf(b.artikel) || a.artikel.localeCompare(b.artikel) || a.sizeLabel.localeCompare(b.sizeLabel))
  } else if (sort === 'globalq-desc') {
    rows.sort((a, b) => bmcTotOf(b.artikel) - bmcTotOf(a.artikel) || a.artikel.localeCompare(b.artikel) || a.sizeLabel.localeCompare(b.sizeLabel))
  } else {
    rows.sort((a, b) => a.artikel.localeCompare(b.artikel) || a.sizeLabel.localeCompare(b.sizeLabel))
  }

  const total = rows.length
  const start = (page - 1) * pageSize
  return NextResponse.json({
    rows: rows.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    depts,
    discs,
    totals,
    window: { from, to: today, days: ANALISA_DAYS },
    sold7Total,
    brands,
    status,
  })
}
