import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import type { DB, HistEntry, MasterItem, SalesGroup, SizeRow, StockAdjustEntry, StockRow, ControlSession } from './types'
import { buildAgg, salesHash } from './sales-agg'
import { getSql, neonEnabled, wrapDbError } from './neon'

/**
 * Penyimpanan DB dengan dua backend:
 *
 * 1. BACKEND NEON (produksi/Vercel)  — bila env DATABASE_URL di-set.
 *    Seluruh state disimpan sebagai SATU baris di tabel app_state:
 *      doc     = gzip(JSON DB) di-encode base64 (hemat ~8x egress serverless)
 *      summary = ringkasan kecil untuk inspeksi cepat di Neon Console
 *      version = di-increment tiap tulis → OPTIMISTIC LOCKING (anti data hilang
 *                bila dua request menulis bersamaan; yang kalah otomatis retry)
 *
 * 2. BACKEND FILE (dev lokal) — bila DATABASE_URL tidak di-set.
 *    Perilaku sama seperti sebelumnya: data/db.json.
 *
 * Kontrak untuk API routes:
 *   await ensureDB()  → muat state TERBARU, wajib di awal handler sebelum baca
 *   await mutate(fn)  → muat terbaru + jalankan fn + simpan atomik.
 *       Validasi yang bergantung pada data TERKINI (mis. kecukupan stok) WAJIB
 *       di dalam fn — bukan di luar — supaya cek diulang saat retry konflik.
 *       Lemparkan BizError dari dalam fn untuk menolak transaksi.
 *   getDB()           → sinkron, hanya dipakai internal/setelah ensureDB()
 */

/**
 * Error bisnis (validasi data) yang dilempar DI DALAM mutate(). Diteruskan apa
 * adanya oleh mutate() sehingga route bisa menjawab 400 dengan kode/pesan yang
 * benar — walau validasinya berjalan di dalam retry-loop transaksi.
 */
export class BizError extends Error {
  code: string
  payload: Record<string, unknown>
  constructor(code: string, message: string, payload: Record<string, unknown> = {}) {
    super(message)
    this.code = code
    this.payload = payload
  }
}

const DATA_DIR = path.join(process.cwd(), 'data')
const DB_FILE = path.join(DATA_DIR, 'db.json')

const g = globalThis as unknown as {
  __popdb?: DB
  __popdbVersion?: number
  __popSchema?: boolean
  __popLoad?: Promise<{ db: DB; version: number }> | null
}

function emptyDB(): DB {
  return {
    master: { items: [] },
    sizes: { rows: [] },
    bmc: { rows: [] },
    stockReal: [],
    scanLog: [],
    outLog: [],
    controlSessions: [],
    histLog: [],
    salesImports: [],
    daily: {},
    target: {},
  }
}

/** Pastikan semua key ada (cache lama / dokumen lama dari Neon). */
function normalizeDB(db: DB): DB {
  db.master ??= { items: [] }
  db.master.items ??= []
  db.sizes ??= { rows: [] }
  db.sizes.rows ??= []
  db.bmc ??= { rows: [] }
  db.bmc.rows ??= []
  db.stockReal ??= []
  db.scanLog ??= []
  db.outLog ??= []
  db.adjustLog ??= []
  db.controlSessions ??= []
  db.histLog ??= []
  db.salesImports ??= []
  db.daily ??= {}
  db.target ??= {}
  // bersihkan sisa fitur lama: CCTV semua versi (kunci 'cctv' = snapshot lama,
  // 'cctvCameras' = config live view) dan 'events' = log notifikasi (fitur dihapus —
  // polling /api/events tiap perangkat membukakan query DB free tier) — hilang
  // permanen dari DB saat berikutnya disimpan
  const leftover = db as unknown as Record<string, unknown>
  if ('cctv' in leftover) delete leftover.cctv
  if ('cctvCameras' in leftover) delete leftover.cctvCameras
  if ('events' in leftover) delete leftover.events
  return db
}

/**
 * Migrasi data lama: import penjualan versi lama menyimpan baris mentah dari Excel.
 * Konversi ke format baru (hash + ids + groups + agg) — baris mentah dibuang.
 * Juga isi bagQty/bagNetto untuk agg lama (sebelum fitur shopping bag SPBONDMED12).
 * Mengembalikan true bila ada perubahan (pemanggil yang menyimpan).
 */
