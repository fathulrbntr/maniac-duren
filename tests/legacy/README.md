# Modul historis untuk pengujian

Modul offline, page-cache dan batch lama hanya digunakan oleh regression test
aktif yang memeriksa kompatibilitas kontrak database. Keempat modul ini masih
mempunyai pemanggil; jangan menghapusnya karena nama atau versinya tampak lama.

Aplikasi aktif mempunyai antrean checkout offline149 di `pos/cashier/`, dengan
pengujian browser `checkout-outbox-browser.mjs` serta `checkout-upgrade-browser.mjs`.
Modul pada folder ini tidak boleh diimpor entry point produksi dan tidak disalin
ke output `dist/`. Wrapper browser dan UI batch historis tanpa pemanggil telah
dihapus; riwayatnya tetap tersedia dalam Git.
