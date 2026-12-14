# Struktur dan urutan SQL Maniac Duren

## Sesi scan per nota (173)

Pasang `scan-sessions-173.sql` setelah 172 tanpa reset. Salinan CLI ada di
`supabase/migrations/20261214080744_scan_sessions_173.sql`. Rilis PWA bersama
pembaruan database. Tutup sesi scan lama setelah antrean kosong, lalu buka
ulang POS. Versi lama belum membawa token jendela untuk scan baru.

- RPC gudang memakai `scan_session` untuk membuka, memperpanjang dan menutup
  sesi penerimaan supplier, penerimaan transfer atau penyiapan Wholesale.
  Sesi unik per jenis dan nota, diperpanjang setiap 25 detik dan habis setelah
  90 detik tanpa perpanjangan. Tabel privat hanya diakses melalui dispatcher.
- Server memeriksa izin cabang, akun, status nota, dan token setiap kali
  menyimpan scan. Token jendela terpisah dari ID operasi yang dipakai ulang.
  Tanggapan scan terkonfirmasi memperbarui berat dan jumlah. Kegagalan yang
  belum pasti tetap tersimpan di antrean perangkat.
- Uji SQL dengan `node --test tests/scan-sessions-db.test.mjs`. Setelah build,
  jalankan `node tests/scan-sessions-browser.mjs` dan
  `node tests/wholesale-completion-browser.mjs`.

## Penyiapan wholesale di mode Toko (172)

Pasang `wholesale-store-scanner-172.sql` setelah 171. Salinan CLI ada di
`supabase/migrations/20261214070849_wholesale_store_scanner_172.sql`.
Owner dapat memindai, menghapus scan dan mengajukan nota di mode Toko.
Server memeriksa peran akun aktif dan mencocokkan `packingStoreId` dengan
cabang asal. Izin petugas stok cabang tetap berlaku. Persetujuan dan pengeluaran
barang tetap di Back Office. Migrasi tidak menulis ulang nota.
Uji dengan `node --test tests/wholesale-branch-approval-db.test.mjs` dan
`node tests/wholesale-completion-browser.mjs` setelah build.

## Chatroom karyawan (171)

Pasang `employee-chatroom-171.sql` setelah 170 di Supabase dengan Auth dan Storage.
Salinan CLI ada di `supabase/migrations/20261214051746_employee_chatroom_171.sql`.
Skema privat `md_chat` memblokir akses tabel langsung. RLS tanpa kebijakan tabel
memang disengaja. RPC `public.md_chatroom` memeriksa sesi, karyawan aktif dan
keanggotaan. Bucket privat `md-chatroom` membatasi tipe dan ukuran berkas (25 MB).
Jalankan `node --test tests/chatroom-db.test.mjs` untuk menguji izin dan riwayat.
Setelah build, jalankan `node tests/chatroom-browser.mjs` untuk alur dua akun uji.

## Pembagian modal hasil reject (170)

Pasang `reject-cost-ratio-170.sql` setelah 169. Salinan CLI ada di
`supabase/migrations/20261212182152_reject_cost_ratio_170.sql`.
Untuk proses baru, server menyimpan proporsi modal tiap hasil dalam `costShare`.
Stok, jurnal, laporan batch dan koreksi nota memakai proporsi ini. Proses lama
tetap memakai proporsi berat bersih. Migrasi tidak menulis ulang data transaksi.

## Sumber laporan arus kas (169)

Migrasi `report-sources-169.sql` memperluas pembacaan arus kas dengan jurnal dokumen dan saldo per invoice. Salinan CLI sesuai riwayat terpasang ada di `supabase/migrations/20261211192920_report_sources_169.sql`. POS meminta rincian dengan `sources: true` pada filter RPC yang sama. Saldo dan rincian dihitung pada satu snapshot, dengan izin back office dan keuangan yang sama.


## Penghapusan registrasi barcode stok lama (168)

Pasang `remove-legacy-label-registration-168.sql` setelah 167. Salinan CLI ada di
`supabase/migrations/20261211184515_remove_legacy_label_registration_168.sql`.
Patch menghapus operasi registrasi dari dispatcher gudang. Riwayat barcode dan
batch yang sudah tercatat tetap tersedia. Jalankan `node tests/warehouse-flow-db.test.mjs`
untuk memeriksa penolakan registrasi baru dan pembacaan barcode historis.

## Pembaca snapshot skalar (167)

Pasang `read-snapshot-scalar-167.sql` setelah 166. Salinan CLI ada di
`supabase/migrations/20261209063036_read_snapshot_scalar_167.sql`. Patch
mempertahankan izin dan respons `pos_read_snapshot()`, memakai pengembalian
skalar PL/pgSQL, serta membatasi `work_mem=16MB` pada fungsi tersebut.
`pos_read()`, jalur mutasi, dan batas waktu tetap memakai konfigurasi
sebelumnya. Jalankan tes pembacaan 166–167 di bawah ini.

## Efisiensi pembacaan POS (166)

Pasang `read-efficiency-166.sql` setelah 165. Salinan CLI ada di
`supabase/migrations/20261209062808_read_efficiency_166.sql`. Migrasi memeriksa
definisi pembaca sebelum mengubahnya, memakai transaksi, dan tidak mengubah data
operasional atau konfigurasi timeout.

- Snapshot lengkap tetap memuat foto dan riwayat yang diizinkan. Foto ditambahkan
  bersamaan dengan riwayat supplier setelah metadata kasir, sehingga pembaca tidak
  perlu menggabungkan ulang nilai foto dan riwayat dalam pembungkus tersebut.
- `pos_read_snapshot()` menyediakan hasil lengkap yang sama untuk pembacaan
  mandiri. Deklarasi `STABLE` memungkinkan PostgreSQL menggabungkan CTE
  respons PostgREST ke rencana kueri. Jalur mutasi tetap memakai `pos_read()`
  sehingga respons melihat data yang baru ditulis.
- `pos_read` menambahkan `readRevisionVersion:166`. `pos_read_revision()` hanya
  tersedia bagi akun aktif dan memberi sidik jari visibilitas transaksi untuk
  polling. Perubahan yang tidak terkait POS dapat mengubah sidik jari, sehingga
  perangkat mungkin membaca snapshot lengkap lebih cepat dari jadwal.
- Verifikasi lokal dengan `node --test tests/read-efficiency-db.test.mjs`.
  Pengukuran produksi perlu mencakup waktu server, blok sementara PostgREST,
  ukuran respons, dan frekuensi pembacaan lengkap agregat.

## Estimasi penyiapan wholesale (165)

Pasang `wholesale-estimates-165.sql` setelah 164 tanpa reset. Salinan CLI
`20261206080053_wholesale_estimates_165.sql` identik dengan riwayat produksi.
`pos_read` mengembalikan `wholesaleEstimateVersion` bernilai 165.

- Nota baru menyimpan `estimateQty` per SKU, bernilai positif atau `null`.
  Pembukaan nota tidak memesan batch. Nota lama tetap memakai aturan awal.
- Saat `outbound_ready`, hasil scan menentukan berat dan batch buah.
  Untuk produk nonbuah, cabang mengirim `unitActuals` per ID produk. Server
  mengunci stok, memeriksa jumlah, lalu mencadangkan batch sesuai FIFO.
- Membuka ulang penyiapan melepaskan alokasi nonbuah dan mengembalikan
  estimasi per SKU. Persetujuan memakai jumlah aktual untuk stok, HPP,
  total penjualan dan invoice. Jalankan kedua uji di bagian 164.

## Persetujuan wholesale cabang (164)

Produksi telah memakai 164 sejak 6 Desember 2026, tanpa reset. Untuk database
yang masih memakai 163, pasang `wholesale-branch-approval-164.sql` satu kali.
Salinan CLI `20261206073740_wholesale_branch_approval_164.sql` sesuai dengan
identitas dan isi SQL pada riwayat pemasangan produksi.
Publikasikan antarmuka lebih dahulu. `pos_read` mengaktifkan alur baru
melalui `wholesaleApprovalVersion` bernilai 164.