function migrateSalesImports(db: DB): boolean {
  let changed = false
  for (const imp of db.salesImports) {
    const old = imp as unknown as { lines?: unknown[] }
    if (old.lines) {
      const lines = old.lines as unknown as import('./types').SalesLine[]
      imp.hash = imp.hash || salesHash(lines)
      imp.ids = imp.ids || lines.map((l) => l.lineItemId).filter(Boolean)
      imp.groups = imp.groups || lines
        .filter((l) => !l.nonMaster && l.qty > 0)
        .reduce<{ a: string; u: string; qty: number }[]>((gs, l) => {
          const u = normLabel(l.ukuran)
          const cur = gs.find((x) => x.a === l.artikel9 && x.u === u)
          if (cur) cur.qty += l.qty
          else gs.push({ a: l.artikel9, u, qty: l.qty })
          return gs
        }, [])
      imp.agg = imp.agg || buildAgg(lines)
      imp.lineCount = imp.lineCount ?? lines.length
      imp.dupCount = imp.dupCount ?? 0
      imp.nonMasterCount = imp.nonMasterCount ?? lines.filter((l) => l.nonMaster).length
      imp.qty = imp.qty ?? lines.reduce((s, l) => s + l.qty, 0)
      imp.omzet = imp.omzet ?? lines.reduce((s, l) => s + l.nettoOmset, 0)
      delete old.lines
      changed = true
    }
    // migrasi shopping bag utk agg lama (sebelum fitur SPBONDMED12):
    // jumlahkan entri artikel ber-kode SPBOND di map artikel per hari
    if (imp.agg) {
      for (const day of Object.values(imp.agg)) {
        if (day.bagQty !== undefined) continue
        day.bagQty = 0
        day.bagNetto = 0
        day.bagBruto = 0
        day.bagDisc = 0
        for (const [kode, v] of Object.entries(day.artikel || {})) {
          if (!/^SPBOND/.test(kode.toUpperCase())) continue
          day.bagQty += v[0]
          day.bagNetto += v[1]
          day.bagBruto += v[1] // bag tanpa potongan: bruto = netto
        }
        changed = true
      }
    }
  }
  // koreksi stock bag masa lalu: penjualan bag lama yang belum pernah motong stock real
  if (repairBagStock(db)) changed = true
  // rekonsiliasi history scan: entri yg masih ada di scanLog dibangun ulang dari sana,
  // entri scan lama (sudah terpotong dari log) dipertahankan sebatas angka masuk per
  // baris stock real — supaya halaman History & Analisa selalu bisa direkonsiliasi dgn
  // barang yang benar-benar discan, termasuk setelah restore backup lama
  if (rebuildHistFromScanLog(db)) changed = true
  return changed
}

/**
 * Rebuild ledger history untuk entri scan/upload masuk — REKONSILIASI, bukan purge mentah.
 *
 * Sumber kebenaran:
 *  1. Entri histLog yang srcId-nya MASIH ADA di scanLog → dibangun ulang dari scanLog
 *     (qty/tanggal dari log; ref & reason asli diwariskan). Entri salah dgn srcId sama
 *     otomatis terganti (kasus 4.630 versi lama).
 *  2. Entri scan lama yang SUDAH TERPOTONG dari scanLog (batas entri) hanya hidup di
 *     histLog — srcId-nya "menggantung". Entri ini DIPERTAHANKAN, kalau dibuang total
 *     riwayat jatuh (regresi "Total Scan jadi 1.100 padahal patokan 1.5xx").
 *  3. Pemeliharaan entri lama dibatasi ANGKA MASUK per baris stock real:
 *     budget(baris) = rekonstruksi masuk baris (qty + terjual + keluar − adjust, sama
 *     dgn totalMasukOf) − Σ qty yang sudah terwakili di scanLog. Entri lama disisakan
 *     terlama-dulu sebatas budget — sisa data salah dari builder lama yang melebihi
 *     angka masuk baris otomatis terbuang, dan total riwayat TIDAK PERNAH melebihi
 *     patokan. Entri yang baris stock real-nya sudah tak ada (mis. setelah reset) dibuang.
 *
 * Idempoten: kalau hasil rekonsiliasi identik dengan kondisi sekarang, tidak ada tulis.
 */
