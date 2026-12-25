# <img src="icons/icon.svg" width="32" height="32" align="absmiddle" alt="WebPullBook"> WebPullBook

[English](README.md) | **Português**

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4338ca?style=flat-square)](manifest.json)
[![Chrome & Firefox](https://img.shields.io/badge/Navegadores-Chrome%20%7C%20Edge%20%7C%20Firefox%20128%2B-2563eb?style=flat-square)](#-primeiros-passos)
[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Dispon%C3%ADvel-4285F4?style=flat-square)](https://chromewebstore.google.com/detail/webpullbook/eailegajfmmhmacieflbeaccidiobgag)
[![Firefox Add-ons](https://img.shields.io/badge/Firefox%20Add--ons-Dispon%C3%ADvel-FF7139?style=flat-square)](https://addons.mozilla.org/firefox/addon/webpullbook/)
[![Versão](https://img.shields.io/badge/Vers%C3%A3o-1.12.0--beta-0ea5e9?style=flat-square)](https://github.com/WiltonGabriel/WebPullBook/releases)
[![Dependências](https://img.shields.io/badge/Depend%C3%AAncias-Zero-16a34a?style=flat-square)](src/core/packaging/zip.js)
[![Licença: AGPLv3](https://img.shields.io/badge/Licen%C3%A7a-AGPLv3-f59e0b?style=flat-square)](LICENSE)
[![CI Validation](https://github.com/WiltonGabriel/WebPullBook/actions/workflows/ci.yml/badge.svg)](https://github.com/WiltonGabriel/WebPullBook/actions/workflows/ci.yml)

**WebPullBook** é uma extensão de navegador open source (Chrome, Edge, Brave e Firefox 128+) sem dependências de runtime que transforma **páginas da web, artigos, wikis, livros em capítulos, mangás/HQs e abas abertas** em e-books offline em **EPUB 2 / EPUB 3** (refluxível ou Layout Fixo), **CBZ**, **PDF**, **HTML Único**, **Markdown** e **TXT** para leitores digitais (**Kindle**, **Kobo**, **PocketBook**, **Calibre**), leitores de quadrinhos, celulares e computadores.

Chrome Web Store: https://chromewebstore.google.com/detail/webpullbook/eailegajfmmhmacieflbeaccidiobgag  
Firefox Add-ons (AMO): https://addons.mozilla.org/firefox/addon/webpullbook/  
Site oficial: https://wiltongabriel.github.io/WebPullBook/pt/  
Repositório: https://github.com/WiltonGabriel/WebPullBook

[Funcionalidades](#-principais-funcionalidades) • [Instalação](#-primeiros-passos) • [Compatibilidade](#-compatibilidade) • [Perguntas Frequentes](#-perguntas-frequentes-faq) • [Como Ajudar](#-autoria-manutenção-e-contribuições)

---

## Visão Geral

O WebPullBook busca, limpa e empacota capítulos da web diretamente no seu navegador — sem servidor próprio ou telemetria — gerando livros com capa, divisão por volumes, parágrafos limpos e tipografia adequada para leitura offline.

### Principais Recursos

- **Extração Inteligente & Captura da Aba:** adaptadores dedicados (incluindo **MediaWiki**) e **Universal Smart Extractor** (inferência por URL, avanço de **Próximo Capítulo**, **Modo SPA** com auto-scroll para imagens lazy, detecção de contêineres de mangá/webtoon e **Selecionar na página**).
- **Regras Declarativas v2 & IA Agêntica (Opcional):** **Assistente de IA** opcional (chave somente gravação para Gemini/OpenAI via HTTPS, ou Ollama/LM Studio) com ferramentas locais de leitura do DOM e refinamento iterativo, além de gerenciador CRUD de **Regras por Domínio** (filtros regex de URL, limpeza de título, pausar/reativar e importação/exportação JSON).
- **Perfis Multiformato & Quadrinhos:** quatro perfis independentes do formato (**Padrão**, **Compacto**, **Somente Texto**, **Compatibilidade**) para **EPUB 2/3** (incluindo **Layout Fixo** RTL/LTR e **Webtoon** contínuo), **CBZ** (`ComicInfo.xml` v2.0), **PDF**, **HTML Único**, **Markdown** e **TXT**.
- **Editor de Capa & Pipeline de Imagens:** recorte, zoom (`30%`–`300%`), rotação, espelhamento e capa padrão automática; imagens passam por checagem de assinatura real, deduplicação e fallbacks.
- **Volumes & Juntar Abas (`Unificar` / `Lote`):** troca de volume por capítulo, **Editar URLs**, **Remover desmarcados** com **Desfazer**, **Limpar Obra** e **Juntar Abas** (coletânea, livros separados ou fila independente em **Lote**).
- **Modo Seguro, Biblioteca & Cache Local:** controle de ritmo adaptativo (**Modo Seguro**), **cache de 7 dias no IndexedDB**, acompanhamento de atualizações na **Biblioteca**, logs filtráveis e **4 temas** no Chrome, Firefox 128+ e Firefox para Android 142+.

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

> **Status de Lançamento (`v1.12.0-beta`):** Publicado na [Chrome Web Store](https://chromewebstore.google.com/detail/webpullbook/eailegajfmmhmacieflbeaccidiobgag) (Chrome, Edge, Brave, Vivaldi, Opera e Chromium) e no [Firefox Add-ons (AMO)](https://addons.mozilla.org/firefox/addon/webpullbook/) (Firefox 128+ Desktop e Firefox para Android 142+ no `manifest.json`). Os pacotes ZIP manuais também estão disponíveis em [GitHub Releases](https://github.com/WiltonGabriel/WebPullBook/releases).

### Instalação (Mozilla Firefox)

Compatível com **Firefox 128+** (Desktop) e **Firefox para Android 142+** (Manifest V3):

1. Acesse a página oficial do [WebPullBook no Firefox Add-ons](https://addons.mozilla.org/firefox/addon/webpullbook/).
2. Clique em **Adicionar ao Firefox** e confirme as permissões. As atualizações passam a chegar automaticamente pela loja.

### Instalação (Chrome / Chromium)

Compatível com **Google Chrome**, **Microsoft Edge**, **Brave**, **Vivaldi**, **Opera** e demais navegadores baseados em Chromium (Manifest V3):

1. Acesse a página oficial do [WebPullBook na Chrome Web Store](https://chromewebstore.google.com/detail/webpullbook/eailegajfmmhmacieflbeaccidiobgag).
2. Clique em **Usar no Chrome** (ou o botão equivalente no seu navegador) e confirme as permissões. As atualizações passam a chegar automaticamente pela loja.

> **Instalação Manual / Offline:** Você também pode baixar o pacote `WebPullBook-v*-chrome.zip` em [GitHub Releases](https://github.com/WiltonGabriel/WebPullBook/releases), extrair para uma pasta permanente, ativar o **Modo do desenvolvedor** em `chrome://extensions/` (`edge://extensions/` / `brave://extensions/`), clicar em **Carregar sem compactação** (*Load unpacked*) e selecionar a pasta extraída contendo o [manifest.json](manifest.json).

> **Para Desenvolvedores:** Se quiser editar o código ou contribuir, clone o repositório (`git clone https://github.com/WiltonGabriel/WebPullBook.git`) e carregue a pasta sem compactação no Chromium ou como extensão temporária via `about:debugging#/runtime/this-firefox` no Firefox. Consulte [CONTRIBUTING.pt.md](docs/pt/CONTRIBUTING.pt.md).

### Uso Básico

1. Abra o índice ou qualquer capítulo da obra e clique no ícone do **WebPullBook** na barra do navegador.
2. Escolha **Por Volume** ou **Arquivo Único**, defina o **Perfil de Exportação** e o formato (**EPUB**, **CBZ**, **PDF**, **HTML**, **MD**, **TXT**) e ajuste capítulos ou capa se quiser.
3. Clique em **Empacotar EPUB** (ou `Ctrl+Enter`). Os arquivos salvam em `Downloads/WebPullBook/<Título>/` por padrão (personalizável em **Configurações**).
4. Clique em **Salvar na Biblioteca** para acompanhar novos capítulos no futuro.

### Sites sem Parser Dedicado

Em sites desconhecidos, o **Universal Smart Extractor** oferece **Modo SPA**, inferência pela **URL do 1º capítulo**, seleção ao vivo (**Selecionar na página**), **Assistente de IA** opcional e **Regras por Domínio** em **Configurações** (`Automático`, `Assistido`, `Manual` ou `Personalizado`). Consulte [SMART_EXTRACTOR.pt.md](docs/pt/SMART_EXTRACTOR.pt.md).

### Formatos de Saída

- **EPUB 2 / EPUB 3 (`.epub`):** pacote OCF padrão com capa, sumário clicável, metadados de volume, notas pop-up opcionais e modos **EPUB 3 Layout Fixo** (`pre-paginated` RTL/LTR) ou **Webtoon** contínuo para obras visuais.
- **CBZ (`.cbz`):** arquivo de quadrinhos com ordem estrita das páginas, filtro opcional de banners/ícones pequenos, detecção de página dupla e `ComicInfo.xml` v2.0.
- **PDF (`.pdf`), HTML (`.html`), Markdown (`.md`), TXT (`.txt`):** PDF paginado pelo diálogo de impressão do navegador, HTML offline autocontido, Markdown com YAML frontmatter opcional ou texto puro.

---

## Estrutura do Projeto

```text
WebPullBook/
├── .github/            # Templates de Issue/PR, Segurança, Conduta, Dependabot e workflows CI/Release/Pages/CodeQL
├── _locales/           # Localização do manifesto da extensão (en, pt_BR)
├── AGENTS.md           # Regras de arquitetura, segurança e guardrails para agentes de IA
├── CHANGELOG.md        # Histórico oficial de versões (lido por scripts/extract-release-notes.mjs)
├── CONTRIBUTING.md     # Guia de desenvolvimento e criação de parsers (EN + espelho docs/pt/)
├── LICENSE             # Licença do projeto
├── README.md / README.pt.md  # Visão geral do repositório (EN / PT-BR)
├── manifest.json       # Manifesto multi-navegador MV3 (Chrome + Firefox gecko)
├── docs/               # COMPATIBILITY.md, CHROMEWEBSTORE.md, PRIVACY*.md, SMART_EXTRACTOR*.md, READER_PRESETS*.md e docs/pt/
├── icons/              # Ícones da extensão e lojas (SVG + PNG)
├── scripts/            # Linter (check.mjs), sincronização/validação do site e extrator de release notes
├── src/
│   ├── background/     # Service worker / script de fundo MV3 + regra DNR Origin no Firefox
│   ├── core/           # BaseParser, net-fetcher, sanitização XHTML, imagens, EPUB, IndexedDB e ZIP
│   ├── exporters/      # Exportadores polimórficos (EPUB 2/3, CBZ, PDF, HTML único, Markdown, TXT)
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
- **Histórico de versões e segurança:** Veja [CHANGELOG.pt.md](docs/pt/CHANGELOG.pt.md) (ou [CHANGELOG.md](CHANGELOG.md)), [SECURITY.pt.md](docs/pt/SECURITY.pt.md) e [CODE_OF_CONDUCT.pt.md](docs/pt/CODE_OF_CONDUCT.pt.md). Toda a documentação espelho em português está disponível na pasta `docs/pt/`.

---

## Perguntas Frequentes (FAQ)

- **Funciona no Kindle, Kobo e celular?** Sim — escolha **Compatibilidade** (EPUB 2 para *Send to Kindle* / leitores antigos), **Compacto** (EPUB 3 com JPEG 1200px para Kobo / Calibre / PocketBook), **Padrão** (resolução original) ou **Somente Texto** ([guia](docs/pt/READER_PRESETS.pt.md)).
- **Como ficam meus dados e requisições?** Não há servidores próprios, telemetria ou coleta de dados. Tudo roda no seu navegador; apenas o endpoint de IA configurado por você recebe um digest estrutural compacto quando você clica em **Analisar com IA** ([Privacidade](docs/pt/PRIVACY.pt.md)).
- **Um site não carregou os capítulos. O que fazer?** Ative o **Modo SPA**, use **Selecionar na página**, informe a **URL do 1º capítulo** ou acione o **Assistente de IA** — ou abra uma issue no repositório ([guia Smart Extractor](docs/pt/SMART_EXTRACTOR.pt.md)).

---

## Autoria, Manutenção e Contribuições

O WebPullBook foi criado e é mantido por **Wilton Gabriel** ([@WiltonGabriel](https://github.com/WiltonGabriel)), contando com a colaboração de contribuidores da comunidade open source. O projeto é distribuído sob a [Licença GNU Affero General Public License v3.0 (AGPL-3.0-or-later)](LICENSE) e segue nosso [Código de Conduta](docs/pt/CODE_OF_CONDUCT.pt.md).

### Formas de Contribuir — Destaque para Desenvolvimento e Adição de Parsers

Contribuições voltadas para **parsers (adaptadores de sites e heurísticas de extração)** são a forma de maior impacto para expandir o alcance do WebPullBook:

- **Desenvolver e adicionar novos parsers (`src/parsers/`):** Quando uma plataforma de web novels, CMS ou portal utiliza APIs JSON paginadas, listas de capítulos via AJAX ou estruturas DOM próprias que o extrator genérico não cobre sozinho, crie uma nova subclasse de `BaseParser` em [src/parsers/](src/parsers/index.js) e registre-a acompanhada de fixtures HTML anonimizadas em [tests/fixtures/](tests/fixtures/snapshots.json). Veja o passo a passo completo em [CONTRIBUTING.md](CONTRIBUTING.md#adding-a-parser-adapter) ou na [página Como Contribuir](https://wiltongabriel.github.io/WebPullBook/pt/contributing.html).
- **Aprimorar o extrator heurístico genérico (`src/core/` & `src/parsers/generic-html.js`):** Evolua o [`BaseParser`](src/core/parser/base-parser.js), o [`GenericHtmlParser`](src/parsers/generic-html.js) ou o [`HtmlSanitizer`](src/core/sanitizer/sanitizer.js) para que sites, blogs e domínios espelho funcionem automaticamente sem depender de regras específicas por domínio.
- **Testar sites e atualizar a compatibilidade:** Teste o WebPullBook em novos sites e abra um PR atualizando [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) (o site oficial sincroniza as tabelas automaticamente a partir desse documento).
- **Reportar layouts ou bugs com logs de execução:** Abra uma issue em [Issues](https://github.com/WiltonGabriel/WebPullBook/issues) usando o modelo *New Site Layout / Adapter Support* ou *Bug Report* e anexe o arquivo salvo em **Logs → Baixar Log**.
