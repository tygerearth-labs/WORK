import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, normLabel } from '@/lib/store'
import type { BmcArtikelGroup, BmcArtikelResponse, BmcArtikelSize } from '@/lib/types'

export const dynamic = 'force-dynamic'

/** Urutan ukuran standar (sama dengan /api/analisa): XS S M L XL XXL 3XL, FR, lalu angka */
const SIZE_RANK: Record<string, number> = { XXS: 1, XS: 2, S: 3, 'S-M': 3.5, M: 4, 'L-XL': 5.5, L: 6, XL: 7, XXL: 8, '3XL': 9, XXXL: 9, FR: 20 }
function sizeRank(u: string): number {
  const s = u.toUpperCase()
  if (SIZE_RANK[s] !== undefined) return SIZE_RANK[s]
  if (/^ONE|FREE|ALL|^OS$/.test(s)) return 19
  const n = parseInt(s, 10)
  if (Number.isFinite(n)) return 30 + n
  return 50
}

/**
 * GET /api/bmc/artikel?q=&brand=&dept=&limit=&sort= — pencarian ARTIKEL dari KARTU STOCK BMC.XLSX
 * untuk fitur REQUEST PRODUK (pilih Artikel → pilih Size yang tersedia).
 *
 * - Dikelompokkan per artikel 9 digit (dari barcode/kodeExtend), baris non-produk
 *   (artikel 000000000, SPBOND) dibuang — sama dengan aturan /api/analisa.
 * - Tiap artikel berisi daftar SIZE yang tersedia di BMC (Stok Akhir per ukuran),
 *   dikurangi Stock Real Pop Up → sisa = BMC − Real.
 * - Nama produk / brand (prinsipal) / dept / hjp / disc dicocokkan dari Master Stock;
 *   artikel yang TIDAK ada di Master diberi tanda master=false (UI menampilkan label).
 * - Pencarian q mencocokkan: artikel, kode extend, barcode, atau nama produk.
 * - Filter BRAND (prinsipal), DEPT (departemen), DISKON & MODUL — MULTI SELECT: param boleh
 *   diulang (?brand=3SCO&brand=GL) ATAU dipisah koma (?brand=3SCO,GL) — artikel lolos bila
 *   nilainya cocok dengan SALAH SATU nilai terpilih (any-of). Dropdown di UI diisi dari
 *   facets `brands` & `depts`, `discs` & `moduls` (nilai unik dari SELURUH artikel BMC,
 *   tidak terpengaruh filter aktif). Artikel tanpa Master otomatis tidak lolos filter
 *   disc/modul karena tidak punya nilai tersebut.
 * - ARTIKEL STOK 0 DISEMBUNYIKAN: artikel yang tidak punya SATU PUN ukuran dengan
 *   sisa > 0 (BMC kosong semua, atau semuanya sudah pindah ke Stock Real Pop Up)
 *   tidak ikut dihitung/ditampilkan — percuma di daftar request karena tidak ada
 *   yang bisa dikirim.
 * - PAGINATION: limit (maks 50) + offset — UI menampilkan 50 artikel per halaman
 *   dan bisa pindah halaman sampai SEMUA artikel KARTU STOCK BMC terlihat.
 * - sort: kode (default, urut kode) | stok-desc (sisa terbanyak) | stok-asc (sisa terendah)
 *   | size (ukuran paling lengkap) — dihitung server-side sebelum limit, jadi 50 teratas
 *   benar-benar yang terbaik, bukan sekadar diurut ulang dari 50 pertama urut kode.
 */
