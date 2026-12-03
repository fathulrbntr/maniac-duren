# Kasir cepat dan pemulihan koneksi

Patch 149 memisahkan penyimpanan pembayaran di perangkat kasir dari pengiriman
ke pusat. Jalur ini aktif setelah database dan aplikasi patch 149 terpasang,
kasir sudah login, shift terbuka, data cabang termuat, dan perangkat terdaftar.

## Perilaku pembayaran

1. Kasir memeriksa pembayaran seperti biasa. Pembayaran non-tunai tetap memerlukan
   konfirmasi bahwa uang diterima di aplikasi pembayaran atau mesin EDC.
2. Konfirmasi memvalidasi produk, harga cabang, diskon, barcode, persediaan lokal,
   resep, akun, dan shift. Pembayaran, isi struk, payload asli, serta antrean
   pengiriman disimpan dalam satu transaksi IndexedDB.
3. Hanya setelah penyimpanan lokal selesai, POS membersihkan keranjang dan membuka
   struk. Kasir dapat melayani pelanggan berikutnya tanpa menunggu respons server.
4. Saat POS aktif dan terhubung, antrean dikirim otomatis melalui dispatcher yang
   sama. Pengiriman ulang mempertahankan ID, isi transaksi, shift, dan versi resep.
5. Server tetap memeriksa seluruh aturan bisnis. Pengiriman yang terkonfirmasi
   ditandai **Tersinkron**. Konflik stok, harga, resep, atau shift menjadi
   **Perlu diperiksa**; catatan pembayaran tetap disimpan untuk rekonsiliasi.

Status **Pembayaran diterima** berbeda dari **Tersinkron**. Jangan meminta
pelanggan membayar ulang karena sinkronisasi belum selesai. Jika respons server
hilang setelah commit, ID operasi yang sama mengembalikan konfirmasi transaksi
asal tanpa membukukan stok, kas, dan shift dua kali.

## Perangkat kasir utama

Satu perangkat browser didaftarkan per cabang. Setelah membuka halaman POS dengan
shift aktif dan koneksi tersedia, perangkat pertama disiapkan otomatis. Tombol
**Aktifkan kasir cepat** tersedia jika persiapan perlu diulang. Browser memakai ID
perangkat tetap yang disimpan bersama antrean lokal.

Perangkat lain tidak dapat mengambil alih cabang yang masih terdaftar. Di
**Lihat transaksi → Lepas perangkat utama**, perangkat asal dapat melepas
pendaftarannya setelah seluruh antrean pada data operasional aktif tersinkron.
Sesudah itu perangkat pengganti dapat diaktifkan saat online. Tidak ada pengambilalihan
otomatis karena komputer lama mungkin masih menyimpan pembayaran yang belum terkirim.

Pengecekan izin akun dan cabang tetap berlaku pada setiap RPC. Identitas perangkat
bukan pengganti login atau kewenangan kasir. Penguncian antar-tab melindungi
validasi stok dan penyimpanan lokal dari dua pembayaran bersamaan.

## Kondisi koneksi dan cetak

- Koneksi lambat: struk lokal dibuka tanpa menunggu server. Pengiriman berjalan
  terpisah dan memakai percobaan ulang berjeda.
- Internet putus: penjualan dapat dilanjutkan dengan persediaan dan kebijakan
  terakhir yang tersimpan. Data yang belum tersinkron mengurangi stok tersedia
  pada perangkat agar barcode dan jumlah yang sama tidak dijual ulang.
- Refresh/buka kembali: setelah persiapan online selesai, service worker menyediakan
  aplikasi statis dan IndexedDB memulihkan data akun serta antrean. Aplikasi
  memerlukan login online pertama; akun lain tidak dapat membuka antrean akun asal.
- Data terakhir lebih dari 12 jam: POS meminta pembaruan online sebelum penjualan
  baru. Antrean dan struk yang sudah tersimpan tetap dipertahankan.
- Printer gagal atau cetak dibatalkan: pembayaran tetap tersimpan. **Cetak ulang**
  menggunakan struk yang sama dan tidak membuat penjualan baru.
- Logo struk: logo kecil dipersiapkan saat terhubung. Cetak memakai logo tersimpan;
  ketiadaan logo tidak menahan proses cetak atau menunggu unduhan jaringan.

Sinkronisasi berjalan saat aplikasi aktif, saat dibuka kembali, saat koneksi
tersambung, dan pada pemeriksaan berkala. Tidak mengandalkan Background Sync
browser sebagai satu-satunya mekanisme. Waktu cetak fisik tetap bergantung pada
printer dan driver.

