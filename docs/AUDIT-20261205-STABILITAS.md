# Audit operasional 5 Desember 2026

Audit dimulai dari `bcafd130008610de9b84ba53ddf349df2b0fdf3c` (patch 153).
Fokusnya adalah perilaku operasional, respons terlambat, sinkronisasi antarperangkat,
dan transaksi yang telah tersimpan di perangkat. Data uji memakai fixture lokal.

## Perbaikan aplikasi

| Temuan                                                                                     | Perilaku setelah perbaikan                                                                                                                              | Regresi                                               |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Pembaruan manual, pemulihan koneksi, dan polling dapat membaca state lengkap bersamaan     | Sesi dan revisi yang sama berbagi satu pembacaan beserta penerimaan snapshot. Revisi baru memperoleh pembacaan baru.                                    | `live-read-coordination.test.mjs`                     |
| Pembacaan gagal diulang setiap lima detik terus-menerus                                    | Jeda otomatis bertambah 5, 10, 20, 40, hingga 60 detik. Tombol pembaruan manual tetap langsung tersedia.                                                | `live-read-coordination.test.mjs`                     |
| Tombol Perbarui laporan menunggu polling lama yang belum selesai                           | Pembaruan laporan memulai revisi pembacaan baru. Respons polling lama tidak mengganti hasil atau mengirim pembaruan laporan terlambat.                  | `live-read-coordination.test.mjs`, browser laba batch |
| Respons akun lama dapat menerbitkan fallback state setelah controller berganti atau logout | Identitas controller, sesi, dan mode diperiksa kembali setelah penyimpanan snapshot. Respons lama tidak mengganti state atau memanaskan logo akun baru. | `server-state-session.test.mjs`                       |
| Polling dan pemulihan koneksi akun lama menahan akun berikutnya                            | Keduanya terikat pada sesi. Penyelesaian operasi lama tidak membuka atau menutup penguncian operasi baru.                                               | `live-read-coordination.test.mjs`                     |
| Dialog supplier memakai revisi lama setelah scan dari perangkat lain                       | Dialog mengikuti pembaruan data dan memakai revisi terkini untuk tindakan baru, sambil mempertahankan kolom scanner dan kontrol yang sedang dipakai.    | `warehouse-workflow-ui.test.mjs`                      |
| Dialog jumlah barang satuan mengirim revisi saat dialog dibuka                             | Pengiriman baru mengambil revisi saat disimpan. Pengiriman yang belum pasti tetap mempertahankan ID, revisi, dan payload aslinya.                       | `supplier-stock-ui.test.mjs`                          |
| Penerimaan transfer tetap menampilkan progres barcode lama                                 | Progres dan kelayakan penyelesaian mengikuti state terbaru; jumlah fisik, konfirmasi, dan kolom scanner dipertahankan.                                  | `warehouse-flow-ui.test.mjs`                          |
| Selesai dapat membuang barcode yang diketik tetapi belum masuk antrean                     | Operator harus memindai atau mengosongkan kolom dahulu. Supplier Jeda memakai pengaman yang sama.                                                       | Tes penerimaan supplier dan transfer                  |
| Pesanan kemarin yang dibayar hari ini masuk tanggal laporan lama sebelum sinkronisasi      | Snapshot lokal, rekap harian, dan struk memakai tanggal pembayaran dari payload asli.                                                                   | `checkout-local.test.mjs`, `receipt-print.test.mjs`   |
| Member hilang dari struk kasir yang langsung dicetak                                       | Identitas member tampil dari transaksi lokal; poin ditandai menunggu konfirmasi sampai snapshot resmi tersedia.                                         | `checkout-local.test.mjs`, `receipt-print.test.mjs`   |

Antrean yang dibuat sebelum pembaruan memperoleh tanggal pembayaran dan identitas
member untuk tampilan dari payload yang sudah tersimpan. Perbaikan tidak menulis
ulang antrean, ID operasi, fingerprint, nominal, atau payload pengiriman.

## Temuan database

Log Supabase mencatat `SQLSTATE 57014` pada `public.pos_read()`: pembacaan data
melewati batas waktu. Status proyek sehat tidak berarti seluruh RPC berhasil.
Pemeriksaan menelusuri rangkaian pembungkus fitur, foto, barcode, pemeriksaan
izin per baris, dan riwayat supplier yang disalin berulang kali.