- Admin menyimpan satu harga per kg untuk setiap SKU buah tanpa batch
  atau `fruitScans`. Barang satuan tetap memakai alokasi FIFO.
- Petugas stok cabang asal bisa memindai, menghapus scan dan mengajukan
  nota. Setiap SKU buah harus sudah dipindai. Lihat juga izin owner di 172.
- Admin dapat membuka ulang penyiapan untuk koreksi. `outbound_issue`
  memerlukan `approveDispatch` bernilai benar dan pilihan pembayaran.
  Persetujuan, pembayaran langsung bila ada, invoice, surat jalan, jurnal
  dan stok keluar menggunakan satu transaksi dan satu ID operasi.
  Hanya nota lama yang sudah berstatus `approved` masih perlu pengeluaran
  terpisah oleh admin. Nota gudang dan transfer memakai alur semula.
- Uji dengan `node --test tests/wholesale-branch-approval-db.test.mjs`
  dan `node tests/wholesale-completion-browser.mjs` setelah build.

## Riwayat scan pada nota wholesale cabang (163, digantikan 164)

Migrasi 163 sudah terpasang pada produksi pada 6 Desember 2026, tanpa reset.
Sumber `wholesale-invoice-scans-163.sql` dan salinan CLI
`20261206063931_wholesale_invoice_scans_163.sql` sama dengan SQL di riwayat
produksi. Untuk database yang belum memakai 163, pasang satu kali setelah 162.
`pos_read` menandai dukungan dengan `wholesaleScanVersion: 163`. Perangkat
dengan snapshot lama tetap memakai formulir manual hingga memuat data baru.

`outbound_save` menerima `fruitScans` opsional saat pembuatan atau pengeditan
nota cabang berstatus `packing`. Hanya scan baru yang dikirim. Server mengunci
barcode sesuai urutan, memeriksa cabang, produk, batch, berat, penerimaan dan
reservasi sebelum menyimpan dalam transaksi nota yang sama. Kesalahan membatalkan
seluruh penyimpanan. Retry mempertahankan ID dan payload. Penyiapan, penerbitan
invoice, penyerahan, stok, HPP dan setoran tetap mengikuti alur sebelumnya.

## Dua perangkat kasir online dan bukti perangkat (160)

**Status produksi 5 Desember 2026: migrasi 160–162 telah terpasang dan
diverifikasi, sesudah 158–159. Jangan memasang ulang versi yang sudah ada.**
Sumber 160 adalah `checkout-device-proof-160.sql` dan mirror CLI
`20261205113359_checkout_device_proof_160.sql`. Rilis gabungan dipasang dengan
urutan **160 → 161 → 162**, tanpa reset. Nama mirror mengikuti identitas ledger
aktual; isi SQL dan riwayat pemasangan tetap dipertahankan. Bukti rilis dan
pemeriksaan produksi ada di `../docs/AUDIT-SISTEM-20261205.md`.

Setiap browser memperoleh identitas online dan rahasia acak yang tersimpan
lokal per backend. Server menyimpan hash, memeriksa bukti setiap operasi baru,
dan membuang bukti transport sebelum mencatat payload bisnis. Beberapa
perangkat boleh aktif pada cabang sama; izin akun, cabang, epoch, dan shift
tetap diperiksa. Pelepasan satu perangkat tidak menghapus perangkat lain.

Frontend 160 menyimpan niat pengiriman untuk retry yang tetap, lalu menunggu
pengakuan server. Niat tersebut belum menjadi struk atau penjualan berbayar
pada layar. Internet terputus menolak pembayaran baru. Balasan hilang dipulihkan
dengan ID dan payload semula. Penolakan bisnis yang pasti disimpan sebagai
hasil akhir ID tersebut; stok yang kemudian bertambah tidak menghidupkan
kembali pembayaran yang telah ditolak. Keranjang dapat diperbaiki untuk
transaksi baru setelah penolakan terkonfirmasi.

Antrean 149 mempertahankan payload, akun, shift, dan identitas terminal lamanya.
Perangkat yang sudah diperbarui memulihkannya melalui envelope bukti baru;
catatan pembayaran lama tidak dibuang atau ditandai gagal hanya karena timeout.
Server 149 dahulu tidak menyimpan bukti rahasia perangkat, sehingga migrasi
tidak mengklaim bukti kriptografis historis yang tidak pernah ada.

Frontend baru dapat diterbitkan terlebih dahulu dengan gate versi server,
kemudian 160 diaktifkan dan kasir membuka kembali aplikasi di jeda transaksi.
Klien lama yang tetap terbuka ditolak untuk pembayaran baru setelah aktivasi
160; tab offline lama perlu tersambung dan memuat versi baru. Jangan memaksa
reload atau menghapus IndexedDB saat masih ada pembayaran yang belum pasti.

Regresi baru meliputi proof salah, perbedaan akun/cabang, dua perangkat, retry,
antrean lama, respons hilang, penolakan final, dan upgrade IndexedDB.
Browser menjalankan dua akun dengan shift berbeda pada aplikasi hasil build.
Pengujian PostgreSQL 17.11 dengan koneksi terpisah memverifikasi perebutan stok
terakhir/barcode, retry bersamaan, dan transaksi cabang berbeda. Pengujian
tersebut memeriksa integritas pada kasus yang diuji, bukan kapasitas produksi.

## Wholesale barang satuan dan penerimaan cabang (161–162)

Migrasi `wholesale-units-161.sql` dan `wholesale-branch-deposits-162.sql` telah
dipasang pada produksi setelah 160. Untuk database lain yang belum memasangnya,
prasyarat 161 adalah 159, kemudian 162 dipasang setelah 161. Perbaikan kasir 160
independen dari validator wholesale. Keduanya migrasi tambahan tanpa reset atau
pengubahan nominal transaksi yang sudah ada.

| Versi | Sumber | Salinan migrasi CLI |
| --- | --- | --- |
| 161 | `wholesale-units-161.sql` | `20261205113407_wholesale_units_161.sql` |
| 162 | `wholesale-branch-deposits-162.sql` | `20261205113413_wholesale_branch_deposits_162.sql` |

Ketiga migrasi 160–162 masing-masing mempunyai satu statement di ledger;
SHA-256 statement tersebut sama persis dengan sumber dan mirror SQL di Git.
Versi 158–162 terdaftar sesudah pemasangan. Verifikasi baca saja menemukan
nol anomali pada 12 kategori integritas dan nol ketidakcocokan pada enam
kategori rekonsiliasi penerimaan/setoran untuk dua cabang.

161 mengizinkan barang stok satuan dan nota campuran dalam jalur wholesale yang
sama: pilih batch/harga → toko konfirmasi jumlah fisik dan scan buah → invoice →
penyerahan. Reservasi, izin, dan pengurangan stok tetap memakai mesin barang keluar.
Baris nonbuah dibaca dari rincian invoice yang terkunci; modal penjualan mengikuti
jurnal stok penyerahan. Tidak dibuat baris buah palsu untuk barang satuan.

162 menerapkan keputusan bahwa uang wholesale diterima cabang asal dan ikut
setoran ke PT. Altara Rasa Nusantara. Sumber penerimaan adalah baris pembayaran
yang sudah tersimpan, menurut tanggal pembayaran dan metode. Saldo wajib setor =
penerimaan retail bersih + pembayaran wholesale yang diterima − setoran aktif.
Piutang belum dibayar tidak menambah kewajiban setoran. Omzet/HPP dicatat satu
kali saat penyerahan; pelunasan tidak mencatat penjualan atau HPP baru. Saldo PT
hanya bertambah saat setoran cabang tercatat. Wholesale gudang historis tetap
terpisah. Pembatalan invoice tetap terbatas pada dokumen belum dibayar dan belum
dikirim; pembatalan setoran mempertahankan bukti dan jejak audit.

