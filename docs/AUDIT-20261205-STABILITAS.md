# Audit operasional 5 Desember 2026

Audit dimulai dari `bcafd130008610de9b84ba53ddf349df2b0fdf3c` (patch 153).
Fokusnya adalah perilaku operasional, respons terlambat, sinkronisasi antarperangkat,
dan transaksi yang telah tersimpan di perangkat. Data uji memakai fixture lokal.

## Perbaikan aplikasi

| Temuan                                                                                     | Perilaku setelah perbaikan                                                                                                                              | Regresi                                             |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Pembaruan manual, pemulihan koneksi, dan polling dapat membaca state lengkap bersamaan     | Sesi dan revisi yang sama berbagi satu pembacaan beserta penerimaan snapshot. Revisi baru memperoleh pembacaan baru.                                    | `live-read-coordination.test.mjs`                   |
| Pembacaan gagal diulang setiap lima detik terus-menerus                                    | Jeda otomatis bertambah 5, 10, 20, 40, hingga 60 detik. Tombol pembaruan manual tetap langsung tersedia.                                                | `live-read-coordination.test.mjs`                   |
| Respons akun lama dapat menerbitkan fallback state setelah controller berganti atau logout | Identitas controller, sesi, dan mode diperiksa kembali setelah penyimpanan snapshot. Respons lama tidak mengganti state atau memanaskan logo akun baru. | `server-state-session.test.mjs`                     |
| Polling dan pemulihan koneksi akun lama menahan akun berikutnya                            | Keduanya terikat pada sesi. Penyelesaian operasi lama tidak membuka atau menutup penguncian operasi baru.                                               | `live-read-coordination.test.mjs`                   |
| Dialog supplier memakai revisi lama setelah scan dari perangkat lain                       | Dialog mengikuti pembaruan data dan memakai revisi terkini untuk tindakan baru, sambil mempertahankan kolom scanner dan kontrol yang sedang dipakai.    | `warehouse-workflow-ui.test.mjs`                    |
| Dialog jumlah barang satuan mengirim revisi saat dialog dibuka                             | Pengiriman baru mengambil revisi saat disimpan. Pengiriman yang belum pasti tetap mempertahankan ID, revisi, dan payload aslinya.                       | `supplier-stock-ui.test.mjs`                        |
| Penerimaan transfer tetap menampilkan progres barcode lama                                 | Progres dan kelayakan penyelesaian mengikuti state terbaru; jumlah fisik, konfirmasi, dan kolom scanner dipertahankan.                                  | `warehouse-flow-ui.test.mjs`                        |
| Selesai dapat membuang barcode yang diketik tetapi belum masuk antrean                     | Operator harus memindai atau mengosongkan kolom dahulu. Supplier Jeda memakai pengaman yang sama.                                                       | Tes penerimaan supplier dan transfer                |
| Pesanan kemarin yang dibayar hari ini masuk tanggal laporan lama sebelum sinkronisasi      | Snapshot lokal, rekap harian, dan struk memakai tanggal pembayaran dari payload asli.                                                                   | `checkout-local.test.mjs`, `receipt-print.test.mjs` |
| Member hilang dari struk kasir yang langsung dicetak                                       | Identitas member tampil dari transaksi lokal; poin ditandai menunggu konfirmasi sampai snapshot resmi tersedia.                                         | `checkout-local.test.mjs`, `receipt-print.test.mjs` |

Antrean yang dibuat sebelum pembaruan memperoleh tanggal pembayaran dan identitas
member untuk tampilan dari payload yang sudah tersimpan. Perbaikan tidak menulis
ulang antrean, ID operasi, fingerprint, nominal, atau payload pengiriman.

## Temuan database

Log Supabase mencatat `SQLSTATE 57014` pada `public.pos_read()`: pembacaan data
melewati batas waktu. Pemeriksaan lanjutan menelusuri rangkaian wrapper, foto,
barcode, dan data penerimaan. Optimasi database dipasang dan dilaporkan melalui
migrasi terpisah setelah pembandingan hasil lengkap serta hak akses.

## Validasi dan batas pemeriksaan

Regresi aplikasi di atas direproduksi dengan respons yang ditunda, pergantian sesi,
scan dari perangkat lain, pengiriman yang belum pasti, serta pembayaran lintas hari.
Tes memakai modul atau fungsi aplikasi asli. Pemeriksaan proyek, ESLint, format,
unit/database, dan browser mengikuti quality gate yang sudah ada di repositori.
Hasil lengkap beserta commit yang diuji dicatat pada pull request.

Binary Chromium lokal tidak tersedia dan unduhan browser ditolak jaringan.
Karena itu validasi browser lengkap dijalankan melalui job `browser` pada GitHub
Actions; keberhasilan unit test tidak menggantikan hasil job tersebut.

Satu cabang masih memiliki satu perangkat kasir utama untuk checkout offline 149.
Melepas pembatas tersebut membutuhkan rancangan reservasi stok untuk beberapa
terminal; audit ini mempertahankan pengaman yang ada. Keluaran printer USB fisik,
kertas terpotong, dan perilaku driver komputer toko tetap memerlukan pengujian
langsung pada perangkat toko.

Pembaruan aplikasi tidak mereset data atau memaksa tab yang sedang bertransaksi
untuk memuat ulang. Manifest shell dibangun setelah perubahan runtime terakhir.
