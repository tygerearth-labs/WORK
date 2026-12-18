# Optimasi Request Database — Hemat Kuota Neon Free

> Ringkasan penghematan request ke database Neon (paket gratis: ±190 jam komputasi & ±5 GB
> transfer data per bulan). Diterapkan pada aplikasi Warga Ngawi setelah fitur notifikasi
> dihapus. Status: **terpasang, tsc 0 error, `next build` sukses**.

## Latar belakang: kenapa app ini boros kuota

Aplikasi menyimpan **seluruh state dalam SATU baris** tabel `app_state` di Neon
(`doc` = JSON di-gzip lalu base64). Konsekuensinya:

- Setiap request API (`GET /api/stock`, `GET /api/sales`, dst.) memanggil `ensureDB()`
  yang **mengunduh doc penuh** — walau data tidak berubah sama sekali.
- Base64 menambah ±33% ukuran; doc dibongkar (gunzip + JSON.parse) di setiap request.
- Semakin sering halaman dibuka / pindah-pindah tab, semakin cepat kuota komputasi dan
  transfer 5 GB terkuras — tanpa ada aktivitas bisnis yang nyata.

Pemborosan terbesar yang sudah dihapus sebelumnya: **fitur notifikasi** (polling
`/api/events` setiap tab fokus + log event yang ikut ditulis tiap mutasi).

## Yang dioptimasi sekarang (5 perubahan)

### 1. Server — `ensureDB()` hanya mengunduh doc saat data berubah
`src/lib/store.ts`

- Dulu: **setiap** request → `SELECT doc, version` (unduh doc penuh).
- Kini: bila instance sudah punya cache doc, cukup `SELECT version FROM app_state WHERE id = 1`
  (transfer beberapa byte). Doc penuh hanya diunduh bila versinya berubah, yaitu **hanya
  saat ada perangkat lain yang benar-benar menyimpan data** (`version` di-increment server
  pada setiap `saveNeon`).
- Keamanan data tetap terjamin: begitu ada penulisan dari perangkat lain, cache otomatis
  basi (versi beda) → muat ulang penuh. Tidak ada skenario data basi yang persisten.
- `mutate()` (jalur tulis) tetap selalu memuat versi terbaru + optimistic locking +
  retry — tidak berubah perilakunya.

### 2. Server — dedupe unduhan paralel
`src/lib/store.ts` (`loadNeonDedup()`)

Beberapa request yang datang bersamaan di instance yang sama (mis. halaman Report
memanggil beberapa endpoint sekaligus) kini **menunggu satu unduhan** — bukan
masing-masing mengunduh doc penuh. Berlaku juga untuk `mutate()` yang bertumpuk.

### 3. Client — dedupe + cache singkat GET, dan reload fokus dibatasi
`src/components/ui.tsx` dan `src/app/stock/page.tsx`

- `api()`: GET dengan URL sama yang berulang dalam **10 detik** dilayani dari cache;
  request GET identik yang paralel dibagikan satu promise (dedupe). Setiap request
  non-GET (POST/PUT/DELETE — mutasi data) **menghapus cache** sehingga data setelah
  simpan tetap segar. Escape hatch: `api(url, { cache: 'no-store' })` untuk yang butuh
  data mentah kapan pun.
- Halaman Stock: reload otomatis saat kembali fokus/alt-tab dulu **setiap kali**; kini
  maksimal **1× per 60 detik**. Tombol refresh manual tidak berubah.
- Tidak ada lagi polling periodik di aplikasi (pola polling lama sudah hilang bersama
  fitur notifikasi).

### 4. Server — jalur tulis (`mutate()`) tidak lagi mengunduh doc penuh saat cache segar
`src/lib/store.ts` (`loadFresh()`)

- Dulu: `mutate()` SELALU menjalankan `loadNeonDedup()` — mengunduh doc penuh sebelum
  setiap penulisan, walau instance barusaja mengecek versi. Alur scan menjadi:
  baca (cek versi) → baca doc penuh lagi → kompres + tulis penuh.
- Kini: `mutate()` memakai fast path yang sama dengan `ensureDB()` — bila cache ada dan
  `SELECT version` menyatakan versi server sama, doc penuh TIDAK diunduh. Alur scan
  menjadi: cek versi → cek versi → tulis (unduh penuh hanya bila ada penulis lain).
- Kebenaran tetap dijamin optimistic locking `saveNeon`, bukan oleh cache: bila cache
  entah bagaimana sudah basi, UPDATE gagal (versi tidak cocok) dan `mutate()` memuat
  ulang doc terbaru lalu mengulang fn. Retry setelah konflik otomatis melewati fast
  path karena versi cache pasti basi.

### 5. Server — validasi stok pindah ke DALAM transaksi
`src/lib/store.ts` (`BizError`) dan `src/app/api/stock-out/route.ts`