## Batas operasional

Tutup shift, logout biasa, pelepasan perangkat, dan pergantian ke demo memerlukan
penyelesaian antrean aktif terlebih dahulu. Jika browser ditutup paksa, data tetap
berada dalam IndexedDB dan dipulihkan dengan browser, perangkat, serta akun asal.

Stok terbaru dari transfer, reject, atau perangkat lain tidak selalu terlihat
selama internet terputus. Server tidak melewati pemeriksaan stok; konflik ditampilkan
untuk diperiksa. Laporan pusat dan layar kitchen pada perangkat lain menerima
pesanan setelah sinkronisasi. Status pembayaran lokal tidak berarti pesanan sudah
muncul pada layar kitchen lain.

Jika data operasional direset, antrean dari epoch sebelumnya dipertahankan untuk
pemeriksaan dan tidak dimasukkan kembali secara otomatis. Catatan dapat diunduh
melalui **Lihat transaksi → Unduh catatan**. Jangan mengubah ID untuk melewati
konflik atau menganggap transaksi tertunda sebagai pembayaran baru.

IndexedDB memerlukan ruang perangkat dan dukungan browser. POS meminta penyimpanan
persisten dan tidak menampilkan keberhasilan bila penyimpanan gagal. Menghapus data
browser atau kehilangan perangkat dapat menghilangkan catatan yang belum terkirim;
jangan menghapus data browser selama ada antrean. Halaman pemulihan mempertahankan
IndexedDB checkout dan menampilkan jumlah catatan yang belum tersinkron.

## Pemilik kode

| Bagian                                               | Pemilik                                           |
| ---------------------------------------------------- | ------------------------------------------------- |
| Penyimpanan atomik, ID tetap, antrean, snapshot akun | `pos/checkout-outbox.mjs`                         |
| Validasi lokal, struk tetap, proyeksi stok sementara | `pos/checkout-local.mjs`                          |
| Sinkronisasi, percobaan ulang, penjagaan sesi/epoch  | `pos/checkout-sync.mjs`                           |
| Indikator, daftar antrean, cetak ulang, ekspor       | `pos/checkout-sync-ui.mjs`                        |
| Startup, sesi dan penghubung mutasi                  | `pos/app.js`                                      |
| Jalur RPC dan validasi konfirmasi                    | `pos/data/mutations.mjs`                          |
| Pembayaran dan cetak struk                           | `pos/cashier-ui.mjs`, `pos/store-profile.mjs`     |
| Pendaftaran perangkat dan konfirmasi server          | `database/checkout-outbox-149.sql`                |
| Aplikasi statis offline                              | `pos/sw.js`, `pos/shell-assets.js`, `pos/pwa.mjs` |

`pos/retry.mjs` tetap melindungi mutasi online lain dan pengiriman belum pasti dari
versi sebelumnya. Catatan lama tidak dihapus atau diubah menjadi pembayaran offline
baru. Seluruh mutasi UI tetap melalui `ctx.mutate` dan dispatcher yang sama.

HPP FIFO dan jurnal resmi dibukukan oleh server. Proyeksi lokal bukan mesin
akuntansi kedua. Konfirmasi ringkas mengurangi data respons jaringan; wrapper server
yang sudah ada tetap mempertahankan otorisasi dan aturan pembukuan.

## Pengujian dan pemasangan

Pasang migrasi 149 setelah 148 tanpa menjalankan reset, lalu deploy aplikasi yang
sudah lolos pemeriksaan. Pengguna memuat ulang saat tidak ada transaksi dalam dialog.

```sh
node scripts/build-pos-shell.mjs
npm run verify
npm run test:browser
```

Manifest shell memiliki hash konten rilis. Jalankan builder setelah perubahan
aset runtime terakhir; tes memastikan tidak ada manifest basi. Service worker tidak
menyimpan respons API atau kredensial dan tidak memaksa pemuatan ulang kasir aktif.

Tes khusus mencakup antrean atomik dan kegagalan penyimpanan, proyeksi stok dan
barcode, kontrol sinkronisasi antar-tab, validasi konfirmasi, database idempotensi,
serta aplikasi browser dengan server ditahan, internet putus, refresh offline,
cetak ulang, respons hilang setelah commit, dan konflik perangkat. Semua memakai
fixture lokal; tes ini tidak menggantikan pemeriksaan printer, EDC, dan router fisik
di outlet.
