export interface MasterItem {
  kode: string // kode_extend penuh, contoh: 101062514CR / S01012513CK
  artikel: string // 9 digit pertama, contoh: 101062514
  prinsipal: string
  d: string
  dept: string
  deptDetail: string
  q: number // qty stock global per kode
  hjp: number
  konv: number
  modul: string
  disc: string
}

export interface SizeRow {
  code: string
  label: string
  active: boolean
}

export interface StockRow {
  artikel: string
  sizeCode: string
  sizeLabel: string
  qty: number
  updatedAt: string
  auto?: boolean // dibuat otomatis oleh pengurangan penjualan (real tidak discan)
  /** Acuan stock awal kumulatif (scan masuk + input Excel masuk) — kebal batas log.
   * Null pada baris lama: total masuk direkonstruksi (qty + terjual + keluar - adjust). */
  masukTotal?: number
  /** Acuan total keluar kumulatif (SJ/retur) — kebal batas log outLog. */
  keluarTotal?: number
}

/** Satu koreksi stock real (adjust manual / hasil opname) — SELALU ber-keterangan. */
export interface StockAdjustEntry {
  id: string
  ts: string
  date: string // YYYY-MM-DD Asia/Bangkok
  artikel: string
  sizeCode: string
  sizeLabel: string
  before: number
  after: number
  delta: number // after - before (plus = ekstra, minus = selisih hilang)
  note: string // keterangan wajib — mis. "Opname 18/12: fisik 3, sistem 5"
  src: 'adjust' | 'opname' // asal koreksi
}

export interface ScanEntry {
  id: string
  ts: string
  barcode: string
  artikel: string
  sizeCode: string
  sizeLabel: string
  qty: number
  dept?: string
  deptDetail?: string
  hjp?: number
  modul?: string
  masterQ?: number
}

export interface OutEntry {
  id: string
  ts: string
  barcode: string
  artikel: string
  sizeCode: string
  sizeLabel: string
  qty: number
  dept?: string
  deptDetail?: string
  hjp?: number
  modul?: string
  /** Lensa lama: 'SJ' | 'RETUR'. Kini digabung jadi SATU jenis "Barang Keluar" — kolom tidak dipakai lagi. */
  jenis?: 'SJ' | 'RETUR'
}

// ============================== CONTROLLING (Cek Display & Stock Opname) ==============================

/** Satu kali scan di sesi Controlling — 1 scan = 1 pcs fisik, TIDAK mengubah stock real */
export interface ControlEntry {
  id: string
  ts: string
  barcode: string
  artikel: string
  sizeCode: string
  sizeLabel: string
  qty: number // selalu 1 (scan fisik satu-satu)
  dept?: string
  deptDetail?: string
  hjp?: number
}

/** Sesi Controlling: display = cek artikel yang terdisplay; opname = hitung fisik semua barang */
export interface ControlSession {
  id: string
  type: 'display' | 'opname'
  startedAt: string
  finishedAt?: string // terisi = sesi selesai & diarsipkan
  entries: ControlEntry[]
}

/** Baris tabel "ARTIKEL YANG DISPLAY" (tab Cek Display) */
export interface ControlDisplayRow {
  artikel: string
  kode: string
  dept: string
  deptDetail: string
  qty: number // pcs discan di display
  sizes: { label: string; qty: number }[]
  sisa: number // total stock real artikel ini (info)
  over: boolean // qty display > stock real
  lastTs: string
}

/** Baris tabel "BELUM TERDISPLAY" (tab Cek Display) — ada stock, tidak ada di hasil scan display */
export interface ControlBelumRow {
  artikel: string
  kode: string
  dept: string
  deptDetail: string
  sisa: number
  sizes: { label: string; qty: number }[]
}

/** Baris hasil Stock Opname per artikel: fisik (discan) vs stock real (sistem) */
export interface ControlOpnameRow {
  artikel: string
  kode: string
  dept: string
  deptDetail: string
  fisik: number // hasil scan
  real: number // stock real sistem
  selisih: number // fisik − real (minus = hilang, plus = lebih)
  status: 'minus' | 'plus' | 'ok'
  sizes: { label: string; fisik: number; real: number }[]
  noStock: boolean // artikel tidak ada di stock real sama sekali (semua barisnya fisik ekstra)
}

export interface ControlResultDisplay {
  kind: 'display'
  displayed: ControlDisplayRow[]
  belum: ControlBelumRow[]
  summary: { totalPcs: number; artikelCount: number; belumCount: number; overCount: number; belumPcs: number; stokSisa: number }
}

export interface ControlResultOpname {
  kind: 'opname'
  rows: ControlOpnameRow[]
  summary: { totalFisik: number; totalReal: number; totalSelisih: number; minusCount: number; plusCount: number; okCount: number; minusPcs: number; plusPcs: number }
}

export type ControlResult = ControlResultDisplay | ControlResultOpname

/** Ringkasan sesi selesai (riwayat) */
export interface ControlHistoryItem {
  id: string
  type: 'display' | 'opname'
  startedAt: string
  finishedAt: string
  totalPcs: number
  artikelCount: number
  flag: string // teks ringkas hasil, mis. "2 minus · 1 plus" / "3 artikel belum display"
}

