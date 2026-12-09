# Kasir online dan pemulihan koneksi

Aturan operasional 160: **dua atau lebih perangkat kasir dalam satu cabang dapat
berjalan saat online. Pembayaran berhenti ketika internet terputus.** Server
memeriksa stok dan menyimpan pembayaran sebelum POS menyatakan berhasil atau
membuka struk. Ketentuan ini menggantikan penerimaan pembayaran offline 149 untuk
transaksi baru; antrean pembayaran 149 yang sudah ada tetap dipertahankan.

## Alur pembayaran

1. Kasir membuka shift, memeriksa keranjang, lalu memilih metode pembayaran.
   Nontunai tetap memerlukan pemeriksaan pembayaran pada aplikasi atau EDC.
2. POS memvalidasi akun, cabang, harga, diskon, barcode, resep, dan shift. Permintaan
   dengan ID tetap disimpan atomik agar gangguan jaringan dapat dipulihkan.
3. Permintaan dikirim ke server. Selama menunggu, keranjang tetap ada dan permintaan
   belum menjadi pesanan lunas atau struk. Pembayaran baru pada perangkat yang sama
   ditahan sampai status permintaan ini jelas.
4. Setelah server mengonfirmasi ID, akun, epoch dan nominal yang sesuai, POS
   menampilkan keberhasilan, membersihkan keranjang, dan menyediakan struk.
5. Dua kasir yang memilih stok terakhir tidak dapat membukukannya dua kali. Server
   memeriksa stok di dalam transaksi yang sama dengan jurnal uang dan shift.

Saat server menolak karena stok sudah terpakai atau aturan bisnis lain, permintaan
berstatus **Ditolak server** dan tidak menjadi penjualan. Kasir dapat menutup
konfirmasi, memperbaiki keranjang, lalu membuat permintaan baru. ID yang ditolak
tersimpan di server sehingga pengiriman lama tidak dapat berubah menjadi penjualan
ketika stok bertambah. Penolakan tidak membuktikan pengembalian dana pada EDC atau
aplikasi pembayaran; periksa uang pelanggan bila sudah diterima di luar POS.

## Internet putus atau respons hilang

Jika POS mendeteksi koneksi putus sebelum mengirim, pembayaran diblokir. Keranjang
masih dapat diperiksa. Setelah koneksi pulih, perbarui data dan lanjutkan pembayaran.

Jika koneksi putus sesudah permintaan dikirim, statusnya **belum terkonfirmasi**.
Server mungkin telah menyimpan transaksi meskipun balasannya tidak sampai. POS
mempertahankan ID dan payload, menampilkan antrean, dan mengirim ulang permintaan
yang sama. Jangan menagih ulang atau membuat ID baru untuk melewati status tersebut.
Balasan ulang tidak menggandakan pesanan, stok, jurnal uang, atau entry shift.

Penolakan final hanya diakui dari konfirmasi server yang sesuai. Timeout, sesi
berakhir, hak akses berubah, atau kegagalan membaca respons tetap memerlukan
pemulihan atau pemeriksaan. Tidak ada struk lunas untuk permintaan online yang
belum dikonfirmasi.

## Pendaftaran perangkat

Setiap perangkat disiapkan saat kasir membuka POS dengan shift aktif dan koneksi
tersedia. Jika persiapan perlu diulang, **Aktifkan perangkat kasir** tersedia
di panel shift. Saat siap, **Perangkat kasir** di panel yang sama membuka catatan
transaksi perangkat. Peringatan pembayaran yang butuh perhatian menyediakan
tombol **Lihat transaksi**. Perangkat mempunyai ID dan rahasia acak tersendiri; server memeriksa bukti
tersebut bersama izin akun dan cabang. ID yang terlihat di data bukan pengganti
bukti perangkat atau login.