function rebuildHistFromScanLog(db: DB): boolean {
  db.histLog ??= []
  const isMasukScan = (h: HistEntry) => h.type === 'MASUK' && (h.reason === 'SCAN' || h.reason === 'UPLOAD')
  const rowKey = (artikel: string, sizeLabel: string) => `${artikel.toUpperCase()}|${normLabel(sizeLabel)}`
  const prevBySrc = new Map(db.histLog.filter((h) => h.srcId).map((h) => [h.srcId as string, h]))
  const rebuilt: HistEntry[] = db.scanLog.map((e) => {
    const p = prevBySrc.get(e.id)
    return {
      id: `rb-${e.id}`,
      ts: e.ts,
      date: dayBangkok(e.ts),
      type: 'MASUK',
      reason: p?.reason === 'UPLOAD' ? 'UPLOAD' : 'SCAN',
      barcode: e.barcode,
      artikel: e.artikel,
      sizeCode: e.sizeCode,
      sizeLabel: e.sizeLabel,
      qty: e.qty,
      status: 'DITERIMA',
      receivedAt: e.ts,
      receivedDate: dayBangkok(e.ts),
      srcId: e.id,
      ref: p?.ref ?? 'SCAN MASUK',
      dept: e.dept,
      deptDetail: e.deptDetail,
      hjp: e.hjp,
      modul: e.modul,
    }
  })
  // budget per baris = rekonstruksi masuk baris − yang sudah terwakili scanLog
  const rebuiltSum = new Map<string, number>()
  for (const h of rebuilt) {
    const k = rowKey(h.artikel, h.sizeLabel)
    rebuiltSum.set(k, (rebuiltSum.get(k) || 0) + h.qty)
  }
  const maps = flowMapsOf(db)
  const budget = new Map<string, number>()
  for (const r of db.stockReal) {
    const u = normLabel(r.sizeLabel)
    const truth = Math.max(0, r.qty + flowAt(maps.sold, r.artikel, u) + flowAt(maps.out, r.artikel, u) - flowAt(maps.adj, r.artikel, u))
    const k = rowKey(r.artikel, r.sizeLabel)
    budget.set(k, Math.max(0, truth - (rebuiltSum.get(k) || 0)))
  }
  // kandidat entri lama (srcId menggantung / era tanpa srcId) — sisakan terlama dulu sebatas budget
  const scanIds = new Set(db.scanLog.map((e) => e.id))
  const cand = db.histLog
    .filter((h) => isMasukScan(h) && (!h.srcId || !scanIds.has(h.srcId)))
    .sort((a, b) => a.ts.localeCompare(b.ts))
  const kept: HistEntry[] = []
  const used = new Map<string, number>()
  for (const h of cand) {
    const k = rowKey(h.artikel, h.sizeLabel)
    const b = budget.get(k)
    if (b === undefined) continue // baris stock real sudah tak ada → buang
    const u = used.get(k) || 0
    if (u + h.qty <= b) {
      kept.push(h)
      used.set(k, u + h.qty)
    }
  }
  // idempoten: bandingkan sidik jari (srcId/id, qty, tanggal) entri scan sekarang vs hasil
  const sig = (h: HistEntry) => `${h.srcId ?? h.id}\u0001${h.qty}\u0001${h.receivedDate || h.date}`
  const wantSig = [...rebuilt, ...kept].map(sig).sort().join('|')
  const cur = db.histLog.filter(isMasukScan)
  if (cur.length === rebuilt.length + kept.length && cur.map(sig).sort().join('|') === wantSig) return false
  const rest = db.histLog.filter((h) => !isMasukScan(h))
  let merged = [...rest, ...kept, ...rebuilt].sort((a, b) => a.ts.localeCompare(b.ts))
  if (merged.length > HIST_MAX) merged = merged.slice(-HIST_MAX)
  db.histLog = merged
  return true
}

/**
 * Perbaikan data lama: sebelum fitur ini, baris shopping bag (SPBOND*) di LPH
 * ditandai "BUKAN PRODUK MASTER" sehingga tidak pernah mengurangi stock real —
 * padahal bag sekarang produk fisik. Untuk tiap import yang sudah diposting dan
 * belum ditandai bagApplied: kurangi stock real bag (resolusi fleksibel via
 * findBagStockRow) dari agregat, simpan grup bag (agar revert tetap benar),
 * lalu tandai bagApplied supaya tidak dipotong dua kali.
 */
function repairBagStock(db: DB): boolean {
  let touched = false
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied' || imp.bagApplied) continue
    imp.bagApplied = true // tandai duluan — aman walau tanpa baris bag
    touched = true
    let dayTotal = 0
    const bagGroups: SalesGroup[] = []
    for (const a of Object.values(imp.agg || {})) {
      for (const [kode, v] of Object.entries(a.artikel || {})) {
        if (!isBagKode(kode) || !(v[0] > 0)) continue
        // resolusi baris stock bag SEKARANG (sebelum dipotong) — dipakai utk:
        // 1) ukuran grup (revert akurat), 2) injeksi map size agar kolom Terjual
        //    halaman Stock Real ikut menampilkan penjualan bag yang lama
        const row = findBagStockRow(db, kode, '')
        if (row) {
          const sk = `${kode.slice(0, 9)}|${normLabel(row.sizeLabel)}`
          a.size[sk] = (a.size[sk] || 0) + (v[0] || 0)
        }
        bagGroups.push({ a: kode, u: row?.sizeLabel || '', qty: v[0] || 0 })
        dayTotal += v[0] || 0
      }
    }
    if (dayTotal === 0) continue
    applySalesGroups(db, bagGroups)
    imp.groups = [...(imp.groups || []), ...bagGroups]
  }
  return touched
}

// ============================== BACKEND FILE (dev lokal) ==============================

function getFileDB(): DB {
  if (!g.__popdb) {
    let db: DB | undefined
    try {
      if (fs.existsSync(DB_FILE)) {
        db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) as DB
      }
    } catch {
      db = undefined
    }
    if (!db) db = emptyDB()
    g.__popdb = db
  }
  const db = normalizeDB(g.__popdb)
  if (migrateSalesImports(db)) saveDB()
  return db
}

export function saveDB(): void {
  const db = getDB()
  fs.mkdirSync(DATA_DIR, { recursive: true })
  const tmp = DB_FILE + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(db))
  fs.renameSync(tmp, DB_FILE)
}

// ============================== BACKEND NEON ==============================

function sqlClient() {
  try {
    return getSql()
  } catch (e) {
    throw wrapDbError(e)
  }
}

async function ensureSchema(): Promise<void> {
  if (g.__popSchema) return
  await sqlClient()`
    CREATE TABLE IF NOT EXISTS app_state (
      id int PRIMARY KEY,
      doc text NOT NULL,
      summary jsonb NOT NULL DEFAULT '{}'::jsonb,
      version bigint NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`
  g.__popSchema = true
}