/** POST scan Controlling — sukses */
export interface ControlScanOk {
  ok: true
  item: {
    barcode: string
    artikel: string
    sizeCode: string
    sizeLabel: string
    kode: string
    dept: string
    deptDetail: string
    hjp: number
  }
  barcodePcs: number // total pcs barcode ini di sesi berjalan
  artikelPcs: number // total pcs artikel ini di sesi berjalan
  totalPcs: number // total pcs sesi berjalan
}

export type ControlScanResponse = ControlScanOk | ScanNeedSize | ScanErr

/** GET /api/controlling — sesi aktif + hasil perbandingan + riwayat */
export interface ControlGetResponse {
  session: ControlSession | null
  result: ControlResult | null
  history: ControlHistoryItem[]
}

export interface SalesLine {
  tanggal: string // "YYYY-MM-DD HH:mm" bila berhasil dinormalisasi
  lineItemId: string
  idPenjualanEdp: string
  idPenjualan: string
  kasir: string
  status: string
  payment: string
  promo: string
  artikel: string // kode lengkap (artikel + warna), contoh S06112622HT
  artikel9: string // 9 digit pertama
  ukuran: string
  dept: string
  brand: string
  hjpSystem: number
  hjpPenjualan: number
  nettoOmset: number
  qty: number
  discRp: number
  totalPotongan: number
  nonMaster: boolean
}

export interface SalesImport {
  id: string
  filename: string
  hash: string // SHA-256 konten — anti duplikasi upload file yang sama
  importedAt: string
  periodFrom: string
  periodTo: string
  status: 'pending' | 'applied'
  appliedAt?: string
  lineCount: number // baris baru yang diposting
  dupCount: number // baris duplikat yang dilewati
  nonMasterCount: number
  qty: number
  omzet: number
  ids: string[] // lineItemId unik — anti duplikasi baris antar file
  groups: SalesGroup[] // pengurangan stock per artikel+ukuran (termasuk bag SPBOND* — kode bisa penuh)
  bagApplied?: boolean // penjualan bag (SPBOND*) sudah pernah dikurangkan dari stock real (anti dobel koreksi)
  agg: SalesAgg // agregat report (file Excel mentah TIDAK disimpan)
}

/** pengurangan stock per artikel + ukuran */
export interface SalesGroup {
  a: string // artikel9; utk shopping bag = kode penuh (mis. SPBONDMED12)
  u: string // ukuran (uppercase)
  qty: number
}

/** agregat label -> [qty, netto] */
export type AggMap = Record<string, [number, number]>

/** agregat artikel (kode lengkap) -> [qty, netto, dept, brand] */
export type ArtikelAggMap = Record<string, [number, number, string, string]>

export interface SalesAggDay {
  qty: number
  netto: number
  bruto: number // Σ hjpSystem × qty
  disc: number
  tunai: number
  qris: number
  debit: number
  bagQty: number // qty shopping bag (baris kode extend SPBONDMED…)
  bagNetto: number // netto shopping bag (Σ nettoOmset baris bag)
  bagBruto: number // Σ hjp system baris bag
  bagDisc: number // Σ disc Rp baris bag
  trx: number // transaksi unik di import ini utk tanggal ini
  trxIds: string[]
  kasir: AggMap
  payment: AggMap
  brand: AggMap
  dept: AggMap
  promo: AggMap
  artikel: ArtikelAggMap
  size: Record<string, number> // "artikel9|UKURAN" -> qty (untuk sold map)
}

/** agregat penjualan per tanggal (pengganti penyimpanan baris Excel mentah) */
export type SalesAgg = Record<string, SalesAggDay>

export interface DB {
  histLog?: HistEntry[]
  master: {
    importedAt?: string
    filename?: string
    items: MasterItem[]
  }
  sizes: {
    importedAt?: string
    filename?: string
    rows: SizeRow[]
  }
  /** Stock BMC — dari upload KARTU STOCK BMC.XLSX (kolom Kode Extend, Barcode, Ukuran, Stok Akhir) */
  bmc?: {
    importedAt?: string
    filename?: string
    rows: BmcRow[]
  }
  stockReal: StockRow[]
  scanLog: ScanEntry[]
  outLog: OutEntry[]
  /** Ledger koreksi stock (adjust manual & hasil opname) — selalu ber-keterangan. Maks 2000 terakhir. */
  adjustLog?: StockAdjustEntry[]
  /** Sesi Controlling (Cek Display / Stock Opname) — sesi aktif (tanpa finishedAt) + riwayat selesai */
  controlSessions?: ControlSession[]
  salesImports: SalesImport[]
  daily: Record<string, DailyInput>
  target: Record<string, TargetConfig> // key bulan "YYYY-MM" → setting target (halaman Target)
  /** SETTING PERIODE EVENT (diset di halaman Target, sinkron semua perangkat) — dipakai
   *  Panel Report Gambar & distribusi TARGET TODAY. startDate kosong = tidak aktif
   *  (report ikut bulan kalendar). */
  targetPeriod?: TargetPeriodSetting
}

/** Satu baris KARTU STOCK BMC.XLSX */
export interface BmcRow {
  kodeExtend: string // kode extend penuh, contoh 504102612HT
  barcode: string
  ukuran: string
  stokAkhir: number
}

export interface MasterBrief {
  kode: string
  dept: string
  deptDetail: string
  modul: string
  hjp: number
  disc: string
  q: number
}

export interface ScanOk {
  ok: true
  item: {
    artikel: string
    sizeCode: string
    sizeLabel: string
    qty: number
    masterQ: number
    colorCount: number
    info: MasterBrief | null
  }
  warning?: string
}

