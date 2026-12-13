# visuallychess: Maia and Stockfish files for the CDN

This side branch holds only the big engine files the app downloads the first time someone plays Maia or uses
Stockfish, so that
[jsDelivr](https://www.jsdelivr.com) (the free CDN for open-source projects) can serve them instead of the
app's own host. The whole repository is too big for jsDelivr (it serves up to 50 MB per version); this branch
is about 22 MB. It never goes live: the site is served from `dist/` on `main`.

The app fetches the model and Stockfish from a fixed commit of this branch (see `src/cdn.js` on `main`), checks
their sha256, and falls back to its own copy in `dist/` if the CDN fails or sends anything else. The ONNX
runtime comes from the official `onnxruntime-web` npm package on jsDelivr (the same bytes); the copy here is a
spare. Stockfish is here because jsDelivr refuses the `stockfish` npm package (205 MB, over its 150 MB limit).

| File | sha256 | What |
| --- | --- | --- |
| `maia3-5m-q8.onnx` | `40f9d609cdde5677d49e1ae64a86dffe8cb6eb71b9ea5c6ce59b83b41c01c7b6` | Maia-3 5M model (CSSLab, University of Toronto; AGPL-3.0) with its weight matrices stored as int8 (`tools/quantize_maia.py` on `main`) |
| `stockfish-19-lite-single.wasm` | `ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de` | Stockfish 19 lite single-threaded (Stockfish developers, stockfish.js by Nathan Rugg; GPL-3.0), byte-identical to `bin/stockfish-19-lite-single.wasm` of the `stockfish@19.0.1` npm package |
| `ort-wasm-simd-1.31.1.wasm` | `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d` | ONNX Runtime Web 1.31.1 (Microsoft; MIT), byte-identical to `dist/ort-wasm-simd-threaded.wasm` of the `onnxruntime-web@1.31.1` npm package |

When either file changes: add the new file here under a new name, commit, and point the app at the new commit.
Never rewrite this branch's history: the app links to its commits.