Snapshot menambahkan `wholesaleUnitVersion:161`, `wholesaleDepositVersion:162`,
serta komponen setoran `wholesaleCollected`, `wholesaleToday`, `receiptsTotal`,
dan `receiptsToday`. `netSales` dan `salesToday` tetap penerimaan retail bersih;
`pending` mencakup pembayaran wholesale. Delta pembayaran langsung membawa saldo
setoran cabang yang diperbarui. 162 juga memperbaiki validator setoran lama agar
menerima field `dataEpoch` yang telah diperiksa wrapper 142; tanggal dan aktor
tetap ditetapkan server, dan epoch basi tetap ditolak.

Regresi `wholesale-completion-db.test.mjs` mereproduksi kedua kegagalan lama,
memeriksa pemasangan ulang tanpa mutasi data, privasi modal, stok/HPP, retry,
pembayaran beda tanggal, batas setoran/void setoran, invoice campuran/barang
satuan, serta pemisahan gudang historis. Tes UI dan laporan memeriksa formulir
nonbuah, penerima cabang, jejak modal hasil reject, dan penggabungan delta saldo.

## Perbaikan audit menyeluruh (158–159)

**Status audit 5 Desember 2026: 158 dan 159 telah terpasang dan diverifikasi pada
database produksi. Jangan memasangnya ulang.** Nama berkas di bawah mengikuti
identitas riwayat pemasangan aktual dan isinya telah dicocokkan.

Pada database yang sudah memakai 157, pasang **158 lalu 159**, masing-masing satu
kali melalui jalur migrasi yang sesuai. Keduanya menggunakan transaksi, lock,
prasyarat versi dan pemeriksaan definisi fungsi; definisi yang tidak cocok
menyebabkan rollback. Jangan mengulang fondasi atau melakukan reset.

Audit riwayat menemukan sebagian identitas migrasi CLI lama berbeda dari nama
berkas Git, serta pemasangan historis yang tidak tercatat pada ledger CLI.
Jangan menjalankan `supabase db push` atau `migration repair` secara menyeluruh
untuk memasang audit ini. Baca versi/definisi aktif terlebih dahulu, lalu pasang
hanya 158 dan 159 melalui jalur migrasi terpilih. Rekonsiliasi identitas lama
harus dilakukan tersendiri berdasarkan isi SQL dan bukti pemasangannya.

| Versi | Sumber                            | Migrasi CLI                                                          | Perubahan                                                                                                                               |
| ----- | --------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 158   | `wholesale-branch-repair-158.sql` | `supabase/migrations/20261205095250_wholesale_branch_repair_158.sql` | Membuka wholesale cabang yang terblokir 132, mempertahankan invoice gudang lama, membenarkan filter/catatan arus kas wholesale cabang   |
| 159   | `attendance-read-access-159.sql`  | `supabase/migrations/20261205095257_attendance_read_access_159.sql`  | Membatasi data akun absensi saja, memperbaiki retry absensi setelah fungsi berganti nama, mencabut grant metadata yang tidak diperlukan |

Kedua patch mempertahankan data stok, penjualan, pembayaran, permission bisnis
lain, dan pengaturan fungsi pembaca aktif. Salinan SQL/CLI diperiksa oleh
`npm run check`. Regresi 158 mengeksekusi alur invoice, pembayaran, penyerahan,
HPP, retry dan isolasi cabang. Regresi 159 memeriksa 12 lingkup operasional,
absensi melalui `pos_mutate_027`, akses anonim/nonaktif, serta pemasangan ulang.

Wholesale cabang ditampilkan terpisah dari distribusi historis. Patch 158 sendiri
belum memasukkan penerimaan ke setoran. Keputusan penerimaan cabang diterapkan
oleh 162 di atas tanpa membuat penjualan ulang atau entry shift kasir.
Frontend lama belum mengenali kategori laporan wholesale cabang yang baru.
Sesudah database dan frontend diperbarui, selesaikan pekerjaan aktif dan buka
kembali POS agar laporan memakai versi baru. Jangan menghapus jurnal pembayaran
tertunda atau memaksa pergantian versi di tengah pembayaran.

### Wholesale dari stok cabang (157)

Pasang `wholesale-branch-stock-157.sql` setelah 156. Salinan CLI adalah
`supabase/migrations/20261205093000_wholesale_branch_stock_157.sql`.
Patch mempertahankan invoice wholesale yang sudah ada, menampilkannya di menu
Transfer Stok, dan mengizinkan pesanan wholesale mengambil stok dari cabang.
Toko hanya melihat dokumen cabangnya dan menyiapkan barcode; invoice, pembayaran
atau piutang, HPP batch, penjualan, dan pengurangan stok tetap dicatat oleh
ledger wholesale yang sudah ada saat barang dikirim. Transfer antar cabang tidak
berubah.

### Memori kerja pembacaan lengkap (156)

Pasang `read-memory-156.sql` setelah 155. Salinan CLI adalah
`supabase/migrations/20261205073736_read_memory_156.sql`.
Patch menetapkan `work_mem=16MB` hanya pada `public.pos_read()`. PostgreSQL
memulihkan setting pemanggil setelah fungsi selesai atau melempar error.
Isi fungsi, hak akses, `SECURITY DEFINER`, `search_path`, batas waktu, dan
seluruh hasil pembacaan tetap sama; default role/database tidak berubah.

Tujuannya mengurangi spill ke berkas sementara selama pembentukan snapshot.
Agregasi respons PostgREST di luar fungsi tetap memakai memori kerja pemanggil
dan masih dapat melakukan spill. Angka 16 MB berlaku per operasi sort/hash,
bukan batas total memori satu request; beberapa operasi, hash multiplier,
JSON dan permintaan bersamaan tetap memerlukan kapasitas tambahan.

`tests/read-memory-db.test.mjs` membandingkan hasil lengkap 10 peran/lingkup,
atribut/izin fungsi, pemasangan ulang, setting di pembaca nested, pemulihan
setting pemanggil kecil/besar setelah sukses/error, serta pembacaan kosong
penerimaan 151. EXPLAIN fixture memisahkan spill internal dari agregasi luar;
latency dan kebutuhan memori produksi tetap harus diukur setelah pemasangan.

### Riwayat supplier pada pembacaan lengkap (155)

Pasang `supply-read-performance-155.sql` setelah 154. Salinan CLI adalah
`supabase/migrations/20261205071708_supply_read_performance_155.sql`.
Riwayat supplier tetap dikembalikan seluruhnya, dengan urutan dan pembatasan
akses yang sama. Agregasi dilakukan setelah pembungkus fitur selesai agar
JSON riwayat tidak disalin berulang melalui setiap tahap pembacaan. Nama
pelaku dibaca dari pemetaan lokal satu permintaan; nama karyawan nonaktif
tetap tersedia di riwayat dan pelaku tanpa profil karyawan tetap bernilai null.

Patch tidak mengubah transaksi, stok, nota, atau event, dan tidak memotong
riwayat. `tests/supply-read-performance-db.test.mjs` membandingkan hasil
lengkap 10 peran/lingkup sebelum dan sesudah, termasuk izin, foto, urutan event,
detail finansial khusus Back Office, penundaan pembacaan penerimaan 151,
pemasangan ulang dan pelaku riwayat yang nonaktif/tidak mempunyai profil.

### Performa pembacaan operasional (154)

Pasang `read-performance-154.sql` setelah 153. Salinan CLI adalah
`supabase/migrations/20261205070730_read_performance_154.sql`.
Patch mempertahankan seluruh hasil `pos_read()`, termasuk foto, riwayat, urutan
array, pembatasan cabang, dan penghilangan biaya untuk akun operasional.

