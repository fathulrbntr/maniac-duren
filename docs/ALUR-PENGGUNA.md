# Alur pengguna Maniac Duren

Pilih toko aktif dan pastikan akun memiliki hak akses yang sesuai. Menu yang terlihat mengikuti hak akses. Mode demo dipakai untuk latihan; keluar dari demo sebelum mencatat kegiatan sebenarnya.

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

## Wholesale di menu Transfer Stok

Admin membuka **Transfer Stok → ⋯ → Nota wholesale**, memilih cabang asal
dan mengisi data pembeli serta pengantar. Di **Scan barang**, gunakan scanner,
ketik barcode lalu tekan **Tambah**, atau pilih **Aktifkan kamera**.

- Pindai label 26 digit setiap buah. Produk, batch, jumlah butir dan berat muncul
  otomatis. Buah dari batch yang sama digabung. Isi harga khusus per kg atau per butir.
- Buka **Scan baru** untuk menghapus label yang salah sebelum menyimpan.
  Buah yang sudah terjual, sedang dipesan, atau berada di cabang lain ditolak.
- Untuk barang satuan, barcode master atau SKU memilih batch tersedia menurut
  FIFO. Setiap scan pcs atau porsi menambah satu. Isi jumlah untuk kg, g atau ml.
  **Pilih produk manual** tetap tersedia untuk barang yang belum dipindai.
- Tekan **Simpan** untuk memesan barang. Toko memeriksa daftar buah yang sudah
  masuk, tanpa wajib mengulang scan. Toko tetap bisa mengoreksi daftar selama
  penyiapan, menambah scan pada batch di nota dan mengonfirmasi jumlah fisik
  setiap batch nonbuah. Untuk batch baru, admin bisa mengedit nota saat penyiapan.

Setelah toko menyelesaikan penyiapan, admin menerbitkan invoice
dengan pilihan **Bayar langsung** atau **Gantung invoice / piutang**. Penyerahan
barang mengurangi stok dan mencatat omzet serta HPP sekali. Pembayaran sebagian
atau pelunasan berikutnya tetap dicatat pada invoice yang sama.

Pembayaran diterima oleh **cabang asal stok** dan ikut **setoran ke PT. Altara
Rasa Nusantara**. Kewajiban setoran hanya bertambah sebesar uang yang sudah
diterima, sesuai tanggal pembayaran. Invoice yang belum dibayar masih menjadi
piutang; pelunasan tidak menambah omzet atau HPP lagi. Halaman setoran memisahkan
penerimaan wholesale dan penerimaan retail, sedangkan saldo PT bertambah saat
cabang mencatat setoran yang benar-benar telah masuk ke rekening PT.

Jika penyimpanan belum terkonfirmasi, gunakan **Coba lagi** pada nota yang sama.
Jangan membuat pembayaran pengganti. Invoice hanya dapat dibatalkan sebelum
dibayar dan sebelum barang diserahkan. Pembatalan setoran hanya membatalkan
catatan yang keliru; bukti dan riwayatnya tetap ada.

## Reject setelah penerimaan

Di beranda toko atau halaman penerimaan, buka **Catat atau olah reject** sesuai
akses akun. Scan buah dari satu batch, isi hasil aktual Durpas/Coral dan bukti foto
buah serta setiap hasil positif, lalu selesaikan. Server mengurangi buah asal
dan memasukkan hasil olahan ke inventory beserta modalnya dalam satu transaksi.
Seluruh hasil nol dicatat sebagai waste. Buah layak pada batch yang sama tetap
dapat dijual. Reject lama yang sudah dipisahkan dilanjutkan melalui **Olah reject**
tanpa mengurangi stok buah asal untuk kedua kalinya.

## Fungsi menu

| Kelompok               | Menu          | Fungsi                                             |
| ---------------------- | ------------- | -------------------------------------------------- |
| Utama                  | Dashboard     | Ringkasan kinerja dan pintasan                     |
| Utama                  | Kasir         | Keranjang, member, pembayaran, struk               |
| Utama                  | Shift kasir   | Buka/tutup dan rekonsiliasi shift                  |
| Utama                  | Dapur         | Menangani antrean pesanan                          |
| Inventory              | Product       | Master, varian, harga, foto, dan pengaturan produk |
| Inventory              | Stok          | Penerimaan, saldo, dan riwayat stok                |
| Inventory              | Reject        | Catat reject, olahan, waste, dan riwayat batch     |
| Produksi               | Resep         | Kebutuhan bahan dan hasil resep                    |
| Produksi               | Produksi      | Pemakaian bahan dan hasil aktual                   |
| Laporan & Administrasi | Laporan       | Penjualan, biaya, stok, batch, dan ekspor          |
| Laporan & Administrasi | Admin Dokumen | PO, pembelian, invoice, surat jalan, kop surat     |
| Manajemen              | CRM           | Member, persetujuan komunikasi, dan aturan poin    |
| Manajemen              | Diskon        | Pengaturan diskon dan kontrol persetujuan          |
| Manajemen              | Karyawan      | Akun, peran, akses toko, serta profil              |
| Manajemen              | Absensi       | Kehadiran dan jadwal kerja                         |
| Manajemen              | Toko          | Profil toko dan identitas struk                    |
| Manajemen              | Supplier      | Master supplier                                    |
| Pengaturan             | Pembayaran    | Metode yang aktif per toko                         |
| Pengaturan             | Perangkat     | Printer, timbangan, dan perangkat kasir            |
| Bantuan                | Panduan       | Petunjuk dalam aplikasi                            |

## Menjaga pencatatan tetap konsisten

- Barang yang sudah tersedia saat mulai memakai POS dicatat melalui **Back Office → Inventory → Stok awal**. Pilih cabang dan SKU, masukkan jumlah serta modal per satuan, lalu periksa total sebelum menyimpan. Buah dipindai per barcode; berat dan butir mengikuti label. Setiap pencatatan menjadi batch tersendiri, tanpa tagihan supplier atau pengeluaran baru. Jangan mencatat barang yang sama lagi sebagai penerimaan pembelian.
- Stok awal yang belum pernah dipakai dapat dibatalkan dengan alasan dari riwayatnya. Setelah barang digunakan, koreksi mengikuti transaksi asal atau stock opname sesuai kebutuhan; modal batch yang sudah dibukukan tetap tersimpan.
- Invoice dari penjualan mengambil transaksi yang sudah ada, bukan membuat penjualan baru. Dokumen pembelian baru dapat menambah stok; salinan penerimaan lama tidak boleh menambah stok lagi.
- Pembatalan penjualan mengikuti persetujuan, alasan, dan konfirmasi refund. Pembalikan poin dan stok mengikuti transaksi asal; periksa hasilnya sebelum mencoba ulang.
- Koreksi produksi/reject hanya boleh dilakukan sesuai saldo yang masih tersedia. Penyesuaian fisik bukan pengganti pembatalan transaksi asal.
- Saat koneksi terputus, gunakan proses coba lagi dengan payload yang sama. Jika tab tertutup, periksa riwayat sebelum membuat transaksi pengganti.
- `/menu/kelola.html` menyimpan draft menu lokal dan mengekspor JSON. Perubahan menu pelanggan belum otomatis mengikuti master POS.
