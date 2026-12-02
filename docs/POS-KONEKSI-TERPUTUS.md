# Perlindungan POS saat koneksi terputus

Perubahan ini melindungi pengiriman transaksi pada POS web yang memakai koneksi
server. Tidak ada perubahan skema database, saldo, stok, atau aturan pembayaran.

## Perilaku kasir

- Saat browser mendeteksi koneksi terputus, POS menampilkan status koneksi tanpa
  merender ulang keranjang, nomor meja, catatan, atau dialog pembayaran yang terbuka.
  Penyimpanan baru dihentikan sampai tersambung kembali.
- Sebelum transaksi dikirim, data pengiriman beserta ID aslinya disimpan dan dibaca
  ulang dari penyimpanan perangkat. Bila penyimpanan gagal, permintaan tidak dikirim.
- Jika jawaban server hilang, transaksi tetap berstatus **menunggu konfirmasi**.
  Jangan meminta pelanggan membayar lagi. Keranjang dikunci selama ada transaksi
  yang belum terkonfirmasi agar isinya tidak berbeda dari data yang dikirim.
- Ketika koneksi kembali, POS otomatis membaca data server untuk memeriksa apakah
  transaksi sudah tercatat. Penyambungan kembali tidak otomatis mengirim transaksi
  keuangan baru.
- Jika belum ada bukti yang cukup, pilih **Periksa transaksi**. Setelah konfirmasi,
  POS mengirim ulang data dan ID yang sama. Database mengenali pengiriman ulang
  sehingga stok, penjualan, kas, dan log shift tidak dibukukan dua kali.
- Transaksi yang sudah dikirim tetap dapat dipulihkan setelah refresh atau tab
  ditutup, dengan browser/perangkat serta akun yang sama. Login tidak dihapus hanya
  karena gangguan jaringan. Sesi yang memang kedaluwarsa tetap memerlukan login.

POS belum menyediakan penjualan baru sepenuhnya tanpa internet. Membuka aplikasi
dari awal saat offline memerlukan koneksi kembali. Keranjang yang belum pernah
dikonfirmasi masih berada di halaman; peringatan saat menutup halaman membantu
mencegahnya hilang. Pembayaran QRIS/debit/kredit tetap memerlukan verifikasi kasir
sesuai alur yang sudah ada; status koneksi POS bukan bukti keberhasilan pembayaran.

## Kontrak penyimpanan dan pemulihan

`pos/retry.mjs` memiliki satu catatan transaksi tertunda per URL backend dan akun.
Catatan berada di `localStorage` dengan prefix
`maniac-pos-pending-operation-v1:`. Catatan lama dari `sessionStorage` dimigrasikan
dengan mempertahankan ID dan payload. Catatan tidak dihapus untuk melewati error.
Jangan menghapus data browser selama ada transaksi yang belum terkonfirmasi.

Operasi memakai Web Locks dari sebelum persiapan sampai hasilnya diselesaikan.
Tab lain tidak dapat mengirim transaksi berbeda pada akun yang sama saat operasi
berjalan atau hasilnya masih belum jelas. Browser harus mendukung penyimpanan
perangkat dan Web Locks pada origin aman; jika tidak, POS menghentikan penyimpanan
dan memberikan pesan, bukan melakukan pengiriman tanpa perlindungan.

Semua mutasi tetap melalui `ctx.mutate` dan `pos/data/mutations.mjs`. Respons
HTTP berhasil baru dianggap sah setelah struktur data, identitas akun, dan delta
gudang diperiksa. Respons tidak lengkap, timeout, koneksi putus, serta hasil retry
yang belum dapat membuktikan nasib pengiriman sebelumnya tetap mempertahankan ID.
Respons dari sesi lama tidak boleh menimpa sesi baru.

`order_pay` tidak disimpulkan berhasil hanya karena suatu pesanan terlihat lunas.
Pesanan itu dapat dibayar oleh kasir lain. Bila akun tidak dapat membaca event
pembayaran terkait, pengiriman ulang ID asli menjadi jalur konfirmasi resmi.
Pengecekan server tetap menentukan stok, harga, shift, izin, dan konflik barcode.

## Pemilik implementasi

| Bagian                                                     | Pemilik                                       |
| ---------------------------------------------------------- | --------------------------------------------- |
| Jurnal lokal, migrasi, ID tetap, lock, rekonsiliasi        | `pos/retry.mjs`                               |
| Sesi, koneksi, pengiriman, pemeriksaan ulang               | `pos/app.js`                                  |
| Pesan koneksi tanpa mengganti formulir                     | `pos/connection-ui.mjs`, `pos/connection.css` |
| Pembayaran, status belum pasti, hasil setelah rekonsiliasi | `pos/cashier-ui.mjs`                          |
| Validasi jawaban penyimpanan dan delta gudang              | `pos/data/mutations.mjs`                      |

## Pengujian

```sh
npm run verify
npm run test:browser
```

Suite `tests/connection-recovery-browser.mjs` menjalankan aplikasi `/pos/` asli
melalui server HTTP lokal dan database PGlite terisolasi dengan rantai SQL sampai
patch 140. Suite memakai mode offline browser serta pemutusan socket sebelum dan
sesudah commit. Pemeriksaan mencakup pemulihan setelah refresh/tab baru, ID/payload
tetap, tidak ada status lunas sebelum konfirmasi, dan jumlah pasti pada pesanan,
event, jurnal kas, log shift, serta stok.

Tes `tests/retry-durability.test.mjs` mencakup kegagalan penyimpanan, penulisan yang
ditolak diam-diam, catatan rusak, migrasi, respons terlambat, penolakan setelah hasil
yang belum pasti, dan penguncian antar-tab. Tes `tests/mutation-response.test.mjs`
memastikan JSON yang tidak lengkap atau milik akun lain tidak menghapus catatan
transaksi tertunda.

Tes memakai data fixture, bukan transaksi toko. Pengujian browser ini tidak
menggantikan uji perangkat kasir, router, pemindai, printer, dan EDC di lapangan.
Suite historis `tests/offline-browser.mjs` tetap bukan bukti perilaku aplikasi aktif.