Daftar batch yang boleh dibaca diambil sekali sebelum membaca barcode buah.
Pemeriksaan izin laporan, penjualan, dan jurnal dihitung sekali untuk setiap
cabang dalam satu pemanggilan, tetap melalui `pos_allowed`. Hasil izin tidak
disimpan lintas permintaan maupun dalam setting yang dapat diisi client. Foto
ditambahkan setelah seluruh pembungkus fitur selesai. Penyaringan biaya gudang
menggabungkan setiap objek sekali dan mempertahankan aturan field dari 153.

Pemasangan tidak mengubah data stok, transaksi, foto, maupun ketentuan kasir.
Pembacaan internal penerimaan yang sengaja ditunda oleh 151 tetap menghasilkan
objek kosong; pembacaan setelah penerimaan selesai tetap lengkap. Tidak perlu
reset, mengulang migrasi lama, menaikkan timeout, atau memotong riwayat.

`tests/read-performance-db.test.mjs` membandingkan hasil lengkap sebelum dan
sesudah untuk 10 peran/lingkup, dengan 3.202 barcode, 1.571 scan penerimaan
tambahan, 2.843 event supplier tambahan, 1.000 event POS dan 1.000 jurnal stok
tambahan serta foto karyawan/produk. Pengujian menghitung panggilan pemeriksaan
izin, menguji instalasi dengan/tanpa perbaikan foto 040, pemasangan ulang,
pembatasan akses, dan penundaan pembacaan 151. Ukuran waktu fixture lokal bukan
jaminan waktu produksi; ukur kembali RPC setelah memasang patch.

### Pembulatan tunai turun Rp500 (153)

Pasang `cash-rounding-down500-153.sql` setelah 152. Salinan CLI adalah
`supabase/migrations/20261205033152_cash_rounding_down500_153.sql`.
Frontend memakai kemampuan `cashRoundingVersion:153` untuk pembayaran tunai baru.
Server membulatkan total setelah diskon ke bawah pada kelipatan Rp500 dan
menyimpan `cash_rounding` bertanda negatif, terpisah dari diskon promosi.
Total akhir menjadi dasar penerimaan kas, omzet dan refund; pembulatan tidak
dikurangkan sekali lagi saat menghitung selisih kas.

Transaksi lama, payload tertunda tanpa penanda `cashDown500:true`, serta metode
nontunai mempertahankan nominal asal. Retry menggunakan penanda, ID dan payload
yang sama. Nilai di bawah Rp500 menjadi Rp0 menurut aturan yang dipilih owner.
Pemasangan menambah kemampuan dan field tanpa menilai ulang penjualan atau
menjalankan mutasi stok. Pasang SQL sebelum frontend dan biarkan tab aktif
menyelesaikan pekerjaan dengan versi semula.

Lihat [kontrak pembulatan 153](../docs/ALUR-PENGGUNA.md).

### Koreksi kondisi barang setelah void (152)

Pasang `void-stock-correction-152.sql` setelah 151. Salinan CLI adalah
`supabase/migrations/20261204194214_void_stock_correction_152.sql`.
Versi lama tetap dapat memproses transaksi selama pemasangan; field versi baru
menampilkan kontrol koreksi hanya setelah server siap. Pemasangan tidak
mengubah stok, menjalankan void, mengulang refund, atau mereset operasional.

Owner dapat memperbaiki pilihan kembali ke stok/waste saat menyetujui void dan
melalui koreksi terpisah setelah void selesai. RPC memeriksa identitas akun,
cabang, ID void, revisi, kondisi fisik, jejak barcode dan mutasi batch. Koreksi
memakai modal asal, menulis jurnal stok dan biaya waste, serta mempertahankan
refund, kas dan poin pelanggan. Retry memakai ID dan payload asli. Barang yang
telah dipakai atau disesuaikan setelah void harus diperiksa sebelum koreksi;
server menolak pembalikan yang dapat menggandakan stok.

Lihat [kontrak koreksi 152](../docs/ALUR-PENGGUNA.md) dan
[alur operasional cepat](../docs/POS-OPERASIONAL-CEPAT.md).

**Audit struktur tidak memerlukan reset database. Perbaikan tambahan 158–159 mengikuti urutan di atas.** `pos.sql` adalah fondasi historis, bukan instalasi lengkap fitur POS terbaru. `npm run db:build` hanya membangun ulang fondasi dari bagian yang terdaftar dalam `scripts/build-database.mjs`; `npm run check` memastikan hasilnya tidak menyimpang.

## Database aktif

Periksa patch yang sudah terpasang sebelum mempertimbangkan perubahan schema. `check-feature-chain.sql` menyediakan pemeriksaan baca-saja atas penanda versi dan keberadaan RPC. Penanda versi saja tidak membuktikan bahwa definisi fungsi belum tertimpa; hasil `pos_read()` pada sesi sah juga perlu sesuai fitur frontend.

Jangan menjalankan kembali `pos.sql`, `upgrade.sql`, `rollback-027-compat.sql`, `reset-pos.sql`, atau `clear-operations.sql` untuk memasang patch audit. `upgrade.sql` dan bagian di `sections/operations/` mencakup jalur historis. Reset/clear menghapus data operasional dan bukan alat perapian file.

## Rantai fitur yang diuji lokal

Tabel ini menjelaskan dependensi, bukan perintah untuk mengulang semua SQL pada database aktif. Beberapa patch membungkus `pos_read`, `pos_mutate`, dan `pos_mutate_027` dengan mengganti nama implementasi sebelumnya. Mengulang patch lama setelah patch lebih baru dapat menimpa pintu masuk fitur terbaru meskipun tabelnya masih ada.

| Urutan | Berkas / prasyarat                                    | Tujuan                                                     |
| ------ | ----------------------------------------------------- | ---------------------------------------------------------- |
| Dasar  | `pos.sql`                                             | Tabel dan operasi dasar; sudah memuat kompatibilitas 027   |
| 041    | `compress-pos-photos.sql`                             | Foto terpisah dari pembacaan utama                         |
| Master | Master durian dan turunannya, dengan harga yang valid | Prasyarat relasi reject                                    |
| 043    | `link-durian-reject.sql`                              | Hubungan produk durian dan hasil olahan                    |
| 045    | `product-variants.sql`                                | Metadata/penyimpanan varian                                |
| 052    | `pos-menu-categories.sql`                             | Kategori kasir                                             |
| 054    | `pos-cashier-controls.sql`                            | Diskon, persetujuan, dan pembatalan                        |
| 060    | `product-single-variant.sql`                          | Produk dengan satu varian                                  |
| 063    | `reject-flow-063.sql`                                 | Reject, olahan, waste, dan jurnal                          |
| 064    | `store-receipt-064.sql`                               | Profil toko/header struk                                   |
| 070    | `employee-details-070.sql`                            | Rincian karyawan                                           |
| 071    | `reports-admin-071.sql`                               | Laporan dan dokumen admin                                  |
| 077    | `product-buy-piece-077.sql`                           | Harga beli per butir                                       |
| 082    | `receipt-shipment-082.sql`                            | Biaya/penerimaan satu kiriman                              |
| 083    | `cashier-shifts-083.sql`                              | Shift dan rekonsiliasi kas                                 |
| 084    | `payment-methods-084.sql`                             | Pengaturan metode pembayaran                               |
| 085    | `crm-loyalty-085.sql`                                 | Member dan poin                                            |
| 092    | `cash-deposits-092.sql`                               | Setoran tunai kasir, bukti bank, dan saldo cash per outlet |

Patch 092 dipasang setelah rantai fitur sampai 085. Dashboard 091 dan dock 090 tidak memiliki SQL tambahan. Jangan mengulang SQL lama sesudah 092. Panduan pemasangan dan definisi saldo ada di `docs/ALUR-PENGGUNA.md`. `tests/cash-deposits-db.test.mjs` menguji rantai lengkap, tanggal/identitas dari server, batas saldo, hak akses, bukti, retry, pembatalan, dan pemasangan ulang 092.