function summaryOf(db: DB): Record<string, unknown> {
  return {
    masterItems: db.master.items.length,
    masterQty: db.master.items.reduce((s, i) => s + (i.q || 0), 0),
    bmcRows: db.bmc?.rows.length || 0,
    stockReal: db.stockReal.length,
    scanLog: db.scanLog.length,
    outLog: db.outLog.length,
    histLog: db.histLog?.length || 0,
    salesImports: db.salesImports.length,
    dailyDays: Object.keys(db.daily).length,
    savedAt: new Date().toISOString(),
  }
}

function decodeDoc(b64: string): DB {
  const buf = Buffer.from(b64, 'base64')
  let json: string
  try {
    json = zlib.gunzipSync(buf).toString('utf8')
  } catch {
    // bukan gzip — izinkan dokumen JSON mentah (mis. disisipkan manual)
    json = buf.toString('utf8')
  }
  return normalizeDB(JSON.parse(json) as DB)
}

function encodeDoc(db: DB): string {
  return zlib.gzipSync(Buffer.from(JSON.stringify(db), 'utf8')).toString('base64')
}

async function loadNeon(): Promise<{ db: DB; version: number }> {
  await ensureSchema()
  const rows = (await sqlClient()`SELECT doc, version FROM app_state WHERE id = 1`) as {
    doc: string
    version: string | number
  }[]
  if (rows.length === 0) {
    // baris pertama belum ada — buat dokumen kosong
    const empty = normalizeDB(emptyDB())
    await sqlClient()`INSERT INTO app_state (id, doc, summary, version) VALUES (1, ${encodeDoc(empty)}, ${JSON.stringify(summaryOf(empty))}::jsonb, 0) ON CONFLICT (id) DO NOTHING`
    const again = (await sqlClient()`SELECT doc, version FROM app_state WHERE id = 1`) as {
      doc: string
      version: string | number
    }[]
    if (again.length === 0) throw new Error('Gagal menginisialisasi app_state di Neon.')
    return { db: decodeDoc(again[0].doc), version: Number(again[0].version) }
  }
  return { db: decodeDoc(rows[0].doc), version: Number(rows[0].version) }
}

/**
 * Cek versi dokumen TANPA mengunduh doc (query mungil, transfer beberapa byte).
 * Dipakai ensureDB() agar doc penuh hanya diunduh bila datanya benar-benar berubah
 * (version di-increment setiap saveNeon) — hemat kuota transfer/komputasi Neon.
 */
async function loadNeonVersion(): Promise<number> {
  const rows = (await sqlClient()`SELECT version FROM app_state WHERE id = 1`) as {
    version: string | number
  }[]
  return rows.length === 0 ? -1 : Number(rows[0].version)
}

/**
 * Dedupe muat penuh: beberapa request paralel di instance yang sama menunggu
 * SATU SELECT doc (bukan masing-masing mengunduh doc penuh).
 */
function loadNeonDedup(): Promise<{ db: DB; version: number }> {
  if (!g.__popLoad) {
    g.__popLoad = loadNeon().finally(() => { g.__popLoad = null })
  }
  return g.__popLoad
}

/**
 * Muat state untuk jalur TULIS (mutate()) dengan memanfaatkan cache instance:
 * bila cache ada dan `SELECT version` menyatakan versi server sama, pakai cache —
 * doc penuh TIDAK diunduh (hemat transfer + gunzip di jalur transaksi tulis).
 * Bila versi beda / cache kosong → unduh penuh (dedupe).
 *
 * Kebenaran data tetap terjamin bukan oleh cache, melainkan oleh optimistic
 * locking di saveNeon: bila cache entah bagaimana sudah basi, UPDATE gagal
 * (versi tidak cocok) dan mutate() memuat ulang doc terbaru lalu mengulang fn.
 */
async function loadFresh(): Promise<{ db: DB; version: number }> {
  if (g.__popdb && g.__popdbVersion != null) {
    try {
      const cur = await loadNeonVersion()
      if (cur === g.__popdbVersion && g.__popdb) {
        return { db: g.__popdb, version: g.__popdbVersion }
      }
    } catch {
      // cek versi gagal (jaringan dsb.) — jatuh ke jalur muat penuh
    }
  }
  return loadNeonDedup()
}

/** Simpan dengan optimistic locking: true = sukses, false = konflik (ada penulis lain). */
async function saveNeon(db: DB, expectedVersion: number): Promise<boolean> {
  const rows = (await sqlClient()`UPDATE app_state
      SET doc = ${encodeDoc(db)},
          summary = ${JSON.stringify(summaryOf(db))}::jsonb,
          version = app_state.version + 1,
          updated_at = now()
      WHERE id = 1 AND version = ${expectedVersion}
      RETURNING version`) as { version: string | number }[]
  return rows.length === 1
}

// ============================== API PUBLIK ==============================

/**
 * Sinkron — kembalikan DB yang SUDAH dimuat oleh ensureDB()/mutate().
 * Dipakai helper internal (mis. builder export) SETELAH handler memanggil ensureDB().
 */
export function getDB(): DB {
  if (neonEnabled()) {
    if (!g.__popdb) throw new Error('DB belum dimuat: panggil `await ensureDB()` di awal handler.')
    return g.__popdb
  }
  return getFileDB()
}