Patch 154 menghitung izin per cabang sekali dalam setiap permintaan,
materialisasi daftar batch yang boleh dilihat sebelum membaca barcode,
menunda penambahan foto sampai pembaca terluar, dan mengurangi penggabungan
JSON berulang pada redaksi biaya gudang. Patch 155 membentuk riwayat supplier
sekali di akhir respons dan memetakan nama pelaku sekali per permintaan.

Keduanya dipasang pada 5 Desember 2026 setelah pembandingan seluruh hasil
untuk sepuluh peran/lingkup. Salinan migrasi mengikuti timestamp aktual
di Supabase. SQL 154 yang telah terpasang tidak diubah ketika 155 disiapkan.
Tidak ada pemangkasan riwayat, perubahan nominal/kuantitas, reset data,
kenaikan batas timeout, atau perubahan hak operasional.

Pengukuran produksi menggunakan akun aktif dengan role `authenticated`,
batas statement delapan detik yang sama dengan konfigurasi produksi, dan
transaksi hanya-baca. Setelah 154, kasir di dua cabang berhasil sekitar
0,95 dan 1,13 detik, tetapi owner masih timeout. Setelah 155, pembacaan
owner berhasil dalam 1,43 detik dengan seluruh riwayat tetap tersedia.
Angka ini adalah pengukuran pada saat audit, bukan jaminan latensi setiap
permintaan atau ukuran waktu jaringan/perangkat kasir.

Verifikasi sesudah 155 dijalankan berurutan terhadap akun aktif yang tersedia:

| Lingkup akun                    | Waktu eksekusi server |
| ------------------------------- | --------------------: |
| Owner                           |            1.434,6 ms |
| Kasir cabang pertama            |              560,9 ms |
| Kasir cabang kedua              |              472,8 ms |
| Stok cabang pertama             |              230,1 ms |
| Stok dan laporan cabang pertama |              326,0 ms |

Akun stok produksi menggunakan peran `staff` dengan izin tambahan. Tidak
ada akun aktif dengan peran literal `warehouse` atau `admin` saat diperiksa;
kedua peran tersebut diuji dalam fixture. Seluruh akun operasional yang
diukur mempertahankan pembatasan cabang dan penyembunyian akses keuangan.

Tes database mempertahankan foto, seluruh field, urutan array, pembatasan
cabang, detail keuangan yang disembunyikan, nama pelaku nonaktif/tanpa profil,
dan respons kosong internal penerimaan 151. Tes juga membandingkan fingerprint
data sebelum/sesudah migrasi, pemasangan ulang, serta izin fungsi internal.

### Validasi jalur API dan memori pembacaan (156)

Pengukuran fungsi di atas belum mencakup seluruh statement PostgREST yang
mengagregasikan hasil menjadi respons API. Pemeriksaan lalu lintas nyata masih
menemukan timeout sporadis setelah 155. EXPLAIN dengan claims akun aktual dan
bentuk agregasi API memperlihatkan penulisan ke disk sementara di dalam reader,
serta penulisan tambahan pada CTE PostgREST di luar reader.

Patch 156 menetapkan `work_mem=16MB` pada `public.pos_read()` saja. Isi fungsi,
hak akses, dan batas delapan detik tetap sama. Pengaturan tersebut dipulihkan
ketika fungsi selesai atau gagal; default role/database tidak dinaikkan.
16 MB adalah alokasi dasar per operasi sort/hash, bukan batas total RAM per
request. Kebutuhan beberapa operasi dan koneksi tetap dapat dijumlahkan.

Pengukuran sesudah 156 memakai claims aktual, agregasi API, dan generic plan.
Eksekusi selesai dalam 1.804,3 ms. Spill internal yang sebelumnya mencapai
1.675 blok baca/tulis menjadi nol; agregasi luar masih menulis 606 blok dengan
setting pemanggil. `work_mem` pemanggil sebelum/sesudah tetap 2184 kB, dan timeout
tetap delapan detik. Penurunan spill ini terukur; variasi waktu antarpermintaan
masih dipengaruhi cache dan beban server.

Lima belas pengujian tambahan memeriksa respons lengkap sepuluh lingkup,
metadata/izin fungsi, pemakaian setting di helper nested, pemulihan setting
pemanggil 2184 kB maupun 32 MB setelah sukses/error, serta suppression 151.
Hasil window request API setelah pemasangan dicatat pada pull request rilis.

Pemeriksaan dependensi menemukan patch keamanan pada dependensi pengembangan
`minimatch`. Lockfile diperbarui dari 11.0.8 ke 11.0.10; instalasi bersih dan
`npm audit` setelah pembaruan melaporkan nol kerentanan.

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
