import { type AlmacenPdf } from '../almacen-pdf';
import { PdfService } from '../pdf.service';

/**
 * Un `PdfService` sobre un almacén en memoria, para los tests unitarios: el
 * botón "📄 PDF" aparece y `responder` lo encuentra.
 */
export function pdfDePrueba(): { pdf: PdfService; guardados: Map<string, unknown> } {
  const guardados = new Map<string, unknown>();
  const almacen: AlmacenPdf = {
    guardar: (id, contenido) => {
      // Ida y vuelta por JSON, como en la columna `jsonb`.
      guardados.set(id, JSON.parse(JSON.stringify(contenido)));
      return Promise.resolve();
    },
    leer: (id) => Promise.resolve(guardados.get(id) ?? null),
  };

  return { pdf: new PdfService(almacen), guardados };
}

/** Un `PdfService` que no puede guardar: las pantallas salen sin el botón. */
export function pdfSinAlmacen(): PdfService {
  return new PdfService({
    guardar: () => Promise.reject(new Error('sin base')),
    leer: () => Promise.resolve(null),
  });
}
