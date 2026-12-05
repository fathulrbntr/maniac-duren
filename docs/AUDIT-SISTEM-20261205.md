# Audit sistem Maniac Duren — 5 Desember 2026

## Status dokumen

**Patch telah dipublikasikan setelah persetujuan langsung pengguna dalam
[PR #74](https://github.com/fathulrbntr/maniac-duren/pull/74).** Dokumen ini memuat
hasil audit serta checkpoint sebelum rilis; status rilis terbaru dan bukti
deployment dicatat pada PR tersebut. Pada checkpoint publikasi, produksi telah
mempunyai 158–159, sedangkan 160–162 belum dipasang. Pengujian lokal dicatat
terpisah dari CI GitHub, merge, dan deployment.

Publikasi awal memakai commit `e5dee4e`, dengan tree
`ff77fc8aff35141368b6eb4968689d2c7867e10a` yang identik dengan commit lokal
teruji `fa018a4`. Koneksi GitHub dipakai karena Git HTTPS pada lingkungan kerja
tidak mempunyai kredensial. Persetujuan langsung pengguna menyelesaikan
penolakan publikasi oleh pemeriksaan persetujuan otomatis sebelumnya.

Pemeriksaan produksi pada tahap penyelesaian dilakukan secara baca saja. Pemasangan 158–159 sebelumnya mengubah definisi fungsi, hak tabel metadata, dan penanda versi; tidak menjalankan reset atau membuat transaksi operasional uji.

Sumber awal pemeriksaan adalah commit `96a0e895f479a65e203acdde290a4569e2625fcf` pada repository `fathulrbntr/maniac-duren`. Pemeriksaan mencakup sumber aplikasi, rantai SQL yang benar-benar terpasang, konfigurasi hak akses, log yang tersedia, pengujian regresi dengan fixture, serta rekonsiliasi agregat data produksi secara baca saja.

Audit menemukan bug nyata pada startup POS, wholesale, antrean pembayaran lintas akun, pembatasan data absensi, dan pengiriman ulang absensi. Perbaikan diarahkan ke jalur yang sudah dipakai. Pengujian tidak membuktikan bahwa seluruh kemungkinan bug, kondisi jaringan, atau perangkat fisik sudah tercakup.

## Keputusan lanjutan yang diimplementasikan

| Keputusan pengguna                                                           | Perilaku setelah rilis 160–162                                                                                                     |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Pembayaran wholesale masuk cabang lalu ikut setoran PT                       | Pembayaran aktual menurut tanggal penerimaan menambah kewajiban cabang; piutang belum dibayar tidak dihitung sebagai uang diterima |
| Dua kasir boleh bekerja saat online; pembayaran berhenti saat internet putus | Perangkat didaftarkan terpisah, pembayaran baru menunggu konfirmasi server, keranjang dipertahankan saat koneksi putus             |

Penerimaan wholesale tidak langsung menambah saldo PT. Saldo PT bertambah saat
setoran cabang dicatat. Pelunasan invoice tidak membuat omzet/HPP atau pengurangan
stok kedua. Wholesale nonbuah dan nota campuran memakai jalur Transfer Stok yang sama.

## Cakupan alur

| Area                      | Jalur yang diperiksa                                                                                    | Pemeriksaan utama                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Barang masuk              | Nota supplier → penerimaan cabang → scan buah/jumlah barang satuan → selesai → batch dan jurnal         | Supplier/lokasi, barcode unik, revisi sesi, berat/butir, kuantitas aktual, ongkir, HPP, rollback, retry                   |
| Barang keluar antarcabang | Estimasi Back Office → penyiapan toko → persetujuan → surat jalan → berangkat → scan ulang penerima     | Reservasi bersama, batch asal, stok asal/tujuan, penerimaan parsial, isolasi cabang, larangan pengiriman ganda            |
| Wholesale                 | Nota pada Transfer Stok → penyiapan barcode → invoice → bayar langsung/piutang → penyerahan → pelunasan | Hak pembuka nota, sumber cabang, harga dokumen, modal, stok aktual, ledger penjualan/HPP, sisa tagihan, pembayaran ulang  |
| Inventory                 | Batch buah/barang satuan, stok awal, stock opname, barcode dan jurnal                                   | Saldo tidak negatif, hubungan SKU/lokasi/batch, rekonsiliasi barcode, penyesuaian dengan asal dan persetujuan             |
| Penjualan/POS             | Keranjang → pembayaran → penyimpanan perangkat → sinkronisasi → stok/shift/struk                        | Harga cabang, diskon, pembulatan tunai, pembayaran, FIFO, identitas operasi, konfirmasi server, respons sesi lama         |
| Reject                    | Scan buah satu batch → hasil Durpas/Coral → bukti foto → selesai                                        | Foto sumber dan setiap hasil positif, berat/jumlah, asal modal, keluaran stok, total waste, rollback dan retry            |
| Transaksi/keuangan        | Penjualan/refund, shift, jurnal uang, setoran, petty cash, supplier, wholesale                          | Tidak ada pencatatan ganda, nominal akhir, sumber dana, tanggal, pemisahan piutang dan penerimaan                         |
| Permission                | Akun aktif → izin server → lokasi → RPC → data hasil                                                    | RLS, ACL tabel/fungsi, pemisahan owner/admin/cabang, owner untuk void, informasi yang benar-benar dikirim ke browser      |
| Akun dan sesi             | Login, refresh token, pembuatan akun, perubahan sesi                                                    | Token lama tidak menimpa sesi baru, service role hanya server, target akun dan epoch tetap terikat                        |
| Update/PWA                | Manifest aset, pemasangan cache, startup, versi aplikasi                                                | Cache aset statis, tidak memaksa reload transaksi, URL publik dan impor tetap dapat diresolusikan setelah folder dipindah |

## Temuan terkonfirmasi dan perbaikan

### 1. Modul POS berisi teks pemotongan output

**Prioritas kritis — menghalangi pemuatan aplikasi.**

Modul penghubung gudang mengandung teks literal `Warning: truncated output`, `Total output lines`, dan potongan `…37 tokens truncated…` di sumber Git awal. Teks tersebut bukan JavaScript yang valid. Modul yang mengimpornya dapat gagal dimuat sebelum fitur bisa digunakan.

Bagian rusak dipulihkan berdasarkan commit utuh sebelumnya `8cd79e4`, sambil mempertahankan perubahan wholesale yang memang dimaksudkan. Header serta deklarasi `progress`, `scanField`, dan pembukaan dialog dipulihkan.

Pemilik kode sesudah foldering: `pos/sistem/warehouse-ui.mjs`. Bukti verifikasi awal: pemeriksaan sintaks dan pengujian handler gudang kembali lulus.

### 2. Wholesale baru tetap ditolak sesudah patch 157

**Prioritas tinggi — penjualan keluar tidak dapat dimulai.**

Patch 132 masih menolak setiap `outbound_save` baru dengan pesan “Distribusi dinonaktifkan”. Patch 157 membolehkan sumber cabang pada lapisan berikutnya, tetapi tidak menghapus benturan guard terdahulu. Pemeriksaan definisi fungsi produksi mengonfirmasi kondisi yang sama.

Migrasi tambahan 158 mempersempit larangan distribusi lama sehingga nota wholesale cabang dapat melanjutkan jalur yang sudah ada. Otorisasi Back Office, lokasi, revisi, epoch, reservasi, pembukuan stok, penjualan, dan HPP tetap melewati mesin semula.

Regresi memasang seluruh rantai sampai 157, menunjukkan kegagalan asli, lalu memasang 158 dan menguji penyiapan, invoice, piutang, pembayaran sebagian/lunas, penyerahan, dan retry.

### 3. Wholesale cabang salah cakupan laporan dan klasifikasi penerimaan

**Prioritas tinggi — laporan cabang dapat menghilangkan transaksi yang sah.**

Pembacaan arus kas sebelumnya menyaring dokumen berdasarkan cabang tujuan. Wholesale tidak mempunyai cabang tujuan sehingga tidak masuk filter cabang asal. Di frontend, seluruh penerimaan wholesale juga dikategorikan sebagai distribusi.

Migrasi 158 memasukkan wholesale menurut cabang sumber dan memberi kategori khusus. `pos/transaksi/cash-flow.mjs` menampilkan bagian **Wholesale cabang**. Piutang, invoice, dan penerimaan dapat direkonsiliasi tanpa menggandakan omzet retail.

**Kebijakan penerimaan sudah diputuskan pengguna.** Migrasi 162 memasukkan
pembayaran wholesale cabang ke kewajiban setoran sesuai tanggal penerimaan.
Saldo PT tetap mengikuti setoran yang benar-benar dicatat. Form menyebut cabang
penerima, dan laporan memisahkan penerimaan retail, pembayaran wholesale, dan piutang.

### 4. Nota wholesale historis dari gudang dapat kehilangan jalur penyelesaian

**Prioritas sedang — risiko pada dokumen yang sudah ada.**

Patch 157 mewajibkan lokasi bertipe cabang untuk setiap dokumen wholesale, termasuk dokumen historis yang sah dengan sumber gudang. Migrasi 158 mempertahankan kewenangan lama untuk dokumen gudang yang sudah ada; pembuatan wholesale baru tetap mengikuti sumber cabang.

Editor mengikuti sumber nyata dokumen yang sedang dibuka dan mengunci pilihan sumber pada nota yang sudah ada. Aturan ini selaras dengan ketentuan server bahwa sumber nota tidak boleh diganti di tengah proses.

Pemilik kode: `pos/barang-keluar/outbound-ui.mjs` dan migrasi 158.

### 5. Akun berikutnya dapat melepas terminal saat pembayaran akun sebelumnya masih tertunda

**Prioritas tinggi — integritas pembayaran lokal.**

Identitas terminal berlaku untuk satu browser, tetapi jurnal pembayaran disimpan menurut backend dan akun. Sebelumnya, pelepasan terminal hanya memeriksa antrean akun yang sedang aktif. Setelah sesi kasir A berakhir dan kasir B masuk pada browser yang sama, antrean B yang kosong dapat meloloskan pelepasan meskipun pembayaran A belum tersinkron. Ada pula celah ketika pelepasan mendahului selesainya penyimpanan lokal yang sedang berlangsung.

Perbaikan memeriksa keberadaan operasi `pending` atau `review` lintas akun pada backend, terminal, cabang, dan epoch yang sama. Pemeriksaan hanya mengembalikan boolean; rincian transaksi akun lain tidak dibagikan. Web Lock bersama pada perangkat menyelaraskan penyimpanan pembayaran dengan transisi terminal.

Dua regresi perilaku gagal pada sumber awal dan lulus setelah perbaikan. Record tersinkron dan record epoch lama tidak menghalangi pelepasan. Payload, ID transaksi, dan skema IndexedDB tetap kompatibel.

Pemilik kode: `pos/cashier/checkout-outbox.mjs` dan `pos/cashier/checkout-sync.mjs`.

### 6. Akun dengan hak absensi saja menerima stok dan barcode

**Prioritas tinggi — pembatasan akses belum ditegakkan pada hasil pembacaan.**

Pemeriksaan baca mengonfirmasi bahwa akun berizin absensi saja masih menerima data stok, barcode, supplier, dan produk. Menyembunyikan menu Inventory belum membatasi isi respons server. Kegagalan yang sama direproduksi pada fixture lokal; identitas akun dan jumlah data produksi tidak diterbitkan dalam laporan ini.

Migrasi 159 menerapkan pembatasan pada hasil akhir pembacaan server. Akun tanpa izin operasional tetap menerima sesi, lokasi penugasan, profil sendiri, absensi sendiri, jam kerja, versi fitur, epoch, dan ID event absensi yang dibutuhkan untuk rekonsiliasi retry. Data operasional dikosongkan. Data fitur baru juga kosong secara bawaan untuk kelompok akun ini.

Akun staff yang memperoleh tambahan izin operasional sah tetap mendapatkan hasil sesuai kewenangan semula. Regresi membandingkan hasil lengkap 12 lingkup operasional sebelum/sesudah, termasuk owner, admin, kasir, gudang, cabang lain, staff berizin stok/jual/laporan/trace, kitchen, waitress, dan cutter.

Fungsi pembatas berada pada schema privat dan tidak diberi hak panggil kepada klien. Perubahan dilakukan pada pembaca aktif tanpa menambahkan lapisan wrapper historis baru. Konfigurasi memori pembacaan dan ACL dipertahankan.

### 7. Retry absensi yang sudah tersimpan gagal karena referensi nama fungsi lama

**Prioritas sedang — pemulihan koneksi dapat berhenti meskipun absensi sudah tercatat.**

Regresi absensi pada rantai lengkap menemukan `SQLSTATE 42P01`: “missing FROM-clause entry for table pos_mutate”. Definisi produksi juga menyimpan kondisi yang sama. Implementasi historis telah berganti nama menjadi `pos_mutate_v16`, tetapi pembanding aksi saat retry masih memakai `pos_mutate.action`.

Migrasi 159 mengganti referensi parameter tersebut dengan parameter posisi yang tidak berubah ketika fungsi diganti nama. Pencocokan ID, aksi, payload, dan aktor tetap berlaku. Retry masuk/pulang kembali berhasil tanpa menggandakan absensi; payload yang berubah atau aktor berbeda tetap ditolak.

### 8. Hak tabel metadata yang tidak dibutuhkan klien

Tabel versi schema masih memberikan hak `TRUNCATE`, `REFERENCES`, dan `TRIGGER` kepada `anon` dan `authenticated`. Tidak ditemukan kebutuhan browser untuk akses tabel ini; pembaruan versi dilakukan oleh pemasang migrasi.

Migrasi 159 mencabut hak klien yang tersisa. Ini merupakan pengurangan hak yang tidak diperlukan, bukan klaim bahwa eksploitasi melalui endpoint publik telah dibuktikan.

### 9. Unduhan launcher printer menunjuk file yang tidak diterbitkan

Tautan unduhan launcher Windows mengarah ke folder script pengembangan yang tidak disajikan pada deployment. Sumber yang masih digunakan dipindahkan ke `pos/perangkat/Maniac-Duren-Cetak-Otomatis.cmd`, lalu diterbitkan secara eksplisit pada `/pos/downloads/Maniac-Duren-Cetak-Otomatis.cmd`. Tautan perangkat diperbarui dan keberadaan aset diperiksa saat build. Kesesuaian driver dan printer fisik tetap memerlukan pengujian perangkat.

### 10. Deployment tidak menunggu keberhasilan pemeriksaan kode

Commit sumber awal memiliki deployment Vercel berstatus berhasil sementara workflow POS quality gate gagal. Kondisi ini memungkinkan sumber yang tidak lolos pemeriksaan diterbitkan.

Konfigurasi baru menjalankan `npm run verify && npm run build` di Vercel. Pemeriksaan mencakup sintaks, impor/aset, batas browser/server, manifest PWA, lint, format, serta regresi unit/DOM/database. Build menghentikan publikasi jika pemeriksaan tersebut gagal. GitHub tetap menjalankan browser suite secara terpisah; gerbang Vercel ini bukan pengganti hasil browser atau pengaturan perlindungan branch.

Preview pertama berhenti pada pemeriksaan format `vercel.json`; checkout Git
yang sama lulus pemeriksaan format lokal dan GitHub. Perintah deployment kini
menormalkan hanya file konfigurasi tersebut dengan Prettier yang sudah terkunci
sebelum seluruh gerbang `verify` dijalankan. Struktur dan nilai JSON tetap sama;
lint, format sumber, unit/database, dan build tidak dilewati.

## Hasil pemeriksaan produksi secara baca saja

Pemeriksaan ini tidak membuat transaksi uji, tidak mengubah stok atau saldo, dan tidak menjalankan reset.

### Konsistensi data

| Pemeriksaan                                                          | Hasil pada saat audit                                                                            |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Tabel aplikasi dengan RLS                                            | Aktif pada seluruh tabel aplikasi yang diperiksa                                                 |
| Stok batch buah/barang satuan negatif                                | 0                                                                                                |
| Barcode tanpa batch / berbeda SKU / berbeda lokasi dari batch        | 0 pada masing-masing pemeriksaan                                                                 |
| Batch dengan barcode tersedia                                        | Seluruh berat dan butir yang diperiksa cocok dengan saldo batch                                  |
| ID akun login yang terhubung ke lebih dari satu karyawan             | 0                                                                                                |
| Shift terbuka ganda untuk kasir dan cabang yang sama                 | 0                                                                                                |
| Persetujuan void yang diselesaikan akun bukan owner                  | 0 pada data yang diperiksa                                                                       |
| Penerimaan selesai tanpa identitas pembukuan                         | 0                                                                                                |
| Barcode terjual pada lebih dari satu pesanan aktif                   | 0                                                                                                |
| Barcode berstatus terjual tanpa pesanan aktif                        | 0                                                                                                |
| Baris penjualan aktif dengan barcode belum berstatus terjual         | 0                                                                                                |
| Pesanan, jurnal uang/stok, dan entry shift dengan relasi yang hilang | 0 pada pemeriksaan relasi yang dijalankan                                                        |
| Pesanan lunas tanpa entry penjualan / refund tanpa entry pembalikan  | 0                                                                                                |
| Selisih nominal entry shift terhadap total pesanan                   | 0                                                                                                |
| Penjualan dan jurnal uang                                            | Pesanan lunas, entry penjualan/refund shift, dan jurnal uang menghasilkan omzet bersih yang sama |
| Pembulatan tunai di luar rentang atau pembulatan pada nontunai       | 0                                                                                                |
| Reject yang diperiksa                                                | Tidak ada hasil melebihi input atau relasi proses aktif yang hilang pada data yang diperiksa     |
| Batch hasil reject yang diperiksa                                    | Tidak ada batch hasil hilang atau biaya negatif pada data yang diperiksa                         |

Nilai `paid` pada pembayaran tunai dapat lebih besar daripada total karena menyatakan uang yang diserahkan pelanggan. Hal itu tidak otomatis menjadi selisih atau penerimaan berlebih; pemeriksaan nontunai dan entry penjualan memakai nominal yang sesuai.

### Akses kasir

Akun kasir representatif diuji melalui transaksi SQL baca saja. Hasilnya hanya mencakup cabang penugasan serta profil sendiri. Tidak ditemukan batch, pesanan, atau barcode dari cabang di luar penugasan; harga modal produk dan modal batch tidak dikirim. Izin jual tersedia, sementara izin finance dan mutasi stok ditolak.

Pemeriksaan ini melengkapi regresi lokal. Hasil satu akun tidak menggantikan pengujian setiap kombinasi perubahan permission di masa depan.

### Performa dan log

Log yang tersedia menunjukkan timeout pada rantai pembacaan POS dan pengolahan JSON sebelum atau selama rangkaian perbaikan sebelumnya. Jendela log terbatas sehingga temuan historis tersebut tidak dapat dipakai untuk menyimpulkan kondisi sesudah perbaikan terbaru.

Sampel baca produksi pada lingkup owner dan kasir setelah patch sampai 157 berhasil. Pengukuran hanya mencakup eksekusi server, tanpa waktu Wi-Fi, transfer respons, render browser, atau cetak. Hasil bukan p95/p99 dan bukan uji beban. Respons lengkap owner masih menjadi perhatian ketika data bertambah. Jumlah log, waktu aktivitas, ukuran data, dan rincian operasional produksi disimpan dalam catatan privat.

### Pembacaan hasil advisor

Pemeriksaan security, performance, dan health berhasil dijalankan. Ringkasan penilaian untuk tindak lanjut:

- Fungsi `SECURITY DEFINER` yang menjadi pintu RPC resmi memerlukan pemeriksaan izin dan ACL sesuai kontrak aplikasi. Temuan advisor tidak berarti seluruh fungsi tersebut bocor atau harus dicabut sekaligus; fungsi khusus internal juga perlu dinilai berdasarkan jenis dan penggunaannya.
- Desain akses aplikasi menggunakan RPC yang dijaga, dengan RLS dan larangan akses tabel langsung bagi klien. Menambahkan policy permisif hanya untuk menghilangkan peringatan akan mengubah kontrak akses tersebut.
- Kebutuhan indeks pada foreign key dan indeks yang jarang dipakai perlu dinilai menggunakan pola query serta pengukuran. Temuan advisor saja tidak cukup untuk menambah atau menghapus seluruh indeks.
- Kebijakan keamanan Auth dan kapasitas koneksi memerlukan peninjauan konfigurasi lanjutan. Rincian konfigurasi produksi dan evaluasi keamanan yang belum selesai disimpan dalam catatan audit internal; audit ini tidak mengubah konfigurasi tersebut.

Rujukan advisor resmi: [fungsi SECURITY DEFINER](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable), [foreign key tanpa indeks](https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys), dan [proteksi password](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).

## Penataan kode

Pemisahan sumber mengikuti fungsi utama:

| Folder                              | Tanggung jawab                                                  |
| ----------------------------------- | --------------------------------------------------------------- |
| `web/`                              | Halaman publik, katalog/menu, editor katalog, dan aset web      |
| `pos/cashier/`                      | Kasir, keranjang, pembayaran, outbox, shift, diskon, settlement |
| `pos/barang-masuk/`                 | Nota supplier, penerimaan, penimbangan, antrean scan            |
| `pos/barang-keluar/`                | Nota transfer, penyiapan, pengiriman, wholesale                 |
| `pos/inventory/`                    | Inventory, batch, stok awal, stock opname                       |
| `pos/reject/`                       | Reject, hasil olahan, bukti foto, pemilihan barcode sumber      |
| `pos/transaksi/`                    | Arus kas, setoran, petty cash, pengeluaran, riwayat             |
| `pos/produk/`                       | Master SKU, harga cabang/modal, varian, kategori                |
| `pos/kitchen/`                      | Produksi dan proses dapur                                       |
| `pos/laporan/`                      | Ringkasan, laporan, dokumen, ekspor                             |
| `pos/karyawan/`                     | Akun/profil karyawan dan absensi                                |
| `pos/crm/`                          | Member dan loyalitas                                            |
| `pos/perangkat/`                    | Scanner, barcode, printer, label, layar pelanggan               |
| `pos/pengaturan/`                   | Profil toko dan metode pembayaran                               |
| `pos/sistem/`                       | Sesi, navigasi, koneksi, retry, penghubung alur bersama         |
| `pos/ui/`                           | Token dan komponen visual bersama                               |
| `pos/server/`                       | Implementasi endpoint server POS                                |
| `database/`, `supabase/migrations/` | Sumber SQL, dependensi historis, dan riwayat pemasangan         |
| `tests/`, `scripts/`, `docs/`       | Validasi, build/tooling, dan dokumentasi                        |

Pemindahan sumber harus diikuti pembaruan impor, tes, aset, manifest PWA, dan pemetaan build. URL publik yang sudah digunakan aplikasi serta endpoint server tetap merupakan kontrak yang harus diperiksa pada hasil build.

Sebanyak **214 berkas sumber dipindahkan** ke pemilik fiturnya. Build mempertahankan URL lama melalui pemetaan sumber, tanpa menambah dependensi atau menyimpan salinan runtime kedua di Git. Implementasi lima endpoint API berada di `pos/server/`, dengan adapter pendek pada `api/`.

Sebanyak **146 berkas lama yang tidak diperlukan dihapus** dari tree aktif: script staging/push/rollback sekali pakai, manifest pembersihan lama, panduan patch yang telah digantikan, fixture browser tanpa pemakai, dan font yang tidak dirujuk. Riwayatnya tetap tersedia dalam Git. Modul runtime aktif, tes perilaku yang digunakan, serta SQL yang menjadi dependensi tetap dipertahankan.

Riwayat migrasi dan wrapper database yang masih dipanggil tidak boleh dihapus hanya karena nama atau isinya tampak berulang. Inventaris dependensi mengonfirmasi bahwa sebagian fungsi historis tetap menjadi lapisan aktif. Penghapusan repository lain juga tidak termasuk hasil audit ini.

## Pengujian integrasi akhir

Pemeriksaan penuh memakai integrasi runtime pada commit `021bf18`. Tambahan
`338f221` dan `0726552` hanya menambah regresi browser wholesale dan mendaftarkannya
ke runner; sumber runtime dan versi shell tetap sama. Setelah tambahan tes,
pemeriksaan proyek, lint/format berkas tes, dan build kembali lulus.

| Kelompok                                           | Hasil terverifikasi                                                                            |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm run verify`                                   | Lulus: check, lint, format, dan **622 tes**, dengan 0 gagal, 0 dibatalkan, 0 dilewati          |
| Runner browser terintegrasi                        | Lulus dalam satu run gabungan: **33 suite**, 0 gagal, 0 terhalang                              |
| Browser wholesale sampai setoran                   | Lulus terpisah pada hasil build runtime yang sama; menjadi suite ke-34 dalam runner berikutnya |
| Transaksi serentak PostgreSQL 17.11                | Lima skenario overlap lulus; rincian dan batas cakupan dicatat di bawah                        |
| Sumber dan mirror migrasi 160–162                  | Ketiga pasangan identik menurut SHA-256                                                        |
| Pemeriksaan output publik dan batas browser/server | Lulus: URL lama, aset, tabrakan nama, impor terputus, dan pengecualian kode privat             |
| `npm run build`                                    | Lulus: 287 berkas publik dan 189 aset shell                                                    |
| `npm audit --audit-level=critical`                 | Lulus: 0 kerentanan dependensi pada seluruh tingkat yang dilaporkan                            |

Hasil subset terfokus tidak dijumlahkan lagi ke 622 tes penuh. Pengujian browser
dicatat terpisah karena memeriksa perilaku UI pada output deployment. Hasil ini
berasal dari lingkungan lokal, bukan CI GitHub atau deployment produksi.

Total **34 suite berbeda mempunyai hasil lulus**: 33 pada run gabungan, ditambah
satu suite wholesale yang dijalankan terpisah pada runtime dan hasil build yang
sama. Ini tidak dinyatakan sebagai satu pelaksanaan gabungan 34 suite. Runner
final sekarang memasukkan seluruh 34 suite untuk pemeriksaan berikutnya.

### Pemeriksaan pada infrastruktur rilis

[CI GitHub pertama, run 85](https://github.com/fathulrbntr/maniac-duren/actions/runs/47511224601),
meluluskan check, lint, format, 622 tes unit/database, dan audit dependensi.
Browser menghasilkan **32 lulus, 2 gagal, 0 terhalang**. Kedua kegagalan
direproduksi pada runtime yang sama:

- Tes outbox memeriksa registrasi terminal segera setelah shell/service worker
  tersedia, ketika registrasi masih berjalan. Request awal yang ditahan secara
  terkontrol mereproduksi assertion yang gagal. Tes diperbaiki dengan memeriksa
  keadaan setup, melepas request, lalu menunggu status siap sebelum melanjutkan;
  assertion RPC dan seluruh skenario transaksi tetap berlaku.
- Tes UI mengambil dua ukuran elemen secara terpisah saat stock-refresh dapat
  mengganti node antrean. Probe menghasilkan 27 pembacaan null dari 80 percobaan,
  sementara antrean baru terlihat. Pembacaan atomik dengan pemeriksaan kesiapan
  menghindari pemakaian node lama. Kontrol negatif tetap menolak jarak atau
  overflow yang salah.

Preview Vercel pertama gagal pada format konfigurasi sebagaimana dicatat pada
temuan deployment di atas. Hasil gagal tersebut tetap dicatat; kesiapan merge
ditentukan dari hasil CI dan preview pada commit perbaikan, bukan dari run 85.
Preview perbaikan pada commit `0033cde` kemudian berhasil dengan seluruh gerbang
`verify` dan build aktif. Status Ready dikonfirmasi pada deployment
`DtcyEPCd6nEzBsFvK54f1wv578tS`; ini masih preview, bukan bukti deployment produksi.

Browser wholesale menguji nota campuran, penyiapan oleh cabang, isolasi akun,
invoice piutang, penyerahan stok, penerimaan sebagian, lalu setoran cabang ke PT.
Invoice Rp146.000 yang belum dibayar tidak menambah kewajiban setoran. Penerimaan
Rp15.000 menambah kewajiban Rp15.000 dan mengurangi piutang menjadi Rp131.000;
sesudah disetor, sisa belum disetor kembali nol. Pendapatan Rp146.000 dan HPP
Rp104.000 tetap sama, tanpa jurnal penjualan atau pengurangan stok kedua.
Seluruh nominal tersebut adalah data fixture lokal.

### Riwayat pemeriksaan awal

Sebelum integrasi 160–162, pemeriksaan penuh menghasilkan 593 tes lulus.
Run browser awal menghasilkan 29/30; perbaikan fixture dan dua tambahan suite
kemudian memberikan hasil lulus untuk 32 suite berbeda. Angka historis tersebut
tidak ditambahkan ke hasil integrasi akhir.

Kegagalan browser awal berasal dari `cashier-shifts-browser.mjs` yang mencoba mengambil fixture dari URL `/tests/` setelah server tes memakai output publik `dist/`. Fixture sekarang dimuat oleh Node dan nilai datanya diberikan ke browser; seluruh assertion tetap berlaku, dan fixture tidak diterbitkan ke situs. Log run gabungan awal tidak diubah menjadi seolah-olah lulus.

Suite kitchen dan karyawan yang sebelumnya berada di luar runner utama juga diperiksa. Harness lama diperbarui mengikuti identitas sesi, shift, RPC aktif, navigasi, konfirmasi pembayaran, dan menu aksi karyawan. Assertion bisnis dipertahankan; pemeriksaan pembayaran sebelum konfirmasi serta rincian struk diperkuat. Kedua suite telah dimasukkan ke runner utama. Sesudah tambahan regresi kasir online dan wholesale sampai setoran, `npm run test:browser` mendaftarkan 34 suite.

Matriks UI mencakup 21 menu, delapan langkah viewport, dan dua tema, disertai dialog/form, permission, offline/retry, pembaruan kasir, penjualan/void, penerimaan, transfer, reject, laporan, barcode, serta struk. Ini adalah browser otomatis dengan fixture terisolasi, bukan bukti operasi perangkat fisik atau uji beban produksi.

Build akhir menghasilkan 287 berkas publik dan 189 aset shell offline dengan
versi shell `520091683c4d313734bf`. Aset shell menjaga halaman tetap dapat dibuka
saat offline; versi 160 tetap melarang pembayaran baru tanpa konfirmasi server.
Pemetaan output, batas browser/server, impor, dan manifest PWA lulus pemeriksaan.
Widget eksternal website tidak tersedia di lingkungan pengujian.

Regresi 159 membuktikan kegagalan lama sebelum perbaikan, pemasangan ulang yang aman pada fixture, tidak berubahnya data operasional saat migrasi, tidak berubahnya ACL/settings pembaca, larangan panggil helper, perubahan izin yang berlaku pada pembacaan berikutnya, pemeliharaan event absensi untuk retry, dan penundaan pembacaan khusus penerimaan yang tetap berfungsi.

## Verifikasi pemasangan database

Migrasi dipasang secara berurutan melalui jalur migrasi, lalu nama berkas CLI diselaraskan dengan identitas aktual berikut. Isi kedua berkas sama dengan SQL yang tercatat pada riwayat pemasangan.

| Fitur | Identitas migrasi terpasang                  | Hasil                                                        |
| ----- | -------------------------------------------- | ------------------------------------------------------------ |
| 158   | `20261205095250_wholesale_branch_repair_158` | Versi dan definisi wholesale/arus kas terkonfirmasi          |
| 159   | `20261205095257_attendance_read_access_159`  | Versi, pembatasan baca, retry absensi, dan ACL terkonfirmasi |

Pemeriksaan definisi menemukan keenam penanda/pola perbaikan masing-masing tepat satu kali, tanpa binding retry absensi yang lama. Atribut dan pengaturan pembaca tetap sesuai; helper baru tidak dapat dipanggil klien dan grant metadata yang tidak diperlukan sudah kosong.

Sepuluh pemeriksaan integritas setelah pemasangan semuanya menghasilkan nol masalah: stok negatif, hubungan barcode/batch/lokasi/produk, jurnal tanpa event, ketidaksesuaian cabang shift, dan ketidakcocokan nominal entry penjualan/refund. Delapan pemeriksaan lingkup akun absensi bernilai benar, mencakup data operasional kosong, profil/absensi sendiri, serta konteks dan event retry tetap tersedia.

Pembacaan ulang independen pada akun owner dan kasir berhasil. Owner tetap memperoleh konteks operasionalnya; kasir tetap terbatas pada cabang penugasan, profil sendiri, dan data tanpa modal. Seluruh tabel aplikasi mempertahankan RLS dan tidak memiliki grant CRUD langsung kepada klien. Pemeriksaan advisor security, performance, dan health selesai tanpa temuan critical atau kategori regresi baru dibanding sebelum pemasangan.

## Penyelesaian lanjutan 160–162

### Kasir online dan kepemilikan perangkat

160 mengganti batas satu perangkat dengan registrasi per perangkat. Rahasia
perangkat disimpan lokal per backend; server memeriksa hash dan membuang bukti
transport sebelum membuat event/ledger. Mengetahui ID perangkat tidak cukup
untuk mengirim pembayaran atau melepas pendaftarannya.

Niat pembayaran lokal belum ditampilkan sebagai lunas atau struk. UI menunggu
pengakuan server. Respons yang hilang dipulihkan dengan ID/payload yang sama.
Penolakan bisnis membatalkan seluruh efek transaksi dan mencatat hasil akhir
ID tersebut. Pengiriman tertunda dengan ID yang telah ditolak tidak dapat
berubah menjadi penjualan setelah stok diisi ulang, termasuk melalui jalur
RPC historis. Kasir dapat memperbaiki keranjang setelah penolakan terkonfirmasi.

Antrean lama, pergantian akun, dan upgrade IndexedDB dipertahankan. Bukti
kriptografis untuk perangkat 149 belum pernah tersimpan pada server, sehingga
pemulihannya tidak diklaim mempunyai bukti historis baru. Akun, terminal lama,
epoch, shift, dan payload asli tetap diperiksa.

### Wholesale nonbuah, modal, dan setoran

161 membuka nota barang satuan/campuran melalui validator dan mesin reservasi
yang sudah dipakai. Penyerahan menghitung stok/HPP satu kali. Laporan nonbuah
mengikuti rincian invoice terkunci dan jurnal pengeluaran stok.

162 menghubungkan pembayaran riil wholesale cabang ke ringkasan dan batas
setoran yang sama. Pengujian tambahan menemukan validator setoran lama menolak
`dataEpoch` sah dari wrapper 142; field tersebut kini diterima sesudah fence
memvalidasinya. Epoch basi dan tanggal/identitas buatan klien tetap ditolak.

Review juga menemukan laporan supplier mengabaikan asal bahan pada wholesale
hasil olahan. Atribusi kini memakai jejak biaya yang sama dengan penjualan POS,
termasuk asal satu pemasok dan campuran beberapa pemasok.

### Pemeriksaan transaksi serentak pada PostgreSQL

Pengujian memakai PostgreSQL 17.11 asli, dua koneksi authenticated yang benar-benar
overlap, dan observer yang memeriksa penantian lock. Urutan 160 → 161 → 162
berhasil dipasang pada cluster sementara. Lima skenario lulus:

1. Dua terminal memperebutkan unit terakhir: satu sukses, satu ditolak.
2. Dua terminal menjual barcode sama: satu sukses, satu ditolak.
3. Dua request dengan ID/payload sama: satu pembukuan dan pengakuan yang sama.
4. Dua produk berbeda pada cabang sama: keduanya sukses tanpa deadlock.
5. Transaksi dua cabang berbeda: keduanya sukses tanpa deadlock.

Setelah pengujian terdapat 7 pesanan, 7 event, 7 jurnal uang, 7 entry shift,
dan 7 pengakuan; dua penolakan final tetap ditolak setelah restock.
Tidak ada stok negatif atau bukti rahasia pada event/pengakuan/penolakan.
SQL160 yang diuji mempunyai SHA-256
`a60c6781b14389eb961ff47b8fbde87320c298bacc7abe5b3cc5713d583d7dc2`.
Pengujian integritas tersebut tidak mengukur kapasitas beban produksi.

## Batas verifikasi dan pekerjaan yang masih terbuka

1. **Bukti rilis dicatat terpisah.** CI pada head final, merge, deployment,
   dan pemasangan 160–162 mengikuti catatan rilis pada PR #74. Hasil lokal
   saja tidak membuktikan tahap-tahap tersebut telah selesai.
2. **Tab lama yang offline perlu diperbarui.** Aplikasi 149 yang sudah tersimpan
   pada perangkat lain tidak dapat menerima kebijakan baru tanpa tersambung dan
   memuat frontend 160. Selesaikan transaksi aktif, lalu buka kembali POS;
   jangan menghapus jurnal atau menagih ulang pembayaran yang belum pasti.
3. **Kapasitas beban produksi belum diukur.** Lima overlap PostgreSQL membuktikan
   integritas kasus tersebut. Advisory lock global masih menyerialkan mutasi,
   sehingga hasilnya bukan jaminan throughput banyak kasir/cabang.
4. **Retensi outbox lokal belum otomatis.** Record tersinkron tetap disimpan;
   pertumbuhan dan waktu pembacaan perlu dipantau.
5. **Printer dan perangkat fisik belum diuji langsung.** POS-80C USB, driver,
   pemotong kertas, scanner fisik, browser mati paksa pada perangkat toko,
   dan perilaku iOS memerlukan pemeriksaan perangkat tersebut.
6. **Payload pembacaan besar tetap perlu dipantau.** Respons owner yang besar
   tidak menjadi bukti kapasitas tanpa batas walaupun sampel baca berhasil.
7. **Identitas migrasi lama berbeda pada beberapa berkas.** Jangan menjalankan
   `db push` atau `migration repair` menyeluruh. Periksa versi terpasang dahulu;
   rilis ini hanya menambahkan 160–162 sesudah prasyarat 158–159.
8. **Perlindungan branch dan rekomendasi konfigurasi Auth belum diubah.**
   Gerbang build Vercel dan workflow GitHub tersedia, tetapi keberadaannya
   tidak membuktikan perlindungan branch telah aktif atau semua konfigurasi
   keamanan platform telah diselesaikan.

## Urutan rilis setelah persetujuan

1. Publikasikan branch audit ke `fathulrbntr/maniac-duren` dan jalankan CI GitHub
   pada commit yang akan digabung. Merge ke `main` hanya setelah pemeriksaan lulus.
2. Terbitkan frontend baru terlebih dahulu dan periksa endpoint serta versi shell.
   Frontend mempunyai gerbang fitur untuk transisi database 149 ke 160.
3. Pasang hanya migrasi tambahan 160 → 161 → 162 pada proyek Supabase
   Maniac Duren. Ketiga mirror identik dengan sumber SQL yang diuji; 158–159
   sudah terpasang. Jangan mengulang fondasi atau menjalankan reset.
4. Periksa versi terpasang, izin fungsi, akun representatif, dan integritas
   stok/jurnal secara baca saja. Verifikasi endpoint produksi dan pemulihan sesi
   tanpa membuat transaksi operasional uji.
5. Perangkat dengan tab lama perlu tersambung dan membuka ulang POS sesudah
   transaksi aktif selesai. Jangan memaksa reload ketika pembayaran belum pasti
   atau menghapus antrean lokal untuk mempercepat pembaruan.
6. Perbarui status dengan commit, hasil CI, dan bukti deployment yang benar-benar
   diperoleh. Keberhasilan lokal tidak menggantikan pemeriksaan setelah rilis.
