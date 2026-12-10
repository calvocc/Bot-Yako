/** fontkit (dependencia de pdfkit) no publica tipos: solo lo que usa `pdf/render.ts`. */
declare module 'fontkit' {
  export function openSync(ruta: string): unknown;
}
