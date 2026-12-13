# OCR components

These files are bundled for local OCR and do not need a remote CDN.

- `tesseract.min.js`, `worker.min.js`: `tesseract.js` 7.0.0, Apache-2.0, https://github.com/naptha/tesseract.js. See `TESSERACT-JS-LICENSE.md` and the accompanying `.LICENSE.txt` files.
- The three self-contained LSTM WebAssembly builds come from [tesseract.js-core 7.0.0](https://www.npmjs.com/package/tesseract.js-core/v/7.0.0) under Apache-2.0. See `TESSERACT-CORE-LICENSE.txt`. Only one build runs per worker. Tesseract selects Relaxed SIMD, standard SIMD or the portable build using local feature detection.
- `eng.traineddata.gz`: `@tesseract.js-data/eng` 1.0.0 (`4.0.0_best_int`), npm package metadata declares MIT, https://github.com/naptha/tessdata. The npm package itself does not contain a separate license file. The upstream [tessdata documentation](https://github.com/naptha/tessdata/blob/gh-pages/README.md) describes this as an integerized version of Tessdata Best. The [Tessdata Best repository](https://github.com/tesseract-ocr/tessdata_best) licenses its data under Apache-2.0; the full Apache-2.0 text is included in `TESSERACT-CORE-LICENSE.txt`.

SHA-256 hashes of bundled files:

```
000c27d9cd0def655f77b36c72a389c0ab13793aa31cb4d7aab56d09c0afbc7e  tesseract.min.js
576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d  worker.min.js
eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680  tesseract-core-lstm.wasm.js
861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3  tesseract-core-relaxedsimd-lstm.wasm.js
c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38  tesseract-core-simd-lstm.wasm.js
45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91  eng.traineddata.gz
```

## Bundled JavaScript notices

The bundled worker includes components whose upstream license texts are provided in the [licenses](licenses/) directory: buffer (MIT), ieee754 (BSD-3-Clause), regenerator-runtime (MIT), and zlib.js (MIT). The accompanying .LICENSE.txt files retain the notices emitted by the upstream bundles. The core also depends on native upstream libraries; see [tesseract.js-core third_party](https://github.com/naptha/tesseract.js-core/tree/master/third_party) for its dependencies and notices.