/** nilai filter multi-select: param boleh diulang (?brand=A&brand=B) ATAU dipisah koma (?brand=A,B) */
function multiParam(sp: URLSearchParams, key: string): string[] {
  const out: string[] = []
  for (const raw of sp.getAll(key)) {
    for (const part of String(raw).split(',')) {
      const v = part.trim().toUpperCase()
      if (v && !out.includes(v)) out.push(v)
    }
  }
  return out
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const q = String(sp.get('q') || '').trim().toUpperCase()
  const brandList = multiParam(sp, 'brand') // multi select — cocok SALAH SATU brand
  const deptList = multiParam(sp, 'dept') // multi select — cocok SALAH SATU departemen
  const discList = multiParam(sp, 'disc') // multi select — cocok SALAH SATU diskon
  const modulList = multiParam(sp, 'modul') // multi select — cocok SALAH SATU modul
  const sort = String(sp.get('sort') || 'kode')
  const limit = Math.min(50, Math.max(1, Number(sp.get('limit')) || 50))
  const offset = Math.max(0, Math.floor(Number(sp.get('offset')) || 0))
  const db = await ensureDB()

  // ---------- info master per artikel ----------
  interface MInfo { kode: string; brand: string; dept: string; deptDetail: string; hjp: number; modul: string; disc: string }
  const mByArtikel = new Map<string, MInfo>()
  for (const i of db.master.items) {
    if (!mByArtikel.has(i.artikel)) {
      mByArtikel.set(i.artikel, { kode: i.kode, brand: (i.prinsipal || '').toUpperCase(), dept: i.dept, deptDetail: i.deptDetail, hjp: i.hjp, modul: i.modul || '', disc: i.disc || '' })
    }
  }

  // ---------- stock real per artikel9|UKURAN ----------
  const realBySize = new Map<string, number>()
  for (const r of db.stockReal) {
    const key = `${r.artikel.toUpperCase()}|${normLabel(r.sizeLabel)}`
    realBySize.set(key, (realBySize.get(key) || 0) + (r.qty || 0))
  }

  // ---------- kelompokkan baris BMC per artikel ----------
  interface G { sizes: Map<string, BmcArtikelSize>; kode: string }
  const groups = new Map<string, G>()
  for (const r of db.bmc?.rows || []) {
    const a9 = (r.barcode || r.kodeExtend || '').toUpperCase().slice(0, 9)
    if (!a9 || /^0{4,}/.test(a9)) continue // baris non-produk (mis. SHOPING BAG 000000102)
    if (/^SPBOND/.test(r.kodeExtend.toUpperCase())) continue
    if ((r.stokAkhir || 0) < 0) continue // baris koreksi/selisih (stok akhir negatif) — bukan barang utk di-request
    const u = normLabel(r.ukuran) || '-'
    let g = groups.get(a9)
    if (!g) {
      g = { sizes: new Map(), kode: r.kodeExtend.toUpperCase() }
      groups.set(a9, g)
    }
    const cur = g.sizes.get(u) || { ukuran: u, kode: r.kodeExtend.toUpperCase(), barcode: r.barcode || '', stokBmc: 0, stokReal: 0, sisa: 0 }
    cur.stokBmc += r.stokAkhir || 0
    if (!cur.barcode && r.barcode) cur.barcode = r.barcode
    g.sizes.set(u, cur)
  }

  // ---------- total per artikel (stok BMC, stock real, sisa, jumlah size) — dipakai sort & label ----------
  const totals = new Map<string, { stokBmc: number; stokReal: number; sisa: number; nSizes: number }>()
  for (const [a9, g] of groups) {
    let stokBmc = 0
    let stokReal = 0
    for (const s of g.sizes.values()) {
      stokBmc += s.stokBmc
      stokReal += realBySize.get(`${a9}|${s.ukuran}`) || 0
    }
    totals.set(a9, { stokBmc, stokReal, sisa: stokBmc - stokReal, nSizes: g.sizes.size })
  }

  // ---------- facets: daftar brand, dept, diskon & modul dari SELURUH artikel BMC (utk dropdown filter) ----------
  const brandSet = new Set<string>()
  const deptSet = new Set<string>()
  const discSet = new Set<string>()
  const modulSet = new Set<string>()
  for (const a9 of groups.keys()) {
    const m = mByArtikel.get(a9)
    if (m?.brand) brandSet.add(m.brand)
    if (m?.dept) deptSet.add(m.dept.toUpperCase())
    if (m?.disc) discSet.add(m.disc)
    if (m?.modul) modulSet.add(m.modul)
  }
  const brands = [...brandSet].sort((a, b) => a.localeCompare(b))
  const depts = [...deptSet].sort((a, b) => a.localeCompare(b))
  const discs = [...discSet].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const moduls = [...modulSet].sort((a, b) => a.localeCompare(b))

  // ---------- filter brand & departemen (MULTI SELECT — cocok salah satu nilai terpilih) ----------
  const brandSel = new Set(brandList)
  const deptSel = new Set(deptList)
  const discSel = new Set(discList)
  const modulSel = new Set(modulList)
  let keys = [...groups.keys()]
  if (brandSel.size || deptSel.size) {
    keys = keys.filter((a9) => {
      const m = mByArtikel.get(a9)
      if (!m) return false // artikel tanpa master tidak bisa difilter
      if (brandSel.size && !brandSel.has(m.brand)) return false
      if (deptSel.size && !deptSel.has((m.dept || '').toUpperCase())) return false
      return true
    })
  }

  // ---------- filter diskon & modul (dari Master Stock — multi select) ----------
  if (discSel.size || modulSel.size) {
    keys = keys.filter((a9) => {
      const m = mByArtikel.get(a9)
      if (!m) return false // artikel tanpa master tidak punya disc/modul
      if (discSel.size && !discSel.has((m.disc || '').toUpperCase())) return false
      if (modulSel.size && !modulSel.has((m.modul || '').toUpperCase())) return false
      return true
    })
  }

  // ---------- filter pencarian ----------
  if (q) {
    keys = keys.filter((a9) => {
      const g = groups.get(a9)!
      const m = mByArtikel.get(a9)
      return (
        a9.includes(q) ||
        (g.kode || '').includes(q) ||
        [...g.sizes.values()].some((s) => s.kode.includes(q) || (s.barcode || '').toUpperCase().includes(q)) ||
        (m ? `${m.dept} ${m.deptDetail} ${m.modul}`.toUpperCase().includes(q) : false)
      )
    })
  }
  // ---------- sembunyikan artikel STOK 0 TANPA UKURAN SAMA SEKALI ----------
  // artikel yang tidak ada SATU PUN ukuran dengan sisa > 0 tidak bisa di-request:
  // sisa = Stok Akhir BMC − Stock Real Pop Up ≤ 0 (BMC kosong semua, atau semua
  // ukurannya sudah ada di Pop Up). Dibuang SEBELUM sort & pagination supaya
  // total halaman hanya menghitung artikel yang benar-benar bisa di-request.
  keys = keys.filter((a9) => (totals.get(a9)?.sisa || 0) > 0)

  // ---------- urutan hasil (server-side, sebelum limit) ----------
  if (sort === 'stok-desc') {
    // STOK TERBANYAK — sisa (BMC − Real) terbesar duluan
    keys.sort((a, b) => totals.get(b)!.sisa - totals.get(a)!.sisa || totals.get(b)!.stokBmc - totals.get(a)!.stokBmc || a.localeCompare(b))
  } else if (sort === 'stok-asc') {
    // STOK TERENDAH — sisa paling sedikit duluan (paling butuh restock)
    keys.sort((a, b) => totals.get(a)!.sisa - totals.get(b)!.sisa || totals.get(a)!.stokBmc - totals.get(b)!.stokBmc || a.localeCompare(b))
  } else if (sort === 'size') {
    // UKURAN LENGKAP — artikel dengan size terbanyak duluan
    keys.sort((a, b) => totals.get(b)!.nSizes - totals.get(a)!.nSizes || totals.get(b)!.sisa - totals.get(a)!.sisa || a.localeCompare(b))
  } else {
    keys.sort((a, b) => a.localeCompare(b))
  }

  // ---------- susun response ----------
  const items: BmcArtikelGroup[] = []
  for (const a9 of keys.slice(offset, offset + limit)) {
    const g = groups.get(a9)!
    const m = mByArtikel.get(a9)
    const t = totals.get(a9)!
    const sizes = [...g.sizes.values()].map((s) => {
      const stokReal = realBySize.get(`${a9}|${s.ukuran}`) || 0
      return { ...s, stokReal, sisa: s.stokBmc - stokReal }
    })
    sizes.sort((a, b) => sizeRank(a.ukuran) - sizeRank(b.ukuran) || a.ukuran.localeCompare(b.ukuran))
    items.push({
      artikel: a9,
      kode: g.kode || m?.kode || a9,
      brand: m?.brand || '',
      dept: m?.dept || '',
      deptDetail: m?.deptDetail || '',
      disc: m?.disc || '',
      modul: m?.modul || '',
      hjp: m?.hjp || 0,
      master: !!m,
      stokBmc: t.stokBmc,
      stokReal: t.stokReal,
      sisa: t.sisa,
      sizes,
    })
  }

  const res: BmcArtikelResponse = {
    q,
    brand: brandList,
    dept: deptList,
    disc: discList,
    modul: modulList,
    sort,
    total: keys.length,
    offset,
    items,
    brands,
    depts,
    discs,
    moduls,
    bmcRows: db.bmc?.rows.length || 0,
    importedAt: db.bmc?.importedAt,
    filename: db.bmc?.filename,
  }
  return NextResponse.json(res)
}
