# Deploy ke Vercel + Neon DB — Warga Ngawi

Panduan menyiapkan aplikasi **Warga Ngawi** (inventory, scanning, penjualan, report)
agar berjalan di **Vercel** dengan database **Neon Postgres**.

## Bagaimana penyimpanan bekerja

Aplikasi punya dua mode penyimpanan yang otomatis dipilih:

| Kondisi | Backend | Dipakai untuk |
| --- | --- | --- |
| Env `DATABASE_URL` di-set | **Neon Postgres** (tabel `app_state`) | Produksi / Vercel |
| `DATABASE_URL` tidak ada | File lokal `data/db.json` | Dev di komputer sendiri |

Di Neon, seluruh state aplikasi (master stock, stock real, log scan, import
penjualan, data daily/visitor) disimpan sebagai **satu dokumen** di tabel
`app_state` (`doc` = gzip+base64, ada kolom `summary` untuk inspeksi cepat dan
kolom `version` untuk **optimistic locking** — dua penulisan bersamaan tidak
saling menimpa; yang kalah versi otomatis memuat ulang lalu mengulang).

Excel yang di-upload **tidak disimpan** — hanya agregatnya (sesuai aturan
aplikasi: baca → posting → buang file mentah).


## Optimasi compute Neon (3SCOPOP)

Versi ini mempertahankan workflow operasional dan format data `app_state`, tetapi
menghindari request otomatis yang terus-menerus membangunkan compute:

- Halaman Stock tidak lagi melakukan polling setiap 4 detik. Data dimuat saat
  halaman dibuka, saat tab kembali aktif, atau melalui refresh manual.
- Feed notifikasi tidak lagi polling setiap 30 detik. Sinkronisasi dilakukan
  saat aplikasi dibuka/kembali aktif dan saat ikon lonceng dibuka.
- Import penjualan memeriksa duplikasi file di dalam transaksi `mutate()` yang
  sama, sehingga satu pembacaan Neon terpisah dihilangkan tanpa mengubah aturan
  anti-duplikasi file maupun baris.
- Penulisan tetap memakai optimistic locking dan retry konflik; struktur
  `app_state`, backup JSON, dan workflow import/scan/stock/report tidak berubah.

Catatan: Neon tetap akan menghitung compute saat ada request. Optimasi ini
mengurangi request idle dari browser, bukan mengubah kuota atau menjamin
compute tidak pernah aktif. Bila perlu notifikasi hampir real-time, gunakan
refresh manual/fokus aplikasi sebagai kompromi agar compute tidak terus terjaga.

## Fitur PWA (install di desktop / HP)

Aplikasi bisa di-install sebagai aplikasi desktop/HP (Progressive Web App):

- **Windows/Mac (Chrome/Edge)**: tombol **Install App** di pojok kiri bawah sidebar,
  atau ikon install di address bar. Muncul sebagai jendela sendiri tanpa address bar.
- **Android**: menu browser → **Install app / Add to Home Screen**.
- **iPhone (Safari)**: ikon **Share** → **Add to Home Screen** (iOS tidak menyediakan prompt otomatis).
- Status & tombol install juga ada di halaman **Pengaturan → Notifikasi & Aplikasi**.

PWA menyertakan service worker: halaman & aset di-cache untuk buka offline (data
API selalu dari network agar tidak basi).

## Notifikasi pembaruan penjualan & master

Setiap perubahan penting (import penjualan diposting/dibatalkan, master stock &
master size diupload, barang keluar, penyesuaian stock, input visitor) dicatat
sebagai **event** di database (tabel state, koleksi `events`, maks 60 terakhir).

Semua perangkat yang membuka aplikasi melakukan polling ringan ke `/api/events`
(setiap 30 detik + saat jendela aktif kembali):

1. **Toast** muncul di dalam aplikasi (selalu).
2. **Notifikasi OS** (Web Notification) muncul bila izin sudah diberikan dan
   aplikasi sedang tidak fokus — aktifkan lewat ikon **lonceng** di sidebar/header
   atau Pengaturan → Notifikasi.
3. Riwayat lengkap ada di ikon **lonceng** (feed dengan badge jumlah belum dibaca).

Tidak ada layanan push eksternal yang dibutuhkan — notifikasi bekerja selama
aplikasi terbuka (termasuk saat jendela PWA di-minimize di belakang jendela lain).

---

## Langkah 1 — Buat database di Neon

1. Daftar/login di <https://neon.tech> (gratis, tidak perlu kartu kredit).
2. **Create project** — nama mis. `warga-ngawi`. Region pilih yang terdekat
   (mis. `Singapore` / `ap-southeast-1`).
3. Setelah project dibuka, klik **Connect** di dashboard → salin **Connection
   string** yang berlabel **pooled** (bertanda `-pooler`). Bentuknya:
   ```
   postgresql://user:password@ep-xxxx-123456-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```
4. Simpan string ini — dipakai di langkah import data dan di Vercel.