Beberapa perangkat bisa terdaftar pada cabang yang sama. **Perangkat kasir → Lepas
perangkat ini** hanya melepas perangkat yang digunakan; kasir lain tetap aktif.
Pelepasan ditahan bila akun mana pun di browser tersebut masih mempunyai pembayaran
tertunda pada backend, cabang dan epoch yang sama. Pergantian kasir memakai akun
serta shift masing-masing, dengan kredensial perangkat bersama di browser tersebut.

## Pemulihan antrean versi 149

Pembayaran yang sudah disimpan oleh versi 149 mungkin telah diterima pelanggan
sebelum server mengakuinya. Pembaruan tidak menghapus atau mengubah ID, payload,
nominal, shift, resep, dan barcode pada catatan tersebut. Setelah perangkat online
terdaftar, aplikasi mengirim bukti baru di envelope sementara payload lama tetap
utuh. Server memeriksa terminal lama, epoch, akun, shift serta aturan transaksi.

Antrean milik akun lain tetap privat. Masuk kembali menggunakan akun asal untuk
memulihkannya. Shift yang telah ditutup atau data yang sudah direset memerlukan
pemeriksaan Back Office; catatan lama tidak dipindahkan ke shift/epoch baru.
Identitas perangkat 149 tidak mempunyai bukti kriptografis historis di server,
sehingga audit tidak mengklaim dapat membuktikan asal perangkat dari ID lama saja.

## Pembaruan aplikasi dan batas verifikasi

Selesaikan transaksi aktif, pastikan antrean terkonfirmasi, lalu buka kembali POS
agar perangkat memakai frontend 160. Backend 160 menolak pembayaran baru dari
frontend lama tanpa bukti perangkat. Tab versi lama yang sudah offline tidak dapat
diubah dari jarak jauh; buka kembali dan verifikasi status kasir online sebelum
melayani pembayaran pada perangkat tersebut.

IndexedDB ditingkatkan dari versi 1 ke 2 tanpa menghapus catatan, snapshot atau
identitas lama. Tab yang sedang memakai database versi lama menerima pemberitahuan
perubahan versi dan harus dibuka kembali. Jangan menghapus data browser selama ada
antrean. Snapshot lebih dari 12 jam tetap harus diperbarui; stok, harga dan izin
akhir selalu diperiksa server.

Tutup shift, logout biasa, pergantian demo dan pelepasan perangkat menunggu antrean
aktif terselesaikan. Browser yang ditutup paksa akan memulihkan permintaan saat
dibuka dengan perangkat, browser, backend, dan akun yang sama. Catatan dapat diunduh
melalui **Perangkat kasir → Unduh catatan**; ekspor tidak berisi rahasia perangkat.

Cetak ulang memakai transaksi terkonfirmasi yang sama dan tidak membuat pembayaran
baru. Cetak yang gagal atau dibatalkan tidak membatalkan transaksi server. Pengujian
browser/fixture tidak menggantikan pemeriksaan printer POS-80C, scanner, driver,
perangkat iOS, atau ketahanan penyimpanan saat perangkat mati mendadak.

## Pemilik kode

| Bagian                                                                  | Pemilik                                  |
| ----------------------------------------------------------------------- | ---------------------------------------- |
| Jurnal permintaan, metadata perangkat, snapshot dan upgrade penyimpanan | `pos/cashier/checkout-outbox.mjs`        |
| Validasi lokal, struk dan proyeksi setelah konfirmasi                   | `pos/cashier/checkout-local.mjs`         |
| Pengiriman, retry, kepemilikan perangkat dan pengaman sesi              | `pos/cashier/checkout-sync.mjs`          |
| Status, antrean, cetak ulang dan ekspor                                 | `pos/cashier/checkout-sync-ui.mjs`       |
| Penghubung aplikasi dan dispatcher RPC                                  | `pos/app.js`, `pos/data/mutations.mjs`   |
| Multi-perangkat, bukti, penolakan final dan konfirmasi                  | `database/checkout-device-proof-160.sql` |
