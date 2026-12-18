# Desain Mesin Transaksi & Sinkronisasi (Rekonstruksi Arsitektur)

> Keputusan terkunci 2026-12-18. Dokumen ini adalah acuan tunggal pembangunan
> fondasi IndexedDB + mesin transaksi. Dokumen pendamping: `OPTIMASI-DB.md`
> (fondasi hemat kuota + batasan migrasi event log).

## 1. Hasil review fondasi saat ini

| Temuan review | Status |
|---|---|
| `mutate()` selalu membaca dokumen penuh sebelum tulis (jalur transaksi berat: scan = baca + baca lagi + kompres + tulis penuh) | **Diperbaiki sekarang** — fast path cek versi (`loadFresh()`): doc penuh hanya diunduh bila versi berubah; kebenaran tetap dijamin optimistic locking, bukan cache |
| Validasi stok dilakukan SEBELUM `mutate()` (stock-out) → dua request/perangkat bisa sama-sama lolos, stok minus | **Diperbaiki sekarang** — validasi pindah ke DALAM transaksi (`BizError`); cek diulang pada setiap retry konflik, stok tidak bisa minus karena balapan |
| PWA belum offline: SW hanya cache aset; tanpa IndexedDB / outbox / delta sync / device identity / conflict resolution | **Agenda pembangunan** (fase 1–5 di bawah) |
| Build belum diverifikasi di lingkungan audit (instal dependency timeout) | Diverifikasi di lingkungan dev: `tsc --noEmit` 0 error, `next build` sukses. Klaim produksi tetap butuh uji deploy di Vercel |

## 2. Keputusan arsitektur (terkunci)

| Komponen | Keputusan |
|---|---|
| Local database | IndexedDB |
| Data access | Repository pattern |
| Offline mutation | Local transaction |
| Sync queue | Transaction outbox |
| Sync transport | Batch delta |
| Server storage | PostgreSQL |
| Event identity | UUID |
| Event ordering | Server sequence |
| Conflict handling | Per domain transaksi |
| Backup | Snapshot + export |

## 3. Workflow yang dipertahankan (tidak ada fitur dihapus)

Master dan ukuran; Stock Real; Scan masuk; Stock keluar; Import dan posting
penjualan; Shipment dan History; Controlling dan Stock Opname; Target; Visitor;
BMC; Report, Analisa, dan Export; Settings dan backup.

## 4. KEPUTUSAN: device-level stock allocation — DISETUJUI

**Dua perangkat yang sama-sama offline secara fisika tidak dapat mengetahui
perubahan stok satu sama lain.** Contoh: stok 5 pcs, kasir A dan B sama-sama
offline, masing-masing mengeluarkan 4 pcs → permintaan 8 pcs untuk 5 stok. Tanpa
mekanisme tambahan, pilihannya hanya dua-duanya buruk: biarkan minus lalu
koreksi manual (laporan omset/stok acuan jadi salah), atau blokir semua
operasi offline (kasir mati saat internet putus). **Alokasi per perangkat
adalah kompromi terukur yang mencegah oversell di sumbernya — diadopsi.**

### Aturan alokasi

1. **Unit alokasi = pasangan artikel + size** (sama dengan kunci `stockReal`).
   Tidak ada alokasi agregat — stok dilacak per SKU-size, jadi jatah juga.
2. **Pemberian oleh owner/admin** di halaman Settings (→ "Alokasi Perangkat").
   Setiap perangkat punya device identity (UUID lokal + nama yang dibaca manusia).
3. **Saat online**: perangkat menjual dari stok global seperti sekarang. Alokasi
   hanya berlaku sebagai "jatah saat offline".
4. **Saat offline**: transaksi keluar/penjualan divalidasi lokal terhadap **sisa
   alokasi perangkat** (bukan stok global). Tidak cukup → transaksi **DITOLAK**
   dengan pesan yang menyebut sisa alokasi dan ajukan menyambungkan internet
   untuk top-up. *(Konsekuensi ini disepakati.)*
5. **Konsumsi saat sync**: penjualan nyata diterapkan ke stok global; pemakaian
   alokasi per artikel+size tercatat di event sinkron.
6. **Kembali ke pool**: alokasi tak terpakai TIDAK langsung tersedia ulang —
   kembali saat perangkat bersangkutan sinkron, kedaluwarsa, atau dicabut admin.
   Ini mencegah pcs yang sama dijatahkan ke dua perangkat sekaligus.
7. **Kedaluwarsa** (default 48 jam): alokasi yang tidak dipakai > batas waktu
   tidak boleh dipakai jual sampai perangkat online lagi — perangkat hilang
   tidak boleh mengunci stok selamanya.
8. **Kebenaran akhir = stock opname** (controlling): alokasi adalah pengaman,
   bukan sumber kebenaran; selisih fisik selalu diselesaikan lewat opname.

### Konsekuensi yang disepakati bersama

- Transaksi offline **ditolak** bila alokasi perangkat tidak cukup.
- Sebagian stok bisa "terkunci" sementara oleh alokasi perangkat lain — admin
  dapat mencabut/menambah alokasi kapan pun saat online.
- UI Scan / Stock Keluar wajib menampilkan **sisa alokasi perangkat** saat mode
  offline, supaya penolakan tidak terasa seperti bug.

## 5. Urutan pembangunan

| Fase | Isi | Selesai |
|---|---|---|
| 0 | Fondasi hemat kuota (cache + dedupe + version check) + perbaikan jalur tulis & validasi transaksi | Ya — lihat `OPTIMASI-DB.md` |
| 1 | Device identity + repository pattern + IndexedDB (baca offline) | Belum |
| 2 | Local transaction engine + transaction outbox (antrean berurutan, `eventId` UUID) | Belum |
| 3 | Batch delta sync + penerapan server (server sequence, unique index idempotency) | Belum |
| 4 | Device allocation + conflict resolution per domain transaksi | Belum |
| 5 | Event log + PostgreSQL penuh (replay, snapshot genesis, rekonsiliasi stok) | Belum |

Setiap fase dijalankan tanpa mengubah perilaku workflow bisnis; fitur tidak
dihapus secara sepihak.

## 6. Batasan migrasi (diwarisi — tidak diulang detail)

Migrasi 1-dokumen → event log wajib mempertahankan **urutan transaksi**
(server sequence), **idempotency** (`eventId` + unique index), dan
**rekonsiliasi stok** (ledger replay + snapshot genesis dari doc JSON saat
ini). Rincian lengkap: `OPTIMASI-DB.md` → "Batasan migrasi".
