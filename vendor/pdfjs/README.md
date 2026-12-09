# pdf.js 6.5.438 (legacy build)

From the `pdfjs-dist` package on npm: `legacy/build/pdf.min.mjs` and `pdf.worker.min.mjs`. The legacy build includes
fallbacks for newer JavaScript features, so it also works on phones that aren't on the latest iOS or Android.

- `wasm/`: image decoders the PDF reader loads when a plan needs them: JBIG2 and CCITT fax (scanned black-and-white
  drawings) and JPEG 2000. Without them those images come out blank. `js/pdfjs.js` has the page fetch them
  (`useWorkerFetch: false`), so they always come from the offline cache.

Not included:
- `cmaps/` and `standard_fonts/`: fonts that aren't embedded in a PDF use the phone's own fonts, as before.
- `qcms_bg.wasm` and `iccs/` (colour profiles): pdf.js only uses them when its worker fetches files itself. Colours
  come out as they did with pdf.js 3.
- The `*_nowasm_fallback.js` decoders: every supported phone runs WebAssembly.
- `quickjs-eval`: for scripts inside PDFs, which Observer never runs.

To update: copy the same files from a newer `pdfjs-dist`, change the version here and in `js/pdfjs.js`, change
`VERSION` in `sw.js`, and run the tests.