/**
 * Muat state TERBARU dari backend. Wajib di awal setiap handler API sebelum membaca data.
 * Backend Neon — hemat kuota (komputasi & transfer paket gratis):
 *   1. Bila instance ini sudah punya cache doc, cukup cek `version` (query mungil).
 *      Doc penuh hanya diunduh ulang bila versinya berubah (ada penulis lain).
 *   2. Beberapa ensureDB()/mutate() paralel berbagi satu unduhan (dedupe).
 *      Kebenaran data tetap terjamin: version di-increment server setiap kali ada
 *      penulisan, jadi cache otomatis basi begitu perangkat lain menyimpan.
 */
export async function ensureDB(): Promise<DB> {
  if (!neonEnabled()) return getFileDB()
  try {
    if (g.__popdb && g.__popdbVersion != null) {
      let cur = -1
      try {
        cur = await loadNeonVersion()
      } catch {
        // cek versi gagal (jaringan dsb.) — jatuh ke jalur muat penuh agar error terbungkus rapi
      }
      if (cur === g.__popdbVersion && g.__popdb) return g.__popdb
    }
    const { db, version } = await loadNeonDedup()
    if (migrateSalesImports(db)) {
      const ok = await saveNeon(db, version)
      g.__popdbVersion = ok ? version + 1 : version
    } else {
      g.__popdbVersion = version
    }
    g.__popdb = db
    return db
  } catch (e) {
    throw wrapDbError(e)
  }
}

/**
 * Baca-mutasi-tulis atomik: muat versi terbaru, jalankan fn, simpan.
 * Backend Neon: bila dua request menulis bersamaan, yang kalah versi otomatis
 * memuat ulang data terbaru lalu mengulang fn (retry maks 5x).
 */
export async function mutate<T>(fn: (db: DB) => T): Promise<T> {
  if (!neonEnabled()) {
    const db = getFileDB()
    const result = fn(db)
    saveDB()
    return result
  }
  for (let attempt = 1; ; attempt++) {
    let db: DB
    let version: number
    try {
      // fast path: cache + cek versi mungil; doc penuh hanya diunduh bila versi
      // berubah / cache kosong. Percobaan ulang setelah konflik otomatis melewati
      // fast path karena versi cache sudah pasti basi (saveNeon gagal).
      const loaded = await loadFresh()
      db = loaded.db
      version = loaded.version
    } catch (e) {
      throw wrapDbError(e)
    }
    // migrasi/koreksi data lama ikut jalan di jalur mutasi (mis. potong stock bag
    // SPBOND dari import lama yg belum) — idempoten, aman dipanggil tiap kali
    migrateSalesImports(db)
    // error di dalam fn = bug logika route, DIBIARKAN lewat (tidak dibungkus sbg error DB)
    const result = fn(db)
    let ok: boolean
    try {
      ok = await saveNeon(db, version)
    } catch (e) {
      throw wrapDbError(e)
    }
    if (ok) {
      g.__popdb = db
      g.__popdbVersion = version + 1
      return result
    }
    if (attempt >= 5) {
      throw new Error('Konflik penulisan database setelah 5 percobaan — data sedang diubah sesi lain. Muat ulang halaman lalu coba lagi.')
    }
  }
}

/** Tanggal hari ini (YYYY-MM-DD) sesuai zona Asia/Bangkok */
export function todayBangkok(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date())
}

/** Tanggal (YYYY-MM-DD) dari string ISO, sesuai zona Asia/Bangkok */
export function dayBangkok(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(iso))
  } catch {
    return iso.slice(0, 10)
  }
}

export function normLabel(s: unknown): string {
  return String(s ?? '').trim().toUpperCase()
}

export function artikelOf(kode: string): string {
  const k = String(kode ?? '').trim().toUpperCase()
  return k.slice(0, 9)
}

export function findMasterByArtikel(db: DB, artikel: string): MasterItem | undefined {
  const hits = db.master.items.filter((i) => i.kode.startsWith(artikel))
  if (hits.length === 0) return undefined
  // ambil yang qty paling besar sebagai representasi
  return hits.sort((a, b) => b.q - a.q)[0]
}

export function globalQOf(db: DB, artikel: string): { q: number; colors: number } {
  const hits = db.master.items.filter((i) => i.kode.startsWith(artikel))
  return { q: hits.reduce((s, i) => s + (i.q || 0), 0), colors: hits.length }
}

export function activeSizeMap(db: DB): Map<string, SizeRow> {
  const m = new Map<string, SizeRow>()
  for (const r of db.sizes.rows) {
    if (r.active && !m.has(r.code)) m.set(r.code, r)
  }
  return m
}

export function sizeLabelOf(db: DB, code: string): string | undefined {
  return activeSizeMap(db).get(code)?.label
}

export function findStockRow(db: DB, artikel: string, sizeLabel: string): StockRow | undefined {
  const u = normLabel(sizeLabel)
  return db.stockReal.find((r) => r.artikel === artikel && normLabel(r.sizeLabel) === u)
}