`seeds/import-durian-dan-turunan.sql` adalah bahan seed historis, bukan installer siap jalan: baris buah memiliki harga `null`, sementara fondasi mensyaratkan harga positif. Harga nyata perlu ditentukan sebelum dipakai untuk instalasi baru. Pengujian mengisi harga contoh hanya dalam database fixture; audit tidak mengubah harga produk operasional.

## Sumber dan pengujian

`sections/` adalah sumber SQL fondasi; `migrations/` menyimpan migrasi historis 017–019; berkas bernomor fitur di direktori ini adalah patch lanjutan. Jangan menyatukan fungsi hanya berdasarkan kesamaan nama karena urutan wrapper merupakan bagian dari kontraknya.

`npm run test:db` menjalankan pengujian PGlite terisolasi. `tests/crm-db.test.mjs` memasang rantai fitur lengkap lalu memeriksa bahwa profil toko, karyawan, dokumen, biaya produk, shift, pembayaran, dan CRM tetap terbaca bersama. Pengujiannya mencakup transaksi member, invoice tanpa penjualan ganda, poin, retry, diskon, refund, hak akses, serta grant RPC. Tes fitur lain memeriksa penerimaan, stok, resep, produksi, reject, laporan, dan kompatibilitas versi lama.

Fixture autentikasi lokal tidak menggantikan pemeriksaan konfigurasi Supabase, JWT, hosting, dan data akun produksi.

## Fitur setelah 092

| Urutan | Sumber                                                                | Peran                                                                |
| ------ | --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 101    | `fruit-tracking-101.sql`                                              | Identitas barcode per buah dan jejak batch                           |
| 102    | `fruit-barcode-mapping-102.sql`                                       | Alat pemetaan barcode; bukan installer wajib otomatis                |
| 103    | `../supabase/migrations/20261108022503_wireless_customer_display.sql` | Pairing tablet dan payload layar pelanggan                           |
| 105    | `fruit-stock-barcode-105.sql`                                         | Transfer/reject berdasarkan buah berbarcode                          |
| 106    | `fruit-batch-strict-scan-106.sql`                                     | Barcode wajib sesuai batch asal                                      |
| 107    | `warehouse-flow-107.sql`                                              | Gudang, outlet, surat jalan, penerimaan, peran divisi                |
| 109    | `reset-operasional-109.sql`                                           | Alat penghapusan operasional, **bukan langkah instalasi**            |
| 112    | `supplier-notes-112.sql`                                              | Detail nota supplier, pembayaran nota/ongkir terpisah, koreksi owner |

Patch 108 hanya mengubah tampilan lokasi. Rantai fondasi sampai 107 dan wireless 103 diuji bersama secara lokal. Berkas 105/106 di `database/` memiliki salinan dengan identitas migrasi CLI di `supabase/migrations/`; keduanya dipertahankan dan diperiksa identik oleh `npm run check`. Menghapus riwayat migrasi dapat mengganggu database yang telah memakai CLI.

Kedua folder SQL diperlukan oleh pengujian saat build, tetapi tidak disalin ke
output publik `dist/`. Gunakan salah satu jalur pemasangan yang sesuai riwayat
database; jangan menjalankan ulang kedua salinan atau patch lama untuk merapikan kode.

Patch 112 dipasang setelah 107; patch 109 tidak diperlukan. Baca `docs/ALUR-PENGGUNA.md`. Salinan CLI `supabase/migrations/20261116112253_supplier_note_payments_112.sql` identik dengan sumber 112 dan ikut diperiksa oleh `npm run check`. Gunakan satu jalur instalasi sesuai riwayat proyek.

Patch **114** (`warehouse-workflow-114.sql`) dipasang **setelah 112**. Patch ini
menambah kg/butir nota supplier, sesi scan yang tersimpan, penguncian/pembukaan ulang,
reservasi barcode, transfer dengan harga per dokumen dan invoice wholesale dengan
pembayaran terpisah. Tidak menjalankan reset. Salinan CLI
`supabase/migrations/20261116130125_warehouse_receiving_wholesale_114.sql` identik
serta diperiksa oleh `npm run check`. Baca
`docs/ALUR-PENGGUNA.md`; gunakan salah satu jalur pemasangan.

Tabel baru di schema `md_supply` memakai RLS dan tidak memberi akses langsung pada
`anon`/`authenticated`. Mutasi masuk melalui `pos_warehouse_mutate` yang memeriksa
akun aktif, izin, lokasi, revisi, identitas operasi dan status barcode. Helper serta
wrapper lama tidak boleh diberi grant RPC. Perubahan harga supplier tetap khusus
owner. Invoice wholesale mempunyai ledger sendiri; hanya baris penjualan dengan
relasi `wholesale_order_id` yang dikecualikan dari guard pembayaran/shift kasir.
Guard POS biasa tetap aktif. Jangan memasang ulang migrasi lama setelah 114.

### Pembelian melalui nota supplier (122)

Pasang `database/supplier-stock-122.sql` setelah patch 114 dan 119 melalui SQL Editor. Untuk proyek yang memakai migrasi CLI, salinannya adalah `supabase/migrations/20261123180000_supplier_stock_122.sql`. Pilih satu jalur pemasangan. Muat ulang POS setelah frontend terbaru tersedia.

Back Office membuka nota dan memasukkan total beli setiap produk serta ongkir bersama. Gudang memilih nota, memindai buah dan mencatat jumlah fisik barang satuan beserta kedaluwarsa bila ada. Penyelesaian penerimaan membukukan seluruh baris dalam satu transaksi. Setiap baris membuat batch tersendiri yang terhubung ke nota dan supplier.

Nota buah membagi ongkir menurut berat aktual. Jika nota memuat barang satuan, ongkir dibagi menurut proporsi nilai beli setiap baris. Modal per satuan adalah (total beli baris + alokasi ongkir) dibagi jumlah aktual. Untuk buah, jumlah aktual menggunakan kg hasil scan. Detail nota juga menampilkan modal rata-rata per butir.

Harga jual dikelola di Master Barang. Bila dokumen sumber keliru, koreksi nota oleh owner menghitung ulang modal batch. Stok historis tetap memakai riwayat yang sudah tercatat. Transfer, produksi, dan olahan reject merujuk batch sumber.

### Harga jual per cabang (123)

Setelah patch 122, jalankan `database/branch-sale-prices-123.sql` di SQL Editor Supabase atau gunakan migrasi CLI `20261123190000_branch_sale_prices_123.sql`. Pasang frontend patch 123 dan muat ulang POS.

Di **Back Office → Harga Jual**, pilih cabang toko dan produk atau varian. Buah memiliki harga per kg dan per butir. Produk kemasan dan menu resep menggunakan satuan jual masing-masing. Cabang mengikuti harga Master Barang sampai admin atau owner menyimpan harga khusus. Opsi **Ikuti Master Barang** mengembalikan cabang ke harga dasar untuk produk tersebut.

Kasir memvalidasi harga cabang saat transaksi disimpan. Jika harga berubah selama pesanan masih di keranjang, perbarui kasir lalu masukkan kembali produk yang terpengaruh. Transaksi yang sudah tersimpan menyimpan harga saat penjualan. Harga pengiriman dan wholesale tetap di dokumen pengiriman.

### Batch untuk transaksi barang keluar (126)

Ekstrak patch ke folder proyek Maniac Duren. Setelah SQL 123, jalankan
`database/outbound-batches-126.sql` di SQL Editor Supabase, atau pasang salinan
CLI `20261126160000_outbound_batches_126.sql` melalui alur migrasi proyek.
Gunakan satu jalur. Dari PowerShell di folder proyek, jalankan
`npm run verify` untuk pengujian, commit, dan push.
Muat ulang POS setelah frontend terpasang.

