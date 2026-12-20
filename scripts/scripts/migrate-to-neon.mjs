#!/usr/bin/env node
/**
 * migrate-to-neon.mjs — impor data lokal (data/db.json) ke Neon Postgres.
 *
 * Pemakaian:
 *   1. cd ke folder proyek (yang berisi package.json + folder data/)
 *   2. npm install
 *   3. DATABASE_URL="postgresql://...neon.tech/neondb?sslmode=require" npm run migrate
 *      (tambah --force untuk MENIMPA data yang sudah ada di Neon)
 *
 * Skrip ini mengisi tabel app_state dengan dokumen state aplikasi (gzip + base64),
 * format yang sama dipakai aplikasi saat berjalan dengan DATABASE_URL.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { neon } from '@neondatabase/serverless'

const argForce = process.argv.includes('--force')
const url = process.env.DATABASE_URL

if (!url || !url.trim()) {
  console.error('ERROR: DATABASE_URL belum di-set.')
  console.error('Contoh pemakaian:')
  console.error('  DATABASE_URL="postgresql://user:pass@ep-xxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require" npm run migrate')
  process.exit(1)
}

const dbPath = path.join(process.cwd(), 'data', 'db.json')
if (!fs.existsSync(dbPath)) {
  console.error(`ERROR: file tidak ditemukan: ${dbPath}`)
  console.error('Letakkan snapshot data/db.json di folder proyek (ada di dalam ZIP).')
  process.exit(1)
}

const sql = neon(url)

// ---- baca & normalisasi db.json ----
let db
try {
  db = JSON.parse(fs.readFileSync(dbPath, 'utf8'))
} catch (e) {
  console.error(`ERROR: db.json bukan JSON valid: ${e.message}`)
  process.exit(1)
}
db.master ??= { items: [] }
db.master.items ??= []
db.sizes ??= { rows: [] }
db.sizes.rows ??= []
db.stockReal ??= []
db.scanLog ??= []
db.outLog ??= []
db.salesImports ??= []
db.daily ??= {}

// buang baris mentah versi lama (tidak dipakai aplikasi)
let droppedLines = 0
for (const imp of db.salesImports) {
  if (imp && imp.lines) { droppedLines++; delete imp.lines }
}

const summary = {
  masterItems: db.master.items.length,
  masterQty: db.master.items.reduce((s, i) => s + (i.q || 0), 0),
  stockReal: db.stockReal.length,
  scanLog: db.scanLog.length,
  outLog: db.outLog.length,
  salesImports: db.salesImports.length,
  dailyDays: Object.keys(db.daily).length,
  savedAt: new Date().toISOString(),
}

const encoded = zlib.gzipSync(Buffer.from(JSON.stringify(db), 'utf8')).toString('base64')

console.log('Sumber        :', dbPath)
console.log('Master items  :', summary.masterItems.toLocaleString('id-ID'), `(qty ${summary.masterQty.toLocaleString('id-ID')} pcs)`)
console.log('Stock real    :', summary.stockReal.toLocaleString('id-ID'), 'baris')
console.log('Scan log      :', summary.scanLog.toLocaleString('id-ID'))
console.log('Stock keluar  :', summary.outLog.toLocaleString('id-ID'))
console.log('Import penj.  :', summary.salesImports.toLocaleString('id-ID'), droppedLines ? `(baris mentah lama dibuang: ${droppedLines})` : '')
console.log('Data daily    :', summary.dailyDays.toLocaleString('id-ID'), 'tanggal')
console.log('Ukuran kirim  :', (encoded.length / 1024).toFixed(1), 'KB (gzip+base64)')

try {
  await sql`CREATE TABLE IF NOT EXISTS app_state (
    id int PRIMARY KEY,
    doc text NOT NULL,
    summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    version bigint NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`

  const existing = await sql`SELECT version, summary FROM app_state WHERE id = 1`
  if (existing.length > 0 && Number(existing[0].version) > 0 && !argForce) {
    const s = typeof existing[0].summary === 'string' ? JSON.parse(existing[0].summary) : existing[0].summary
    console.error('')
    console.error('STOP: Neon sudah berisi data (version ' + existing[0].version + ', summary: ' + JSON.stringify(s) + ').')
    console.error('Jalankan ulang dengan --force untuk MENIMPA data di Neon dengan data/db.json lokal.')
    process.exit(1)
  }

  await sql`INSERT INTO app_state (id, doc, summary, version)
    VALUES (1, ${encoded}, ${JSON.stringify(summary)}::jsonb, 0)
    ON CONFLICT (id) DO UPDATE
    SET doc = EXCLUDED.doc, summary = EXCLUDED.summary, version = app_state.version + 1, updated_at = now()`

  const check = await sql`SELECT version, summary, updated_at, length(doc) AS bytes FROM app_state WHERE id = 1`
  const c = check[0]
  console.log('')
  console.log('SELESAI — data tersimpan di Neon.')
  console.log('  version   :', c.version)
  console.log('  summary   :', JSON.stringify(typeof c.summary === 'string' ? JSON.parse(c.summary) : c.summary))
  console.log('  doc bytes :', c.bytes, `(≈ ${(c.bytes / 1024).toFixed(1)} KB base64)`)
  console.log('  updated_at:', c.updated_at instanceof Date ? c.updated_at.toISOString() : c.updated_at)
  console.log('')
  console.log('Selanjutnya: deploy ke Vercel dan set env DATABASE_URL yang sama (lihat README-DEPLOY.md).')
} catch (e) {
  console.error('ERROR koneksi/query ke Neon:', e.message)
  console.error('Periksa DATABASE_URL (gunakan connection string POOLED dari Neon Console).')
  process.exit(1)
}