export function upsertStockRow(db: DB, artikel: string, sizeCode: string, sizeLabel: string, delta: number, flow?: FlowOpts): StockRow {
  let row = db.stockReal.find((r) => r.artikel === artikel && normLabel(r.sizeLabel) === normLabel(sizeLabel))
  const existed = !!row
  const qtyBefore = row?.qty ?? 0
  if (!row) {
    row = { artikel, sizeCode, sizeLabel, qty: 0, updatedAt: new Date().toISOString() }
    db.stockReal.push(row)
  }
  // counter kumulatif MASUK/KELUAR — inisialisasi lazy dari rekonstruksi PRA-EVENT:
  // masuk = qty_sebelum + terjual + keluar - adjust; keluar = isi map keluar sebelum event.
  if (flow) {
    const u = normLabel(row.sizeLabel || sizeLabel)
    const m = flow.maps
    if (flow.kind === 'masuk') {
      if (row.masukTotal == null) {
        const sold = m ? flowAt(m.sold, artikel, u) : 0
        const out = m ? flowAt(m.out, artikel, u) : 0
        const adj = m ? flowAt(m.adj, artikel, u) : 0
        row.masukTotal = Math.max(0, (existed ? qtyBefore : 0) + sold + out - adj)
      }
      row.masukTotal += delta
    } else if (flow.kind === 'keluar') {
      if (row.keluarTotal == null) {
        const out = m ? flowAt(m.out, artikel, u) : 0
        row.keluarTotal = Math.max(0, (existed ? out : 0))
      }
      // delta = perubahan qty (NEGATIF saat barang keluar) → counter keluar NAIK sebanyak |delta|
      row.keluarTotal -= delta
    } else if (flow.kind === 'masuk-undo' && row.masukTotal != null) {
      // undo scan masuk: delta = −qty → counter masuk TURUN sebanyak qty
      row.masukTotal = Math.max(0, row.masukTotal + delta)
    } else if (flow.kind === 'keluar-undo' && row.keluarTotal != null) {
      row.keluarTotal = Math.max(0, row.keluarTotal - delta)
    }
  }
  row.qty += delta
  row.updatedAt = new Date().toISOString()
  if (sizeCode) row.sizeCode = sizeCode
  if (!sizeLabel) row.sizeLabel = sizeLabel
  return row
}

// ============================== ACUAN FLOW MASUK/KELUAR + LEDGER ADJUST ==============================
// Persamaan stock per artikel+ukuran (dipakai Stock Real & dashboard):
//   SISA = MASUK (stock awal) - KELUAR (SJ) - TERJUAL (penjualan) + ADJUST (selisih opname/manual)
// MASUK & KELUAR disimpan sebagai counter kumulatif di baris stockReal (masukTotal /
// keluarTotal) supaya TIDAK KENA BATAS LOG (outLog 2.000 / scanLog 1.000). Counter
// di-inisialisasi lazy dari rekonstruksi pra-event saat event pertama terjadi.
// ADJUST dicatat di adjustLog (SELALU ber-keterangan) — dulu adjust manual diam-diam
// merusak rekonstruksi masuk (itulah "rancu" yang diperbaiki).

/** Peta koreksi adjust per artikel|UKURAN + keterangan terakhir per kunci. */
export function adjustMapsOf(db: DB): { map: Map<string, number>; notes: Map<string, string> } {
  const map = new Map<string, number>()
  const notes = new Map<string, string>()
  for (const e of db.adjustLog ?? []) {
    const key = `${e.artikel}|${normLabel(e.sizeLabel)}`
    map.set(key, (map.get(key) || 0) + e.delta)
    notes.set(key, e.note)
  }
  return { map, notes }
}

/**
 * Cari nilai flow (terjual/keluar/adjust) untuk satu baris — baris bag bisa
 * tersimpan dgn kode penuh (SPBONDMED12) sementara map penjualan pakai artikel9
 * (SPBONDMED): coba keduanya.
 */
function flowAt(m: Map<string, number>, artikel: string, u: string): number {
  const v = m.get(`${artikel}|${u}`)
  if (v !== undefined) return v
  if (/^SPBOND/.test(artikel)) return m.get(`${artikel.slice(0, 9)}|${u}`) || 0
  return 0
}

export interface FlowMaps { sold: Map<string, number>; out: Map<string, number>; adj: Map<string, number> }

/** Peta flow untuk inisialisasi counter — panggil SEKALI per mutate, bukan per baris. */
export function flowMapsOf(db: DB): FlowMaps {
  return { sold: soldMapOf(db), out: outMapOf(db), adj: adjustMapsOf(db).map }
}

/** Opsi pencatatan flow di upsertStockRow — counter kumulatif masuk/keluar + undo-nya. */
export interface FlowOpts {
  kind: 'masuk' | 'keluar' | 'masuk-undo' | 'keluar-undo'
  /** wajib utk kind 'masuk'/'keluar' (inisialisasi lazy) — hasil flowMapsOf(db) */
  maps?: FlowMaps
}

/** Catat satu koreksi stock real ke ledger (dipanggil DI DALAM mutate). */
export function addAdjust(db: DB, e: StockAdjustEntry): void {
  db.adjustLog ??= []
  db.adjustLog.push(e)
  if (db.adjustLog.length > 2000) db.adjustLog = db.adjustLog.slice(-2000)
}