Di Back Office → Pengiriman & Tagihan → Transaksi barang keluar, pilih produk
dan batch asal. Nomor nota, supplier, tanggal, dan kode membedakan batch.
Modal per kg mengikuti biaya stok batch gudang. Modal rata-rata per butir
menggunakan berat dan jumlah awal penerimaannya. Harga khusus per kg atau per
butir diisi per baris. Untuk mengirim produk yang sama dari dua batch, tambahkan
baris kedua. Gudang melihat batch dan memindai barcode sesuai dokumen.

Dokumen lama dapat dilanjutkan dengan harga yang sudah tersimpan. Saat mengedit
draf lama, batch yang sudah dipindai mendapat baris masing-masing. Pilih batch
untuk produk yang belum dipindai. Harga transfer pada invoice tetap menjadi
dasar modal barang yang diterima toko.

### Arus kas Toko, PT. Altara Rasa Nusantara, dan PT Distribusi (127)

Dari proyek yang sudah memakai patch 126, ekstrak berkas patch 127. Di SQL Editor
Supabase jalankan `database/cash-flow-127.sql`. Jika memakai migrasi CLI, gunakan
`20261126220000_cash_flow_127.sql` melalui jalur migrasi proyek. Pilih satu jalur.
Untuk pengujian, commit dan push dari folder proyek Windows jalankan
`npm run verify` di PowerShell. Muat ulang POS setelah frontend terpasang.

Buka **Back Office → Laporan → Arus kas** dengan akun owner atau admin keuangan.
Filter **Semua toko** mencakup wholesale, supplier, serta operasional gudang.
Filter satu cabang menunjukkan transaksi cabang tersebut dan pembayaran nota terkait.
Excel dan PDF pada tab ini mengikuti tanggal serta pilihan cabang yang sama.

- **Toko** mencatat penjualan tunai dan nontunai, refund menurut tanggal pengembalian,
  pengeluaran yang dibayar toko, dan setoran ke PT. Altara Rasa Nusantara. Uang kas adalah saldo
  kumulatif transaksi tunai POS, di luar uang awal kembalian. Pengeluaran tunai
  dengan sumber Toko juga mengurangi batas setoran yang dapat disimpan.
- **PT. Altara Rasa Nusantara** menerima setoran toko, membayar nota gudang, serta membayar biaya
  cabang seperti listrik, sewa, dan gaji. Pengeluaran dicatat sekali untuk cabang
  yang mendapat manfaat dengan pilihan **Dibayar oleh → PT. Altara Rasa Nusantara**.
- **PT Distribusi** menerima pembayaran nota toko dan wholesale, lalu membayar
  supplier dan ongkir. Pembayaran cicilan masuk sesuai tanggal bayar. Nilai nota
  terbit dan sisa piutang ditampilkan terpisah dari arus uang. Penjualan wholesale
  yang juga tercatat saat pengiriman tidak menambah penerimaan untuk kedua kalinya.

Setoran dan pembayaran antar-PT memakai catatan yang sama di kedua sisi.
Pembatalan setoran, pengeluaran, atau pembayaran supplier membalik nilai pada
tanggal koreksi. Untuk biaya lama, buka **Laporan → Pengeluaran → Tentukan sumber dana**.
Klasifikasi ini mengalokasikan pembayaran pada tanggal pengeluaran aslinya.

### Pengeluaran toko dari kasir (128)

Setelah patch 127, jalankan `database/cashier-expenses-128.sql` di SQL Editor Supabase.
Untuk alur migrasi CLI gunakan `20261126230000_cashier_expenses_128.sql` sebagai gantinya.
Ekstrak patch ke folder utama proyek, jalankan `npm run verify`
di PowerShell dari folder tersebut, lalu muat ulang POS setelah frontend terpasang.

Di **Toko → Kasir → Pengeluaran Toko**, isi kategori, nominal, cara bayar, dan keterangan.
Nomor bukti opsional. Toko mengikuti cabang aktif, sumber dana selalu toko, dan tanggal
mengikuti saat pencatatan di WIB. Kasir dapat melihat 20 pengeluaran terakhir yang ia
catat dari dana cabang itu. Koreksi dilakukan dari menu Pengeluaran di Back Office.

Tunai mengurangi kas toko dan saldo yang dapat disetor. Apabila kasir membuka shift di
cabang itu, pengeluaran tunai juga mengurangi kas yang seharusnya ada di laci saat tutup.
Di luar shift, pengeluaran tunai tetap tercatat pada toko. Transfer dan QRIS tercatat sebagai
pengeluaran nontunai. Pembatalan memperbarui shift yang masih buka. Rekap shift yang sudah
ditutup menyimpan hasil perhitungan saat penutupan.

### Transfer nonbuah 131

Setelah patch 130, jalankan `database/outbound-units-131.sql` atau migrasi
`20261126234500_outbound_units_131.sql`. Perubahan menambahkan reservasi jumlah
stok per batch ke alur pengiriman toko. Dokumen lama tetap mengikuti rincian
dan status yang sudah tersimpan.

### Penerimaan supplier cabang dan mutasi 132

Setelah patch 131, jalankan `database/branch-stock-132.sql` atau migrasi
`20261127090000_branch_stock_132.sql`. Nota baru menunjuk cabang penerima dan stok
masuk saat penerimaan selesai. Mutasi cabang menerbitkan surat jalan, membawa modal
batch, dan menambah stok tujuan setelah jumlah fisik cocok. Pembayaran supplier
untuk nota cabang masuk arus kas Retail. Lihat
[petunjuk patch 132](../docs/ALUR-PENGGUNA.md).

Patch **133** (`office-stock-transfers-133.sql`) dipasang setelah 132. RPC pengiriman
antarcabang mewajibkan akses Back Office. Ketentuan ini juga berlaku saat mengirim
dokumen transfer lama. Penerimaan supplier dan konfirmasi kiriman di toko tetap
menggunakan izin lokasi masing-masing. Gunakan migrasi CLI terkait atau SQL ini sekali,
tanpa reset maupun perubahan data stok.

Patch **134** (`supplier-note-cancel-134.sql`) menambahkan pembatalan nota supplier sebelum stok dibukukan. Pasang setelah 133 melalui migrasi CLI terkait atau SQL ini. Nomor nota dapat dipakai kembali untuk supplier yang sama setelah pembatalan. Riwayat pembatalan menyimpan nota asal, alasan, petugas, waktu dan draf penerimaan.

Patch **135** (`branch-transfer-notes-135.sql`) dipasang setelah 134. Back Office menerbitkan nota estimasi, toko asal mengajukan jumlah aktual, lalu Back Office menyetujui dan menerbitkan surat jalan. Pengiriman membukukan mutasi sesuai barcode dan batch FIFO. Penerimaan memakai surat jalan yang sama. Nota dan surat jalan yang sudah terbit sebelum pembaruan dapat diproses melalui riwayatnya.

Patch **136** (`branch-receipt-barcode-136.sql`) mewajibkan toko tujuan memindai ulang setiap buah pada surat jalan antarcabang, termasuk kiriman yang masih dalam perjalanan saat patch dipasang. Setiap scan yang cocok tersimpan pada dokumen. Konfirmasi akhir memeriksa barcode, berat dan jumlah per batch serta jumlah barang satuan, lalu membukukan stok tujuan dalam satu transaksi.

Patch **137** (`supplier-note-proof-137.sql`) dipasang setelah 136. POS memberikan nomor `NS-YYYYMM-NNNNNN` saat nota disimpan. Urutan berlaku lintas cabang dan bulan. Foto nota opsional tersimpan bersama nota dan dapat dibuka dari detail nota oleh Back Office.

Patch **138** (`branch-turnover-deposits-138.sql`) dipasang setelah 137. Beranda, validasi setoran dan laporan arus kas memakai penjualan lunas cabang dari seluruh metode pembayaran. Pengembalian dana mengurangi omzet pada tanggal pengembalian. Sisa kewajiban menghitung seluruh riwayat penjualan dikurangi setoran aktif. Petty cash dan biaya operasional memiliki pencatatan tersendiri. Migrasi ini tidak membuat setoran atau memindahkan uang.

