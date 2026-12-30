glib 0.18.5: crates.io archive SHA256 233daaf6e83ae6a12a52055f568f9d7cf4671dabb78ff9560ab6da230ce00ee5.
MIT license and COPYRIGHT included. Only source change: backport
https://github.com/gtk-rs/gtk-rs-core/pull/1343 in src/variant_iter.rs
for RUSTSEC-2024-0429. GTK3 requires the 0.18 API; remove this patch when
the Linux dependency tree supports glib >= 0.20. Keep the original version.
