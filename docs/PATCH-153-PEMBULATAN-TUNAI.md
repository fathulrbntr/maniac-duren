# Pembulatan tunai turun ke kelipatan Rp500

Pembayaran **Tunai** baru pada POS memakai total setelah seluruh diskon, kemudian
membulatkannya ke bawah ke kelipatan Rp500. Total yang sudah merupakan kelipatan
Rp500 tetap sama. Pembayaran QRIS, Transfer, Debit, dan metode nontunai lain tetap
memakai nominal persis setelah diskon.

| Total setelah diskon | Metode | Total dibayar | Pembulatan |
| -------------------- | ------ | ------------- | ---------- |
| Rp512.321            | Tunai  | Rp512.000     | −Rp321     |
| Rp512.500            | Tunai  | Rp512.500     | Rp0        |
| Rp512.999,90         | Tunai  | Rp512.500     | −Rp499,90  |
| Rp499                | Tunai  | Rp0           | −Rp499     |
| Rp512.321            | QRIS   | Rp512.321     | Rp0        |

Aturan berlaku juga ketika hasilnya nol: total tunai positif di bawah Rp500
menjadi Rp0. Barang tetap tercatat terjual dan keluar dari stok melalui alur
penjualan biasa. Tidak ada batas minimum tambahan yang mengubah aturan tersebut.

Untuk tagihan Rp512.321 dan uang diterima Rp600.000, total tunai menjadi
Rp512.000 dan kembalian Rp88.000. Struk, layar pelanggan, dan rekap memisahkan
**Pembulatan tunai** dari potongan promo. Mengganti metode pembayaran sebelum
menyimpan menghitung ulang total sesuai metode yang dipilih.

## Pencatatan dan perlindungan transaksi

Server menghitung ulang total dari harga dan jumlah yang sah, diskon tiap produk,
serta diskon transaksi yang telah disetujui. Rumus terakhir adalah
`floor(totalSetelahDiskon / 500) * 500`. Browser tidak menentukan nilai pembulatan
yang akan dibukukan oleh server.

Pesanan menyimpan `total` sebagai nominal akhir, `cash_rounding` sebagai penyesuaian
bertanda negatif atau nol, dan `cash_rounding_rule` bernilai `down500`. Nilai sebelum
pembulatan adalah `total - cash_rounding`. `subtotal`, rincian harga, dan data promo
tetap menyimpan nilai semula. Pelunasan pesanan lama yang belum dibayar memakai
total yang sudah tersimpan pada pesanan tersebut, tanpa mengambil harga terbaru.

Jurnal penjualan, ringkasan laci kasir, dan snapshot member memakai total akhir yang
sama. Void oleh owner mengembalikan total akhir sekali. Koreksi kondisi stok pada
patch 152 tidak menghitung ulang pembulatan atau mengulangi refund. Penjualan
buah langsung lama dan wholesale tetap memakai nominal dan alur masing-masing.
Penanda pembulatan baru ditolak pada jalur `sale`; invoice wholesale tidak memakai
penanda ini.

Retry mempertahankan ID operasi dan seluruh payload asli. Respons hilang tidak
membuat penjualan kedua. Transaksi tanpa penanda baru tetap memakai nominal
semula, termasuk pembayaran lokal yang tersimpan sebelum pembaruan dan baru
tersinkron sesudahnya. Pemasangan patch tidak menghitung ulang transaksi lama.

## Kontrak kompatibilitas

Server mengiklankan `cashRoundingVersion: 153` pada pembacaan lengkap. Frontend
baru hanya menambahkan `cashDown500: true` pada pembayaran Tunai baru melalui
`order_create` atau `order_pay` setelah kemampuan tersebut tersedia. Penanda yang
tidak ada berarti kontrak lama; nilai `false`, string, angka, atau `null` ditolak.
Penanda pada pembayaran nontunai juga ditolak.

Protokol antrean pembayaran tetap `checkoutVersion: 149`. Respons ringkas berisi
nominal akhir dan kedua field pembulatan pada order. Antrean membandingkan hasil
itu dengan transaksi lokal yang sudah disimpan. Perubahan akun, epoch, harga,
diskon, atau izin tetap tunduk pada pengaman yang sudah ada. Tidak ada jalur
fetch transaksi kedua dan tidak ada penggantian ID saat pemulihan.

Wrapper pembacaan mempertahankan `voidStockVersion: 152` dan penundaan snapshot
internal penerimaan pada patch 151. Jika fitur layar pelanggan wireless sudah
terpasang, validasi snapshot meneruskan field `rounding` bertanda negatif atau
nol; snapshot lama tanpa field tersebut tetap diterima. Pengaman pairing,
identitas kasir, dan whitelist field layar pelanggan tetap berlaku.
Field pembulatan tetap disembunyikan dari respons gudang dan pelayanan yang
sebelumnya tidak boleh membaca nominal transaksi.

## Pemasangan

Pasang `database/cash-rounding-down500-153.sql` **setelah patch 152**, atau gunakan
salinan CLI
`supabase/migrations/20261205031259_cash_rounding_down500_153.sql` sesuai riwayat
migrasi proyek. Gunakan salah satu jalur pemasangan.

Migrasi menambah metadata dan memperbarui titik perhitungan dalam mesin yang
sudah ada. Pemasangan tidak membuka shift, membuat penjualan, mengubah stok,
mengulang pembayaran, atau mereset data. Penguncian transaksi tetap memakai
pengaman global yang sama dengan checkout dan penerimaan. Bila pemasangan belum
mendapat kunci dalam batas waktu, transaksi migrasi dibatalkan; jangan mengganti
langkah tersebut dengan reset.

Perangkat yang masih menjalankan versi lama dapat menyelesaikan transaksi memakai
nominal awalnya. Data pembayaran yang sudah masuk antrean dipertahankan persis.
Pemakaian aturan baru dimulai dari pembayaran baru pada frontend yang sudah
membaca kemampuan 153.

## Pengujian

`tests/cash-rounding-db.test.mjs` memakai rantai SQL lengkap sampai 152 sebelum
memasang 153. Pemeriksaan mencakup pemasangan ulang tanpa perubahan nominal/stok,
retry sebelum dan sesudah pembaruan, kehilangan respons, penggantian metode,
penanda tidak sah, kas kurang, izin dan epoch, diskon berlapis, kelipatan tepat,
total nol, pelunasan harga lama, refund owner dan koreksi 152. Pemeriksaan juga
memastikan penghematan snapshot 151, hak akses helper, serta whitelist layar
pelanggan wireless tetap bekerja.

Tes model, tampilan, antrean, laporan, dan browser melengkapi pemeriksaan alur
pembayaran baru serta pembayaran tertunda saat versi server berubah. Verifikasi
fixture tidak menggantikan pemeriksaan keluaran fisik printer pada perangkat
kasir yang dipakai toko.
