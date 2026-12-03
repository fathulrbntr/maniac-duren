# Transfer tunggal dan pilihan bank debit — patch 143

## Perilaku pembayaran

Kategori **Transfer Bank** memiliki satu pilihan, **Transfer**. Pilihan bank berada
di **Kartu Debit / Kredit**:

| ID baru         | Label            |
| --------------- | ---------------- |
| `debit_bca`     | Debit BCA        |
| `debit_bri`     | Debit BRI        |
| `debit_bni`     | Debit BNI        |
| `debit_mandiri` | Debit Mandiri    |
| `debit_cimb`    | Debit CIMB Niaga |
| `debit_permata` | Debit Permata    |
| `debit_bsi`     | Debit BSI        |

Pilihan umum `Kartu Debit` dan `Kartu Kredit` tetap tersedia di kategori yang sama.
Metode debit bank baru awalnya nonaktif. Owner dapat mengaktifkan kategori kartu dan
bank yang digunakan melalui pengaturan metode pembayaran outlet. Pengaturan standar
masih menawarkan Tunai, QRIS, dan Transfer.

## Riwayat dan konfigurasi lama

ID lama `bca`, `bri`, `bni`, `mandiri`, `cimb`, `permata`, dan `bsi` tetap menunjuk
label **Transfer** bank masing-masing. SQL memindahkan baris katalog tersebut ke
grup internal `legacy_bank`, sehingga foreign key transaksi dan refund historis
tetap sah. Penjualan baru tidak dapat menggunakan label yang sudah dipensiunkan.
ID baru `debit_*` memisahkan makna pembayaran debit dari transfer pada laporan.

Patch tidak menulis ulang baris pengaturan atau payload audit. `pos_read()`
memproyeksikan konfigurasi ke 25 pilihan aktif dan menambahkan metode debit bank
yang nonaktif. Bila konfigurasi lama mengaktifkan salah satu transfer bank, proyeksi
mengaktifkan metode Transfer umum dengan tetap mengikuti status kategori Transfer
Bank. Kategori kartu tidak diaktifkan otomatis; detail rekening lama tidak
dipindahkan ke Debit atau ditentukan secara acak sebagai rekening Transfer umum.
Detail Transfer umum yang sudah ada tetap dipertahankan.

Penyimpanan berikutnya memakai bentuk konfigurasi 143 dan menaikkan revisi seperti
biasa. Klien lama yang mencoba menyimpan bentuk lama mendapat pesan untuk memuat
ulang. Retry dengan ID dan payload yang persis sama untuk operasi yang sudah
tersimpan tetap berhasil, termasuk penyimpanan pengaturan dan transaksi transfer
bank yang terjadi sebelum pemasangan. Refund mempertahankan label pembayaran asli.

## Pemasangan dan keamanan

Urutan produksi: `stock-opname-141.sql`, `operation-epoch-142.sql`, lalu
`database/payment-transfer-debit-143.sql`. Salinan migrasi Supabase yang identik
adalah `supabase/migrations/20261203042135_payment_transfer_debit_143.sql`.
`scripts/check-project.mjs` memeriksa kesamaan kedua file.

SQL memperluas daftar label pembayaran di implementasi checkout yang sudah ada,
memperbarui validasi konfigurasi, serta menambahkan proyeksi baca. Wrapper publik
142 untuk mutasi dan penyimpanan pembayaran tetap utuh. `dataEpoch`, hak akses
owner, batas outlet, nominal pembayaran nontunai, deduplikasi ID, dan penguncian
transaksi tetap berlaku. Helper dan reader internal tidak diberikan kepada role
`authenticated` atau `anon`.

SQL dapat dipasang ulang dan tidak melakukan reset. Pasang SQL sebelum aplikasi
baru: `paymentMethodsVersion: 143` membuka pengaturan baru dan pilihan debit bank
di kasir. Aplikasi pada database lama tidak menawarkan debit bank yang belum
didukung.

## Pengujian

- `tests/payment-methods-db.test.mjs` memeriksa semua 25 label aktif, revisi,
  otorisasi, isolasi outlet, retry, refund, diskon, nominal nontunai, settlement
  pesanan, checkout lama, total shift, dan pemasangan ulang.
- `tests/payment-debit-db.test.mjs` memasang rantai database lengkap hingga 142,
  menyimpan konfigurasi dan transaksi Transfer BCA lama, lalu memasang 143.
  Pemeriksaan mencakup keutuhan baris riwayat, konfigurasi, audit dan wrapper 142;
  kesamaan proyeksi SQL/browser; retry sebelum migrasi; transaksi Debit BCA;
  refund berlabel asli; penolakan label nonaktif dan generasi data lama; serta
  tidak adanya penulisan parsial ketika operasi ditolak.
- Tes model, UI, dan browser pembayaran memeriksa satu pilihan Transfer, pilihan
  bank debit, status awal, dan gerbang versi database.