- Dulu: kecukupan stok dicek SEBELUM `mutate()` memakai hasil `ensureDB()`. Dua request
  bersamaan bisa sama-sama membaca stok yang sama dan sama-sama merasa cukup; pada retry
  optimistic-locking, penulisan diulang TANPA cek ulang → stok bisa minus.
- Kini: cek stok berada DI DALAM fn `mutate()` — dijalankan ulang setiap kali retry
  memuat doc terbaru. Penolakan dilempar sebagai `BizError` (kode + payload) yang
  diteruskan apa adanya sehingga route menjawab 400 dengan pesan yang sama seperti
  sebelumnya, bukan 500.
- Pola untuk route baru: validasi yang bergantung data TERKINI wajib di dalam `mutate()`;
  cek sebelum mutate hanya boleh untuk umpan balik UX instan.
- (`stock-out/upload` sudah benar sejak awal — validasi per baris ada di dalam mutasi.)

## Estimasi penghematan (ilustrasi — bukan angka pasti)

Ukuran doc bervariasi mengikuti data. Contoh dengan doc ±400 KB gzip
(→ ±533 KB base64 per unduhan), 60 request API/hari:

| Skenario | Transfer/bulan |
|---|---|
| Tanpa optimasi (doc diunduh tiap request) | ±0,92 GB |
| Sesudah optimasi (doc hanya diunduh saat data berubah) | ±0,14 GB |

Penghematan aktual membesar bila: doc makin besar (makin banyak data), perangkat makin
banyak, atau pengguna sering pindah halaman/tab. Komputasi (jam aktif) juga turun karena
tiap request kini bekerja jauh lebih ringan (query versi + tanpa gunzip doc penuh).

Cara cek angka nyata: Neon Console → project → **Metrics** (Data transfer & Compute time)
sebelum vs sesudah deploy.

## Yang sengaja TIDAK diubah

- `/api/health` tetap melakukan diagnostik penuh (dipakai manual saat troubleshooting,
  bukan di-poll otomatis).
- Arsitektur 1-dokumen dipertahankan (sederhana, atomik, cocok untuk skala pop up).
  Mengubah ke tabel per-entitas adalah refactor besar dengan manfaat yang belum perlu.

## Kelemahan yang diketahui — cache per-instance di Vercel serverless

Optimasi ini memakai cache di memori **instance**. Vercel = lingkungan serverless:

- Instance bisa dihentikan kapan saja, instance baru bisa dibuat, dan **beberapa
  instance bisa berjalan bersamaan** — masing-masing punya cache sendiri.

| Instance | Cache |
|---|---|
| Vercel A | version 100 |
| Vercel B | version 100 |
| Vercel C | belum punya cache |

Bila A menyimpan (version 101), B tidak otomatis tahu — B hanya mengetahuinya saat
B **menjalankan pengecekan versi ke Neon** sebelum memakai cache lamanya. Konsekuensi:

1. **Kecepatan berbeda antar instance.** Request yang kebetulan mendarat di instance
   yang sama dengan penulis terakhir sangat cepat; yang mendarat di instance lain
   tetap membayar satu query versi dulu. Konsistensi data TIDAK rusak (cek versi
   selalu jujur), hanya biaya/latensi yang bervariasi.
2. **Cek versi tetap memakai compute Neon.** Setiap `ensureDB()` pada instance
   ber-cache tetap menjalankan `SELECT version` (query mungil, transfer beberapa
   byte, tapi tetap satu round trip ke compute). Jadi optimasi ini **mengurangi
   pekerjaan berat** (unduh doc penuh + gunzip + parse) — **bukan menghilangkan
   pekerjaan database**.

Kesimpulan: optimasi ini **dipertahankan sebagai fondasi sementara** — menghemat
kuota nyata sekarang, tanpa mengorbankan kebenaran data, sambil jalan menuju
arsitektur yang lebih kuat di bawah.

## Roadmap arsitektur (fondasi → sinkronisasi penuh)

> Keputusan lengkap mesin transaksi baru — tabel rekonstruksi, workflow yang
> dipertahankan, dan keputusan **device-level stock allocation** (transaksi
> offline ditolak bila alokasi tidak cukup) — terkunci di
> **`DESIGN-MESIN-TRANSAKSI.md`**.

| Tahap | Strategi | Tujuan |
|---|---|---|
| **Sekarang** (terpasang) | Cache + dedupe + version check | Mengurangi download dokumen |
| Berikutnya | IndexedDB | Operasional lokal |
| Berikutnya | Transaction outbox | Antrean perubahan lokal |
| Berikutnya | Delta sync | Mengirim perubahan saja |
| Berikutnya | Event log + PostgreSQL | Sinkronisasi multi-device |

Catatan tiap tahap:

1. **IndexedDB** — simpan doc terakhir di perangkat; app bisa dibuka & dibaca
   offline tanpa menyentuh Neon sama sekali. Server tetap sumber kebenaran saat
   online; client hanya mengunduh doc bila versi berubah.
2. **Transaction outbox** — perubahan yang dibuat offline tidak langsung mutasi,
   melainkan masuk antrean lokal (outbox) lalu dikirim berurutan saat online.
   Urutan antrean = urutan terjadinya aksi di perangkat.
3. **Delta sync** — kirim/kembalikan **perubahan saja** (operasi + parameter),
   bukan seluruh doc. Mengurangi ukuran tulis & baca drastis.
4. **Event log + PostgreSQL** — setiap perubahan jadi baris event (append-only)
   di Postgres; state = hasil replay event. Ini yang menggantikan arsitektur
   1-dokumen dan memberi sinkronisasi multi-device yang benar.

## Batasan migrasi 1-dokumen → event log (tidak boleh dilanggar)

Migrasi dari satu dokumen JSON ke event log **wajib** mempertahankan tiga hal ini:

### a. Urutan transaksi (ordering)
- Setiap event harus punya **urutan total yang disepakati**: `seq bigint` monotonik
  yang diberikan **server** saat commit (urutan commit server = sumber kebenaran),
  bukan urutan jam perangkat lokal (jam HP bisa salah/diubah).
- Event dari outbox perangkat offline membawa per-device sequence untuk menjaga
  urutan antar-event dari satu perangkat yang sama; server menetapkan urutan final
  saat commit.
- Rebuild state = replay event **sesuai urutan commit server**. Dua perangkat yang
  replay event yang sama HARUS menghasilkan state yang identik (deterministik).

### b. Idempotency
- Setiap event punya `eventId` (UUID) yang dibuat sekali saat aksi terjadi — bukan
  saat dikirim. Retry jaringan / pengiriman ganda TIDAK boleh menulis dua kali:
  server menolak `eventId` yang sudah ada (unique index), client menghentikan
  antrean bila server menjawab "sudah diterapkan".
- Replay event log juga idempoten: daftar `eventId` yang sudah diterapkan disimpan
  di snapshot, jadi replay diulang dari titik mana pun tidak menambah efek ganda.

### c. Rekonsiliasi stok
- Stok real harus **dapat dibangun ulang dari ledger event** (scan masuk, stock-out,
  posting penjualan, adjust) — bukan disimpan sebagai angka lepas. Angka saat ini =
  fungsi dari seluruh event sebelumnya.
- Peran `applySalesGroups` / `restoreSalesGroups` / `upsertStockRow` sekarang
  harus menjadi `apply(event)` yang murni: satu event → satu efek stok yang pasti,
  dapat diputar ulang (replay) dan diputar balik (revert) dengan hasil sama.
- Snapshot periodik (mis. tiap 500 event atau harian) menyimpan hasil replay
  supaya app tidak mereplay seluruh sejarah saat mulai; selisih diadukan lewat
  stock opname (fitur controlling) seperti sekarang.
- Migrasi data lama: doc JSON saat ini "diterjemahkan" jadi satu event awal
  (`seed`/snapshot genesis) yang ditandai, sehingga riwayat lama tetap bisa
  dijelaskan tanpa menciptakan ulang event palsu.

## Langkah lanjutan opsional (dalam tahap fondasi — bila kuota masih cepat habis)

1. **Ganti kolom `doc` text → `bytea`**: base64 menambah 33% ukuran; menyimpan biner
   langsung memangkas ±25% transfer pada setiap unduhan & penulisan. Perlu migrasi
   kecil + penyesuaian `encodeDoc`/`decodeDoc`.
2. **Perpendek batas log**: `histLog` 8.000 entri, `outLog` 2.000, `scanLog` 1.000 —
   memperkecil doc penuh (transfer tiap tulis).
3. **Endpoint gabungan** untuk halaman yang membuka beberapa data sekaligus (1 request
   per halaman alih-alih 3–6).
4. **Soft TTL cek versi** (mis. lewati `SELECT version` bila cek terakhir < 1–2 detik):
   mengurangi compute lagi, dengan konsekuensi jendela staleness berdetik — jangan
   diaktifkan bila dua kasir sering menulis hampir bersamaan.

## Verifikasi setelah deploy

1. `npm run build` — lolos (dilokal sudah dicek; `tsc --noEmit` 0 error).
2. Buka aplikasi, pindah-pindah halaman, alt-tab beberapa kali → Neon Console →
   **Metrics**: lonjakan transfer hanya terjadi saat ada simpanan data.
3. Alur bisnis dicek normal: scan masuk/keluar, import penjualan + posting, validasi
   omset, shipment terima — data antar perangkat tetap tersinkron (versi doc).
