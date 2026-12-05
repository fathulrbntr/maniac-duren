# Operasional cepat dengan transaksi tetap terlindungi

## Penerimaan

Scanner dapat menerima barcode berikutnya saat pengiriman sebelumnya masih
berjalan. Setiap label disimpan dahulu dalam antrean perangkat; indikator
**menunggu konfirmasi server** berbeda dari hasil yang sudah tersimpan.
Pengiriman berlangsung berurutan melalui dispatcher transaksi yang sama.
ID dan isi pengiriman yang belum pasti tidak berubah ketika dicoba ulang.

Tombol penyelesaian, pengubahan jumlah dan pergantian produk tertahan selama
antrean belum selesai. **Tutup, simpan antrean** mempertahankan catatan untuk
dilanjutkan dari dokumen, akun dan perangkat yang sama. Barang baru dibukukan
setelah konfirmasi penerimaan akhir berhasil. Antrean scan tidak menambah stok.

Barcode ditangani sebagai string. Scan yang sama tidak menjadi buah baru.
Penguncian antar-tab melindungi jurnal dan pekerja pengiriman. Sesi atau generasi
data berbeda tidak boleh meneruskan antrean lama. Penyimpanan perangkat yang
gagal tidak boleh dilaporkan sebagai scan berhasil atau dilewati saat selesai.

## Void dan koreksi kondisi barang

Kasir memilih kondisi barang secara eksplisit ketika meminta void. Owner
meninjau pilihan tersebut dan dapat memperbaikinya sebelum persetujuan.
Transaksi yang sudah selesai void menyediakan **Koreksi kondisi barang** bagi
owner. Alasan dan konfirmasi kondisi fisik diperlukan.

Koreksi hanya membalik bagian stok dan biaya barang yang sesuai. Refund, kas,
omzet pembatalan dan poin tidak dijalankan kedua kali. Jejak barcode, batch,
revisi dan penggunaan berikutnya diperiksa sebelum pembukuan. Riwayat menyimpan
kondisi lama, kondisi baru, alasan, akun dan tanggal. Bahan menu yang telah
dipakai bukan barang siap jual yang dapat dikembalikan.

## Data otomatis

Halaman kasir, inventory, master barang, penerimaan, nota supplier, riwayat dan
laporan yang memakai snapshot POS menerima pembacaan otomatis setiap sekitar
lima detik ketika tab terlihat, koneksi tersedia dan penyimpanan tidak berjalan.
Pembacaan yang terlambat setelah pergantian akun atau mutasi tidak boleh
menimpa hasil baru. Respons hanya memperbarui bagian data milik fitur; kolom
filter, draf, keranjang dan dialog tetap menggunakan node yang sama.

Beranda memperbarui nominal ringkasan beserta pasangan nama dan saldo cabang,
serta menampilkan tugas baru tanpa menunggu halaman dibuka ulang. Pilihan
cabang, menu, dialog dan grup tugas yang sedang terbuka tetap dipertahankan.
Laporan arus kas memakai RPC tersendiri dan tetap diperbarui melalui tombol
laporannya. Pembacaan otomatis bukan janji latensi jaringan waktu nyata.

## Cetak dan rekap harian

Pada aturan kasir 160, dua perangkat pada satu cabang menerima pembayaran saat
online dan menunggu konfirmasi server sebelum keberhasilan atau struk ditampilkan.
Internet putus menahan pembayaran baru dengan keranjang tetap tersedia.
Catatan yang belum mendapat balasan diperiksa memakai ID yang sama; status
tertunda bukan alasan meminta pembayaran pelanggan untuk kedua kalinya.

Pengaturan printer bawaan membuat dua salinan berlabel **SALINAN PELANGGAN**
dan **ARSIP KASIR** dalam satu pekerjaan cetak. Printer & Scanner menyediakan
pilihan satu atau dua salinan. Cetak ulang menggunakan transaksi yang sama dan
tidak menulis pembayaran atau stok baru. Logo yang belum siap setelah batas
singkat dilewati pada salinan cetak; rincian transaksi tetap dicetak.

