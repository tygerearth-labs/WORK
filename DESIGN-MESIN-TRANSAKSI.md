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
| 1 | Device identity + repository pattern + IndexedDB (baca offline) | **Ya (2026-12-18)** — lihat bagian 7 |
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

## 7. Fase 1 — hasil implementasi & pengujian (2026-12-18)

Implementasi additif: TIDAK mengubah workflow produksi, tidak mengubah kontrak
API, tidak mengubah jalur tulis (semua mutasi tetap butuh internet — antrean
offline adalah Fase 2).

### Yang dibangun

| Komponen | File | Isi |
|---|---|---|
| IndexedDB wrapper | `src/lib/offline/idb.ts` | DB `popwork-offline` (store `responses` per-URL + `meta`); semua fungsi aman-gagal, tak pernah merusak UI |
| Device identity | `src/lib/offline/device.ts` | UUID sekali-per-perangkat (localStorage) + nama perangkat yang bisa diedit |
| Repository | `src/lib/offline/repo.ts` | `exportOffline` / `importOffline` / `clearOffline` / `offlineStats` + permintaan persistent storage |
| Integrasi api() | `src/components/ui.tsx` | GET sukses → salin ke IndexedDB (fire-and-forget); GET gagal jaringan → layani salinan terakhir; mutasi offline → pesan jelas (Fase 2) |
| Service worker | `public/sw.js` | Precache seluruh halaman utama saat install; navigasi network-first + fallback cache; API tetap tanpa cache SW (data offline = IndexedDB, satu lapis saja) |
| Banner offline | `src/components/offline-banner.tsx` + `shell.tsx` | Muncul hanya saat `navigator.onLine === false` |
| Kartu Settings | `src/app/settings/page.tsx` | ID + nama perangkat, jumlah salinan, storage, proteksi hapus otomatis, Export / Pulihkan / Hapus salinan |

### Bukti target Fase 1 (uji produksi lokal + Chrome headless, emulasi offline)

| Target | Hasil | Bukti |
|---|---|---|
| App bisa dibuka tanpa internet | **LOLOS** | `set offline on` + reload: `/`, `/master`, `/stock`, `/settings` semua terbuka penuh (SW precache + fallback navigasi) |
| Master & stok terakhir tetap terbaca | **LOLOS** | Offline: Master 25 baris tabel; Stock Real 17 baris + StatCards (Masuk 16 / Terjual 17 / Sisa −1); Dashboard "Stock Real Pop Up −1, 17 baris" — angka konsisten antar halaman |
| Data lokal tidak hilang setelah ditutup-dibuka | **LOLOS** (dalam konteks hidup) | Salinan IndexedDB bertahan lintas reload & navigasi; lintas-restart perangkat dijamin standar IndexedDB + permintaan `navigator.storage.persist()` (badge "aktif") — diuji manual di perangkat asli (langkah di bawah) |
| Perangkat punya identitas unik | **LOLOS** | `popwork-device-id` UUID stabil lintas reload; tampil & bisa disalin di Settings |
| Database lokal bisa diekspor & dipulihkan | **LOLOS** | Export via tombol asli → toast "Salinan offline diunduh (2 entri)"; Pulihkan via input file asli → entri uji `/api/test-probe` ditulis, salinan lama diganti, halaman reload & salinan segar otomatis di-cache ulang |

Catatan alat uji: profil browser headless bersifat sementara — konteks baru
tidak membawa SW lama, sehingga pengujian "tutup browser lalu offline" tidak
dapat disimulasikan otomatis. Di perangkat nyata SW + IndexedDB persisten di
profil browser.

### Langkah uji manual di perangkat asli (HP/laptop)

1. Buka aplikasi online, jelajahi Home/Scan/Stock/Master sekali (salinan &
   chunk JS otomatis tersimpan).
2. Aktifkan mode pesawat → buka ulang app dari ikon PWA → halaman terbuka dengan
   banner "Mode offline" dan data terakhir terbaca.
3. Tutup total app/browser → buka lagi (masih offline) → data & ID perangkat tetap.
4. Settings → Export Data Offline (file JSON tersimpan) → Hapus Salinan →
   Pulihkan dari File (pilih file tadi) → salinan kembali.
5. Online lagi → scan/ubah data → salinan otomatis diperbarui (angka menyatu).

### Tambahan Des 2026 — ledger adjust (langkah ke arah apply(event) murni)

Persamaan stock per artikel+ukuran kini eksplisit dan ter-audit:

    SISA = MASUK (stock awal) − KELUAR (SJ) − TERJUAL (penjualan) + ADJUST (selisih)

- MASUK & KELUAR jadi **counter kumulatif** di baris stockReal (`masukTotal` /
  `keluarTotal`) — kebal batas log (outLog 2.000 / scanLog 1.000 yang dulu membuat
  rekonstruksi "Masuk (Scan)" rancu). Inisialisasi lazy dari rekonstruksi pra-event;
  baris lama tetap direkonstruksi.
- ADJUST punya **ledger `adjustLog`** (maks 2.000) yang WAJIB ber-keterangan —
  adjust manual (`/api/stock/adjust`) dan adjust hasil opname (`action: 'adjust'`
  di `/api/controlling`, acuan QTY = sisa stock aktual per ukuran). Dulu adjust
  diam-diam merusak angka masuk; kini masuk tetap acuan scan.
- Ini pratinjau kecil dari kontrak Fase 5: satu event → satu efek stok yang pasti,
  ber-keterangan, dan dapat direplay (adjustLog = event log koreksi).

### Yang sengaja TIDAK diubah di Fase 1

- Semua endpoint & kontrak API, semua jalur tulis (server tetap sumber kebenaran).
- `api()` non-GET tanpa antrean — offline menolak dengan pesan (Fase 2 = outbox).
- SW TIDAK meng-cache respons API (hindari dua lapis cache data: SW + IndexedDB).