Patch **139** (`company-name-139.sql`) memperbarui nama perusahaan pada pesan validasi saldo dan biaya operasional menjadi PT. Altara Rasa Nusantara. Pasang setelah 138.

Patch **140** (`store-receiving-access-140.sql`) dipasang setelah 139. Kasir dapat melihat stok cabangnya dan memindai barang untuk penjualan. Petugas dengan izin Stok dapat memindai dan mengonfirmasi kiriman di cabang penugasannya.

### Stock opname dan pengaman reset (141–142)

Pasang `stock-opname-141.sql` setelah 140, lalu `operation-epoch-142.sql`.
Sesi opname menyimpan snapshot per batch; buah dihitung lewat barcode dan barang
satuan lewat jumlah fisik. Owner/admin menyetujui penyesuaian; biaya batch tetap
terjaga dan mutasi tercatat. RLS aktif pada tabel privat `md_supply.stock_opnames`.
Semua operasi masuk melalui RPC yang memeriksa akun, cabang, revisi dan ID operasi.

Patch 142 menambahkan generasi data pada state dan mutasi. Pengaman belum aktif
sampai reset pemeliharaan yang diizinkan pemilik memutarnya. Reset operasional
terbaru berada di `reset-operasional-current.sql`; file ini **bukan migrasi** dan
tidak dijalankan otomatis. Data sebelum reset tidak dapat dikirim ulang ke
generasi baru. Jurnal perangkat tetap tersedia untuk pemeriksaan Back Office.
Lihat [alur, pemasangan dan pengujian](../docs/ALUR-PENGGUNA.md).

Reset juga mengosongkan pendaftaran perangkat, sesi terminal, kejadian terminal,
operasi dan penolakan checkout. Jika tabel checkout terpasang, skrip memeriksa
pengaman generasi pada kedua RPC checkout sebelum menyentuh data. Perangkat
mendaftar kembali saat POS memakai generasi data baru.

### Transfer tunggal dan pilihan bank debit (143)

Pasang `payment-transfer-debit-143.sql` setelah 142. Kategori Transfer Bank hanya
menawarkan `Transfer`; pilihan bank menjadi `Debit BCA`, `Debit BRI`, `Debit BNI`,
`Debit Mandiri`, `Debit CIMB Niaga`, `Debit Permata`, dan `Debit BSI` di kategori
Kartu Debit / Kredit. Owner perlu mengaktifkan metode debit yang dipakai outlet.

Patch mempertahankan label transaksi, konfigurasi tersimpan, audit, retry, refund,
dan pengaman generasi data 142. Label transfer bank lama tetap ada sebagai referensi
riwayat, tetapi tidak dapat dipilih untuk penjualan baru. Pemasangan tidak melakukan
reset data. Lihat [kontrak dan pengujian 143](../docs/ALUR-PENGGUNA.md).

### Input stok awal dengan harga modal (144)

Pasang `opening-stock-144.sql` setelah 143. Owner/admin dapat memasukkan saldo fisik
awal per SKU, lokasi, tanggal, dan modal melalui Back Office → Inventory. Satu
penyimpanan menghasilkan satu batch sumber yang diaudit. Buah mengikuti barcode
tracking per butir; barang satuan mengikuti satuan stok SKU. Supplier boleh kosong
apabila asal stok lama tidak diketahui.

`md_supply.opening_stocks` menyimpan asal, jumlah dan modal awal secara tetap.
Sumber tersebut dapat dijual, dipindahkan, direject, dan dihitung dalam stock opname.
Pembatalan hanya berlaku bagi batch yang masih utuh dan belum dipakai atau
direservasi. Pengaman asal nota supplier 122 dan generasi data 142 tetap berlaku.
Pemasangan tidak membuat nota supplier, utang, arus kas, penjualan, atau reset.
Lihat [kontrak dan pengujian stok awal](../docs/ALUR-PENGGUNA.md).

### Koreksi supplier stok awal (145)

Pasang `opening-stock-supplier-145.sql` setelah 144. Owner/admin Back Office dapat
memilih supplier pada batch stok awal yang sudah tercatat. Koreksi dicatat per
operasi dan diteruskan ke batch turunan. POS cabang mengenali barcode buah stok
awal meskipun supplier belum diketahui, termasuk setelah transfer antarcabang.

### Diskon aktif per produk (146)

Pasang `line-discounts-146.sql` setelah 145. Kasir memilih satu diskon aktif per baris.
Diskon nominal berlaku sekali pada baris tersebut. Persen mengikuti nilai baris.
Diskon pesanan yang disetujui owner dihitung setelah potongan produk. Transaksi
menyimpan versi promo, nama, dan jumlah potongan pada setiap produk.

### Stok awal beberapa produk (147)

Pasang `opening-stock-batch-147.sql` setelah 146. Lokasi dan tanggal berlaku untuk seluruh
formulir. Setiap baris membuat batch terpisah beserta harga modal, supplier, dan
jurnal stoknya. SKU yang sama boleh digunakan kembali dengan modal berbeda.

`pos_opening_stock_mutate('opening_stock_create_many', payload)` menerima
`{id, dataEpoch, storeId, date, lines}`. Setiap baris berisi isian produk dari
`opening_stock_create`. Satu transaksi menyimpan semua baris. Saat koneksi putus,
kirim ulang ID dan isi yang sama. Record pertama memuat `batchIds` berurutan untuk
mencocokkan seluruh hasil dengan permintaan awal.

### Diskon per kilogram (148)

Pasang `per-kg-discounts-148.sql` setelah 147. Owner dapat memilih jenis
**Nominal per kg (Rp/kg)** di pengaturan diskon. Kasir memilih promo aktif pada baris
yang dijual dalam kg. Harga cabang dikurangi nominal per kg hingga minimum nol,
kemudian dikalikan dengan berat penjualan. POS menyimpan versi promo dan total potongan
di baris transaksi. Promo nominal tetap dan persentase memakai perhitungan sebelumnya.

### Penyimpanan kasir dan pengiriman latar belakang (149)

Bagian ini mencatat kontrak historis 149 dan pemulihan antreannya. Kebijakan
pembayaran aktif setelah pemasangan 160 mengikuti bagian kasir online di atas.

Pasang `checkout-outbox-149.sql` setelah 148, lalu frontend yang mendukung
`checkoutVersion: 149`. Pemasangan tidak membuat penjualan, menetapkan perangkat,
mengubah stok, atau mereset data. Jalankan sekali melalui jalur migrasi proyek.
Salinan migrasi CLI adalah
`supabase/migrations/20261203123828_checkout_outbox_149.sql`; pemeriksaan proyek
memastikan isinya sama dengan patch bernomor.

`pos_checkout_terminal_mutate(action, payload)` menerima
`checkout_terminal_claim` atau `checkout_terminal_release`, dengan
`{id, storeId, checkoutTerminalId, dataEpoch}`. Claim memerlukan akun aktif dengan
izin jual dan shift terbuka. Satu cabang memiliki satu perangkat kasir utama;
perangkat yang sama dapat digunakan oleh kasir berizin setelah pergantian akun.
Perangkat lain tidak dapat mengambil alih. Pelepasan hanya dari perangkat yang
sama, sesudah aplikasi mengunci antrean antar-tab dan memastikan semua transaksi
sudah dikonfirmasi server. Koneksi terputus tidak membuat kepemilikan kedaluwarsa.

