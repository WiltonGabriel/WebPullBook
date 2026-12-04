import { BaseExporter } from './base-exporter.js';
import { getBookLocaleLabels } from '../core/packaging/epub-templates.js';

function yamlQuote(val) {
  return `"${String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n+/g, ' ')
    .trim()}"`;
}

export class MarkdownExporter extends BaseExporter {
  constructor() {
    super({
      id: 'md',
      name: 'Markdown',
      extension: 'md',
      mimeType: 'text/markdown;charset=utf-8'
    });
  }

  async exportBook({ metadata, bookTitle, parsedChapters, options = {} }) {
    const labels = getBookLocaleLabels(metadata?.language, options?.uiLang);
    const parts = [];

    if (options.mdYamlFrontmatter) {
      parts.push('---');
      parts.push(`title: ${yamlQuote(bookTitle)}`);
      parts.push(`author: ${yamlQuote(metadata.author || '<unknown>')}`);
      parts.push(`language: ${yamlQuote(metadata.language || 'pt')}`);
      if (metadata.startingUrl) {
        parts.push(`source: ${yamlQuote(metadata.startingUrl)}`);
      }
      const genres = (metadata.genres || []).map((g) => String(g || '').trim()).filter(Boolean);
      if (genres.length > 0) {
        parts.push('tags:');
        for (const genre of genres) {
          parts.push(`  - ${yamlQuote(genre)}`);
        }
      }
      parts.push('---', '');
    }

    parts.push(
      ...[
        `# ${bookTitle}`,
        '',
        `- **${labels.author}:** ${metadata.author || '<unknown>'}`,
        `- **${labels.language}:** ${metadata.language || 'pt'}`,
        metadata.startingUrl ? `- **${labels.source}:** ${metadata.startingUrl}` : null,
        ''
      ].filter((line) => line !== null)
    );

    if (metadata.synopsis) {
      parts.push(`## ${labels.synopsis}`, '', metadata.synopsis, '');
    }

    for (const parsed of parsedChapters) {
      parts.push('---', '', `## ${parsed.chapterTitle}`);
      if (parsed.subtitle && parsed.subtitle !== parsed.chapterTitle) {
        parts.push(`*${parsed.subtitle}*`);
      }
      parts.push('', this.nodesToMarkdown(parsed.nodes), '');
    }

    return new Blob([parts.join('\n')], { type: this.mimeType });
  }
}
