/* For the editor's checker only: the parts of pdf.js that Observer uses (see js/pdfjs.js), so it doesn't try to
   check the minified library itself. The browser never loads this file. */
export const GlobalWorkerOptions: { workerSrc: string };
export function getDocument(src: {
  data: Uint8Array; wasmUrl?: string; useWorkerFetch?: boolean; isEvalSupported?: boolean; enableScripting?: boolean;
}): { promise: Promise<any> };
