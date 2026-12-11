# Vendored libraries

Minified bundles, checked in so the site has no build step and no third-party CDN at runtime.

| File | Library | Version | Licence |
| --- | --- | --- | --- |
| `hyparquet.js` | [hyparquet](https://github.com/hyparam/hyparquet), Parquet reader | 1.35.1 | MIT, © Hyperparam |
| `zarrita/zarrita.js`, `zarrita/lazy-*.js` | [zarrita](https://github.com/manzt/zarrita.js), Zarr v2/v3 reader | 0.7.7 | MIT, © Trevor Manz |

zarrita was bundled with esbuild using `--splitting`, so its blosc and zstd codecs sit in the
`lazy-*.js` chunks and only load if a store uses them. The site's stores use gzip, which does not.