export interface ScanNeedSize {
  ok: false
  needSize: true
  code: 'SIZE_PERLU_DIPILIH' | 'SIZE_TIDAK_DIKENAL'
  artikel: string
  sizeCode?: string
  master: MasterBrief | null
  sizes: SizeRow[]
}

export interface ScanErr {
  ok: false
  needSize?: false
  code: 'ARTIKEL_TIDAK_DITEMUKAN' | 'BARCODE_TIDAK_VALID' | 'MASTER_KOSONG'
  message: string
  artikel?: string
}

export type ScanResponse = ScanOk | ScanNeedSize | ScanErr

export interface StockRowApi {
  artikel: string
  kode: string // kode lengkap di master, contoh 120072612HT
  sizeCode: string
  sizeLabel: string
  masuk: number // STOCK AWAL — total pernah masuk (counter kumulatif, atau rekonstruksi qty + terjual + keluar - adjust)
  keluar: number // total keluar via halaman Stock Keluar (counter kumulatif bila ada)
  real: number // stock real sekarang (sudah dikurangi penjualan diterapkan)
  sold: number
  sisa: number // sama dengan real (stock fisik tersisa)
  adj: number // total koreksi adjust/opname per artikel+ukuran (plus/minus) — sisa = masuk - keluar - terjual + adj
  lastAdjNote?: string // keterangan adjust terakhir baris ini
  updatedAt: string
  auto?: boolean
  dept: string
  deptDetail: string
  modul: string
  hjp: number
  disc: string
  globalQ: number
  colorCount: number
  brand: string // prinsipal dari Master Stock (3SCO, GL, …) — untuk tabel Analisa per Brand
  sold7: number // qty terjual dalam 7 HARI TERAKHIR (analisa penjualan Stock Real)
  bmc: number // Stok Akhir KARTU STOCK BMC utk ukuran ini (0 = stok BMC nol)
  bmcAda: boolean // ukuran ini ada barisnya di KARTU STOCK BMC (walau stokAkhir 0) — chip request hanya utk ukuran yang ada di BMC
}

/** Satu baris tabel ANALISA PER BRAND (halaman Stock Real, window 7 hari) */
export interface StockBrandRow {
  brand: string
  produk: number // jumlah artikel (unik) milik brand ini di stock real
  sisa: number // Σ stock real brand ini
  sold7: number // Σ qty terjual 7 hari
  laku: number // artikel dengan penjualan ≥ 1 pcs dalam 7 hari
  tidakLaku: number // artikel ada stok tapi TIDAK terjual dalam 7 hari
}

export interface StockListResponse {
  rows: StockRowApi[]
  total: number
  page: number
  pageSize: number
  depts: string[]
  discs: string[] // daftar nilai diskon (tab Stock Global — dari Master Stock)
  totals: { masuk: number; keluar: number; real: number; sold: number; adj: number; sisa: number; issues: number }
  window: { from: string; to: string; days: number } // window analisa penjualan (7 hari, Asia/Bangkok)
  sold7Total: number // Σ terjual 7 hari (utk StatCard)
  brands: StockBrandRow[] // tabel analisa per brand (mengikuti filter pencarian/dept, TANPA filter status)
  status: string // filter status aktif: '' | 'laku' | 'tidak'
}

export interface AggRow {
  label: string
  qty: number
  netto: number
}

export interface SalesReport {
  kpi: { omzet: number; qty: number; trx: number; discRp: number; avg: number }
  perKasir: AggRow[]
  perPayment: AggRow[]
  perBrand: AggRow[]
  perDept: AggRow[]
  perPromo: AggRow[]
  perDay: AggRow[]
  topItems: { artikel: string; dept: string; brand: string; qty: number; omzet: number }[]
  periodFrom: string
  periodTo: string
}

export interface StockReportArtikel {
  artikel: string
  kode: string // kode lengkap di master, contoh 120072612HT
  dept: string
  deptDetail: string
  modul: string
  hjp: number
  globalQ: number
  masuk: number
  keluar: number
  real: number
  sold: number
  sisa: number
  sizes: { label: string; masuk: number; keluar: number; sold: number; sisa: number }[]
}

export interface StockReport {
  kpi: { globalQ: number; masuk: number; keluar: number; real: number; sold: number; sisa: number; issues: number; scannedArtikel: number }
  perDept: AggRow[]
  artikels: StockReportArtikel[]
  issues: { type: string; artikel: string; label: string; detail: string }[]
  pendingImports: { id: string; filename: string; periodFrom: string; periodTo: string }[]
}

export interface SalesImportSummary {
  id: string
  filename: string
  importedAt: string
  periodFrom: string
  periodTo: string
  status: 'pending' | 'applied'
  appliedAt?: string
  lineCount: number
  dupCount: number
  qty: number
  omzet: number
  bagQty: number // qty shopping bag (SPBONDMED12) dalam import ini
  bagNetto: number // netto shopping bag dalam import ini
  nonMasterCount: number
  shortagePreview: number
}

export interface SalesDetailResponse {
  import: SalesImportSummary
  agg: {
    perKasir: AggRow[]
    perPayment: AggRow[]
    perBrand: AggRow[]
    perDept: AggRow[]
    perPromo: AggRow[]
  }
  deduction: {
    groups: { artikel: string; ukuran: string; qty: number; exists: boolean }[]
    totalDeduced: number
    notScanned: number
  }
}

