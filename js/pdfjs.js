/* Observer: The PDF reader (pdf.js, in vendor/pdfjs/), loaded the first time a PDF is opened.
   Loading it on demand keeps a problem with it from stopping the rest of the app: only PDF plans are affected. */

const BASE = new URL('../vendor/pdfjs/', import.meta.url).href;   // the worker fetches the decoders, so the addresses are absolute
let lib = null;

/** pdf.js itself, set up once. */
function pdfjs() {
  lib ||= import('../vendor/pdfjs/pdf.min.mjs').then(m => {
    m.GlobalWorkerOptions.workerSrc = BASE + 'pdf.worker.min.mjs';
    return m;
  }, e => {
    lib = null;                                                     // try again next time (a bad signal on first install)
    throw new Error('the PDF reader did not load (' + (e && e.message || e) + ')');
  });
  return lib;
}

/** Opens a PDF from its bytes. Resolves to a pdf.js document; pass it to closePdf() when done. */
async function openPdf(data) {
  const m = await pdfjs();
  return m.getDocument({
    data,
    wasmUrl: BASE + 'wasm/',        // decoders for JBIG2, CCITT fax and JPEG 2000 images (common in scanned drawings)
    useWorkerFetch: false,          // the page fetches the decoders, so they come from the offline cache on every phone
    isEvalSupported: false,         // never turn PDF content into code
    enableScripting: false,
  }).promise;
}

/** Frees a document opened with openPdf(): pdf.js keeps the whole file in its worker until then. */
function closePdf(pdf) { return pdf ? pdf.loadingTask.destroy() : Promise.resolve(); }

export { closePdf, openPdf, pdfjs };