> Tabel dibuat otomatis (`CREATE TABLE IF NOT EXISTS`) saat aplikasi/skrip
> pertama kali berjalan. Tidak perlu buat tabel manual.

## Langkah 2 — Import data lama ke Neon (opsional tapi disarankan)

ZIP ini menyertakan `data/db.json` (snapshot data terakhir: master stock 2.982
item, stock real, import penjualan, data daily). Untuk membawanya ke Neon:

```bash
# di folder proyek (setelah diekstrak dari ZIP)
npm install
DATABASE_URL="postgresql://...-pooler...neon.tech/neondb?sslmode=require" npm run migrate
```

Skrip akan mencetak ringkasan (master items, stock real, import penjualan,
data daily) lalu **SELESAI**. Jika Neon sudah berisi data dan Anda ingin
menimpa, tambahkan `--force`:

```bash
DATABASE_URL="postgresql://..." npm run migrate -- --force
```

Tanpa data lama? Lewati langkah ini — aplikasi tetap berjalan dengan DB kosong,
tinggal upload MASTER STOCK.xlsx & MASTER SIZE.xlsx dari halaman aplikasi.

## Langkah 3 — Deploy ke Vercel

Pilih salah satu cara:

### Cara A — lewat Git (disarankan)

1. Push folder proyek ini ke repo GitHub/GitLab/Bitbucket
   (`node_modules` dan `.next` sudah di-ignore oleh `.gitignore`).
2. Di <https://vercel.com> → **Add New… → Project** → pilih repo.
3. Vercel otomatis mendeteksi **Next.js** (build command `npm run build`).
   Biarkan default, lalu di bagian **Environment Variables** tambahkan:
   - Name: `DATABASE_URL`
   - Value: connection string pooled dari Neon
   - Environments: centang **Production, Preview, Development**
4. Klik **Deploy**. Selesai — URL aplikasi muncul setelah build selesai.

### Cara B — lewat Vercel CLI (tanpa Git)

```bash
npm i -g vercel
cd <folder-proyek>
vercel            # ikuti pertanyaan, login dulu bila diminta
vercel env add DATABASE_URL production   # tempel connection string pooled
vercel env add DATABASE_URL preview
vercel --prod     # deploy produksi
```

## Langkah 4 — Verifikasi

1. Buka URL Vercel → dashboard muncul.
2. Angka master/stock di dashboard harus sama dengan hasil skrip migrate.
3. Halaman Pengaturan → **Backup Data → Download Backup (JSON)** — berkas
   JSON berisi seluruh data dari Neon (bukti database terhubung).
4. Coba scan 1 item di halaman **Scan**, lalu cek di Neon Console:
   ```sql
   SELECT version, summary, updated_at FROM app_state;
   ```
   `version` bertambah tiap ada perubahan data.

---

## Catatan penting

- **Jangan gunakan connection string tanpa `-pooler`** di Vercel — direct
  connection mudah habis kuota koneksi serverless. Yang pooled aman.
- **Backup rutin**: Pengaturan → Download Backup (JSON), atau simpan file itu
  ke repo. Untuk memulihkan: ganti nama jadi `data/db.json` lalu jalankan
  `npm run migrate -- --force`.
- **Reset data**: halaman Pengaturan → Zona Berbahaya (menghapus di Neon juga).
- **Env var lokal**: salin `.env.example` menjadi `.env.local` bila ingin
  mencoba mode Neon di komputer sendiri:
  ```bash
  cp .env.example .env.local    # isi DATABASE_URL
  npm run dev
  ```
  Tanpa `.env.local`, `npm run dev` memakai file `data/db.json` seperti biasa.
- **Keamanan**: aplikasi belum punya login. Disarankan aktifkan **Deployment
  Protection** (Vercel Project → Settings → Deployment Protection) atau setidaknya
  gunakan URL Vercel sebagai link internal.
- **Biaya Neon**: dokumen state dikirim terkompresi (~8x lebih kecil). Untuk
  event pop-up (beberapa hari, puluhan pengguna) kuat di plan gratis; bila
  kuota data transfer habis, upgrade plan atau kurangi frekuensi refresh halaman.

## Struktur yang berhubungan dengan database

| File | Fungsi |
| --- | --- |
| `src/lib/neon.ts` | Klien neon-http + pembungkus error |
| `src/lib/store.ts` | Dual backend (Neon / file), `ensureDB()`, `mutate()` dengan optimistic locking, `pushEvent()` |
| `scripts/migrate-to-neon.mjs` | Import `data/db.json` → Neon (`npm run migrate`) |
| `src/app/api/export/route.ts` | `?type=dbjson` = backup JSON seluruh DB |
| `src/app/api/events/route.ts` | Log kejadian untuk notifikasi antar perangkat |
| `src/components/notify.tsx` | Provider notifikasi (polling + Web Notification + feed lonceng) |
| `src/components/pwa.tsx` | Registrasi service worker + tombol Install (beforeinstallprompt) |
| `public/sw.js` + `public/manifest.webmanifest` | PWA: cache offline + ikon + shortcut |