/** Input manual per tanggal (halaman Report -> tab Harian) */
export interface DailyInput {
  in?: number // pengunjung masuk
  buy?: number // pengunjung beli
  bagQty?: number // qty shopping bag terjual
  bagHarga?: number // harga satuan shopping bag (default 5000)
  katalog?: number // penyebaran katalog hari ini (report omset)
  modal?: number // TUNAI MODAL fisik — uang modal (kembalian customer) yang DIHITUNG saat validasi
  modalBawaan?: number // TUNAI MODAL dibawa PAGI (cash float kembalian) — pembanding, kyk LPH di omset
  modalTotal?: number // OTOMATIS = modal fisik − modal bawaan (minus = modal terpakai kembalian) — tidak diinput manual
  tunaiFisik?: number // uang tunai fisik HASIL PENJUALAN saja (TANPA modal — modal dipisah)
  qrisFisik?: number // settle QRIS fisik (BRI)
  debitFisik?: number // settle debit fisik (BRI)
  visitors?: Record<string, number> // visitor per jam (Pop Up Visitor) — kunci "HH:00" → jumlah orang
  updatedAt?: string
}

/** GET /api/visitor?date= — data visitor per jam satu tanggal */
export interface VisitorDayResponse {
  date: string
  hours: Record<string, number> // "HH:00" → jumlah visitor
  total: number // Σ visitor per jam (= IN di Data Daily)
  buy: number // total struk otomatis dari Excel (0 bila belum ada import)
  manualIn: number // nilai IN input manual (fallback)
}

export interface HarianDay {
  date: string // YYYY-MM-DD
  day: number // 1..31
  hasData: boolean // ada penjualan atau input manual

  // penjualan LIPPO (dari import penjualan)
  lippoQty: number
  lippoBruto: number // Σ hjp × qty
  lippoNetto: number // Σ nettoOmset
  lippoDisc: number

  // shopping bag (input manual)
  bagQty: number
  bagHarga: number
  bagNetto: number

  // total
  totalBruto: number
  totalNetto: number
  kumLippo: number // kumulatif netto LIPPO dalam bulan
  kumTotal: number // kumulatif total netto dalam bulan

  // data daily
  in: number // visitor: otomatis dari Pop Up Visitor per jam, kalau tidak ada dari input manual
  buy: number // otomatis = total struk unik (kolom ID Penjualan Excel), kalau tidak ada input manual
  noBuy: number
  buyingPower: number // Netto / Buy
  basketSize: number // Qty / Buy
  pricePoint: number // Netto / Qty
  conversion: number // Buy / Visitor × 100 (%)
  katalog: number // penyebaran katalog hari ini
  inAuto: boolean // IN dihitung otomatis dari input visitor per jam
  buyAuto: boolean // BUY dihitung otomatis dari Excel (total struk)
  bagAuto: boolean // shopping bag otomatis dari kode extend SPBONDMED12

  // validasi omset
  omsetLph: number // total netto oleh sistem (LPH)
  tunaiLph: number
  qrisLph: number
  debitLph: number
  tunaiFisik: number
  qrisFisik: number
  debitFisik: number
  modal: number
  modalBawaan: number // modal dibawa pagi (cash float kembalian); default = modal fisik (dianggap utuh)
  modalTotal: number // OTOMATIS = modal fisik − modal bawaan (minus = kembalian keluar, 0 = CLOP utuh)
  tunaiNet: number // tunaiFisik (modal sudah dipisah — tidak dikurangi lagi)
  selisih: number // omsetLph − tunaiNet − qrisFisik − debitFisik (modal tidak ikut)
}

export interface HarianMonthResponse {
  month: string
  days: HarianDay[]
  totals: {
    lippoQty: number
    lippoBruto: number
    lippoNetto: number
    lippoDisc: number
    bagQty: number
    bagNetto: number
    totalBruto: number
    totalNetto: number
    in: number
    buy: number
    noBuy: number
    omsetLph: number
    tunaiLph: number
    qrisLph: number
    debitLph: number
  }
  monthSelisih: number
}

