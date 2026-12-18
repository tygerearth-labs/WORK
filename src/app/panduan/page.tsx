'use client'

import Link from 'next/link'
import { Badge, Button, Card, CardHeader, Icon } from '@/components/ui'

/**
 * HALAMAN INSTRUKSI / PANDUAN — workflow lengkap WebApp Warga Ngawi.
 * Menjelaskan urutan kerja harian pop up + cara pakai tiap fitur.
 */

const STEPS: { no: number; title: string; icon: string; desc: string; points: string[]; href?: string; hrefLabel?: string }[] = [
  {
    no: 1,
    title: 'Setup Awal — Master Stock & Master Size',
    icon: 'upload',
    desc: 'Dilakukan SEKALI di awal (dan setiap ada update dari prinsipal).',
    points: [
      'Buka halaman Master → upload MASTER STOCK.xlsx (kolom kode_extend, dept, Q, hjp). QTY di-REPLACE per kode dengan file terbaru.',
      'Upload MASTER SIZE.xlsx (kolom kode + size) → mapping kode size 2 digit ke label ukuran (contoh kode 14 = XL).',
      'Upload juga KARTU STOCK BMC.xlsx di tab Stock BMC (kolom Kode Extend, Barcode, Ukuran, Stok Akhir) — sumber stok gudang untuk Analisa Stock & fitur Request Produk. Ada Summary hasil (SKU, barcode, total stok akhir).',
      'Status file master selalu bisa dilihat di Dashboard (bagian Status File Master).',
    ],
    href: '/master',
    hrefLabel: 'Buka halaman Master',
  },
  {
    no: 2,
    title: 'Barang Masuk — Scan atau Upload Excel',
    icon: 'scan',
    desc: 'Setiap barang datang di pop up dicatat agar Stock Real Pop Up terisi.',
    points: [
      'Scan barcode barang masuk di halaman Scan (scanner laptop langsung ke kolom input, atau tombol Kamera di HP). Barcode 11 digit: artikel 9 digit + kode size 2 digit.',
      'Bisa juga UPLOAD EXCEL dengan template: klik Template (download contoh) → isi kolom BARCODE / ARTIKEL + KODE SIZE + QTY → klik Upload Excel.',
      'Tombol bulat BIRU (Looking Size Stock) di kanan bawah: scan barcode untuk melihat TABLE UKURAN TERSEDIA suatu artikel.',
      'Setiap masuk barang memunculkan notifikasi summary (ikon lonceng).',
    ],
    href: '/scan',
    hrefLabel: 'Buka halaman Scan',
  },
  {
    no: 3,
    title: 'Barang Keluar — Surat Jalan / Retur',
    icon: 'out',
    desc: 'Stock keluar langsung MENGURANGI Stock Real Pop Up.',
    points: [
      'Scan barcode langsung (atau Upload Excel dengan template stock keluar). Surat Jalan (SJ) dan Retur ke Prinsipal sudah digabung jadi satu jenis Barang Keluar.',
      'Klik Print Surat Jalan untuk mencetak SJ resmi (No: SJ-YYYYMMDD), lengkap tanda tangan serah terima.',
      'Gunakan Report Teks (Copy-Paste) di bawah tabel — klik Copy lalu tempel ke WhatsApp; format rapi satu baris per artikel.',
      'Total barang keluar muncul sebagai baris "Barang Keluar" di Quick Report Omset (tab Validasi).',
    ],
    href: '/stock-keluar',
    hrefLabel: 'Buka halaman Stock Keluar',
  },
  {
    no: 4,
    title: 'History Stock — Masuk/Keluar per Hari + Status Dikirim/Diterima',
    icon: 'clock',
    desc: 'Ledger pergerakan barang per hari — tahu KAPAN barang masuk ke Stock Real Pop Up.',
    points: [
      'Scan masuk & upload Excel masuk otomatis tercatat MASUK dengan status DITERIMA (langsung masuk Stock Real).',
      'Barang keluar (SJ/retur digabung) tercatat KELUAR status DIKIRIM — klik Tandai Diterima setelah tujuan mengonfirmasi.',
      'Shipment dari prinsipal: klik tombol "Barang Dikirim" → status DIKIRIM (belum masuk stock real). Saat barang tiba, klik "Tandai Diterima" → baru masuk Stock Real Pop Up dan tercatat tanggal & jamnya.',
      'Ada ringkasan per tanggal (masuk/keluar/dikirim/diterima) + grafik tren 14 hari.',
    ],
    href: '/history',
    hrefLabel: 'Buka halaman History Stock',
  },
  {
    no: 5,
    title: 'Controlling — Cek Display & Stock Opname',
    icon: 'search',
    desc: 'Scan fisik untuk kontrol pop up — TIDAK mengubah Stock Real, hanya catatan kontrol.',
    points: [
      'Tab CEK DISPLAY: scan barcode semua barang yang ada di display (rak/meja pajang) → hasil: tabel artikel yang terdisplay (qty + ukuran) + tabel BELUM TERDISPLAY (artikel yang masih ada stok tapi tidak muncul di hasil scan) — dipakai memastikan tidak ada artikel yang lupa dipajang.',
      'Tab STOCK OPNAME: scan SEMUA barang fisik di pop up satu per satu → per artikel dibandingkan dgn Stock Real sistem: selisih MINUS (fisik < sistem = indikasi hilang, merah) / PLUS (fisik > sistem = ekstra/masuk belum tercatat, kuning) / cocok (hijau). Breakdown per ukuran menunjukkan ukuran mana yang selisih (angka fisik/sistem).',
      'Artikel ghost hasil selisih import penjualan tidak diikutkan; produk tersembunyi (PANJANG/REGULAR FIT/CARGO) tidak masuk daftar “belum display” karena memang tidak dipajang — tapi kalau discan tetap tercatat.',
      'Tombol per sesi: Undo Terakhir (salah scan), Reset (buang sesi), Selesai & Simpan (arsip ke Riwayat Sesi + notifikasi). Entri scan bisa dihapus satu-satu dari daftar scan terakhir.',
      'Report Teks (Copy-Paste): ringkasan siap WhatsApp — cek display (yang belum terdisplay) atau opname (minus/plus per artikel).',
      'Sesi tersimpan per tab: sesi Cek Display dan Stock Opname saling tidak ganggu; riwayat 12 sesi terakhir per tab bisa dibuka lagi hasilnya.',
    ],
    href: '/controlling',
    hrefLabel: 'Buka halaman Controlling',
  },
  {
    no: 6,
    title: 'Analisa Stock — Terlaris, Tidak Laku + Retur & Request Produk',
    icon: 'chart',
    desc: 'Retensi penjualan 7/14/30 hari terakhir + stok per ukuran KARTU STOCK BMC dikurangi Stock Real.',
    points: [
      'Pilih WINDOW analisa di kanan atas: 7 Hari / 14 Hari / 30 Hari — semua tab & KPI ikut menghitung penjualan dalam window itu (cara cek stock tidak laku: analisa dari STOCK REAL + hasil penjualan 7 hari terakhir atau lebih).',
      'Tab TERLARIS: artikel+ukuran dengan penjualan terbesar dalam window.',
      'Tab TIDAK LAKU: STOCK REAL Pop Up masih ada tapi TIDAK terjual dalam window — kandidat retur ke prinsipal.',
      'FITUR RETUR (tab Tidak Laku): klik tombol retur (ikon keluar) di baris barang → barang masuk panel "Retur Tidak Laku → Stock Keluar" → atur QTY (otomatis diisi semua stock real) → klik Proses Retur. Stock real langsung berkurang, tercatat sebagai barang keluar (SJ/Retur) di halaman Stock Keluar, dan muncul di History Stock dengan status DIKIRIM — klik Tandai Diterima setelah prinsipal konfirmasi.',
      'Stok per ukuran = Stok Akhir KARTU STOCK BMC.XLSX − Stock Real Pop Up (upload BMC di halaman Master → tab Stock BMC).',
      'HALAMAN STOCK REAL POP UP sekarang = ANALISA PENJUALAN 7 HARI: kolom "Terjual 7H" + status per artikel (LAKU = ada penjualan 7 hari · TIDAK LAKU = ada stok tapi 0 terjual · HABIS = sisa 0 semua ukuran) + dropdown filter Semua Status / Laku / Tidak Laku. Ada TABEL ANALISA PER BRAND di atas (terjual 7 hari, artikel laku/tidak laku per brand) dan TITIK MERAH di cell ukuran = ukuran itu terjual 7 hari.',
      'TOMBOL CEPAT +REQ di tabel Stock Real: satu klik memasukkan SEMUA ukuran sisa > 0 artikel itu ke daftar request (qty 1) — atur QTY dan kirim via WhatsApp di MODAL FORM "Buat Request Produk": klik tombol Request melayang (di HP kiri bawah; di desktop di atas tombol Look Size kanan) — halaman Stock Real tidak lagi menampilkan panel request di bawah tabel biar tidak penuh.',
      'Kolom "Masuk Terakhir" menunjukkan kapan stock terakhir masuk real stock (dari History Stock). Klik Copy List untuk kirim daftar ke WhatsApp (sekarang pakai DEPT saja + disc).',
      'BUAT REQUEST PRODUK (tab Request Produk): cari artikel dari KARTU STOCK BMC → FILTER MULTI SELECT: Brand, Departemen, Diskon & Modul — klik dropdown lalu centang LEBIH DARI SATU nilai sekaligus (artikel lolos bila cocok salah satu; kosong = semua) → URUTKAN (Kode Artikel / Stok Terbanyak / Stok Terendah / Ukuran Lengkap — mengurutkan hasil pencarian & daftar request sekaligus; urutan dihitung dari SEMUA artikel, bukan cuma 50 yang tampil) → klik artikel → pilih chip SIZE yang tersedia (warna = sisa stok BMC − Real) → atur QTY dengan tombol −/+',
      'LABEL artikel di hasil pencarian: chip kuning "disc …" = diskon diambil dari Master Stock · chip hijau "Ada di Stock Real · N" = artikel sudah ada N pcs di Stock Real Pop Up (jangan di-request kebanyakan) · chip abu "tidak ada di Master" = artikel tidak ditemukan di Master Stock sehingga dept/harga/diskon tidak tersedia. Di tabel usulan & daftar request juga ada chip disc + label hijau "Ada di Real".',
      'Teks report request DIPERSINGKAT: 1 artikel dengan banyak ukuran digabung SATU BARIS dengan QTY per ukuran (contoh: 1. *101012625HJ* — S:2 · M:1 · L:3) plus info dept · disc · harga · sisa per ukuran di baris kedua. Ukuran diurut standar (S M L XL …); TOTAL dihitung per artikel. Urutan artikel mengikuti pilihan Urutkan.',
      'Klik Kirim WhatsApp untuk langsung membuka WhatsApp dengan teks request terisi (format tebal), atau Copy Teks untuk tempel manual. Bisa juga klik tombol + di baris tabel usulan otomatis untuk memasukkan barang ke daftar request.',
      'Jumlah baris di daftar request tampil sebagai badge hijau di tab; daftar retur tampil sebagai badge kuning di tab Tidak Laku. Tombol Kosongkan menghapus semua baris + catatan.',
    ],
    href: '/analisa',
    hrefLabel: 'Buka halaman Analisa Stock',
  },
  {
    no: 7,
    title: 'Penjualan — Import Excel Harian',
    icon: 'cart',
    desc: 'Excel penjualan harian (sheet Detail) jadi sumber omset & pengurang stock.',
    points: [
      'Buka halaman Penjualan → pilih file Excel penjualan → import. Baris duplikat otomatis dilewati (anti double posting).',
      'Klik "Terapkan ke Stock" agar qty terjual mengurangi Stock Real Pop Up per artikel+ukuran.',
      'Omzet otomatis terklasifikasi TUNAI / QRIS / DEBIT untuk Validasi Omset.',
      'Belanja tas (kode extend SPBONDMED12) terhitung otomatis sebagai Shopping Bag.',
      'Shopping bag sekarang produk fisik: penjualannya (SPBONDMED12/SPBONDLRG13) juga mengurangi Stock Real walau di Excel ditandai BUKAN PRODUK MASTER — penjualan bag lama yang belum motong stock dikoreksi otomatis.',
    ],
    href: '/penjualan',
    hrefLabel: 'Buka halaman Penjualan',
  },
  {
    no: 8,
    title: 'Visitor — Input Pengunjung per Jam',
    icon: 'eye',
    desc: 'Tombol bulat MERAH (ikon mata) di kanan bawah, tersedia di semua halaman.',
    points: [
      'Isi jumlah pengunjung per jam (10:00–21:00) → Simpan.',
      'Total otomatis menjadi angka IN di Report > Data Daily, dipakai menghitung Conversion Rate & No Buy.',
      'Setiap input memunculkan notifikasi summary visitor.',
    ],
  },
  {
    no: 9,
    title: 'Target Bulanan — Setting & Breakdown',
    icon: 'target',
    desc: 'Halaman Target: isi VALUE manual, sistem memecah ke harian & mingguan.',
    points: [
      'Isi TARGET VALUE (Rp) + PRICE POINT → QTY = VALUE ÷ PRICE POINT.',
      'Rasio hari (SENIN–MINGGU, total 100%) membagi target per hari; PAGI/SIANG dibagi 40/60 (MINGGU 60/40).',
      'Kolom DISCOUNT per tanggal tersimpan otomatis. SALES & ACV terisi otomatis dari penjualan.',
      'Tombol Export di halaman Target menghasilkan Excel penjualan + summary + daily achievement target.',
    ],
    href: '/target',
    hrefLabel: 'Buka halaman Target',
  },
  {
    no: 10,
    title: 'Validasi Omset & Quick Report Omset',
    icon: 'check',
    desc: 'Tutup kas setiap hari: cocokkan settle fisik dengan sistem (LPH).',
    points: [
      'Report > Validasi: pilih tanggal, isi TUNAI (OMSET) = uang tunai hasil penjualan SAJA, QRIS & DEBIT settle BRI.',
      'TUNAI MODAL DIPISAH dari omset — modal yang dibawa diinput di baris terpisah, tidak dihitung dalam rumus.',
      'Status CLOP = Omset − Tunai − QRIS − Debit = 0 (tanpa minus). Saat CLOP, panel Quick Report Omset terbuka → klik Copy → tempel ke WhatsApp.',
      'Setiap simpan validasi memunculkan notifikasi summary (CLOP / selisih).',
    ],
    href: '/report',
    hrefLabel: 'Buka halaman Report',
  },
  {
    no: 11,
    title: 'Report & Export Excel',
    icon: 'chart',
    desc: 'Laporan lengkap untuk prinsipal / internal.',
    points: [
      'Report > Penjualan: omzet, qty, transaksi, per kasir/pembayaran/brand/dept/promo + Top Artikel + Export Excel.',
      'Report > Stock: masuk, keluar, terjual, sisa per artikel + peringatan selisih + Export Excel.',
      'Report > Harian: Data Penjualan Pop Up + Data Daily (IN, BUY, Basket Size, Price Point, Conv. Rate).',
      'Backup lengkap: /api/export?type=dbjson (file JSON untuk restore).',
    ],
    href: '/report',
    hrefLabel: 'Buka halaman Report',
  },
]

