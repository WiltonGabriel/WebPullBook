import { HtmlExporter } from './html-exporter.js';

/**
 * Print-ready HTML exporter that triggers the browser's native Save-as-PDF print dialog.
 */
export class PdfExporter extends HtmlExporter {
  constructor() {
    super();
    this.id = 'pdf';
    this.name = 'PDF (Imprimir / Salvar PDF)';
    this.extension = 'pdf';
    this.mimeType = 'text/html;charset=utf-8';
    this.deliveryMode = 'print';
  }
}
