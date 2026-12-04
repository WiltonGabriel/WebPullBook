import { BaseExporter } from './base-exporter.js';
import { buildEpubBlob } from '../core/packaging/epub-builder.js';

export class EpubExporter extends BaseExporter {
  constructor() {
    super({
      id: 'epub',
      name: 'EPUB',
      extension: 'epub',
      mimeType: 'application/epub+zip'
    });
  }

  async exportBook(context) {
    return buildEpubBlob(context);
  }
}