export default function PanduanPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg md:text-xl font-extrabold text-white">Panduan &amp; Instruksi Workflow</h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Urutan kerja WebApp Warga Ngawi — dari setup master sampai validasi omset harian. Ikuti nomor 1 → 11.
        </p>
      </div>

      {/* format barcode */}
      <Card className="p-4 border-sky-400/25 bg-sky-500/8">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center shrink-0">
            <Icon name="scan" className="w-5 h-5 text-sky-300" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-bold text-sm text-sky-100">Format Barcode — WAJIB dipahami sebelum scan</div>
            <div className="text-xs text-zinc-300 mt-1 leading-5">
              Barcode = <b>Artikel 9 digit</b> + <b>Kode Size 2 digit</b>. Contoh <span className="font-mono font-bold text-sky-200">50410261214</span> = artikel{' '}
              <span className="font-mono text-sky-200">504102612</span> (kode master <span className="font-mono text-sky-200">504102612HT</span>) + kode size{' '}
              <span className="font-mono text-sky-200">14</span> = ukuran <b>XL</b>. Kode size mengikuti MASTER SIZE di halaman Master.
            </div>
          </div>
        </div>
      </Card>

      {/* alur harian ringkas */}
      <Card>
        <CardHeader title="Alur Harian Singkat" desc="Rutinitas operasional pop up setiap hari" />
        <div className="p-4 flex flex-wrap items-center gap-2 text-xs">
          {['Master update', 'Barang masuk', 'Stock keluar / SJ', 'Import penjualan', 'Analisa & Request Produk', 'Visitor per jam', 'Setting target', 'Validasi CLOP', 'Report Omset (WA)'].map((s, i, arr) => (
            <span key={s} className="flex items-center gap-2">
              <span className="rounded-lg bg-white/8 border border-white/12 px-3 py-1.5 font-semibold text-zinc-200">{s}</span>
              {i < arr.length - 1 && <Icon name="out" className="w-3.5 h-3.5 text-rose-400" />}
            </span>
          ))}
        </div>
      </Card>

      {/* langkah detail */}
      {STEPS.map((s) => (
        <Card key={s.no}>
          <div className="p-4 flex items-start gap-3">
            <div className="shrink-0 w-10 h-10 rounded-xl bg-gradient-to-b from-rose-500 to-red-600 text-white font-extrabold flex items-center justify-center shadow-lg shadow-red-950/40">
              {s.no}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Icon name={s.icon} className="w-4.5 h-4.5 text-rose-300" />
                <span className="font-bold text-zinc-100">{s.title}</span>
              </div>
              <div className="text-xs text-zinc-400 mt-0.5">{s.desc}</div>
              <ul className="mt-2 space-y-1.5">
                {s.points.map((p, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-zinc-300 leading-5">
                    <Badge tone="zinc" className="mt-0.5 shrink-0">{i + 1}</Badge>
                    <span className="min-w-0">{p}</span>
                  </li>
                ))}
              </ul>
              {s.href && (
                <div className="mt-3">
                  <Link href={s.href}>
                    <Button size="sm" variant="secondary">
                      <Icon name="out" className="w-3.5 h-3.5" /> {s.hrefLabel}
                    </Button>
                  </Link>
                </div>
              )}
            </div>
          </div>
        </Card>
      ))}

      {/* notifikasi & install */}
      <Card>
        <CardHeader title="Notifikasi & Install Aplikasi" desc="Agar semua perubahan data langsung terlihat oleh tim" />
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-zinc-300 leading-5">
          <div className="rounded-xl bg-white/5 border border-white/10 p-3">
            <div className="font-bold text-zinc-100 mb-1 flex items-center gap-2"><Icon name="bell" className="w-4 h-4 text-amber-300" /> Notifikasi Summary</div>
            Klik ikon lonceng (kiri bawah / header HP) → <b>Aktifkan</b> notifikasi. Akan muncul pemberitahuan untuk:
            <b> barang masuk &amp; keluar</b>, <b>import/posting penjualan</b>, <b>validasi omset (CLOP / selisih)</b>, <b>setting target</b>, dan <b>input visitor</b> — lengkap dengan ringkasan angkanya.
          </div>
          <div className="rounded-xl bg-white/5 border border-white/10 p-3">
            <div className="font-bold text-zinc-100 mb-1 flex items-center gap-2"><Icon name="install" className="w-4 h-4 text-emerald-300" /> Install di Desktop / HP</div>
            Aplikasi bisa diinstall (PWA): di Chrome/Edge klik tombol <b>Install App</b> di sidebar (atau ikon install di address bar); di HP gunakan <b>Tambahkan ke Layar Utama</b>. Kamera scan butuh alamat <b>HTTPS</b>.
          </div>
        </div>
      </Card>

      {/* troubleshooting */}
      <Card>
        <CardHeader title="Tips & Masalah Umum" desc="Bila ada yang tidak berjalan" />
        <div className="p-4 space-y-2 text-xs text-zinc-300 leading-5">
          <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2">
            <b className="text-zinc-100">Kamera tidak bisa dibuka</b> — pastikan izin kamera diberikan (ikon gembok di address bar), aplikasi lain tidak memakai kamera, dan alamat situs <b>HTTPS</b> atau localhost.
          </div>
          <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2">
            <b className="text-zinc-100">Scan gagal / artikel tidak ditemukan</b> — cek apakah MASTER STOCK &amp; MASTER SIZE sudah diupdate. Barcode 11 digit; kalau hanya 9 digit, sistem akan meminta pilih ukuran.
          </div>
          <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2">
            <b className="text-zinc-100">Stock keluar ditolak (stock tidak cukup)</b> — barang harus discan masuk dulu di halaman Scan / Upload Excel masuk sebelum bisa keluar.
          </div>
          <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2">
            <b className="text-zinc-100">Excel upload banyak baris ditolak</b> — pastikan memakai template (klik tombol Template), kolom BARCODE atau ARTIKEL + KODE SIZE terisi, dan kode size ada di MASTER SIZE.
          </div>
          <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2">
            <b className="text-zinc-100">Validasi tidak CLOP</b> — cek angka TUNAI (OMSET) hanya uang hasil penjualan (modal dipisah), QRIS/DEBIT sesuai settle BRI, dan Excel penjualan tanggal itu sudah diimport &amp; diterapkan.
          </div>
          <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2">
            <b className="text-zinc-100">Artikel tidak ketemu di Request Produk</b> — pastikan KARTU STOCK BMC sudah diupload di halaman Master → tab Stock BMC. Pencarian cocok dengan artikel 9 digit, kode extend, barcode, atau nama produk; gunakan Filter Brand &amp; Departemen untuk mempersempit, dan klik Reset filter bila hasil kosong.
          </div>
          <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2">
            <b className="text-zinc-100">Retur ditolak (stock tidak cukup)</b> — retur dari tab Tidak Laku memakai STOCK REAL (barang fisik di pop up). QTY maksimal per barang = stock real yang ada; kalau stock real habis barang tidak bisa diretur.
          </div>
          <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2">
            <b className="text-zinc-100">Menu HP terasa banyak</b> — bottom nav di smartphone bisa digeser ke kiri/kanan (1 baris scroll horizontal); menu aktif otomatis tergeser ke tengah.
          </div>
        </div>
      </Card>
    </div>
  )
}