/**
 * PATOKAN total barang masuk = Σ masuk di stock real (counter masukTotal bila ada,
 * direkonstruksi qty + terjual + keluar − adjust untuk baris lama). Dipakai halaman
 * Scan & History sebagai "Total Scan Masuk" — TIDAK terpengaruh batas log, selalu
 * cocok dengan kolom "Masuk (Scan)" halaman Stock Real.
 */
export function totalMasukOf(db: DB): number {
  const maps = flowMapsOf(db)
  return db.stockReal.reduce((s, r) => {
    if (r.masukTotal != null) return s + r.masukTotal
    const u = normLabel(r.sizeLabel)
    return s + Math.max(0, r.qty + flowAt(maps.sold, r.artikel, u) + flowAt(maps.out, r.artikel, u) - flowAt(maps.adj, r.artikel, u))
  }, 0)
}

/**
 * Pulihkan DB dari file backup (hasil /api/export?type=dbjson). HANYA key yang ada
 * di file yang ditimpa — backup lama yang tidak menyertakan histLog/bmc/adjustLog/
 * controlSessions tidak menghapus data yang sudah ada di server. Setelah penimpaan,
 * normalizeDB + migrasi (termasuk rebuild histLog dari scanLog) dijalankan supaya
 * data langsung konsisten dengan definisi halaman-halaman. Mengembalikan jumlah key
 * yang ditimpa (0 = file tidak dikenali).
 */
export function applyBackupPayload(db: DB, payload: Record<string, unknown>): number {
  const keys = ['master', 'sizes', 'bmc', 'stockReal', 'scanLog', 'outLog', 'controlSessions', 'histLog', 'adjustLog', 'salesImports', 'daily', 'target'] as const
  let applied = 0
  for (const k of keys) {
    if (payload[k] === undefined || payload[k] === null) continue
    ;(db as unknown as Record<string, unknown>)[k] = payload[k]
    applied++
  }
  if (applied === 0) return 0
  normalizeDB(db)
  migrateSalesImports(db)
  return applied
}

export interface SoldKey { artikel: string; ukuran: string; qty: number }

/**
 * Kode shopping bag (SPBONDMED12 / SPBONDLRG13, dst) — sekarang produk fisik:
 * ada di LPH & stock real, penjualannya ikut mengurangi stock real.
 */
export function isBagKode(kode: string): boolean {
  return /^SPBOND/.test(String(kode ?? '').trim().toUpperCase())
}

/**
 * Cari baris stock real utk produk bag.
 * Kode bag bisa tersimpan penuh ("SPBONDMED12", hasil input Excel/adjust) atau
 * 9 digit ("SPBONDMED", hasil scan barcode 11 digit yg dipecah artikel9+kode size),
 * jadi cocokkan keduanya — utamakan baris yang ukurannya juga cocok.
 */
export function findBagStockRow(db: DB, kode: string, ukuran: string): StockRow | undefined {
  const k = String(kode ?? '').trim().toUpperCase()
  if (!isBagKode(k)) return undefined
  const a9 = k.slice(0, 9)
  const u = normLabel(ukuran)
  const up = (s: string): string => String(s ?? '').trim().toUpperCase()
  const rows = db.stockReal.filter((r) => isBagKode(r.artikel))
  return (
    rows.find((r) => up(r.artikel) === k && normLabel(r.sizeLabel) === u) ||
    rows.find((r) => up(r.artikel) === a9 && normLabel(r.sizeLabel) === u) ||
    rows.find((r) => up(r.artikel) === k) ||
    rows.find((r) => up(r.artikel) === a9)
  )
}

/** Kumpulkan pengurangan stock dari semua import penjualan yang sudah diposting (dari agregat) */
export function soldMapOf(db: DB): Map<string, number> {
  const m = new Map<string, number>()
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    for (const day of Object.values(imp.agg || {})) {
      for (const [key, qty] of Object.entries(day.size || {})) {
        m.set(key, (m.get(key) || 0) + qty)
      }
    }
  }
  return m
}

/**
 * Terapkan pengurangan stock per artikel+ukuran (posting penjualan).
 * Grup bag (kode SPBOND*, bisa 9 digit atau penuh) dicocokkan fleksibel via
 * findBagStockRow — baris bag di LPH ditandai BUKAN PRODUK MASTER tapi tetap
 * harus motong stock real karena sekarang produk fisik.
 */
export function applySalesGroups(db: DB, groups: SalesGroup[]): { deducted: number; created: string[] } {
  let deducted = 0
  const created: string[] = []
  for (const g of groups) {
    const row = isBagKode(g.a)
      ? findBagStockRow(db, g.a, g.u)
      : db.stockReal.find((r) => r.artikel === g.a && normLabel(r.sizeLabel) === g.u)
    if (row) {
      row.qty -= g.qty
      row.updatedAt = new Date().toISOString()
    } else {
      db.stockReal.push({
        artikel: g.a,
        sizeCode: '',
        sizeLabel: g.u || '-',
        qty: -g.qty,
        updatedAt: new Date().toISOString(),
        auto: true,
      })
      created.push(`${g.a} (${g.u || '-'})`)
    }
    deducted += g.qty
  }
  return { deducted, created }
}

