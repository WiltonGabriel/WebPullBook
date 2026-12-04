# <img src="icons/icon.svg" width="32" height="32" align="absmiddle" alt="WebPullBook"> WebPullBook

[English](README.md) | **Português**

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4338ca?style=flat-square)](manifest.json)
[![Chrome & Firefox](https://img.shields.io/badge/Navegadores-Chrome%20%7C%20Edge%20%7C%20Firefox%20128%2B-2563eb?style=flat-square)](#-primeiros-passos)
[![Firefox Add-ons](https://img.shields.io/badge/Firefox%20Add--ons-Dispon%C3%ADvel-FF7139?style=flat-square)](https://addons.mozilla.org/firefox/addon/webpullbook/)
[![Versão](https://img.shields.io/badge/Vers%C3%A3o-1.10.0--beta-0ea5e9?style=flat-square)](https://github.com/WiltonGabriel/WebPullBook/releases)
[![Dependências](https://img.shields.io/badge/Depend%C3%AAncias-Zero-16a34a?style=flat-square)](src/core/packaging/zip.js)
[![Licença: AGPLv3](https://img.shields.io/badge/Licen%C3%A7a-AGPLv3-f59e0b?style=flat-square)](LICENSE)
[![CI Validation](https://github.com/WiltonGabriel/WebPullBook/actions/workflows/ci.yml/badge.svg)](https://github.com/WiltonGabriel/WebPullBook/actions/workflows/ci.yml)

**WebPullBook** é uma extensão de navegador open source (Chrome, Edge, Brave e Firefox 128+) sem dependências de runtime que transforma **páginas da web, artigos, wikis, livros em capítulos e abas abertas** em e-books offline em **EPUB 2 / EPUB 3**, **PDF**, **HTML Único**, **Markdown** e **TXT** para leitores digitais (**Kindle**, **Kobo**, **PocketBook**, **Calibre**), celulares e computadores.

Firefox Add-ons (AMO): https://addons.mozilla.org/firefox/addon/webpullbook/  
Site oficial: https://wiltongabriel.github.io/WebPullBook/pt/  
Repositório: https://github.com/WiltonGabriel/WebPullBook

[Funcionalidades](#-principais-funcionalidades) • [Instalação](#-primeiros-passos) • [Compatibilidade](#-compatibilidade) • [Perguntas Frequentes](#-perguntas-frequentes-faq) • [Como Ajudar](#-autoria-manutenção-e-contribuições)

---

## Visão Geral

Ler obras longas, artigos ou séries com muitos capítulos em abas do navegador dificulta a leitura offline e em leitores E-Ink, enquanto imprimir PDFs individuais de capítulos costuma gerar quebras de linha inadequadas e problemas de paginação. O WebPullBook busca e sanitiza o HTML diretamente no próprio navegador (sem servidores próprios do desenvolvedor) e empacota ebooks fluídos com capa, sumário navegável e metadados de série e volume no padrão EPUB.

### Casos de Uso Comuns

- **Webnovels, Light Novels & Fanfics:** Salve capítulos seriados agrupados por volume em EPUB 3 ou EPUB 2 compatível com *Send to Kindle*, Kobo, PocketBook e Calibre.
- **Wikis, Artigos, Blogs & Documentações:** Extraia artigos de wiki e livros organizados em subpáginas (com limpeza de avisos editoriais/navboxes e preservação de notas de rodapé), ou abra várias abas no navegador e use **Juntar Abas** no modo **Unificar** (coletânea única ou livros independentes com título/autor/capa próprios) ou no modo **Lote** (carrega cada aba como obra completa na fila com parser próprio).
- **Sites Dinâmicos / Sem Índice Único:** Utilize o rastreamento automático de **"Próximo Capítulo"** ou o **Modo SPA / JavaScript** quando páginas exigirem renderização no navegador ou não possuírem página de índice.

### Principais Funcionalidades

- **Extração Automática, Suporte a MediaWiki, Assistente Guiado & Modo SPA:** Captura o DOM direto da aba ativa, detecta capítulos e volumes em adaptadores estruturais (incluindo adaptador **MediaWiki** para artigos e livros em subpáginas) ou pelo **Universal Smart Extractor** (módulos `smart-*.js` com molde de URL, `<select>`/JSON-LD/sidebars, rejeição de links no meio de parágrafos de prosa e URLs utilitárias de wiki, detecção de linhas JS sem `<a href>`, verificação em 1 passo de "Próximo Capítulo" e **Modos de Extração** `Automático`/`Assistido`/`Manual`/`Personalizado`), exibe o campo dedicado **URL do 1º capítulo** abaixo de *Mais metadados*, traz **Assistente de Extração** na tela (enquetes rápidas, captura ao vivo com **Selecionar na página** — incluindo **Pausar seleção** para fechar anúncios/pop-ups e botões **Concluir** / **Cancelar** — além de análise opcional por IA configurada pelo usuário via Google Gemini, OpenAI-compatível, Ollama ou LM Studio e regras salvas por domínio), normaliza `<br />` para `<p>...</p>` e suporta **Modo SPA / JavaScript** com pausa em desafios anti-bot.
- **Perfis de Exportação Multiformato & Navegação do Livro:** Quatro perfis orientados à função e independentes do formato (**Padrão**, **Compacto**, **Somente Texto** e **Compatibilidade**, além de **Personalizado**) válidos para EPUB, PDF, HTML, Markdown e TXT sem trocar o formato escolhido ([guia](docs/pt/READER_PRESETS.pt.md)). Inclui **Sumário clicável** separado (`OEBPS/text/toc.xhtml` + `nav.xhtml`), escolha de **Onde o livro abre** (`chapter`, `cover`, `info`, `toc`), detecção automática de páginas iniciais de Índice/Informações do próprio site, **Página de Informações**, **Página Final do Livro** com textos padrão pré-preenchidos + prévia ao vivo e **Notas Pop-up EPUB 3**.
- **Pré-visualização, Editor de Capa Responsivo & Pipeline de Imagens:** Pré-visualize e edite capítulos antes de exportar, mescle capítulos selecionados, use **Apontar texto** / **Excluir bloco** direto da prévia, envie uma capa, use **Recarregar Capa** ou ajuste tudo no **Editor de Capa** (alças de recorte livre/proporcional, zoom de `30%` a `300%` por pinça/scroll/slider, preenchimento de fundo no zoom-out, rotação e espelhamento no PC ou celular). Capas padrão são geradas quando necessário e imagens passam por detecção via *magic bytes*, deduplicação por hash e fallbacks automáticos.
- **Seleção por Volumes/Intervalos, Curadoria, Limpar Obra & Juntar Abas (`Unificar` / `Lote`):** Marque ou desmarque volumes de uma vez, troque o volume por linha via `<select>` (ou `+ Novo volume...`), remova linhas avulsas ou use **Remover desmarcados** com confirmação e **Desfazer**, adicione/remova/corrija links em **Editar URLs**, limpe a obra carregada com **Limpar Obra** (com confirmação), use **`Ctrl+Clique`** e **`Shift+Clique`** na tabela, combine abas no modo **Unificar** (livro único ou separados com capa/metadados individuais) ou carregue várias obras na fila do modo **Lote** com detecção real de parser por aba (`resolveParserForChapterUrl` + detecção via DOM).
- **Modo Seguro Adaptativo, Filtro de Capítulos Curtos, Progresso em Fases & Cache Local:** Ative o **Modo Seguro** durante a exportação (adapta o ritmo ao servidor e respeita `Retry-After`), ajuste a **latência manual entre capítulos (0–30.000 ms)** e a opção de **Pular capítulos muito curtos** (desativada por padrão, mínimo configurável de 50 palavras preservando capítulos com imagens), acompanhe o **progresso real em múltiplas fases** (capítulos, capa, imagens, empacotamento e salvamento), feche avisos do topo e relatórios de exportação pelo botão `×` (com confirmação para erros/avisos), retome downloads pelo cache em **IndexedDB (7 dias)** e conte com modais de confirmação antes de limpar cache, logs ou biblioteca.
- **Biblioteca & Atualizações em Lote:** Acompanhe obras salvas (unificadas ou separadas por site) e baixe capítulos novos das séries acompanhadas com **Baixar Novidades**.
- **Pastas Personalizadas, Diagnóstico & 4 Temas:** Escolha pasta de destino e subpastas (`%Root%/%Author%/%Title%`), receba dica discreta quando o navegador forçar o diálogo "Salvar como", filtre logs de execução e alterne entre os temas **Claro**, **Escuro**, **Sépia** e **Meia-noite** no Chrome, Firefox 128+ e Firefox para Android 142+.

### Demonstração Visual

![Tela Principal do WebPullBook](website/assets/screenshots/workspace-main.png)

<details>
<summary>Mais Telas da Extensão (Editor de Capa, Prévia &amp; Edição, Biblioteca &amp; Cache, Configurações, Exportação EPUB)</summary>

| Editor de Capa Responsivo | Pré-visualização e Edição de Capítulo |
| :---: | :---: |
| ![Editor de Capa Responsivo](website/assets/screenshots/workspace-cover-editor.png) | ![Pré-visualização e Edição](website/assets/screenshots/workspace-preview-edit.png) |

| Biblioteca e Cache Local (IndexedDB) | Configurações e Perfis de Exportação |
| :---: | :---: |
| ![Biblioteca e Cache Local](website/assets/screenshots/workspace-library.png) | ![Configurações](website/assets/screenshots/workspace-settings.png) |

| Exportação EPUB Concluída | |
| :---: | :---: |
| ![Exportação EPUB Concluída](website/assets/screenshots/workspace-epub-export.png) | |

</details>

---

## Compatibilidade

A tabela de compatibilidade em quatro níveis (**Verificados e Testados**, **Adicionados, mas Não Testados Oficialmente**, **Potencialmente Compatíveis** e **Não Compatíveis**) fica em [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) e pode ser atualizada via Pull Request conforme novos sites forem testados.

---

## Primeiros Passos

> **Status de Lançamento (`v1.10.0-beta`):** O WebPullBook já está publicado no [Firefox Add-ons (AMO)](https://addons.mozilla.org/firefox/addon/webpullbook/) para Firefox 128+ (com suporte ao Firefox para Android 142+ no `manifest.json`). A submissão para a Chrome Web Store está preparada; quem usa Chrome, Edge ou Brave pode instalar o pacote oficial para Chrome disponível em [GitHub Releases](https://github.com/WiltonGabriel/WebPullBook/releases).

### Instalação (Mozilla Firefox)

Compatível com **Firefox 128+** (Desktop) e **Firefox para Android 142+** (Manifest V3):

1. Acesse a página oficial do [WebPullBook no Firefox Add-ons](https://addons.mozilla.org/firefox/addon/webpullbook/).
2. Clique em **Adicionar ao Firefox** e confirme as permissões. As atualizações passam a chegar automaticamente pela loja.

### Instalação (Chrome / Chromium)

Não é necessário compilar código nem instalar pacotes.

1. Baixe o pacote `WebPullBook-v*-chrome.zip` mais recente (pacote limpo Manifest V3 para Chrome) na página de [Releases](https://github.com/WiltonGabriel/WebPullBook/releases) e extraia para uma pasta permanente no computador.
2. Abra `chrome://extensions/` no Google Chrome (ou `edge://extensions/` / `brave://extensions/`).
3. Ative o **Modo do desenvolvedor** no canto superior direito.
4. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a pasta extraída contendo o [manifest.json](manifest.json).

> **Para Desenvolvedores:** Se quiser editar o código ou contribuir, clone o repositório (`git clone https://github.com/WiltonGabriel/WebPullBook.git`) e carregue a pasta sem compactação no Chromium ou como extensão temporária via `about:debugging#/runtime/this-firefox` no Firefox. Consulte [CONTRIBUTING.pt.md](docs/pt/CONTRIBUTING.pt.md).

### Uso Básico

1. Abra no navegador a página de índice de capítulos (ou qualquer capítulo) da obra desejada.
2. Clique no ícone do **WebPullBook** na barra do navegador para abrir a aba de trabalho — metadados, volumes e capítulos são lidos a partir da aba ativa.
3. Escolha **1 Arquivo por Volume** ou **Arquivo Único**, selecione o **Perfil de Exportação** (**Padrão**, **Compacto**, **Somente Texto** ou **Compatibilidade**) e o formato de saída (**EPUB**, **PDF**, **HTML**, **MD** ou **TXT**), e ajuste a seleção de capítulos ou recorte da capa se necessário.
4. Clique em **Empacotar EPUB** (ou pressione `Ctrl+Enter`). Por padrão, os arquivos são salvos em `Downloads/WebPullBook/<Título>/` — ou em qualquer pasta do PC e estrutura de subpastas configurada em **Configurações → Arquivos & Destino** (com opções de EPUB/Navegação, tamanho/margens/quebra de PDF e YAML no Markdown em **Configurações → Exportação & Formatos**).
5. Para acompanhar capítulos futuros, clique em **Salvar na Biblioteca**.

### Configurando Layouts Desconhecidos sem Programar

Ao abrir um site desconhecido, o **Universal Smart Extractor** verifica se o **Modo SPA / JavaScript** é necessário, exibe o campo dedicado **URL do 1º capítulo** abaixo de *Mais metadados* para montar a lista a partir do primeiro capítulo (além do **Assistente de Extração** com destaque ao vivo via **Selecionar na página**, análise opcional por **IA configurada pelo usuário** via Google Gemini, OpenAI-compatível, Ollama ou LM Studio com fallback para reportar no GitHub e confirmação de **Próximo Capítulo**) e permite escolher os modos **Automático**, **Assistido**, **Manual** ou **Personalizado**. Para ajustar manualmente em **Configurações**, use **Apontar** diretamente na página ou clique em **Auto-detectar seletores**:

```text
Seleção de Parser:                   Universal Smart Extractor
Modo de Extração:                    Automático | Assistido | Manual | Personalizado
Seletor CSS da lista de capítulos:   .chapter-list a
Seletor CSS do conteúdo:             article .chapter-body
Seletor CSS de elementos a excluir:  .ads, .translator-note
```

### Formatos de Saída

- **EPUB 2 / EPUB 3 (`.epub`):** Empacotamento OCF padrão (`META-INF/container.xml`, `content.opf`, `toc.ncx`, `nav.xhtml` e capítulos em XHTML estrito) com capa e metadados de série/volume para leitores digitais, aplicativos mobile e computadores.
- **PDF (`.pdf`), HTML Único (`.html`), Markdown (`.md`) e Texto Puro (`.txt`):** PDF paginado pelo diálogo Imprimir / Salvar como PDF do navegador, página HTML offline autocontida, Markdown para cofres de notas (com opção de YAML frontmatter) ou texto simples.

---

## Estrutura do Projeto

```text
WebPullBook/
├── .github/            # Templates de Issue/PR, Segurança, Conduta, Dependabot e workflows CI/Release/Pages/CodeQL
├── _locales/           # Localização do manifesto da extensão (en, pt_BR)
├── AGENTS.md           # Regras de arquitetura, segurança e guardrails para agentes de IA
├── CHANGELOG.md        # Histórico oficial de versões (lido por scripts/extract-release-notes.mjs)
├── CHROMEWEBSTORE.md   # Preparação para lojas, justificativa de permissões e privacidade
├── CONTRIBUTING.md     # Guia de desenvolvimento e criação de parsers (EN + espelho docs/pt/)
├── LICENSE             # Licença do projeto
├── README.md / README.pt.md  # Visão geral do repositório (EN / PT-BR)
├── manifest.json       # Manifesto multi-navegador MV3 (Chrome + Firefox gecko)
├── docs/               # COMPATIBILITY.md, PRIVACY*.md, SMART_EXTRACTOR*.md, READER_PRESETS*.md e espelhos docs/pt/
├── icons/              # Ícones da extensão e lojas (SVG + PNG)
├── scripts/            # Linter (check.mjs), sincronização/validação do site e extrator de release notes
├── src/
│   ├── background/     # Service worker / script de fundo MV3 + regra DNR Origin no Firefox
│   ├── core/           # BaseParser, net-fetcher, sanitização XHTML, imagens, EPUB, IndexedDB e ZIP
│   ├── exporters/      # Exportadores polimórficos (EPUB 2/3, PDF, HTML único, Markdown, TXT)
│   ├── parsers/        # ParserRegistry, GenericHtmlParser e adaptadores (ver docs/COMPATIBILITY.md)
│   └── workspace/      # UI da extensão, 4 temas adaptativos, Editor de Capa, fila Lote e locales PT/EN
├── tests/              # Suítes nativas node:test, fixtures anonimizadas e E2E Playwright Chromium/Firefox
└── website/            # Site estático bilíngue no GitHub Pages (sincronizado de docs/; fora do ZIP)
```

Para detalhes do pipeline em 5 etapas, mapa de módulos e guia passo a passo de parsers e perfis, consulte [CONTRIBUTING.pt.md](docs/pt/CONTRIBUTING.pt.md) e [AGENTS.md](AGENTS.md).

---

## Onde Obter Ajuda

- **Logs de execução:** Acesse a aba **Logs** dentro da própria extensão e clique em **Baixar Log** para salvar o registro detalhado de rede ou extração.
- **Matriz de compatibilidade:** Veja [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) para consultar os sites e padrões estruturais suportados.
- **Reportar bugs ou sugerir suporte a layouts:** Abra uma issue na aba **Issues** do repositório no GitHub descrevendo a estrutura HTML (seletores da lista de capítulos e do texto) junto com o log correspondente.
- **Documentação para desenvolvedores & testes:** Consulte [CONTRIBUTING.pt.md](docs/pt/CONTRIBUTING.pt.md) (ou o original em inglês [CONTRIBUTING.md](CONTRIBUTING.md)) e [AGENTS.md](AGENTS.md) para detalhes da arquitetura, suíte de testes (`node:test`, `EPUBCheck`, Playwright E2E) e instruções para criar novos adaptadores de parser.
- **Histórico de versões e segurança:** Veja [CHANGELOG.pt.md](docs/pt/CHANGELOG.pt.md) (ou [CHANGELOG.md](CHANGELOG.md)), [SECURITY.pt.md](docs/pt/SECURITY.pt.md) e [CODE_OF_CONDUCT.pt.md](docs/pt/CODE_OF_CONDUCT.pt.md). Toda a documentação espelho em português está reunida em [docs/pt/](docs/pt/README.md).

---

## Perguntas Frequentes (FAQ)

- **Funciona no Kindle, Kobo e leitores de celular?** Sim. Escolha um dos quatro **Perfis de Exportação**: **Compatibilidade** (EPUB 2 com JPEG 1200px para *Send to Kindle* e hardware EPUB 2 antigo), **Compacto** (EPUB 3 com JPEG 1200px otimizado para Kobo, Kindle via Calibre USB, PocketBook e arquivos HTML/PDF mais leves), **Padrão** (EPUB 3 mantendo resolução original para celulares, tablets e desktop) ou **Somente Texto** (omite imagens internas). Veja detalhes em [docs/pt/READER_PRESETS.pt.md](docs/pt/READER_PRESETS.pt.md).
- **Como o WebPullBook lida com meus dados e requisições de rede?** O WebPullBook não possui servidores próprios do desenvolvedor, telemetria ou análise de uso. Análise de HTML, sanitização XHTML, conversão de imagens e empacotamento ZIP/EPUB ocorrem dentro do seu navegador, e preferências/biblioteca/cache ficam salvos no dispositivo (`chrome.storage.local` e `IndexedDB`). Seu navegador realiza requisições HTTP/HTTPS diretas aos sites e CDNs das obras escolhidas (usando os cookies da sessão aberta quando necessário, com fallback anônimo em erros de CDN). Se você ativar e acionar explicitamente o **Assistente de IA** opcional, apenas um resumo estrutural da página é enviado diretamente ao provedor escolhido ou ao servidor local Ollama/LM Studio (chaves permanecem no navegador e são omitidas na exportação de configurações). Consulte [PRIVACY.pt.md](docs/pt/PRIVACY.pt.md) e a [Política de Privacidade](https://wiltongabriel.github.io/WebPullBook/pt/privacy.html).
- **Um site específico não carregou os capítulos. O que fazer?** O WebPullBook tenta renderização SPA e detecção heurística automaticamente; consulte [SMART_EXTRACTOR.pt.md](docs/pt/SMART_EXTRACTOR.pt.md) para uso da URL do 1º capítulo, seletor visual **Selecionar na página** / **Apontar** (com **Pausar seleção** para fechar anúncios/pop-ups), Modos de Extração, análise opcional por IA e Regras por Domínio — ou abra uma issue usando o modelo de suporte a sites.

---

## Autoria, Manutenção e Contribuições

O WebPullBook foi criado e é mantido por **Wilton Gabriel** ([@WiltonGabriel](https://github.com/WiltonGabriel)), contando com a colaboração de contribuidores da comunidade open source. O projeto é distribuído sob a [Licença GNU Affero General Public License v3.0 (AGPL-3.0-or-later)](LICENSE) e segue nosso [Código de Conduta](docs/pt/CODE_OF_CONDUCT.pt.md).

### Formas de Contribuir — Destaque para Desenvolvimento e Adição de Parsers

Contribuições voltadas para **parsers (adaptadores de sites e heurísticas de extração)** são a forma de maior impacto para expandir o alcance do WebPullBook:

- **Desenvolver e adicionar novos parsers (`src/parsers/`):** Quando uma plataforma de web novels, CMS ou portal utiliza APIs JSON paginadas, listas de capítulos via AJAX ou estruturas DOM próprias que o extrator genérico não cobre sozinho, crie uma nova subclasse de `BaseParser` em [src/parsers/](src/parsers/index.js) e registre-a acompanhada de fixtures HTML anonimizadas em [tests/fixtures/](tests/fixtures/snapshots.json). Veja o passo a passo completo em [CONTRIBUTING.md](CONTRIBUTING.md#adding-a-parser-adapter) ou na [página Como Contribuir](https://wiltongabriel.github.io/WebPullBook/pt/contributing.html).
- **Aprimorar o extrator heurístico genérico (`src/core/` & `src/parsers/generic-html.js`):** Evolua o [`BaseParser`](src/core/parser/base-parser.js), o [`GenericHtmlParser`](src/parsers/generic-html.js) ou o [`HtmlSanitizer`](src/core/sanitizer/sanitizer.js) para que sites, blogs e domínios espelho funcionem automaticamente sem depender de regras específicas por domínio.
- **Testar sites e atualizar a compatibilidade:** Teste o WebPullBook em novos sites e abra um PR atualizando [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) (o site oficial sincroniza as tabelas automaticamente a partir desse documento).
- **Reportar layouts ou bugs com logs de execução:** Abra uma issue em [Issues](https://github.com/WiltonGabriel/WebPullBook/issues) usando o modelo *New Site Layout / Adapter Support* ou *Bug Report* e anexe o arquivo salvo em **Logs → Baixar Log**.