/** GET /api/report/omset?date= — data Quick Report Omset (Validasi CLOP) */
export interface OmsetReportResponse {
  date: string
  month: string
  day: {
    hasSales: boolean
    // BASKET SIZE
    in: number
    buy: number
    noBuy: number
    basketSize: number // Qty ÷ Buy
    pricePoint: number // Netto ÷ Qty
    buyingPower: number // Netto ÷ Buy
    conversion: number // Buy ÷ Visitor × 100 (%)
    katalog: number // penyebaran katalog hari ini
    // PENJUALAN PRODUK (diluar SPBOND)
    qty: number
    bruto: number
    disc: number
    netto: number
    /** netto TOTAL hari ini (produk + SPBOND) — baris "Netto" di report */
    nettoTotal: number
    /** netto SPBOND hari ini (shopping bag, auto dari LPH / input manual) */
    bagNetto: number
    targetValue: number // target harian (halaman Target)
    targetQty: number
    acv: number | null // null = target 0 (tampil #DIV/0!)
    // OMSET (by LPH)
    debit: number
    qris: number
    tunai: number
    /** TUNAI MODAL — total OTOMATIS = fisik − bawaan pagi (minus = modal terpakai buat kembalian customer, mis. bawa 500rb sisa 450rb → −50.000) */
    modalTotal: number
    /** TUNAI MODAL fisik (box kiri) — uang modal yang dihitung saat validasi */
    modalFisik: number
    /** TUNAI MODAL dibawa pagi (pembanding, kyk LPH di omset); default = fisik (dianggap utuh) */
    modalBawaan: number
    // REKAP STOCK
    stockAwal: number
    masuk: number
    /** Barang keluar gabungan SJ + retur prinsipal (satu jenis sejak v2) */
    keluar: number
    penjualan: number // pcs diluar SPBOND
    stockAkhir: number
    konversi: number // nilai settle penjualan hari ini
  }
  grand: { visitor: number; buy: number; noBuy: number } // kumulatif 1 → tanggal
  period: {
    fromDate: string
    toDate: string
    qty: number
    bruto: number
    disc: number
    netto: number
    /** netto TOTAL periode 1 → tanggal (produk + SPBOND) */
    nettoTotal: number
    /** netto SPBOND periode (auto dari LPH) */
    bagNetto: number
    /** target Qty kumulatif 1 → tanggal (periode) */
    targetQty: number
    /** target Settle kumulatif 1 → tanggal (periode) */
    targetValue: number
    /** target QTY BULANAN (bulan penuh) — pembanding Acv Qty & baris "Target Qty" di report */
    targetQtyMonth: number
    /** ACV QTY = Total Qty periode ÷ TARGET QTY BULANAN × 100 (null = target bulanan 0) */
    acvQty: number | null
    /** ACV SETTLE = Netto (Settle) periode ÷ TARGET BULANAN × 100 (null = target bulanan 0) */
    acvSettle: number | null
    average: number | null // netto ÷ qty periode
    daysElapsed: number
    forecast: number // (netto ÷ hari berjalan) × jumlah hari bulan
    eventTarget: number // target bulan penuh
    acvForecast: number | null
  }
  /** PERIODE PER BULAN (section tengah Panel Report Gambar, di bawah "SALES POP UP") — window
   *  bulan berjalan: mulai awal bulan kalendar (atau tanggal MULAI PERIODE event bila event mulai
   *  di tengah bulan ini) → tanggal report. Bulan berganti → window OTOMATIS mulai lagi dari 1
   *  (Desember habis → periode Januari dimulai lagi dari awal). */
  monthPeriod: {
    fromDate: string
    toDate: string
    qty: number
    bruto: number
    netto: number // diluar SPBOND
    /** netto TOTAL bulan periode ini (produk + SPBOND) */
    nettoTotal: number
    bagNetto: number
    average: number | null
  }
  /** PERIODE EVENT (setting di halaman Target → DB, sinkron semua perangkat) — hanya ada bila
   *  Mulai Periode diisi. Dipakai header PERIODE atas & GRAND TOTAL bawah Panel Report Gambar:
   *  kumulatif mulai periode → hari ini + TARGET PERIODE (nilai yang diset, distribusi rasio
   *  hari dalam window event) + forecast ke akhir periode event. Tanpa setting = undefined
   *  (image pakai `period` bulan kalendar). */
  eventPeriod?: {
    /** Mulai Periode yang diset user (raw — bisa sebelum bulan report) */
    startDate: string
    /** Mulai Periode efektif utk window bulan report (≥ awal bulan report) */
    fromDate: string
    /** tanggal report (dibatasi Selesai Periode bila lewat) */
    toDate: string
    /** Selesai Periode yang diset user ('' bila kosong — header pakai toDate) */
    endDate: string
    /** hari berjalan event (fromDate → toDate, inklusif) */
    daysElapsed: number
    /** total hari event (ke Selesai Periode / akhir bulan) — pembanding FORECAST */
    daysTotal: number
    qty: number
    bruto: number
    netto: number // diluar SPBOND
    nettoTotal: number
    bagNetto: number
    average: number | null
    /** TARGET PERIODE (nilai yang diset di halaman Target) — baris "TARGET EVENT POP UP".
     *  Bila Target Periode kosong = fallback Σ target harian bulanan dalam window event. */
    targetValue: number
    targetQty: number
    acv: number | null
    forecast: number // (netto ÷ hari berjalan event) × total hari event
    acvForecast: number | null
  }
}

/** Scan terakhir (dashboard) + kode master hasil lookup artikel (mis. 137012712 → 137012712HT) */
export interface RecentScanEntry extends ScanEntry {
  kode?: string // kode master utk artikel ini (artikel+suffix mis. HT) — hilang bila artikel tidak ada di master
}