`pos_checkout_commit(action, payload)` menerima `order_create` dan `order_pay`
dengan payload transaksi asli ditambah `checkoutTerminalId` dan
`checkoutShiftId`. Pesanan menu resep baru juga mengirim
`checkoutRecipeVersions[productId] = {recipeId, version}` dari saat pembayaran
disimpan. Versi resep yang berubah ditolak sebelum bahan dicadangkan.
Nontunai memerlukan `paymentConfirmed: true`. Dispatcher tetap
memakai `ctx.mutate`; aturan harga cabang, diskon, barcode, FIFO, pembayaran,
otorisasi dan shift yang sudah ada tetap diperiksa oleh mesin transaksi yang sama.
Harga berubah, stok berselisih, shift ditutup, dan generasi reset berbeda harus
ditampilkan sebagai transaksi yang perlu diperiksa; catatan lokal tidak dibuang.

Balasan ringkas berisi `checkoutDelta`, `operationId`, `action`, `actorId`,
`me`, `dataEpoch`, dan `order`. Pembayaran, stok, log shift, serta pengakuan
`md_supply.checkout_operations` tersimpan dalam satu transaksi database. Retry
memakai ID dan payload yang sama; pengakuan terdahulu diperiksa sebelum aturan
shift/harga terbaru. Aplikasi mempertahankan proyeksi stok lokal hingga pembacaan
server yang lengkap sudah memuat transaksi itu, sehingga balasan ringkas tidak
membuat stok yang telah dijual muncul kembali.
Mesin transaksi terdahulu masih menjalankan pembacaan state internal. Balasan
ringkas mengurangi data yang dikirim lewat jaringan; penyimpanan lokal membuat
kasir dapat melanjutkan tanpa menunggu pengiriman tersebut.

Tabel perangkat, log perangkat, dan pengakuan berada di schema privat `md_supply`,
memakai RLS dan tidak menyediakan akses tabel langsung kepada klien. Wrapper RPC
dan trigger penjualan menolak klien lama tanpa identitas perangkat selama cabang
memiliki kasir utama. Pemulihan transaksi lama yang sudah tersimpan tetap diizinkan
dengan ID dan payload asli. Tidak ada pengambilalihan perangkat otomatis.

`tests/checkout-outbox-db.test.mjs` menguji idempotensi, rollback akuntansi dan stok,
barcode, diskon per kg, pembayaran pesanan lama, batas akses, penguncian perangkat,
pergantian shift, generasi reset, versi resep, proses kitchen, serta pemasangan
ulang patch. Pengujian perangkat
dan browser tetap diperlukan untuk ketahanan penyimpanan lokal dan printer.

### Reject dari scan langsung menjadi hasil olahan

Alur **scan buah → hasil Durpas/Coral → bukti foto → Selesai** memakai SQL 170
untuk pembagian modal. Dispatcher meneruskan `reject_mark` dengan `processNow: true` melalui RPC POS
yang sama. Satu proses tetap memakai satu batch sumber, daftar barcode asli,
berat dan jumlah butir sesuai label, serta ID operasi dan ID hasil yang tetap
saat retry. Barcode batch lain tidak boleh digabungkan ke batch pilihan.

Fungsi reject dan tracking memvalidasi outlet, izin, generasi data, kondisi barcode,
foto buah asal, serta foto untuk setiap jenis hasil yang jumlahnya positif.
Penyimpanan atomik mengurangi buah, menandai barcode telah diproses, dan membuat
stok hasil di outlet yang sama. Modal per kg Durpas dihitung dengan membagi
modal buah dengan (kg Durpas + 0,2 × kg Coral). Kemasan 500 gr mendapat setengah
modal kemasan 1 kg. Coral mendapat 20% dari modal per kg Durpas. Jika hanya satu
jenis hasil, seluruh modal dialokasikan ke hasil tersebut. Harga jual tidak
dipakai dan berat fisik tetap sesuai hasil aktual. Stok hasil menyimpan supplier
dan jejak sumber, termasuk stok awal yang suppliernya belum diketahui. Jika
seluruh hasil nol, pencatatan menghasilkan beban waste tanpa membuat batch kosong.

Reject lama yang sudah dipisahkan tetap dilanjutkan melalui `reject_process`.
Sumber yang dikurangi adalah stok reject tersebut; buah siap jual asal tidak
dikurangi lagi. Foto awal dapat diwarisi dari pencatatan reject terdahulu.
`tests/reject-scan-results-db.test.mjs` menjalankan kontrak ini melalui
`pos_mutate_027` pada rantai sampai 149 dengan patch 170, mencakup modal, bukti foto,
barcode, akses, atomic rollback, pengiriman ulang, pembatalan, dan stok awal.

### Void hanya diselesaikan owner (150)

Pasang `void-owner-approval-150.sql` setelah 149, sebelum frontend dengan
`voidApprovalVersion: 150`. Salinan CLI adalah
`supabase/migrations/20261204065742_void_owner_approval_150.sql`.
Pemasangan mempertahankan transaksi dan permintaan lama; tidak menjalankan void.

`cashier_approval_request` dengan `kind: void` hanya menyimpan permintaan pending.
`cashier_approval_decide` untuk permintaan void mewajibkan akun owner aktif;
`decision: approved` sekaligus memfinalisasi void melalui rantai mutasi yang sudah
menangani stok, barcode, CRM, dan keuangan. Transaksi berbayar memerlukan
`refundConfirmed: true`. Penolakan hanya mencatat keputusan. Persetujuan lama yang
belum digunakan dan belum kedaluwarsa dapat diselesaikan melalui keputusan owner.

Shift refund terikat pada pengaju saat permintaan dibuat. Jika shift itu sudah
ditutup, keputusan approve ditolak atomik; kasir perlu membuka shift baru dan
mengajukan pengganti. Aktor event persetujuan dan pembalikan tetap akun owner.
Jalur `void`, `order_void`, `order_cancel`, serta perubahan row menjadi cancelled,
refunded, atau voided memiliki pemeriksaan owner di server.

ID keputusan dan payload yang sama dapat dikirim ulang. Child event void memakai
ID deterministik dari ID keputusan, sementara `details.decisionEventId` dan
`void_meta.decisionEventId` menghubungkan keputusan dengan hasilnya. Dispatcher
dan rekonsiliasi perangkat baru mengakui persetujuan setelah permintaan digunakan
dan pesanan benar-benar dibatalkan oleh owner yang sama. Baca
[kontrak, operasional, dan pengujian 150](../docs/ALUR-PENGGUNA.md).

### Penyelesaian penerimaan besar tanpa pembacaan berulang (151)

Pasang `receipt-finish-performance-151.sql` setelah 150. Salinan CLI mengikuti
versi migrasi terpasang:
`supabase/migrations/20261204160549_receipt_finish_performance_151.sql`.
Pemasangan tidak menyelesaikan nota, menambah stok, atau mengubah hasil scan.

Mesin penerimaan lama membangun state POS lengkap pada beberapa lapisan mutasi
untuk setiap produk. `md_supply.finish_receipt` membuang hasil antara tersebut.
Patch 151 menunda pembacaan itu selama pembukuan penerimaan, dengan lingkup
transaksi yang harus cocok dengan nota, aktor, dan `receipt_commit` yang aktif.
Setelah seluruh barcode, batch, modal, dan jurnal tersimpan, RPC tetap memberikan
satu state lengkap. Validasi izin, generasi data, revisi, dan ID operasi tetap
melewati mesin yang sama. Kesalahan tetap membatalkan seluruh pembukuan, dengan
hasil scan terdahulu tetap tersimpan. Pembacaan POS biasa tetap lengkap.

`tests/receipt-finish-performance-db.test.mjs` mereproduksi 4 produk dengan
1.086 barcode dan berat 2.908,709 kg. Tes membandingkan 28 pembacaan lengkap pada
jalur lama dengan satu pembacaan setelah patch, memeriksa kesesuaian stok/modal,
pengiriman ulang tanpa duplikasi, rollback, hak akses, dan pemulihan lingkup.
UI mempertahankan payload/ID asli saat timeout serta menghapus tombol pemulihan
setelah pengiriman ulang berhasil.
