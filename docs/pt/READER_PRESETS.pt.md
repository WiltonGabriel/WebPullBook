# Guia de Perfis de Exportação

[English](../READER_PRESETS.md) | **Português**

O **WebPullBook** inclui **Perfis de Exportação** (disponíveis tanto na aba principal **Obra** quanto no topo de **Configurações**). Os perfis são **independentes do formato de saída** — escolher um perfil nunca altera o formato selecionado (`EPUB`, `PDF`, `HTML`, `Markdown` ou `TXT`), e trocar o formato preserva o perfil ativo.

Os perfis são **predefinições fixas** e não podem ser editados diretamente. Sempre que você altera **qualquer** opção de exportação ou extração em **Configurações** (mesmo uma que o perfil não controla, como o atraso entre requisições), o seletor muda para **Personalizado** e permanece assim até você escolher um perfil novamente. Alterar **Idioma da Interface**, **Tema da Interface** ou **Formato de Saída** preserva o perfil selecionado.

Cada perfil configura: padrão EPUB, notas pop-up, capa JPEG, compressão e resolução máxima de imagens, formato/qualidade, ignorar imagens, fonte, alinhamento, espaçamento entre linhas e recuo de parágrafo. O seletor lista os perfis nesta ordem: Padrão, Compacto, Somente Texto, Compatibilidade, Personalizado.

---

## Tabela Comparativa dos Perfis

| Perfil | Padrão EPUB | Notas Pop-up | Capa JPEG | Otimização de Imagens | Resolução Máx. | Alinhamento | Indicado para |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **Padrão** (`standard`) | EPUB 3 | Sim | Sim | Original (sem compressão) | Original | Justificado | Celulares, tablets, leitores no PC e HTML/PDF/MD/TXT com qualidade original |
| **Compacto** (`compact`) | EPUB 3 | Sim | Sim | JPEG comprimido (85%) | 1200px | Justificado | Leitores E-Ink (Kobo, Kindle via Calibre, PocketBook) e HTML/PDF mais leves |
| **Somente Texto** (`textonly`) | EPUB 3 | Sim | Sim | Ignora imagens | — | Justificado | Livros somente texto em EPUB, PDF, HTML, Markdown (sem imagens) e TXT |
| **Compatibilidade** (`compat`) | EPUB 2 | Não | Sim | JPEG comprimido (85%) | 1200px | Justificado | *Send to Kindle* clássico e aparelhos antigos que só abrem EPUB 2 |
| **Personalizado** (`custom`) | Manual | Manual | Manual | Manual | Manual | Manual | Ativado automaticamente ao editar qualquer opção de exportação ou extração |

---

## Como os Perfis Atuam em Cada Formato

1. **EPUB (`.epub`):**
   - **Padrão:** EPUB 3 com notas pop-up e imagens internas na resolução original.
   - **Compacto:** EPUB 3 com notas pop-up e imagens JPEG limitadas a 1200px para reduzir o tamanho do arquivo.
   - **Somente Texto:** EPUB 3 sem imagens internas nos capítulos (mantém a capa, se houver).
   - **Compatibilidade:** EPUB 2.0.1 clássico (`toc.ncx`, XHTML 1.1, sem `<aside>` pop-up) com imagens JPEG a 1200px para máxima compatibilidade com aparelhos antigos.
2. **PDF e HTML Único Offline (`.pdf` / `.html`):**
   - **Padrão:** Embute capa e imagens originais sem compressão.
   - **Compacto / Compatibilidade:** Redimensiona e comprime as imagens embutidas (máx. 1200px JPEG), gerando arquivos HTML leves e evitando lentidão na impressão para PDF.
   - **Somente Texto:** Remove todas as imagens internas dos capítulos.
3. **Markdown e Texto Puro (`.md` / `.txt`):**
   - **Padrão / Compacto / Compatibilidade:** Exporta o texto limpo com links de imagem preservados no Markdown.
   - **Somente Texto:** Remove também as referências de imagem para saída puramente textual.