export interface SummaryResponse {
  master: { count: number; qty: number; importedAt?: string; filename?: string }
  sizes: { count: number; importedAt?: string; filename?: string }
  stock: { rows: number; qty: number; negative: number; adjust: number; masukTotal: number }
  stockOut: { qty: number; count: number; todayQty: number; lastTs?: string }
  scan: { todayQty: number; todayCount: number; lastTs?: string }
  sales: { imports: number; qty: number; omzet: number; pending: number; appliedQty: number; omzetProduk: number; omzetBag: number; qtyProduk: number; qtyBag: number }
  /** ARTIKEL stock real MENIPIS — dihitung PER ARTIKEL (1 artikel = 1 hitungan walau banyak
   *  ukurannya menipis). Artikel menipis = punya ≥1 ukuran dgn sisa ≤ threshold (patokan sama
   *  dgn halaman Stock Real: kuning = sisa ≤ 3, merah = 0/minus). */
  lowStock: {
    threshold: number
    /** jumlah ARTIKEL menipis (unik per artikel — bukan per ukuran) */
    artikels: number
    /** total ukuran (baris) yang menipis di seluruh artikel */
    sizes: number
    /** ukuran menipis yang sisa 0 / minus */
    habisSizes: number
    /** artikel yang total sisa SEMUA ukurannya ≤ 0 (habis total) */
    habisArtikels: number
    /** detail per artikel, paling habis duluan (totalQty terkecil); dipotong maks 300 */
    items: {
      artikel: string
      /** total sisa semua ukuran artikel ini */
      totalQty: number
      /** jumlah ukuran (baris stock) artikel ini */
      sizesTotal: number
      /** ukuran menipis (sisa ≤ threshold), urut terkecil; maks 12 sisanya di lowMore */
      low: { sizeLabel: string; qty: number }[]
      /** jumlah ukuran menipis yang tidak ikut di `low` */
      lowMore: number
    }[]
    /** true bila items dipotong (lihat lengkap di halaman Stock Real) */
    truncated: boolean
  }
  lastImport?: SalesImportSummary
  recentScans: RecentScanEntry[]
}

/** POST /api/stock-out/bulk — hasil RETUR / keluarkan-semua stock real satu artikel
 *  (halaman Stock Real → tab Stock Real, tombol Retur per baris artikel; qty per ukuran
 *  diatur di modal, tiap ukuran tercatat sbg Stock Keluar + History ref RETUR-YYYYMMDD) */
export interface StockOutBulkResponse {
  ok: boolean
  /** nomor referensi history (RETUR-YYYYMMDD) */
  ref: string
  totalQty: number
  items: { sizeCode: string; sizeLabel: string; qtyOut: number; sisa: number }[]
}

/** POST /api/stock/upload & /api/stock-out/upload — hasil upload Excel stock masuk/keluar */
export interface StockUploadResponse {
  ok: boolean
  filename: string
  jenis?: 'SJ' | 'RETUR'
  totalRows: number
  okRows: number
  errRows: number
  totalQty: number
  nilai?: number
  stockTotal: number
  groups: { artikel: string; kode?: string; sizeLabel: string; sizeCode: string; qty: number; sisa: number }[]
  errors: { row: number; input: string; message: string }[]
}

/** GET /api/lookup?barcode=|artikel= — Looking Size Stock (cek ukuran tersedia per artikel) */
export interface LookupResponse {
  ok: boolean
  barcode: string
  artikel: string
  kode: string // kode representatif master (contoh 504102612HT)
  dept: string
  deptDetail: string
  modul: string
  hjp: number
  disc: string
  colors: { kode: string; q: number }[]
  globalQ: number
  stockRealTotal: number
  sizes: { sizeCode: string; sizeLabel: string; real: number }[]
}

/** ================= HALAMAN TARGET (Breakdown Target Bulanan) ================= */

export interface TargetConfig {
  value: number // TARGET VALUE — di-set manual
  pricePoint: number // harga rata-rata utk hitung QTY = VALUE ÷ PRICE POINT (0 = otomatis dari data)
  ratios: Record<string, number> // share bulanan per hari SENIN..MINGGU (total 100%)
  pagi: number // % target pagi (default 40)
  siang: number // % target siang (default 60)
  mingguPagi: number // % pagi khusus MINGGU (default 60)
  mingguSiang: number // % siang khusus MINGGU (default 40)
  discounts: Record<string, string> // tanggal "YYYY-MM-DD" → keterangan discount
  updatedAt?: string
}

export interface TargetDay {
  date: string
  day: number
  hari: string // SENIN..MINGGU
  week: number // 1..6 (Monday-start)
  discount: string
  ratio: number // % week (rasio hari)
  pct: number // % harian (share VALUE hari ini)
  value: number // target value hari ini
  pagi: number
  siang: number
  qty: number // target qty hari ini = value ÷ pricePoint
  salesQty: number // realisasi qty (import penjualan)
  salesNetto: number // realisasi netto
  ouQty: number // O/U harian qty = sales − target
  ouNetto: number // O/U harian netto
  acvQty: number // ACV harian qty %
  acvNetto: number // ACV harian netto %
  kumOu: number // O/U akumulasi netto (kumulatif)
  kumSales: number // kumulatif sales netto
}

export interface TargetWeek {
  week: number
  value: number
  qty: number
  salesQty: number
  salesNetto: number
  ou: number // +/- per week (sales − target)
  acv: number // ACV week %
  days: number
}

/** GET /api/target?month= — breakdown target bulanan + achievement dari penjualan */
export interface TargetMonthResponse {
  month: string
  config: TargetConfig
  days: TargetDay[]
  weeks: TargetWeek[]
  autoPricePoint: number // price point otomatis dari data bulan (netto ÷ qty) — saran
  totals: {
    value: number
    qty: number
    salesQty: number
    salesNetto: number
    ou: number
    acv: number
    sisa: number
    pricePoint: number
    daysData: number
  }
}

/** SETTING PERIODE EVENT — disimpan di DB (db.targetPeriod) sehingga SINKRON semua perangkat.
 *  Diset di halaman Target (kartu PERIODE EVENT), dipakai Report Omset / Panel Report Gambar:
 *  window event, TARGET TODAY, TARGET EVENT POP UP, FORECAST & ACV ikut periode ini. */
