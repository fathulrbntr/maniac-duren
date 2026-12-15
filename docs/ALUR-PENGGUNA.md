# Alur pengguna Maniac Duren

Pilih toko aktif dan pastikan akun memiliki hak akses yang sesuai. Menu yang terlihat mengikuti hak akses. Mode demo dipakai untuk latihan; keluar dari demo sebelum mencatat kegiatan sebenarnya.

## Chatroom karyawan

Buka [Chatroom](https://maniacduren.com/chatroom) dan masuk dengan akun POS sendiri.
Pilih **Chat baru** untuk mencari rekan kerja atau **Buat grup** untuk memberi
nama grup dan mencentang anggotanya. Semua karyawan aktif dapat berkomunikasi
lintas cabang. Pembuatan grup menjadikan pembuatnya admin. Melalui judul grup,
admin dapat menambah dan mengeluarkan anggota. Anggota baru dapat membaca
riwayat grup. Anggota yang keluar kehilangan akses ke riwayat dan lampiran.

Tekan ikon klip untuk memilih satu foto (JPG, PNG, WebP) atau video (MP4, WebM,
MOV) hingga 25 MB. Tambahkan keterangan jika perlu, lalu tekan ikon kirim.
Ketuk foto untuk memperbesar atau **Putar video** untuk memuat video.
Jika konfirmasi terputus, kirim ulang pesan yang sama tanpa mengubah isinya.
Gunakan tombol keluar di samping nama Anda sebelum menyerahkan perangkat.

## Urutan kerja harian

1. **Persiapan:** periksa toko, produk/varian, supplier, resep, akun karyawan, metode pembayaran, serta printer/timbangan bila dipakai.
2. **Admin dan cabang.** Admin membuka nota supplier. Cabang menerima dan memindai barang sesuai nota. Untuk transfer antarcabang atau wholesale, admin membuka dokumen dan toko asal menyiapkan barang. Admin mengatur harga jual per cabang.
3. **Penerimaan toko.** Buka surat jalan di **Terima kiriman**, scan barcode, periksa jumlah, lalu konfirmasi penerimaan lengkap. Barang masuk ke stok cabang tujuan. Penjualan dan pencatatan reject dapat dilakukan sejak stok masuk.
4. **Buka kasir:** buka shift untuk akun dan toko aktif, isi modal awal. Penjualan memerlukan shift aktif. Tombol contoh dokumen demo juga meminta shift demo dibuka terlebih dahulu.
5. **Penjualan:** pilih barang/varian dan jumlah; untuk buah masukkan atau scan barcode agar produk, berat, dan batch mengikuti label. Pilih member bila ada. Periksa harga, diskon yang disetujui, metode bayar, dan nominal sebelum menyimpan. Pembayaran nontunai mengikuti konfirmasi yang diminta layar.
6. **Struk/dapur:** cetak atau buka kembali struk transaksi yang berhasil. Pesanan yang membutuhkan dapur mengikuti antrean dapur. Kegagalan cetak tidak berarti penjualan perlu dibuat ulang.
7. **Void:** kasir memilih **Ajukan void**, mengisi alasan dan kondisi barang. Transaksi tetap berlaku selama **Menunggu owner**. Owner membuka **Beranda → Permintaan void** atau **Diskon & Persetujuan**, lalu memilih **Setujui & selesaikan void** atau **Tolak permintaan**. Kasir tidak dapat menyelesaikan void sendiri, termasuk setelah persetujuan lama.
8. **Tutup kasir:** periksa transaksi, pengembalian, kas aktual, dan selisih shift. Laporan memuat aktivitas sesuai filter toko/periode dan akses akun.

Setelah pembaruan 160, dua perangkat kasir dapat bekerja bersamaan di cabang yang
sama ketika online. Setiap akun tetap membuka shiftnya sendiri. Pembayaran baru
berhenti ketika internet putus; keranjang tetap tersedia. Struk dan keberhasilan
pembayaran baru ditampilkan setelah konfirmasi server. Jika balasan hilang,
periksa transaksi yang sama dan jangan menagih pelanggan lagi. Penolakan stok
yang sudah dikonfirmasi server mempertahankan keranjang untuk diperbaiki.

Untuk transaksi yang sudah dibayar, owner memastikan pembayaran benar-benar sudah
dikembalikan sebelum menyetujui void. POS mencatat pengembalian sesuai metode
pembayaran transaksi dan shift kasir pengaju yang tersimpan saat permintaan dibuat.
Owner tidak perlu membuka shift sendiri untuk meninjau permintaan kasir. Jika shift
pengaju sudah ditutup, kasir membuka shift baru dan mengajukan ulang. Pengajuan lama
tidak dapat membebankan refund ke shift baru tanpa permintaan pengganti.

Persetujuan owner menyelesaikan pembatalan, catatan refund, pengembalian stok yang
layak, dan pembalikan poin dalam satu proses. Penolakan mempertahankan transaksi.
Jika koneksi terputus saat pengiriman, gunakan **Coba lagi** dengan permintaan yang
sama atau perbarui status. Riwayat void menyimpan alasan, pengaju, owner, dan tanggal
keputusan. Lihat [alur dan pengaman void](POS-OPERASIONAL-CEPAT.md).

## SKU di Master Barang

Saat menambah barang, isi nama, pilih kategori dan jenis barang. Kolom SKU
terisi otomatis. Untuk durian, POS memakai format `MD-VARIETAS-PRODUK`.
Misalnya, Durian Monthong menjadi `MD-MONTHONG-BUAH`, Coral Monthong menjadi
`MD-MONTHONG-CORAL` dan Daging Durian Monthong menjadi `MD-MONTHONG-DAGING`.
Untuk Durpas, tulis berat di nama atau varian. **500 gr** menghasilkan
`MD-MONTHONG-DP500` dan **1 kg** menghasilkan `MD-MONTHONG-DP1KG`.

Barang lainnya tetap mengikuti nama, kategori dan jenis, misalnya
`MD-ES-DURIAN-MINUMAN-MENU`. Jika kode sudah dipakai, POS menambahkan
`-2`, `-3`, dan seterusnya.

Untuk memakai kode sendiri, ketik di kolom SKU. Kosongkan dan tinggalkan kolom
untuk memakai kode otomatis lagi. Untuk varian, tekan **Susun** setelah
mengubah pilihan. SKU barang yang sudah disimpan tetap sama saat nama diubah.

## Nota transfer dan wholesale

Di **Transfer Stok** (Back Office) atau **Siapkan transfer** (Toko), pilih
**Transfer Stok** untuk kiriman antarcabang atau **Wholesale** untuk penjualan
ke pembeli. Tombol **+ Buat nota** mengikuti pilihan admin. Buka baris nota
untuk melihat detail dan tindakan yang tersedia. Di tab transfer, cari nomor
nota, cabang atau pengirim melalui **Filter**. Surat jalan memiliki filter sendiri.
Pada tab Wholesale, **Tagihan** menampilkan sisa yang belum dibayar dan **Lunas**
menampilkan nilai invoice yang sudah lunas. Periode mengacu pada tanggal terbit.
Nota dalam proses tetap terlihat saat invoice difilter.

Arsip **Dokumen distribusi lama** hanya muncul jika ada dokumen distribusi
gudang. Nota wholesale dari cabang tetap berada di tab **Wholesale**.

## Scan penerimaan supplier, penerimaan transfer dan Wholesale

1. Buka nota di cabang yang menangani barang. Saat kolom scan muncul,
   satu akun di satu jendela memegang sesi. Akun lain bisa mengerjakan nota
   berbeda. Untuk bergantian, tunggu antrean kosong lalu tutup pop-up.
   Di perangkat kedua, tekan **Ulangi**.
2. Pindai label satu per satu. POS langsung mengirim setiap barcode secara
   berurutan. Kolom scan tetap aktif selama menunggu jawaban. Jumlah dan
   berat terkonfirmasi hanya menghitung barang yang sudah tersimpan di server.
   Daftar barcode menampilkan 50 baris per halaman.
   Jika nomor label sudah dipakai, periksa label buah lalu tekan **Lewati**.
   Hanya scan yang ditolak yang dikeluarkan dari antrean. Scan berikutnya
   diproses otomatis. Jika penyimpanan belum terkonfirmasi, pilih **Ulangi**.
3. Jika halaman dimuat ulang di tab yang sama, POS membuka kembali nota dan
   memeriksa sesi ke server. Barcode yang sudah tersimpan tidak perlu dipindai
   lagi. Jika masih ada antrean, periksa jumlahnya lalu tekan **Lanjutkan**
   atau **Ulangi**.
4. Bila koneksi terputus, antrean tersimpan di perangkat. Masuk kembali
   dengan akun dan perangkat yang sama. Buka nota dan periksa antrean sebelum
   melanjutkan. Jangan hapus data aplikasi. Sesi terlepas paling lambat
   90 detik setelah konfirmasi sesi terakhir. Periksa antrean lama sebelum
   bergantian.
5. Tunggu konfirmasi semua barcode sebelum menyelesaikan penerimaan atau
   mengajukan Wholesale. Stok penerimaan dibukukan saat diselesaikan, sedangkan
   barang Wholesale keluar setelah persetujuan Back Office.

## Memeriksa penyiapan transfer

Jika penyimpanan atau pengajuan terputus, tekan **Periksa transaksi** di
pop-up penyiapan atau di halaman **Siapkan transfer**. Gunakan akun dan
perangkat yang dipakai untuk memindai. Periksa nomor nota dan jumlah barcode
sebelum mengonfirmasi pengiriman ulang. Sistem mengirim kembali permintaan
awal dengan ID yang sama. Scan tambahan tetap di formulir yang terbuka.

Jika Back Office sudah menerima daftar buah yang sama, perangkat mencocokkan
seluruh barcode dengan nota di server. Jika daftar berbeda, periksa bersama
Back Office. Jangan menghapus data aplikasi.

## Penyiapan wholesale di cabang

1. Admin membuka **Back Office → Wholesale → + Buat nota**, memilih cabang,
   pembeli dan pengantar, lalu mencari produk berdasarkan nama atau SKU.
   Isi **Harga jual** sesuai satuan produk. Kolom **Estimasi** boleh dikosongkan.
   Gunakan **+ Tambah produk** untuk menambahkan SKU lain dengan cara yang sama.
   Estimasi membantu toko menyiapkan barang dan bisa disimpan saat stok nol.
   Angka ini tidak mencadangkan stok atau menentukan nilai invoice.
2. Petugas stok atau owner memilih **Toko** dan cabang asal. Di **Wholesale**,
   buka nota **Disiapkan cabang**. Di bagian **Penyiapan barcode**, pindai
   label 26 digit setiap buah dengan pemindai atau kamera. Setiap scan yang tersimpan
   mencadangkan buah dan memperbarui berat serta jumlah butir. Hapus scan
   yang salah sebelum memilih **Ajukan ke admin**. Untuk produk nonbuah
   seperti Coral Bawor, masukkan jumlah aktual per SKU. Sistem memeriksa
   stok dan memilih batch FIFO secara otomatis. Jumlah aktual boleh lebih
   kecil atau lebih besar dari estimasi selama stok cukup.
3. Di **Back Office**, admin memeriksa berat aktual, batch, jumlah, harga dan
   total. Jika barang belum sesuai, pilih **Buka ulang penyiapan**. Jika sudah sesuai, pilih
   **Setujui & keluarkan barang**, tentukan **Bayar langsung** atau
   **Gantung invoice / piutang**, lalu konfirmasi. Stok cabang berkurang,
   penjualan dan HPP tercatat, invoice dan surat jalan terbit dalam satu
   transaksi. Cabang bisa langsung menyerahkan barang sesuai surat jalan.

Pembayaran diterima oleh **cabang asal stok** dan ikut **setoran ke PT. Altara
Rasa Nusantara**. Kewajiban setoran hanya bertambah sebesar uang yang sudah
diterima, sesuai tanggal pembayaran. Invoice yang belum dibayar masih menjadi
piutang. Pelunasan tidak menambah omzet atau HPP lagi. Halaman setoran memisahkan
penerimaan wholesale dan penerimaan retail, sedangkan saldo PT bertambah saat
cabang mencatat setoran yang benar-benar telah masuk ke rekening PT.

Jika penyimpanan belum terkonfirmasi, gunakan **Coba lagi** pada nota yang sama.
Jangan membuat pembayaran pengganti. Admin bisa membatalkan nota sebelum
menyetujui pengeluaran barang. Pembatalan setoran hanya membatalkan
catatan yang keliru. Bukti dan riwayatnya tetap ada.

## Reject setelah penerimaan

Di beranda toko atau halaman penerimaan, buka **Catat atau olah reject** sesuai
akses akun. Scan buah dari satu batch. Isi jumlah Durpas dan Coral, lalu tekan
**Foto** di setiap baris yang jumlahnya lebih dari nol. Isi **Keterangan buah
reject** (3–300 karakter) dan tambahkan foto buah asal di samping kolom itu.
Jika foto awal sudah tersedia, gunakan foto tersebut atau pilih penggantinya.
Tekan **Simpan hasil**. Server mengurangi buah asal
dan memasukkan hasil olahan ke inventory beserta modalnya dalam satu transaksi.
Seluruh hasil nol dicatat sebagai waste. Buah layak pada batch yang sama tetap
dapat dijual. Reject lama yang sudah dipisahkan dilanjutkan melalui **Olah reject**
tanpa mengurangi stok buah asal untuk kedua kalinya.

Jika hasilnya campuran, modal per kg Coral sebesar **20% dari modal per kg
Durpas** di semua cabang. Modal satu kemasan Durpas 1 kg sama dengan dua kemasan
500 gr sebelum pembulatan. Harga jual tidak memengaruhi perhitungan. Bila hanya
Durpas atau hanya Coral yang dihasilkan, seluruh modal buah menjadi modal hasil
tersebut. Berat hasil dan sisa tetap mengikuti timbangan.

## Fungsi menu

| Kelompok               | Menu        | Fungsi                                             |
| ---------------------- | ----------- | -------------------------------------------------- |
| Utama                  | Dashboard   | Ringkasan kinerja dan pintasan                     |
| Utama                  | Kasir       | Keranjang, member, pembayaran, struk               |
| Utama                  | Shift kasir | Buka/tutup dan rekonsiliasi shift                  |
| Utama                  | Dapur       | Menangani antrean pesanan                          |
| Inventory              | Product     | Master, varian, harga, foto, dan pengaturan produk |
| Inventory              | Stok        | Penerimaan, saldo, dan riwayat stok                |
| Inventory              | Reject      | Catat reject, olahan, waste, dan riwayat batch     |
| Produksi               | Resep       | Kebutuhan bahan dan hasil resep                    |
| Produksi               | Produksi    | Pemakaian bahan dan hasil aktual                   |
| Laporan & Administrasi | Laporan     | Penjualan, biaya, stok, batch, dan ekspor          |
| Manajemen              | CRM         | Member, persetujuan komunikasi, dan aturan poin    |
| Manajemen              | Diskon      | Pengaturan diskon dan kontrol persetujuan          |
| Manajemen              | Karyawan    | Akun, peran, akses toko, serta profil              |
| Manajemen              | Absensi     | Kehadiran dan jadwal kerja                         |
| Manajemen              | Toko        | Profil toko dan identitas struk                    |
| Manajemen              | Supplier    | Master supplier                                    |
| Pengaturan             | Pembayaran  | Metode yang aktif per toko                         |
| Pengaturan             | Perangkat   | Printer, timbangan, dan perangkat kasir            |
| Bantuan                | Panduan     | Petunjuk dalam aplikasi                            |

## Menjaga pencatatan tetap konsisten

- Barang yang sudah tersedia saat mulai memakai POS dicatat melalui **Back Office → Inventory → Stok awal**. Pilih cabang dan SKU, masukkan jumlah serta modal per satuan, lalu periksa total sebelum menyimpan. Buah dipindai per barcode; berat dan butir mengikuti label. Setiap pencatatan menjadi batch tersendiri, tanpa tagihan supplier atau pengeluaran baru. Jangan mencatat barang yang sama lagi sebagai penerimaan pembelian.
- Stok awal yang belum pernah dipakai dapat dibatalkan dengan alasan dari riwayatnya. Setelah barang digunakan, koreksi mengikuti transaksi asal atau stock opname sesuai kebutuhan; modal batch yang sudah dibukukan tetap tersimpan.
- Invoice dari penjualan mengambil transaksi yang sudah ada, bukan membuat penjualan baru. Dokumen pembelian baru dapat menambah stok; salinan penerimaan lama tidak boleh menambah stok lagi.
- Pembatalan penjualan mengikuti persetujuan, alasan, dan konfirmasi refund. Pembalikan poin dan stok mengikuti transaksi asal; periksa hasilnya sebelum mencoba ulang.
- Koreksi produksi/reject hanya boleh dilakukan sesuai saldo yang masih tersedia. Penyesuaian fisik bukan pengganti pembatalan transaksi asal.
- Saat koneksi terputus, gunakan proses coba lagi dengan payload yang sama. Jika tab tertutup, periksa riwayat sebelum membuat transaksi pengganti.
- `/menu/kelola.html` menyimpan draft menu lokal dan mengekspor JSON. Perubahan menu pelanggan belum otomatis mengikuti master POS.

### Menelusuri laporan

Di komputer, pilih jenis laporan di kolom kiri. Di ponsel, ketuk **Pilih laporan**. Baca angka dan tabel pada **Hasil laporan**. Untuk menelusuri transaksi atau jurnal pembentuknya, buka **Dokumen sumber** bila tersedia. Gunakan Filter untuk menentukan cabang dan periode, atau pilih Sejak awal untuk seluruh tanggal yang tersedia. Pada Batch supplier, periode mengikuti tanggal masuk batch dan jejaknya mencakup umur batch.

Klik tanggal atau kelompok untuk melihat dokumen yang membentuk angka tersebut. Pada daftar dokumen penjualan, klik nomor untuk membaca struk atau invoice. Di Arus kas, Jurnal arus kas mengikuti tanggal uang bergerak. Invoice dengan piutang menampilkan sisa tagihan pada akhir periode.

Excel mengambil seluruh halaman laporan terpilih beserta data sumber pada filter yang diterapkan. Untuk laporan selain Ringkasan, Cetak / PDF juga menyertakan data sumber. Pencarian di dalam rincian membantu menemukan baris di lembar tersebut. Excel menyimpan angka sebagai angka dan barcode sebagai teks.

Pada **Ringkasan**, akun dengan akses keuangan melihat laba atau rugi operasional, margin, dan pengeluaran per kategori. Pilih kategori untuk membaca bukti pengeluarannya. Buka **Rincian penjualan** untuk melihat kanal, pembayaran, kategori produk, dan diskon. Nilai laba mengikuti **HPP & Hasil** untuk cabang dan periode yang sama. Biaya yang belum lengkap ditandai pada laporan.

Cetakan Ringkasan memakai A4 tegak. Bagian pertama memuat laba rugi dan pengeluaran, lalu rincian penjualan dimulai pada halaman berikutnya. Jumlah halaman menyesuaikan banyaknya kategori. Dokumen transaksi dan bukti tersedia di layar dan pada ekspor Excel.
