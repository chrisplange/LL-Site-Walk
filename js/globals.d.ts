/* Types for the editor's checker only (see jsconfig.json). The browser never loads this file. */

/* Libraries loaded as plain <script> tags (vendor/) or on demand. */
declare const pdfjsLib: any;   // vendor/pdf.min.js
declare const google: any;     // Google sign-in, loaded by js/drive.js when needed

interface Window {
  jspdf: any;                  // vendor/jspdf.umd.min.js
  PDFLib: any;                 // vendor/pdf-lib.min.js, loaded by js/planfile.js when needed
  pdfjsLib: any;
  google: any;
  /* The theme switch defined by the inline script in index.html */
  observerTheme?: { get(): 'auto' | 'linen' | 'dark'; set(v: string): void };
}

/* iOS Safari: true when opened from the Home Screen */
interface Navigator { standalone?: boolean }

/* The app tags errors with extra details: auth (sign in again), net (offline), status (HTTP), code. */
interface Error { auth?: boolean; net?: boolean; status?: number; code?: string; body?: any }