export interface TargetPeriodSetting {
  /** Mulai Periode — YYYY-MM-DD; kosong = tidak aktif (report ikut bulan kalendar) */
  startDate: string
  /** Selesai Periode — YYYY-MM-DD; kosong = otomatis s/d akhir bulan Mulai Periode */
  endDate: string
  /** Target Periode (Rp) utk SELURUH event; 0 = fallback Σ target harian bulanan dalam window */
  targetValue: number
  updatedAt?: string
}

/** GET /api/target-period — setting periode event + breakdown target periode (tab Periode Event).
 *  Kolom hari sama dgn breakdown bulanan (TargetDay); distribusi harian = TARGET PERIODE ×
 *  (rasio hari ÷ 100) ÷ jumlah kemunculan hari itu DALAM PERIODE → Σ seluruh periode = target. */
export interface TargetPeriodResponse {
  setting: TargetPeriodSetting
  /** window penuh event: Mulai Periode → Selesai Periode (atau akhir bulan Mulai bila kosong) */
  from: string
  to: string
  days: TargetDay[] // day = urutan hari dalam periode (1..N)
  weeks: TargetWeek[] // week = urutan minggu (Monday-start) dalam periode
  targetValue: number // target efektif yang dipakai (periode, atau fallback Σ bulanan)
  targetSource: 'periode' | 'bulanan' // dari mana target harian berasal
  pricePoint: number // price point efektif utk QTY (config bulan Mulai, atau otomatis)
  autoPricePoint: number // price point otomatis dari penjualan dalam periode
  totals: {
    value: number
    qty: number
    salesQty: number
    salesNetto: number
    ou: number
    acv: number
    sisa: number
    pricePoint: number
    daysData: number
  }
}

/** ================= STOCK BMC (KARTU STOCK BMC.XLSX) ================= */

/** GET /api/bmc — daftar + summary stock BMC */
export interface BmcResponse {
  items: (BmcRow & { deptDetail?: string; dept?: string; hjp?: number })[]
  total: number
  page: number
  pageSize: number
  summary: {
    sku: number
    barcode: number
    stokAkhir: number
    importedAt?: string
    filename?: string
  }
}

/** ================= REQUEST PRODUK — pilih Artikel & Size dari KARTU STOCK BMC ================= */

/** Satu ukuran yang tersedia di KARTU STOCK BMC untuk satu artikel */
export interface BmcArtikelSize {
  ukuran: string
  kode: string // kode extend penuh utk ukuran ini, contoh 504102612HT
  barcode: string
  stokBmc: number // Stok Akhir KARTU STOCK BMC
  stokReal: number // Stock Real Pop Up
  sisa: number // BMC − Real
}

/** Satu artikel (9 digit) + kumpulan size yang tersedia — hasil pencarian */
export interface BmcArtikelGroup {
  artikel: string
  kode: string
  brand: string // prinsipal di Master Stock (3SCO, GL, GL ESSENTIAL, …)
  dept: string // departemen (KAOS PRIA, CELANA WANITA, …)
  deptDetail: string
  disc: string // diskon artikel dari Master Stock (50%, HAPPY PRICE, NORMAL, …)
  modul: string // modul dari Master Stock (3SCO BASIC BOY, GL ESSENTIAL, …)
  hjp: number
  master: boolean // artikel ditemukan di Master Stock? (false = disc/dept/hjp tidak tersedia)
  stokBmc: number
  stokReal: number // total Stock Real Pop Up artikel ini (label "Ada di Stock Real")
  sisa: number
  sizes: BmcArtikelSize[]
}

/** GET /api/bmc/artikel?q=&brand=&dept=&limit=&sort= — pencarian artikel utk fitur Request Produk */
export interface BmcArtikelResponse {
  q: string
  brand: string[] // filter brand aktif ([] = semua) — MULTI SELECT
  dept: string[] // filter departemen aktif ([] = semua) — MULTI SELECT
  disc: string[] // filter diskon aktif ([] = semua) — MULTI SELECT
  modul: string[] // filter modul aktif ([] = semua) — MULTI SELECT
  sort: string // kode | stok-desc | stok-asc | size
  total: number // jumlah artikel SETELAH filter stok-0 disembunyikan — dipakai UI untuk pagination
  offset: number // posisi awal halaman ini (UI: 50 artikel per halaman)
  items: BmcArtikelGroup[]
  /** daftar nilai filter (facets) dari SELURUH artikel BMC — untuk dropdown */
  brands: string[]
  depts: string[]
  discs: string[] // nilai diskon unik (50%, HAPPY PRICE, SP 369.000, …)
  moduls: string[] // modul unik (3SCO BASIC BOY, GL ESSENTIAL, …)
  bmcRows: number
  importedAt?: string
  filename?: string
}

/** ================= HISTORY STOCK (ringkasan per artikel: masuk real · keluar retur · penjualan) ================= */

/** Satu kejadian pergerakan barang di ledger history (dipakai utk pending & sumber agregasi) */
export interface HistEntry {
  id: string
  ts: string // waktu dicatat (barang DIKIRIM / discan / keluar) — ISO
  date: string // YYYY-MM-DD (Asia/Bangkok) tanggal kejadian
  type: 'MASUK' | 'KELUAR'
  reason: 'SCAN' | 'UPLOAD' | 'SHIPMENT' | 'SJ' | 'MANUAL'
  barcode: string
  artikel: string // artikel 9 digit
  sizeCode: string
  sizeLabel: string
  qty: number
  status: 'DIKIRIM' | 'DITERIMA'
  receivedAt?: string // ISO — waktu berubah DITERIMA (barang masuk ke real stock)
  receivedDate?: string // YYYY-MM-DD tanggal diterima
  srcId?: string // id entri asal di scanLog/outLog (untuk undo otomatis)
  ref?: string // no dokumen / nama file / sumber
  dept?: string
  deptDetail?: string
  hjp?: number
  modul?: string
  note?: string
}