/** Kembalikan pengurangan stock (revert penjualan) — resolusi bag sama dgn applySalesGroups */
export function restoreSalesGroups(db: DB, groups: SalesGroup[]): number {
  let restored = 0
  for (const g of groups) {
    const row = isBagKode(g.a)
      ? findBagStockRow(db, g.a, g.u)
      : db.stockReal.find((r) => r.artikel === g.a && normLabel(r.sizeLabel) === g.u)
    if (row) {
      row.qty += g.qty
      row.updatedAt = new Date().toISOString()
      restored += g.qty
    }
  }
  return restored
}

/** Kumpulkan pengurangan stock dari halaman Stock Keluar (surat jalan) */
export function outMapOf(db: DB): Map<string, number> {
  const m = new Map<string, number>()
  for (const e of db.outLog) {
    const key = `${e.artikel}|${normLabel(e.sizeLabel)}`
    m.set(key, (m.get(key) || 0) + e.qty)
  }
  return m
}

// ============================== TAMPILAN STOCK REAL (sumber tunggal) ==============================
// Dipakai BERSAMA oleh /api/stock (halaman Stock Real) dan /api/summary (kartu
// "Stock Real Pop Up" di dashboard) supaya kedua halaman TIDAK PERNAH BEDA lagi.

export interface StockViewRow {
  r: StockRow
  masuk: number // STOCK AWAL — total pernah masuk (counter/rekonstruksi, bebas pengaruh adjust)
  sold: number // total terjual (import penjualan yang diterapkan)
  out: number // total keluar SJ/retur (counter kumulatif bila ada)
  adj: number // total koreksi adjust/opname (plus/minus)
  note?: string // keterangan adjust terakhir
  master?: MasterItem
}

/**
 * Baris stock real yang "terlihat" — DEFINISI TUNGGAL dashboard & Stock Real:
 * SEMUA baris stockReal dihitung & ditampilkan, TANPA penyembunyian apa pun.
 *
 * Dulu fungsi ini menyembunyikan (1) artikel yang belum pernah masuk dan (2) jenis
 * produk PANJANG/REGULAR FIT/CARGO. Akibatnya 889 pcs stock fisik & 130 pcs penjualan
 * hilang dari StatCards — halaman menampilkan "Masuk 549 · Terjual 172 · Sisa 377"
 * padahal kenyataan DB "Masuk 1584 · Keluar 16 · Terjual 302 · Sisa 1266" — matematika
 * stock tidak pernah bisa dicocokkan oleh pemilik (persamaan Sisa = Masuk − Keluar −
 * Terjual + Adjust hanya benar bila SEMUA baris ikut dijumlah). Barang yang terjual
 * tanpa pernah discan masuk kini tampil sebagai baris minus (auto) — itu justru
 * selisih yang perlu terlihat & di-adjust, bukan disembunyikan.
 */
export function stockViewRows(db: DB): StockViewRow[] {
  const sold = soldMapOf(db)
  const outM = outMapOf(db)
  const { map: adjM, notes: noteM } = adjustMapsOf(db)
  // Baris bag bisa pakai kode penuh (SPBONDMED12, input Excel/adjust) sementara map
  // penjualan pakai artikel9 (SPBONDMED) — coba keduanya.
  const soldOf = (artikel: string, sizeLabel: string): number => {
    const u = normLabel(sizeLabel)
    const v = sold.get(`${artikel}|${u}`)
    if (v !== undefined) return v
    if (/^SPBOND/.test(artikel)) return sold.get(`${artikel.slice(0, 9)}|${u}`) || 0
    return 0
  }
  return db.stockReal.map((r) => {
    const master = findMasterByArtikel(db, r.artikel)
    const s = soldOf(r.artikel, r.sizeLabel)
    const o = outM.get(`${r.artikel}|${normLabel(r.sizeLabel)}`) || 0
    const adj = flowAt(adjM, r.artikel, normLabel(r.sizeLabel))
    // MASUK = acuan stock awal: counter kumulatif bila ada; baris lama direkonstruksi
    // (qty + terjual + keluar - adjust) supaya adjust TIDAK lagi merusak angka masuk.
    const masuk = r.masukTotal != null ? r.masukTotal : Math.max(0, r.qty + s + o - adj)
    const keluar = r.keluarTotal != null ? r.keluarTotal : o
    const note = noteM.get(`${r.artikel}|${normLabel(r.sizeLabel)}`)
      || (/^SPBOND/.test(r.artikel) ? noteM.get(`${r.artikel.slice(0, 9)}|${normLabel(r.sizeLabel)}`) : undefined)
    return { r, masuk, sold: s, out: keluar, adj, note, master }
  })
}

// ============================== HISTORY STOCK (ledger masuk/keluar) ==============================

const HIST_MAX = 8000

/** Tambah satu entri history (dipanggil DI DALAM mutate). Paling baru di akhir array. */
export function addHist(db: DB, e: HistEntry): void {
  db.histLog ??= []
  db.histLog.push(e)
  if (db.histLog.length > HIST_MAX) db.histLog = db.histLog.slice(-HIST_MAX)
}

/** Hapus entri history berdasar id entri asal (scanLog/outLog) — dipakai saat undo */
export function removeHistBySrc(db: DB, srcId: string): void {
  if (!db.histLog) return
  const idx = db.histLog.findIndex((h) => h.srcId === srcId)
  if (idx >= 0) db.histLog.splice(idx, 1)
}