**Rekap hari ini** di area kasir menampilkan rekap cabang menurut tanggal
WIB, rincian produk, jumlah per satuan, kg/butir buah, metode pembayaran, diskon
dan penjualan bersih. Hak akses menentukan semua kasir atau kasir sendiri.
Struk berjudul **Rekap penjualan kasir** dan menyebut sumber yang dapat dibaca
akun tersebut: transaksi kasir, serta penjualan langsung lama untuk pemilik/akun
laporan. Invoice grosir tidak termasuk, termasuk invoice yang sudah lunas.
Transaksi void tidak menjadi penjualan aktif. Rekap yang belum diperbarui atau
masih memiliki pembayaran lokal ditandai **SEMENTARA**. Mencetak rekap tidak
menutup shift dan tidak menjalankan settlement mesin EDC.

Browser tetap mengikuti dialog dan driver cetak perangkat. Peluncur cetak
otomatis Windows yang tersedia dapat mengurangi langkah dialog. Hasil cetak
fisik, margin driver dan pemotong kertas perlu diperiksa pada POS-80C outlet.

## Pembaruan saat operasional

Urutan pemasangan harus mengikuti kontrak migrasi. Pembaruan 160 mengharuskan
bukti perangkat yang tidak dimiliki klien 149: frontend baru dapat diterbitkan
dengan feature gate sebelum database 160 diaktifkan, lalu kasir membuka kembali
POS pada jeda transaksi. Setelah 160 aktif, klien lama ditolak untuk pembayaran
baru sampai diperbarui. Catatan pembayaran lama tetap dipulihkan dengan ID asal.
Tab lama yang sepenuhnya offline belum dapat menerima kebijakan baru sampai
perangkat tersambung dan memuat rilis baru.

Service worker menyimpan satu rilis aplikasi dan tidak memakai `skipWaiting`;
rilis baru tidak mengambil alih modul pada kasir yang sedang aktif. Selesaikan
pekerjaan, pastikan tidak ada antrean tertunda, lalu tutup seluruh tab POS dan
buka kembali untuk memakai rilis baru. Memuat ulang halaman tidak digunakan
sebagai mekanisme sinkronisasi data.

Jangan mereset data, menghapus penyimpanan browser, mengulang pembayaran atau
memindahkan stok secara manual untuk melewati timeout. Saat insiden, periksa
ID operasi dan konfirmasi server terlebih dahulu. Catatan yang tidak pasti
dicoba ulang dengan identitas sama; perubahan kode diuji pada fixture terpisah.
Waktu perbaikan bug bergantung pada sumber masalah dan validasi yang diperlukan.

## Pembulatan pembayaran tunai

Pembayaran tunai baru dibulatkan **turun ke kelipatan Rp500**, setelah diskon
produk dan diskon transaksi. Contoh: Rp512.321 menjadi Rp512.000. Bila pelanggan
memberikan Rp600.000, kembaliannya Rp88.000. Penyesuaian −Rp321 tercatat sebagai
**Pembulatan**, terpisah dari diskon promosi dan selisih kasir.

Pemilihan Tunai menampilkan total akhir dan penyesuaian sebelum konfirmasi.
Mengganti metode ke nontunai memulihkan nominal tanpa pembulatan. Kas yang
seharusnya, penjualan bersih, struk, rekap dan refund mengikuti nominal akhir
yang disimpan, tanpa membulatkan ulang saat cetak atau refund. Total yang sudah
merupakan kelipatan Rp500 tetap sama; total di bawah Rp500 menjadi Rp0.

Transaksi lama dan antrean pembayaran yang sudah disimpan mempertahankan ID,
metode serta nominal aslinya meskipun aplikasi atau database diperbarui. Fitur
baru dipakai setelah server mendukung patch153; pembaruan tidak mengubah
harga produk atau kuantitas stok.