/** Ringkasan SATU artikel pada tanggal terpilih — 3 kategori digabung jadi kolom */
export interface HistArtikelSummary {
  artikel: string
  deptDetail?: string // keterangan dept dari master (kalau ada)
  masuk: number // Σ masuk real (scan/upload/shipment diterima)
  keluar: number // Σ keluar SJ/retur — bukan penjualan
  jual: number // Σ penjualan (import Excel)
  net: number // masuk − keluar − penjualan
}

/** GET /api/history?date=&q= — ringkasan per artikel + yang menunggu konfirmasi */
/** Satu baris riwayat harian (timeline 14 hari terakhir di halaman History) */
export interface HistDayRow {
  date: string
  masuk: number
  keluar: number
  jual: number
  net: number
}

export interface HistoryResponse {
  date: string
  perArtikel: HistArtikelSummary[] // urut artikel asc
  /** shipment/SJ masih DIKIRIM (semua tanggal) — menunggu tombol Tandai Diterima */
  pending: HistEntry[]
  summary: {
    masukQty: number // Σ masuk real hari itu
    keluarQty: number // Σ keluar (SJ/retur) hari itu
    jualQty: number // Σ penjualan hari itu
    netQty: number // masuk − keluar − penjualan
  }
  /** timeline 14 hari terakhir yang ada pergerakan (terbaru dulu) */
  recent: HistDayRow[]
  /** PATOKAN stock real sejak awal (definisi tunggal stockViewRows) — supaya
   *  ringkasan per tanggal selalu bisa direkonsiliasi dgn halaman Stock Real:
   *  masuk − keluar − terjual = sisa */
  patokan: {
    masuk: number
    keluar: number
    terjual: number
    sisa: number
  }
  /** masuk yang tidak tersimpan per tanggal (log scan hanya menyimpan entri terbaru)
   *  — sudah termasuk di patokan.masuk; ditampilkan sbg baris penjelas di timeline */
  unrecordedMasuk?: { qty: number; beforeDate: string } | null
}

/** POST /api/restore — hasil pemulihan DB dari file backup */
export interface RestoreResponse {
  ok: boolean
  /** exportedAt dari file backup (bila ada) */
  exportedAt?: string
  /** jumlah key data yang ditimpa dari file */
  appliedKeys: number
  counts: {
    master: number
    sizes: number
    bmc: number
    stockReal: number
    scanLog: number
    histLog: number
    salesImports: number
  }
  /** patokan stock real setelah restore — untuk verifikasi di layar */
  patokan: { masuk: number; keluar: number; terjual: number; sisa: number }
}

/** ================= ANALISA STOCK (laris / tidak laku — retensi penjualan 7 hari) ================= */

/** Breakdown stock per ukuran (dari KARTU STOCK BMC dikurangi Stock Real Pop Up) */
export interface AnalisaSizeCell {
  ukuran: string
  stokBmc: number
  stokReal: number
  sisa: number // stokBmc − stokReal
}

/** Baris analisa per ARTIKEL + UKURAN — penjualan dalam window + stock BMC vs real + kapan masuk */
export interface AnalisaRow {
  key: string // "artikel9|UKURAN"
  artikel: string // artikel 9 digit
  kode: string // kode extend representatif (BMC / master)
  ukuran: string
  sizeCode: string // kode size 2 digit (MASTER SIZE) — dipakai utk POST /api/stock-out (retur)
  dept: string
  deptDetail: string
  brand: string
  disc: string // diskon artikel dari Master Stock (50%, HAPPY PRICE, …)
  hjp: number
  sold7: number // qty terjual dalam window (default 7 hari terakhir)
  soldAll: number // total terjual dari semua import yang diposting
  stokBmc: number // Σ stok akhir KARTU STOCK BMC ukuran ini
  stokReal: number // stock real pop up ukuran ini
  sisa: number // stokBmc − stokReal
  globalQ: number // Stock Global — total Q Master Stock utk artikel ini (semua warna/size)
  masukTerakhir?: string // tanggal terakhir barang masuk real stock (dari History, DITERIMA)
  masukQty7: number // qty masuk diterima dalam window
  sizes: AnalisaSizeCell[] // breakdown per ukuran utk artikel ini
}

/** GET /api/analisa?days=7 — produk paling laris & tidak laku + stock real/global utk filter panel */
export interface AnalisaResponse {
  kpi: {
    soldQty7: number // Σ qty terjual dalam window
    omzet7: number // Σ netto merchandise dalam window
    skuTerjual7: number // jumlah artikel+ukuran yang laku dalam window
    skuTidakLaku: number
    totalSisa: number // Σ sisa (BMC − real)
    skuStok: number
    stokRealTotal: number // PATOKAN fisik di pop up (Σ stock real) — sama dgn halaman Stock Real
    bmcRows: number
    bmcImportedAt?: string
  }
  window: { from: string; to: string; days: number }
  salesDays: string[] // tanggal dgn penjualan dalam window
  laris: AnalisaRow[]
  tidakLaku: AnalisaRow[]
}
