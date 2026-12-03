# Input stok awal dengan harga modal — patch 144

## Alur pengguna

Owner atau admin membuka **Back Office → Inventory → Stok awal**. Pilih lokasi,
tanggal, dan satu SKU, isi jumlah fisik beserta harga modal, lalu periksa totalnya
sebelum menyimpan. Form juga dapat dibuka dari keadaan stok kosong di Stock Opname.
Tidak ada menu sidebar baru.

Satu penyimpanan membuat satu batch. SKU yang sama boleh memiliki beberapa batch
berbeda, misalnya karena harga modal atau tanggal awalnya berbeda. Harga modal
diisi pada form stok awal; harga jual SKU tetap mengikuti pengaturan harga jual.
Supplier asli boleh dipilih, atau dikosongkan bila asal persediaan lama tidak
diketahui. Sistem tidak membuat supplier pengganti atau nota pembelian fiktif.

| Jenis barang          | Jumlah awal                                                                 | Dasar harga modal     |
| --------------------- | --------------------------------------------------------------------------- | --------------------- |
| Buah utuh, kg + butir | Scan setiap barcode tracking 26 digit; berat dan butir dijumlahkan otomatis | Per kg atau per butir |
| Barang satuan/bahan   | Jumlah dalam satuan stok SKU                                                | Per satuan stok SKU   |

Buah harus mempunyai label tracking yang belum pernah terdaftar dan belum digunakan
dalam draf penerimaan supplier. Satu label mewakili satu butir. Kode barang pada
label harus sesuai pemetaan SKU. Label yang sudah dibatalkan tetap menjadi bagian
riwayat dan tidak bisa dipakai untuk menambahkan persediaan lagi.

Harga modal wajib diisi, termasuk bila nilainya memang nol. Jumlah harus positif;
`pcs` dan `porsi` harus bulat. Harga maksimal dua desimal, jumlah maksimal enam
desimal, dan total modal dihitung server hingga dua desimal. Tanggal tidak boleh
melewati tanggal hari ini menurut WIB.

Contoh: dua buah dengan berat total 5 kg, modal Rp100.000 per butir, menghasilkan
nilai persediaan Rp200.000 dan modal batch Rp40.000 per kg. Basis harga yang diinput
tetap tersimpan agar pengguna dapat membaca kembali asal perhitungannya.

## Riwayat, pembatalan dan laporan

Sejak patch 145, owner/admin dapat mengubah supplier melalui **Back Office → Inventory → Stok awal → pilih batch → Edit supplier**. Koreksi berlaku pada stok batch dan turunannya. Riwayat menyimpan supplier sebelum dan sesudah koreksi. Dokumen transaksi menyimpan supplier pada waktu transaksi. Barcode buah stok awal dapat dijual meski supplier belum diketahui. Kesalahan pada batch yang belum
dipakai dapat dibatalkan dengan alasan, lalu dicatat ulang. Pembatalan menjaga
dokumen, jumlah awal, modal, dan barcode historis; saldo fisik menjadi nol dan jurnal
stok mencatat pembalikannya. Tidak ada penghapusan riwayat atau penggunaan ulang
identitas barcode.

Batch tidak dapat dibatalkan setelah pernah dijual, direfund, ditransfer, direject,
disesuaikan, atau diproses. Saldo yang kembali sama setelah suatu transaksi tetap
memiliki riwayat penggunaan. Selesaikan penyiapan pengiriman dan pesanan yang masih
menahan stok sebelum mencoba pembatalan. Server selalu memeriksa keadaan terbaru;
tombol pembatalan pada UI bukan otorisasi terakhir.

Stok awal menambah persediaan beserta nilainya. Pencatatan ini tidak menambah
penjualan, biaya pembelian periode berjalan, utang supplier, pembayaran supplier,
atau kas keluar. HPP terbentuk saat persediaan dipakai/dijual, berdasarkan modal
batch yang tersimpan. Transfer antarcabang mempertahankan modal batch, dan stock
opname menggunakan batch/barcode yang sama.

## Kontrak database dan aplikasi

RPC baru `public.pos_opening_stock_mutate(action,payload)` menerima:

```js
// Barang satuan
{
  id, storeId, date, productId, supplierId: null,
  costUnit: "pcs", unitCost: 1250, qty: 10, note,
  dataEpoch
}

// Buah
{
  id, storeId, date, productId, supplierId: null,
  costUnit: "butir", unitCost: 100000, barcodes: [/* label lengkap */], note,
  dataEpoch
}

// Pembatalan
{ id, openingId, expectedRevision, reason, dataEpoch }
```

Aksi bernama `opening_stock_create` dan `opening_stock_void`. `ctx.mutate`
menggunakan dispatcher bersama dan jurnal retry yang sama; ID dan payload tetap
dipertahankan saat koneksi terputus.

