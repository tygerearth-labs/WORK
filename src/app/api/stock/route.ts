import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, normLabel, soldMapOf, outMapOf, findMasterByArtikel, globalQOf, todayBangkok, dayBangkok } from '@/lib/store'
import type { StockRowApi, StockBrandRow } from '@/lib/types'

export const dynamic = 'force-dynamic'

/** Window analisa penjualan halaman Stock Real — 7 hari terakhir (Asia/Bangkok) */
const ANALISA_DAYS = 7

/**
 * Jenis produk yang DISEMBUNYIKAN dari halaman Stock Real (tabel Analisa Penjualan 7 Hari,
 * tabel Analisa per Brand & StatCards ikut konsisten) — dicocokkan substring case-insensitive
 * ke nama produk Master Stock (deptDetail), contoh: "PANJANG/REGULAR FIT/Denim Pants".
 */
const HIDE_PRODUK = ['PANJANG', 'REGULAR FIT', 'CARGO']
const hideProdukRe = new RegExp(HIDE_PRODUK.join('|'), 'i')

export async function GET(req: NextRequest) {
  const db = await ensureDB()
  const sp = req.nextUrl.searchParams
  const q = (sp.get('q') || '').toLowerCase()
  const dept = sp.get('dept') || ''
  const issuesOnly = sp.get('issues') === '1'
  const status = sp.get('status') || '' // '' | 'laku' | 'tidak' — status per ARTIKEL (analisa 7 hari)
  const sort = sp.get('sort') || '' // '' alfabetis | 'sisa-asc' stock real terendah duluan | 'globalq-asc' stock global terendah duluan
  const page = Math.max(1, Number(sp.get('page')) || 1)
  const pageSize = Math.min(200, Math.max(10, Number(sp.get('pageSize')) || 50))
  const sold = soldMapOf(db)
  const outM = outMapOf(db)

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

  /**
   * Lookup penjualan per baris stock. Baris bag bisa pakai kode penuh (SPBONDMED12,
   * input Excel/adjust) sementara map penjualan pakai artikel9 (SPBONDMED) — coba keduanya.
   */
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

  let rows: StockRowApi[] = db.stockReal.map((r) => {
    const master = findMasterByArtikel(db, r.artikel)
    const gq = globalQOf(db, r.artikel)
    const s = soldOf(sold, r.artikel, r.sizeLabel)
    const o = outM.get(`${r.artikel}|${normLabel(r.sizeLabel)}`) || 0
    // qty tersimpan = stock sekarang (sudah berkurang oleh penjualan diterapkan & stock keluar)
    // masuk = total yang pernah discan masuk
    const masuk = r.qty + s + o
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

  // ---------- PATOKAN: hanya artikel yang PERNAH MASUK ----------
  // Total masuk dihitung per ARTIKEL (qty sekarang + terjual + keluar SJ). Artikel yang semua
  // barisnya masuk = 0 — hanya muncul karena baris selisih import penjualan (terjual tanpa
  // pernah discan/input masuk ke pop up) — TIDAK ditampilkan di halaman Stock Real.
  const masukPerArtikel = new Map<string, number>()
  for (const r of rows) masukPerArtikel.set(r.artikel, (masukPerArtikel.get(r.artikel) || 0) + r.masuk)
  rows = rows.filter((r) => (masukPerArtikel.get(r.artikel) || 0) > 0)

  // ---------- SEMBUNYIKAN JENIS PRODUK PANJANG / REGULAR FIT / CARGO ----------
  // Satu artikel bisa punya BANYAK varian master (kode extend per warna) — deptDetail bisa
  // beda antar varian & findMasterByArtikel hanya memakai varian qty terbesar sbg
  // representasi baris. Karena itu artikel disembunyikan bila SALAH SATU variannya
  // mengandung kata tersembunyi — jangan andalkan deptDetail baris saja.
  const hideArtikel = new Set<string>()
  for (const i of db.master.items) {
    if (hideProdukRe.test(i.deptDetail || '')) {
      hideArtikel.add((i.artikel || '').toUpperCase())
      hideArtikel.add(i.kode.slice(0, 9).toUpperCase())
    }
  }
  rows = rows.filter((r) => !hideArtikel.has(r.artikel.toUpperCase()) && !hideProdukRe.test(r.deptDetail || ''))

  // daftar dept utk filter — dihitung SETELAH filter pernah-masuk & SEBELUM filter q/dept/status
  // supaya opsi dept tetap stabil saat user sedang mencari/memfilter
  const depts = [...new Set(rows.map((r) => r.dept).filter(Boolean))].sort()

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
    sisa: rows.reduce((s, r) => s + r.sisa, 0),
    issues: rows.filter((r) => r.sisa < 0 || (r.globalQ > 0 && r.masuk > r.globalQ)).length,
  }
  const sold7Total = rows.reduce((s, r) => s + r.sold7, 0)

  // ---------- tabel ANALISA PER BRAND (7 hari) ----------
  // kelompokkan per ARTIKEL dulu (status = laku/tidak laku level artikel), lalu agregat per brand
  interface ArtAgg { brand: string; sisa: number; sold7: number }
  const artAgg = new Map<string, ArtAgg>()
  for (const r of rows) {
    let a = artAgg.get(r.artikel)
    if (!a) {
      a = { brand: r.brand || '(tanpa brand)', sisa: 0, sold7: 0 }
      artAgg.set(r.artikel, a)
    }
    a.sisa += r.sisa
    a.sold7 += r.sold7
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

  // ---------- filter STATUS per artikel (analisa 7 hari) ----------
  // laku  = ada penjualan dalam 7 hari terakhir
  // tidak = stock real masih ada tapi 0 terjual dalam 7 hari (kandidat perhatian/retur)
  if (status === 'laku' || status === 'tidak') {
    rows = rows.filter((r) => {
      const a = artAgg.get(r.artikel)!
      return status === 'laku' ? a.sold7 > 0 : a.sold7 === 0 && a.sisa > 0
    })
  }

  // ---------- urutan baris ----------
  // default: alfabetis per artikel+ukuran.
  // sort=sisa-asc / globalq-asc: STOK PALING RENDAH DI ATAS — total per ARTIKEL (bukan per ukuran)
  // dipakai sebagai kunci utama, jadi semua ukuran 1 artikel tetap ngumpul & paging tetap benar.
  const totSisaOf = (a: string) => artAgg.get(a)?.sisa ?? 0
  if (sort === 'sisa-asc') {
    rows.sort((a, b) => totSisaOf(a.artikel) - totSisaOf(b.artikel) || a.artikel.localeCompare(b.artikel) || a.sizeLabel.localeCompare(b.sizeLabel))
  } else if (sort === 'globalq-asc') {
    rows.sort((a, b) => a.globalQ - b.globalQ || totSisaOf(a.artikel) - totSisaOf(b.artikel) || a.artikel.localeCompare(b.artikel) || a.sizeLabel.localeCompare(b.sizeLabel))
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
    totals,
    window: { from, to: today, days: ANALISA_DAYS },
    sold7Total,
    brands,
    status,
  })
}