`pos_read()` mempertahankan rantai 143 dan menambahkan:

- `openingStockVersion: 144`.
- `openingStocks`: dokumen hanya untuk owner/admin yang memiliki akses Back Office
  dan keuangan. Record memiliki `id`, `lotId`, `storeId`, `productId`, `supplierId`,
  `kind`, `unit`, `date`, `qty`, `kg`, `pieces`, `costUnit`, `unitCost` yang diinput,
  `stockUnitCost` per satuan dasar, `totalCost`, `barcodes`, `note`, `status`,
  `revision`, identitas/waktu pembuat dan pembatalan, `voidEventId`, `remainingQty`,
  `remainingPieces`, dan `canVoid`.
- Metadata sumber pada batch asal yang sudah terlihat melalui reader lama:
  `kind: "opening"`, `openingStockId`, dan `openingStatus`. Metadata ini tidak
  menambahkan harga modal ke respons staf.

ID record sama dengan ID batch asal. Status awal `posted` dengan revisi 1;
pembatalan menghasilkan status `voided` dan revisi 2. `voidEventId` berisi ID
operasi pembatalan. Respons dan rekonsiliasi retry memeriksa record/event yang
sesuai sebelum menganggap penyimpanan berhasil.

## Asal stok dan keamanan

Tabel privat `md_supply.opening_stocks` memiliki RLS dan tidak dapat dibaca/ditulis
langsung oleh `anon` atau `authenticated`. RPC memeriksa akun aktif, izin Back
Office dan keuangan, lokasi, generasi data 142, ID operasi, validitas SKU, jumlah,
harga, dan barcode. Penguncian transaksi memakai kunci yang sama dengan penerimaan,
penjualan, transfer, opname, dan reset pemeliharaan.

Guard asal batch 122 kini menerima dua jalur tepercaya: nota supplier yang sah atau
dokumen stok awal yang sama dengan batch yang sedang dibuat. Jalur generic
`unit_receipt`/`product_save` tetap tidak dapat melewati aturan tersebut. Dokumen,
batch, barcode, dan jurnal stok dibuat dalam satu transaksi; kegagalan salah satu
validasi membatalkan seluruh operasi.

Supplier dibuat nullable pada batch buah, item penjualan buah, dan snapshot mutasi
agar persediaan awal yang asalnya belum diketahui tetap dapat beroperasi tanpa
supplier palsu. Nota supplier tetap memerlukan supplier yang sebenarnya. Jenis
dan satuan SKU yang sudah memiliki dokumen stok awal tidak dapat diganti sehingga
makna jumlah dan biaya historis tetap sama.

Harga modal tidak disimpan sebagai harga global SKU. `unit_cost` dan
`supplier_unit_cost` batch menjadi biaya per satuan dasar; dokumen menyimpan basis
dan harga input. Staf biasa tidak menerima dokumen bernilai uang, payload audit,
biaya jurnal, atau metadata harga tambahan. Wrapper mutasi 142 dan pengaturan
pembayaran 143 tetap utuh.

## Pemasangan dan verifikasi

Pasang `database/opening-stock-144.sql` setelah 143. Salinan Supabase identik berada
di `supabase/migrations/20261203045544_opening_stock_144.sql`. Pemasangan dapat
diulang dan tidak menjalankan reset. UI input baru dibuka setelah reader melaporkan
versi 144.

`tests/helpers/opening-stock-db.mjs` membangun fixture lengkap hingga 144 dengan
stok kosong secara default. Fixture juga menyertakan flag historis produksi
`cost_finalized DEFAULT true`. Opsi `{ install: false }` berhenti pada 143 untuk
memeriksa pemasangan awal.

`tests/opening-stock-db.test.mjs` mencakup biaya nol/negatif/kosong, batas jumlah,
barcode ganda dan salah SKU, retry, revisi, multi lokasi, seluruh role staf, keamanan
RPC, proyeksi biaya, reservasi, pembatalan buah/nonbuah, dan guard asal yang tetap
menolak penulisan generic. Fixture transaksi nyata menguji penjualan/refund,
transfer melalui nota dan scan tujuan, reject, serta opname untuk sumber dengan
supplier kosong. Penerimaan nota supplier normal juga diuji setelah 144.

Pengujian reset menggunakan **PGlite lokal sementara**, memeriksa bahwa dokumen
stok awal ikut dikosongkan, master dan karyawan tetap utuh, serta payload sebelum
reset tidak dapat dikirim ulang. Script reset pemeliharaan tetap terpisah dari
migrasi dan memerlukan otorisasi reset tersendiri; pemasangan fitur ini tidak
menjalankannya.
