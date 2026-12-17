# Histórico de Mudanças (Changelog)

[English](../../CHANGELOG.md) | **Português**

Todas as mudanças notáveis do **WebPullBook** estão documentadas neste arquivo (espelho de referência de [CHANGELOG.md](../../CHANGELOG.md)).

## [1.12.0] - 2026-12-17 (Beta)

### Parsers & Resiliência de Rede
- **Parser Estrutural Bookkor (`src/parsers/bookkor.js`, `src/parsers/index.js`, `docs/COMPATIBILITY.md`):** adicionado o adaptador `bookkor` (nível `Adicionado / Não Testado Oficialmente`) para portais de novels Laravel/Inertia/Vue 3 SSR (`.ep-chunk`, `article.novel-reader`), com extração de metadados via JSON-LD/Inertia, listagem paginada em ordem crescente (`?order=asc&page=` preservando `order=asc` nos links de paginação), resolução capítulo-para-índice, desembrulho de `<span class="nv-q">` em falas `.nv-say`, remoção de título `<p>` duplicado no início do capítulo e pausa automática (`isAntiBotChallenge`) ao detectar texto-isca anti-bot.
- **Correção de DOM Obsoleto no `TabRenderPool` (`src/core/network/tab-renderer.js`):** corrigido `isTabNavigationComplete()` para aguardar `tab.url` sair de fato de `previousUrl` (ignorando eventos prematuros na página anterior), aumentado o timeout padrão de navegação para `20s` e adicionada trava em `extractFromTab()` quando `finalUrl === previousUrl` para impedir reutilização do DOM do capítulo anterior.
- **Limpeza na Pausa, Banner Inteligente de Texto-Isca, Prioridade de Aba do Usuário & Reset no Recarregamento (`src/workspace/export/export-runner.js`, `src/core/network/tab-renderer.js`, `src/workspace/book/series-loader.js`, `src/workspace/locales/`, `src/parsers/bookkor.js`):** fechado o `TabRenderPool` imediatamente ao pausar a fila, ignorado o `tabPool._tabId` na busca `preferOpenTab` (priorizando a aba ativa/mais recente aberta pelo usuário), diferenciado o banner de pausa por texto-isca silencioso (`msgDecoyContentPaused`) dos bloqueios com CAPTCHA (`msgAntiBotPaused`) ou limite HTTP (`msgRateLimitPaused`), ajustado o intervalo padrão do `BookkorParser` para `3,5 s` e resetado `state.seriesRequiresTab` ao recarregar a obra para que índices estáticos não fiquem lentos com `spa=true` dos capítulos.

### Desempenho em Obras Grandes, Fluxo de Cache & Modo de Saída
- **Correção de Crash OOM no Firefox & Yield Cooperativo (`src/workspace/export/export-runner.js`, `src/workspace/book/chapters-ui.js`, `src/core/packaging/epub-builder.js`, `src/exporters/html-exporter.js`, `src/core/packaging/zip.js`):** substituída a reconstrução completa da tabela a cada onda por atualizações $O(1)$ in-place (`updateChapterRowsInTable`), removida a chamada $O(N^2)$ de `getVolumeGroups()` na renderização das linhas, adicionados yields cooperativos e checagens de cancelamento em exportações grandes, habilitados lotes paralelos limitados de compressão `deflate-raw` no ZIP (`4` simultâneos) e liberado progressivamente o DOM dos capítulos já serializados no EPUB (`_releaseChapterDomAfterSerialize`).
- **Tabela em Janelas, Delegação de Eventos & Selects de Volume Preguiçosos (`src/workspace/book/chapters-ui.js`, `src/workspace/book/volumes-ui.js`, `src/workspace/workspace.js`, `src/workspace/workspace.css`):** renderização incremental inicial de 150 linhas (`CHAPTER_TABLE_BATCH_SIZE`) com carregamento automático ao rolar e botões **Carregar mais / Mostrar todos**, delegação única de eventos em `#chapters-tbody`, hidratação sob demanda dos `<select>` de volume para obras com `> 100` capítulos visíveis, sincronização de seleção in-place sem reconstruir a tabela (`syncChapterSelectionViews`) e debounce de 120 ms no filtro.
- **Checagem de Cache Apenas por Chave, Fluxo na Biblioteca & Restauração de Sessão (`src/core/cache-store.js`, `src/workspace/library/cache-sessions-ui.js`, `src/workspace/export/batch-queue-ui.js`, `src/workspace/book/series-loader.js`, `src/workspace/locales/`):** adicionado `cacheStore.hasChapterKeys()` com `IDBObjectStore.getKey()` e memoização em `listSessionsWithStats()` para carregar ou restaurar obras grandes sem deserializar todo o XML para a RAM; simplificados os cartões de cache da Biblioteca para **Carregar na Obra** (e **Só Baixados** apenas quando o cache for parcial); sincronizado `renderSmartAssistant()` com limpeza de estados antigos ao restaurar sessões ou trocar de livro no lote; e ajustado o texto de sessão restaurada para referenciar o cache do navegador.
- **Modo de Saída Padrão Configurável & Persistência (`src/workspace/state.js`, `src/workspace/workspace.html`, `src/workspace/settings/`):** adicionadas as opções **Modo de Saída padrão** (`auto`, `by-volume`, `single`) e **Lembrar o último Modo de Saída usado** (ativo por padrão) em **Configurações -> Exportação & Formatos**, persistindo `lastPackMode` e `packMode` por sessão.
- **Rótulos de Interface mais Limpos (`src/exporters/cbz-exporter.js`, `src/parsers/`, `src/workspace/`):** removidos sufixos explicativos entre parênteses dos nomes de formato (`CBZ`), nomes de parsers, opções de seleção e rótulos de configurações em Português e Inglês, mantendo apenas unidades técnicas e contadores dinâmicos.

## [1.11.0] - 2026-12-13 (Beta)

### Suporte a Mangá, HQ & Webtoon (CBZ e EPUB 3 Layout Fixo)
- **Exportador `CbzExporter` & `ComicInfo.xml` v2.0 (`src/exporters/cbz-exporter.js`, `src/core/packaging/comic-helpers.js`):** adicionado suporte nativo ao formato `.cbz` preservando a ordem exata das páginas no DOM, nomes zero-padded (`0000_cover.<ext>`, `0001_0001.<ext>`), filtragem opcional de ícones/banners pequenos (com proteção fail-open), marcação `DoublePage="true"` em páginas duplas e metadados `ComicInfo.xml` v2.0 (`YesAndRightToLeft` / `Yes` / `No`, `FrontCover` / `Story`, dimensões reais `ImageWidth`/`ImageHeight`/`ImageSize`).
- **EPUB 3 Layout Fixo (`pre-paginated`) & Modo Webtoon (`src/core/packaging/epub-builder.js`, `src/core/packaging/epub-templates.js`, `src/exporters/html-exporter.js`):** adicionados modos de leitura configuráveis (`auto`, `manga-rtl`, `comic-ltr`, `webtoon`, `reflowable`) com metadados EPUB 3 Fixed-Layout (`rendition:layout`, `rendition:orientation`, `rendition:spread landscape`, `page-progression-direction="rtl|ltr"`), `<meta name="viewport">` calculado diretamente dos bytes da imagem (`readImageDimensions`), `rendition:page-spread-center` em páginas duplas e CSS de tira vertical contínua para Webtoons no EPUB e HTML Único.
- **Extração de Capítulos de Imagem & Auto-Scroll Lazy (`src/core/smart/content.js`, `src/core/sanitizer/`, `src/core/network/tab-renderer.js`, `src/parsers/madara-theme.js`, `src/parsers/generic-html.js`):** adicionada heurística `scoreComicImageContainer()` com rejeição de grades de recomendação, suporte ampliado a atributos `data-*` de lazy-loading, ajuste do `MadaraThemeParser` e do `GenericHtmlParser` para capítulos baseados em imagens e opção de auto-scroll (`scrollLazyImages`) no Modo SPA.
- **Layout da Chave da IA & Limpeza de Docs Opcionais (`src/workspace/workspace.html`, `src/workspace/locales/`, `README.pt.md`):** restaurado o campo de largura total para a chave de API (movendo **Salvar chave** / **Remover chave** para a linha de botões e exibindo pontos mascarados quando salva) e removidos os arquivos opcionais `docs/SEO_AND_GITHUB_PAGES.md` e `docs/pt/README.md`, mantendo todos os espelhos em português em `docs/pt/`.

### Regras Declarativas de Parser v2 & Gerenciador de Regras por Domínio
- **Motor de Regras Declarativas v2 (`src/core/parser/declarative-rule.js`, `src/core/parser/base-parser.js`):** adicionados filtros regex de inclusão/exclusão de URL (`urlIncludeRegex`, `urlExcludeRegex`), filtragem automática de links auxiliares secundários (`/pdf/`, `/download/`, comentários), seletores de título/exclusão por item (`titleSelector`, `titleExcludeSelector` para remover datas e selos acoplados), ordenação configurável (`auto`, `asc`, `desc`), seletores opcionais de metadados da obra e título de capítulo (`bookTitleSelector`, `authorSelector`, `coverSelector`, `synopsisSelector`, `chapterTitleSelector`), estado ativo/pausado (`enabled`) e origem da regra (`manual`, `ai`, `imported`) com retrocompatibilidade total das regras v1.
- **Barra Estratégica na Obra, Alerta de Conflito Nativo & CRUD Completo (`src/workspace/settings/domain-rules-ui.js`, `src/workspace/settings/domain-rules-modal.js`):** adicionada a barra `#active-domain-rule-bar` em **Metadados da Obra** com status (ativa/pausada), origem, aviso quando há conflito com parser nativo e ações rápidas (**Editar / Pausar-Ativar / Excluir**); adicionado diálogo de confirmação ao tentar salvar regra sobre um domínio já atendido por parser dedicado; e criado o modal `#domain-rules-modal` para listar, buscar, criar, editar todos os campos v2 (mantendo `#rule-edit-domain` editável em **Nova Regra** mesmo com uma obra já carregada), pausar/ativar, excluir com confirmação e importar/exportar receitas JSON individuais ou em lote.

### Assistente de IA Agêntico v2
- **Chave de API Somente Gravação & Capas 100% Nativas (`src/workspace/settings/`, `src/core/ai/`, `src/workspace/assistant/`):** alterado o salvamento da chave de API da IA para modo somente gravação (botões **Salvar chave** / **Remover** com limpeza imediata do campo e sem opção de revelar a chave salva), removida a extração/sobrescrita de capa (`coverSelector` / `coverUrl`) dos prompts e planos da IA para manter a capa nativa do parser e aplicadas apenas lacunas vazias de título/autor/sinopse.
- **Timeout Robusto, Botão Cancelar & Logs `[AI]` (`src/core/ai/ai-client.js`, `src/core/ai/ai-analyzer.js`, `src/workspace/assistant/ai-assistant-ui.js`):** timeout por etapa da IA aumentado de `30s` para `75s` (com mensagem clara de tempo esgotado em vez de `"signal is aborted without reason"`), botão **Cancelar** (`#btn-smart-ai-cancel`) durante a análise e logs `[AI]` com tamanho do digest, tempo de cada etapa e resumo das ferramentas.
- **Digest HTML Cirúrgico & Loop de Ferramentas Read-Only (`src/core/ai/ai-digest.js`, `src/core/ai/ai-tools.js`, `src/core/ai/ai-client.js`, `src/core/ai/ai-analyzer.js`):** digest enriquecido com esqueletos HTML podados dos itens/capítulos (`sampleFirstHtml`, `sampleLastHtml`, `sampleHtml`, `metadataHints`) e ferramentas locais read-only (`inspect_html`, `test_rule`) em loop limitado de múltiplos turnos para Gemini, OpenAI-compatível e Ollama detectarem datas no título ou sublinks auxiliares e corrigirem a regra antes de enviar a sugestão.
- **Progresso por Etapa & Refinamento Iterativo (`src/workspace/assistant/ai-assistant-ui.js`, `src/workspace/assistant/ai-preview-modal.js`):** exibição ao vivo de cada etapa (`#ai-progress-status`), botão **Refinar com IA** (`#btn-smart-ai-refine`) reenviando o plano anterior com a nova dica do usuário e badges dos filtros Declarativos v2 no modal `#ai-preview-modal`.
- **Conteúdo Multi-Nó & Trava Anti-Truncamento da IA (`src/core/parser/declarative-rule.js`, `src/core/parser/base-parser.js`, `src/core/ai/ai-tools.js`, `src/core/ai/ai-analyzer.js`):** substituição de `querySelector()` por `resolveCustomContentRoot()` (filtrando barras/menus, escolhendo a célula dominante ou mesclando blocos e painéis divididos) e comparação automática em `test_rule` e `validateAiExtractionPlan` para impedir que seletores sugeridos pela IA cortem capítulos grandes.

### Arquitetura, Biblioteca/Cache, Textos & Correções
- **Biblioteca/Cache com Regras v2, Barra Compacta & READMEs Enxutos (`src/workspace/`, `README.md`, `README.pt.md`):** suporte a regras declarativas v2 e regras pausadas (`buildOptionsFromDomainRule`) e logs `[LIB]` / `[CACHE]` nas checagens da Biblioteca e restauração do cache; barra lateral compactada (**Por Volume** / **Arquivo Único** e Modo Seguro simplificado); e READMEs bilíngues enxutos.
- **Cortes Finais de SRP, Raiz Limpa, Organização de Testes & Espaçamento de Títulos (`src/core/`, `src/workspace/`, `docs/CHROMEWEBSTORE.md`, `tests/`):** extração de `options-previews-ui.js` e `epub-frontmatter-templates.js`, movimentação de `CHROMEWEBSTORE.md` para `docs/CHROMEWEBSTORE.md`, organização de `tests/{core,parsers,workspace,tooling}/` (dividindo `workspace.test.js` em 4 suítes com `tests/helpers/workspace-env.js`) e correção de espaços em `extractCleanHeadingText()` para `<br>` e elementos de bloco internos.
- **Preservação de Links Inline na Prosa, Limpeza CodeQL & Verificação ao Vivo (`src/core/sanitizer/sanitizer.js`, `src/core/smart/url-heuristics.js`, `docs/COMPATIBILITY.md`):** proteção em `HtmlSanitizer.isNavContainer()` e no descarte de `NAV_LINK_PATTERNS` / `nextPrevUrls` via `isStandaloneNavLink()` para nunca remover palavras de links inline no meio de frases (como `"The next chapter will..."`), remoção de inicialização redundante sinalizada pelo CodeQL em `isTaxonomyUrl()` e promoção de `mediawiki` para `Verified & Tested` após verificação ao vivo em artigos e livros em subpáginas.
- **Validade de `<caption>` no EPUB 3 & Fallback de Prosa em Tabelas/Body (`src/core/sanitizer/sanitizer.js`, `src/core/smart/content.js`):** inclusão de `'caption'` em `ALLOWED_TAGS` para evitar texto solto inválido dentro de `<table>` no W3C EPUBCheck, além de fallbacks em `findSmartContentRoot()` para ensaios clássicos em `<td>` e livros diretos em `<body>` (removendo cabeçalhos/rodapés boilerplate).

### Universal Smart Extractor, Seletor Visual & Suporte MediaWiki
- **Evolução do Smart Extractor & Modos de Extração (`src/core/smart/`, `src/parsers/generic-html.js`, `src/workspace/assistant/`):** adicionados os **Modos de Extração** (`Automático`, `Assistido`, `Manual` e `Personalizado`), inferência pela URL do 1º (e opcionalmente 2º) capítulo via ancestral comum no DOM (`inferChaptersFromSeed`) e faixa numérica, detecção de linhas JS sem link, listas `<select>` / JSON-LD `ItemList` / feeds RSS-Atom, verificação de **Próximo Capítulo** com progresso ao vivo e botão **Parar**, detecção de cabeçalhos/rodapés repetidos (`detectRepeatedChapterBoilerplate`) e filtros mais rígidos contra links inline na prosa, URLs/namespaces utilitários de wiki (`?action=edit`, `redlink`, `oldid`, `diff`, `Especial:`, `Ficheiro:`, `Categoria:`) e blocos `.navbox`, `.hatnote`, `.ambox` e `.references`.
- **Melhorias no Seletor Visual (`src/workspace/tabs/visual-picker.js`):** adicionado **Pausar seleção** (`P` / `Alt+Clique`) para fechar anúncios/pop-ups direto no site, **Cancelar** mantendo na aba de origem, confirmação via **Concluir** para seletores únicos (`content`, `exclude`, `next`) e bloqueio de retorno acidental em cliques isolados sem link.
- **Adaptador Estrutural MediaWiki & Prioridade de Seletores (`src/parsers/mediawiki.js`, `src/core/parser/parser-helpers.js`):** adicionado o adaptador estrutural `mediawiki` (`Adicionado / Não Testado Oficialmente`) para artigos e livros em subpáginas de wikis (priorizando `#mw-content-text .mw-parser-output` sobre `.mw-indicator` e ignorando `/Print_version`), além de `queryFirstSelector()` para respeitar ordem de prioridade nos seletores dos parsers.

### Assistente de IA Opcional (Chave Própria & Local)
- **Análise por IA com Privacidade & Validação Local Endurecida (`src/core/ai/`, `src/workspace/assistant/ai-assistant-ui.js`, `src/workspace/assistant/ai-preview-modal.js`):** análise estrutural opcional com Google Gemini, APIs compatíveis com OpenAI via HTTPS e servidores locais (`Ollama`, `LM Studio`), com termo de consentimento único, descoberta automática de modelos, avisos inline, filtro de ruído para sublinks de ação secundária (como `/pdf/`), resumo de linhas multi-link, normalização automática da ordem para crescente, aviso quando já existe parser dedicado, modal paginado **Ver mais** (`25`/página + filtro + salto de página) e explicação clara entre **Aplicar e Salvar Regra p/ Domínio** e **Aplicar só nesta obra**.

### UX do Workspace, Arquitetura Modular & Documentação
- **Painéis Separados, Capítulos Curtos, Limpar Obra & Configurações Responsivas (`src/workspace/`):** separação entre **Assistente de Extração**, **Assistente de IA** e botão sempre visível **Reportar site no GitHub** (pré-preenchido via `04_parser_support.yml`), botão **Limpar Obra** com confirmação, opção para pular capítulos curtos (desativada por padrão, mínimo de 50 palavras), avisos do topo com botão de fechar e confirmação para alertas/erros, progresso de exportação em múltiplas fases, ícones SVG minimalistas na barra de capítulos e grade em duas colunas equilibradas na aba **Configurações**.
- **Modularização SRP, Subpastas por Domínio & Guias Bilíngues (`src/core/`, `src/workspace/`, `docs/`, `website/`):** reorganização dos módulos de `src/core/` (`ai`, `network`, `packaging`, `parser`, `sanitizer`, `smart`) e `src/workspace/` (`assistant`, `book`, `export`, `library`, `settings`, `tabs`, `ui`) com zero imports circulares, adição dos guias `PRIVACY` e `SMART_EXTRACTOR` em EN/PT-BR e descrição do projeto atualizada na documentação e no site oficial.

## [1.10.0] - 2026-11-28 (Beta)

### Perfis de Exportação, Parágrafos Limpos & Navegação no EPUB
- **Perfis Multiformato & Normalização de `<br />` (`src/workspace/state.js`, `src/workspace/options-storage.js`, `src/exporters/html-exporter.js`, `src/core/sanitizer.js`):** desacoplados os perfis de exportação de `outputFormat` e substituídos os nomes de marca por quatro perfis orientados à função (`standard`, `compact`, `textonly`, `compat` + `custom`) com migração automática dos IDs antigos, resumo dinâmico por formato, suporte a `compressImages` em HTML/PDF e conversão de prosa separada por `<br />` em `<p>...</p>` individuais (corrigindo blocos gigantes em tradutores como o Calibre Ebook Translator e melhorando a tipografia KF8/KFX preservando poemas curtos).
- **Índice Clicável no EPUB, Página Inicial do Livro & Detecção de Front-Matter (`src/core/epub-builder.js`, `src/core/epub-templates.js`, `src/workspace/chapters-ui.js`):** separado o arquivo técnico `OEBPS/nav.xhtml` (`properties="nav"`, apenas no manifest) da página visível e clicável `OEBPS/text/toc.xhtml` no `<spine>` do EPUB 3, adicionadas as opções `infoPageMode`, `tocPageMode` (`always` / `auto` / `none`) e `bookStartPage` (`chapter` / `cover` / `info` / `toc`), além de detecção automática com badge na tabela para capítulos iniciais do próprio site com Índice ou Informações.

### Juntar Abas (`Unificar` / `Lote`), Editor de Capa & Confirmações
- **Juntar Abas (`Unificar` / `Lote`) & Parser Real por Aba (`src/workspace/tab-picker.js`, `src/workspace/batch-queue-ui.js`, `src/parsers/index.js`, `src/core/base-parser.js`):** adicionados dois modos explícitos em **Juntar Abas** (**Unificar** para volume único ou livros separados com título/autor/capa/arquivo próprios por obra, e **Lote** para carregar cada aba como obra completa independente na fila de lote com exportação conjunta e salvamento na biblioteca) e corrigidos `resolveParserForChapterUrl` e `detectChapterParser` via DOM para usar o parser especializado de cada aba em vez de travar em `generic-html`.
- **Editor de Capa Responsivo, Modais de Confirmação & Diagnóstico do "Salvar como" (`src/workspace/cover-editor.js`, `src/workspace/logger.js`, `src/workspace/download-storage.js`):** adicionado o modal responsivo de edição de capa para desktop e Android (`#btn-edit-cover` com zoom de `30%` a `300%` por pinça/scroll, arraste, alças de recorte, proporções, preenchimento de fundo no zoom-out, rotação/espelhamento e preservação da URL original para Recarregar Capa), confirmações antes de limpar o cache ou remover itens da biblioteca e detecção de prompt do navegador com aviso sutil quando as configurações do navegador sobrescrevem o download silencioso.
- **Padrões Editáveis da Página Final, Aba Sobre Ampliada & Precisão no Recorte (`src/workspace/options-storage.js`, `src/workspace/cover-editor.js`, `src/workspace/workspace.html`):** preenchimento inicial editável do título e da mensagem da página final com prévia ao vivo (`#end-page-preview`), ancoragem da imagem no Editor de Capa para que o arraste das alças de recorte mantenha a imagem parada ao fundo (preservando o recorte livre ao redefinir, com cursores direcionais e áreas de toque maiores) e ampliação da aba **Sobre** com resumos objetivos de **Perfis de Exportação** e **Principais Recursos**.

### Documentação, Site & Capturas
- **Documentação, Site Bilíngue & Capturas Atualizadas (`README.pt.md`, `docs/pt/CONTRIBUTING.pt.md`, `CHROMEWEBSTORE.md`, `website/`):** alinhamento dos guias do repositório, ficha das lojas e site bilíngue aos Perfis de Exportação orientados à função, fluxos Unificar/Lote e Editor de Capa; substituição das capturas por novas imagens `1280×800` em RGB 24-bit (incluindo `workspace-cover-editor.png`) e ampliação dos testes automatizados de unidade e parsers para os fluxos Normal, Unificar e Lote.

## [1.9.0] - 2026-11-28 (Beta)

### UX do Workspace, Configurações & Polimento Mobile
- **Aba Configurações & Cabeçalho Limpo (`src/workspace/`):** renomeada **Opções Avançadas** para **Configurações** (`Settings`), removidos os seletores de idioma e tema do cabeçalho superior para deixar desktop e Android mais limpos e movidos **Idioma da Interface** e **Tema da Interface** para logo abaixo de **Perfil de Leitor** em **Geral & Perfil de Leitor** (sem alterar o perfil ativo para Personalizado).
- **Separação de Arquivos vs. Exportação & Formatos (`src/workspace/workspace.html`, `src/workspace/settings-io.js`):** dividido o bloco unificado em **Arquivos & Destino** e **Exportação & Formatos**, cada um com botão próprio de **Restaurar Padrão**.
- **Opções de Exportação para PDF & Markdown (`src/exporters/html-exporter.js`, `src/exporters/markdown-exporter.js`):** adicionadas opções de **PDF** para tamanho da página (`Automático`, `A4`, `Carta`, `A5`), margens (`Padrão`, `Compacta`, `Ampla`) e quebra de página por capítulo (`pdfPageSize`, `pdfMargins`, `pdfChapterBreak`), além de **YAML frontmatter** opcional (`mdYamlFrontmatter`) no Markdown para Obsidian e Logseq.
- **Aviso Pós-Download, Nota de Pasta & Confirmação ao Limpar Log (`src/workspace/logger.js`, `src/workspace/download-storage.js`, `src/workspace/workspace.js`):** adicionado toast discreto exibindo o caminho exato salvo após o download, aviso sobre suporte do navegador ao escolher pasta fora de `Downloads` e modal de confirmação antes de limpar os logs.
- **Aba Sobre Ampliada, Rodapé, Abas Deslizáveis & Correção de Download no Firefox Android (`src/workspace/`):** adicionada a aba **Sobre** (visão geral, guia em 3 passos, resumo de formatos, atalhos/solução rápida e links do projeto/releases), rodapé discreto, barra de abas com arrasto lateral por toque e roteamento automático para `<a download>` no Firefox para Android (evitando travamento na API `chrome.downloads.download` no celular), validados diretamente no Firefox para Android.

## [1.8.1] - 2026-11-28 (Beta)

### Interface do Workspace, Localização & Higienização
- **Ícones Padronizados nas Abas (`src/workspace/icons.js`, `src/workspace/workspace.html`):** adicionados ícones SVG minimalistas (`book-open`, `library`, `terminal`) ao lado de `sliders` nas quatro abas principais do workspace.
- **Tradução Dinâmica de Formatos (`src/workspace/options-storage.js`, `src/workspace/locales/`):** adicionados atributos `data-i18n` às opções de `#output-format` para traduzir ao vivo **PDF**, **HTML Único** e **Texto Puro** entre Português e Inglês.
- **Limpeza de Permalinks em Documentações (`src/core/base-parser.js`, `src/core/sanitizer.js`):** removidos links âncora de cabeçalho do tipo Sphinx/MkDocs (`.headerlink`, `.anchorjs-link`, `¶` e `#` em títulos) sem afetar notas de rodapé nem o símbolo `¶` no texto corrido.

### Site Oficial & Distribuição
- **Seção de Download Reorganizada (`website/`):** atualizadas as páginas bilíngues de Início e Instalação com cartões lado a lado para **Mozilla Firefox (Desktop 128+ e Android 142+)** e **Chrome e Navegadores Chromium**, barra dedicada para **Download Manual** no GitHub Releases (com os pacotes ZIP de Chrome e Firefox + SHA-256) e acesso rápido às instruções pelo código-fonte.

## [1.8.0] - 2026-11-28 (Beta)

### Formatos de Saída, UX do Workspace & Qualidade
- **Exportação para PDF (`src/exporters/pdf-exporter.js`, `src/exporters/html-exporter.js`, `src/workspace/download-storage.js`):** adicionada a opção dedicada **PDF (Imprimir / Salvar PDF)** (`outputFormat: "pdf"`) e regras `@page` + `@media print` diagramadas como livro (esquema claro na impressão, quebras de página entre capa, sumário, capítulos e página final, além de `break-inside: avoid` em imagens, tabelas, citações e código), abrindo o diálogo nativo Salvar como PDF via iframe oculto com o título do livro pré-preenchido.
- **Aviso de Capítulos Curtos (`src/workspace/export-runner.js`, `src/workspace/logger.js`):** exibe aviso leve nos logs, na tabela e no relatório pós-exportação quando um capítulo extraído tem menos de 50 palavras e nenhuma imagem, ajudando a detectar páginas bloqueadas ou incompletas antes de enviar ao leitor.
- **Atalho de Teclado (`src/workspace/workspace.js`):** adicionado `Ctrl+Enter` / `Cmd+Enter` no workspace para iniciar o empacotamento quando houver capítulos selecionados e nenhum modal/área de texto estiver ativo.

### Firefox para Android (142+), Empacotamento Duplo & Prontidão nas Lojas
- **Compatibilidade com Firefox para Android (`manifest.json`, `src/background/service-worker.js`, `src/workspace/`):** adicionado `browser_specific_settings.gecko_android` (`strict_min_version: "142.0"`), fallback automático para `<a download>` quando `chrome.downloads` está ausente ou indisponível no celular, fallback em `tabs.create` sem `index`, prévia de destino simplificada no mobile e ajustes responsivos para toque (`dialog` com `100dvh`, alvos de 40px, checkboxes maiores e HUD do seletor visual adaptável).
- **Empacotamento Duplo Chrome e Firefox (`scripts/package-extension.mjs`, `.github/workflows/`):** criados os scripts `npm run package:chrome`, `npm run package:firefox` e `npm run package:all` gerando pacotes limpos `WebPullBook-v<versão>-chrome.zip` (sem `background.scripts`, `browser_specific_settings` e `README*.md`) e `WebPullBook-v<versão>-firefox.zip` (sem `background.service_worker`) no CI e nas Releases do GitHub.
- **Ficha da Chrome Web Store, Promo Tile & Privacidade (`CHROMEWEBSTORE.md`, `website/`):** gerado o Small Promo Tile `440×280` em PNG 24-bit RGB sem canal alpha (`website/assets/images/cws-promo-small-440x280.png`) e alinhados `CHROMEWEBSTORE.md` e as páginas bilíngues de Privacidade e Instalação (`website/privacy.html`, `website/pt/privacy.html`, `website/installation.html`, `website/pt/installation.html`) às diretrizes de revisão das lojas.

## [1.7.2] - 2026-11-24 (Beta)

### Interface, Parsers & Empacotamento Enxuto
- **Ícones SVG Minimalistas & Seletor de Parser Localizado (`src/workspace/`):** adicionados ícones SVG no estilo Lucide/Tabler criados exclusivamente via `document.createElementNS` (zero emojis, zero `innerHTML`) em botões principais, seletores visuais, modais e banners de status em todos os temas, com `data-i18n` na opção automática do parser para traduzir ao trocar de idioma.
- **Integridade de Parsers & XHTML (`src/parsers/madara-theme.js`, `src/core/base-parser.js`, `src/core/xhtml-serializer.js`):** removidos textos promocionais iniciais das sinopses no `MadaraThemeParser`, reforçadas as heurísticas de título e sinopse no `BaseParser` (`h1.entry-title` e rejeição de `.entry-content` com sumário) e corrigidos aninhamento de `<aside>` em listas `<ol>` e normalização EPUB 2 em `serializeChapterXhtml()`.
- **ZIP Enxuto, Ferramentas Dev & CI Cross-Browser (`package.json`, `.github/workflows/`):** pacote da extensão enxugado com `zip -9 -r` apenas com arquivos necessários (`manifest.json _locales icons src LICENSE README.md README.pt.md`, sem `docs/`), migração dos testes para `jsdom` + `fake-indexeddb` mantendo zero dependências em runtime, inclusão de `@biomejs/biome` e `addons-linter` em `devDependencies` e execução automatizada de testes E2E reais do Firefox 128+ MV3 no CI.

### Site Oficial & Documentação
- **Reformulação do Site Bilíngue (`website/`, `docs/`):** reestruturação das 14 páginas em Inglês e Português com Início focado em leitores comuns, detalhamento das 6 seções de Opções Avançadas, Instalação prática, FAQ ampliado, Política de Privacidade detalhada e guia de Contribuição em duas partes com cartões clicáveis; correção da regra CSS `.callout > strong`, inclusão de favicons e popover único no cabeçalho, realocação de `docs/pt/READER_PRESETS.pt.md`, regeneração das capturas `1280×800` (`aether-archive.example`) e banner social `AGPLv3`, busca/filtro escalável na Compatibilidade e sincronização automatizada de `sitemap.xml` e `robots.txt`.

## [1.7.1] - 2026-11-23 (Beta)

### Segurança, Integridade & Confiabilidade EPUB/Exportação
- **Sanitização, XHTML & Conformidade EPUB 2/3 (`src/core/sanitizer.js`, `src/core/xhtml-serializer.js`, `src/core/epub-builder.js`, `src/core/epub-templates.js`):** remoção de caracteres ilegais XML 1.0 e surrogates desemparelhados (`stripInvalidXmlChars`), serialização idempotente com clonagem de nós, normalização EPUB 2 (`<figure>`, `<figcaption>`, `<blockquote>`), proteção de notas pop-up, decodificação UTF-8 de `__cf_email__`, parser de `srcset` seguro para vírgulas, mapeamento de `<u>`/`<s>`, poda de âncoras `#fragment` órfãs, normalização BCP-47, conversão de `image/bmp` e localização dos rótulos estruturais dos livros (`Capa`/`Cover`, `Autor`/`Author`, `Sinopse`/`Synopsis`, `Sumário`/`Table of Contents`, `Início`/`Start`, `Informações`/`Information`, `Fim do Livro`/`End of Book`) nos exportadores EPUB, HTML, Markdown e TXT.
- **Imagens, ZIP32 & HTML Offline (`src/core/image-processor.js`, `src/core/zip.js`, `src/exporters/html-exporter.js`):** inspeção de magic bytes em 512 bytes (pulando BOM UTF-8/comentários e rejeitando SVG/HTML disfarçados), fundo branco `#ffffff` na conversão para JPEG, limites e checagens de path traversal/duplicatas no ZIP32 com fallback de compressão, escape de `</style`, escopo de IDs por capítulo e incorporação de imagens em `data:` URI no `HtmlExporter`.
- **Armazenamento, Workspace & Importação Segura (`src/workspace/`, `src/core/text-utils.js`):** adicionadas `sanitizeImportedOptions()`, `sanitizeDomainRules()`, `sanitizeCoverPreviewUrl()`, proteção contra path traversal em `sanitizePathSegment()`, `buildOutputPath()` e `writeBlobToDirectoryHandle()`, além de revogação segura de Blob URLs via `chrome.downloads.onChanged`.

### Concorrência, Rede, Parsers & CI
- **DNR, SPA & Cache (`src/core/dnr-rules.js`, `src/core/net-fetcher.js`, `src/core/cache-store.js`, `src/core/rate-limiter.js`, `src/background/service-worker.js`):** fila `withDnrLock` com contagem de referência para slots de imagem (`120..129`) preservando a regra ID `1` do Firefox e limpando regras órfãs ao fechar o workspace; timeout HTTP de 30s, suporte a HTTP-date em `Retry-After`, verificação de URL pós-redirecionamento no `TabRenderPool`, `PageDomCache` sensível à query string, `enforceStorageCap()` single-flight, rejeição de `<parsererror>` no cache e guardas monotônicas contra corridas na UI.
- **Parsers & Seletores (`src/core/base-parser.js`, `src/core/parser-helpers.js`, `src/core/selector-utils.js`, `src/parsers/`):** extração direta `POST /ajax/chapters/` no `MadaraThemeParser`, validação de `expectedFictionId` no RoyalRoad, proteção contra `NaN` em `?toc=` no ScribbleHub, `<dl>` e teto de paginação no NovelMania, suporte a capítulos somente-imagem e ordenação numérica segura (`ensureAscendingChapterOrder`).
- **Higiene de UI, Shims de Teste & Endurecimento de CI:** remoção de emojis da extensão, site e documentação; paridade de `data-i18n-aria`/`data-i18n-alt`; fidelidade ampliada em `dom-shim` e `idb-shim`; fixação de versão do `addons-linter` e verificação SHA-256 do EPUBCheck nos workflows de CI/Release.

## [1.7.0] - 2026-11-23 (Beta)

### Firefox MV3, Localização e Prontidão para Lojas
- **Localização do Manifesto (`_locales/`):** adicionada localização nativa (`en` e `pt_BR` com `default_locale: "en"`) e validação automática no CI via `addons-linter` sobre o pacote `.zip` em `.github/workflows/ci.yml`, `.github/workflows/release.yml` e `scripts/check.mjs`.
- **Permissões no Firefox & Imagens (`src/workspace/`, `src/core/`):** adicionado o banner contextual de permissão no Firefox MV3 em `workspace.html` (`chrome.permissions.request`), preservada a regra DNR ID `1` do Firefox junto ao fallback temporário de cabeçalho `Referer` (`120..129`) para imagens com hotlink protegido, expandida a limpeza de parâmetros `resize` e `w`/`h` numéricos em `toHighResCoverUrl()` e melhorado o disparo de downloads em blob no DOM.

### Diagnóstico de Seletores, Engine de Parsers e Testes
- **Botão Testar Seletores (`src/workspace/series-loader.js`):** adicionados `#btn-test-selectors` e `#selector-test-result` nas **Opções Avançadas** para validar sintaxe CSS, contar capítulos, palavras e imagens de amostra e oferecer pré-visualização ignorando cache (`{ bypassCache: true }`) sem alterar as regras salvas por domínio.
- **Deduplicação nos Parsers (`src/core/parser-helpers.js`, `src/core/selector-utils.js`, `src/parsers/`):** consolidados helpers compartilhados de URL, gêneros, DOM e seletores CSS entre adaptadores, além de ranking em passada única via `ParserRegistry.detectWithScores()` em `loadSeriesWithParser()`.
- **Separação de Testes e E2E no Chromium (`tests/`):** divididos os testes unitários do núcleo para `tests/net-fetcher.test.js`, `tests/rate-limiter.test.js` e `tests/text-utils.test.js` com `tests/helpers/parser-snapshot.js`, e adicionados testes E2E reais para captura viva via `sourceTabId`, hidratação SPA via `TabRenderPool` e diagnóstico de seletores.

### Site Oficial, Documentação e Migração de Licença
- **Site Oficial e Automação (`website/`, `scripts/`):** removido o `syncDocsFromRepo()` obsoleto em `website/assets/js/site.js`, automatizada a sincronização de links `[data-wpb-link]`, JSON-LD e `<lastmod>` em `website/sitemap.xml` via `scripts/sync-website.mjs`, adicionada a tabela de Guardrails em `AGENTS.md`, atualizado o link de instalação no Firefox (AMO) nas notas de release e corrigidos os alertas do CodeQL.
- **Licença (`AGPL-3.0-or-later`):** licença do projeto atualizada para **GNU Affero General Public License v3.0 (`AGPL-3.0-or-later`)**.

## [1.6.1] - 2026-11-20 (Beta)

### Ajustes de Interface & Capa
- **Botão Recarregar Capa (`src/workspace/cover-ui.js`):** o botão **Alta Res.** foi substituído por **Recarregar Capa**, que restaura a capa original da obra após **Gerar Capa**, **Limpar Capa** ou envio local (buscando novamente na página de origem quando necessário) e aplica automaticamente o upgrade de URL para alta resolução. URLs de capa coladas manualmente também são melhoradas automaticamente.
- **Proporção da Prévia da Capa:** a moldura da prévia agora segue a proporção vertical `2:3` de livro, em vez de parecer quadrada.
- **Seletores mais limpos:** removidos emojis de bandeira e de tema dos seletores de idioma (`Português` / `English`) e de tema do workspace.

### Documentação
- Política concisa de versionamento `MAJOR.MINOR.PATCH` adicionada ao `AGENTS.md` e ao `CONTRIBUTING.md`, além do roadmap do Firefox para Android e das notas de publicação no Mozilla Add-ons em `CHROMEWEBSTORE.md`.

## [1.6.0] - 2026-11-20 (Beta)

### Novidades & Compatibilidade
- **Adaptador Estrutural NovelBin (`src/parsers/novelbin.js`):** adicionado adaptador React SPA com detecção por sinais estruturais de DOM, resolução automática de URL direta de capítulo para o índice da obra, extração de autor via JSON-LD e metadados completos, suporte a capa e fixtures anonimizadas de regressão (testado de ponta a ponta em múltiplas obras com W3C EPUBCheck).
- **Melhorias Genéricas no Motor SPA & Sanitizador:** corrigida condição de corrida por URL anterior obsoleta no `TabRenderPool` ao reutilizar aba em segundo plano entre capítulos; suporte a `waitForSelector` e checagem de `.skeleton` visível em `waitForDomStabilityInTab`; `looksLikeSpaShell()` agora ignora fallbacks de SEO em `<noscript>`; `BaseParser` ignora `meta[name="author"]` idêntico a `og:site_name`; `HtmlSanitizer` remove `.sr-only` / `.visually-hidden` sem imagens e cabeçalhos duplicados mesmo dentro de wrappers `<div>` diretos ou com separadores distintos.

### Segurança, Site & Documentação
- **Endurecimento de Segurança & Análise Contínua:** reforçada a validação de URLs e redirecionamentos (`resolveSafeHttpUrl`, `assertSafeHttpUrl`, `sanitizeCoverPreviewUrl`), eliminados padrões de TOCTOU em disco, ativado CodeQL `security-and-quality`, atualizadas as políticas `.github/SECURITY.md` e `.github/CODE_OF_CONDUCT.md` e atualizadas as ações do CI.
- **Site Oficial & Documentação Bilíngue:** seletor com 5 temas, cabeçalho responsivo em linha única até 360px no celular, sincronização automática via `scripts/sync-website.mjs`, analytics GoatCounter sem cookies, padronização de docs principais e releases em inglês com espelhos em `docs/pt/`, expansão do `CONTRIBUTING` e filtro enxuto no workflow do GitHub Pages.

## [1.5.0] - 2026-11-20 (Beta)

### Novidades & Correções
- **Capa Padrão Automática com Logo (`src/workspace/cover-ui.js`):** quando a página de origem não possui imagem de capa detectável (ou ao criar livros via **Juntar Abas** / falha de carregamento remoto), o WebPullBook gera e aplica automaticamente uma capa padrão com o emblema oficial do projeto, título da obra e autor (também disponível manualmente no botão **Gerar Capa**).
- **Página Final do Livro (`OEBPS/text/end.xhtml` — Encerramento / Colofão):** página final configurável em **Opções Avançadas → Arquivos & Padrão EPUB** (título, mensagem em múltiplas linhas, resumo da obra, link da fonte e data de geração); o Sumário (`nav.xhtml` / `text/toc.xhtml`) fica sempre no início do livro quando ativado.
- **Seleção de Volumes e Capítulos (`Ctrl+Clique` e `Shift+Clique`):** alternância no botão **Selecionar Todos**, seleção individual com `Ctrl+Clique` e intervalo contínuo com `Shift+Clique` nos chips de volumes e na tabela de capítulos, além da normalização de cabeçalhos genéricos (`"Capítulos"`, `"Chapters"`, `"Sumário"`) para **`Volume 01`**.
- **Isolamento de Seletores CSS por Domínio:** seletores CSS e filtros regex (`customListSelector`, `customContentSelector`, `customExcludeSelector`, `customStripPatterns`) não ficam mais persistidos globalmente em `wpbOptions` (restritos à sessão do site ou às **Regras por Domínio** salvas), com fallback automático no `BaseParser` para o adaptador nativo quando um seletor retorna `0` capítulos.
- **Latência Manual centralizada em Opções Avançadas:** controle de intervalo manual entre capítulos (`0–30000 ms`, ajustável ao vivo e independente do Modo Seguro) em **Opções Avançadas → Rede, SPA & Resiliência**.
- **Site Oficial (GitHub Pages), Documentação e Segurança:** site bilíngue em `website/` sincronizado automaticamente com os documentos do repositório, `AGENTS.md`, `CHROMEWEBSTORE.md`, workflow de deploy no GitHub Pages (`pages.yml`), análise CodeQL (`security-and-quality` em `codeql.yml`), Dependabot (`dependabot.yml`), endurecimento de protocolos URL (`resolveSafeHttpUrl`, `assertSafeHttpUrl`, `sanitizeCoverPreviewUrl`) e geração de UUID via Web Crypto.

## [1.4.0] - 2026-11-20 (Beta)

### Novidades
- **Perfis de Leitor reformulados:** novos perfis **Kindle (Antigo)** (EPUB 2 para *Send to Kindle*) e **Kindle (Moderno)** (EPUB 3 para Calibre/KFX), além de Padrão Moderno, Kobo, Somente Texto e Padrão Antigo. Todos preservam cores originais. Guia completo em [READER_PRESETS.pt.md](READER_PRESETS.pt.md).
- **Seletor de perfil em Opções Avançadas:** perfis funcionam como predefinições fixas e alteram imediatamente todos os campos avançados correspondentes; editar qualquer campo muda para **Personalizado** automaticamente.
- **Sumário no início do livro & Página de Informações customizável:** Sumário no início por padrão (com opção de desativar, mover para o fim ou editar o título) e controles individuais na Página de Informações.
- **Tela de Loading & Captura Direta da Aba Ativa:** overlay de carregamento instantâneo e captura do DOM vivo da aba ativa (`sourceTabId`) via `service-worker.js` + `PageDomCache`.
- **Pipeline de Imagens Resiliente & Logs `[IMG]`:** detecção por *magic bytes*, fallback para bytes originais se canvas falhar, retry anônimo (`credentials: 'omit'`) em erros HTTP, deduplicação por hash de conteúdo, preservação de GIF/APNG/WebP animados e suporte a `srcset`/`<picture>`.
- **Melhorias no `GenericHtmlParser` & Sanitizador XHTML:** capítulos com `<br>`, classificação Índice vs. Capítulo, ordenação ascendente, remoção exata de `nextPrevUrls`, decodificação de `__cf_email__`, `wp-block-spacer` → `<hr>`, remoção de título duplicado e reescrita de links internos entre capítulos.
- **Modo Seguro Adaptativo, Latência Manual & Segurança SPA:** `AdaptiveRateLimiter` com backoff por latência/erros, respeito a `Retry-After`, espera cooperativa, `TabRenderPool` (1 aba reutilizável), *circuit breaker* anti-bot por domínio e botão **"Abrir página para verificar"**.
- **Biblioteca & Atualizações em Lote:** botão **Baixar Todas as Atualizações** e visualização unificada vs. separada por site.
- **Seletor Visual (`Apontar`)**, edição rápida e mesclagem de capítulos na prévia e **Notas de rodapé pop-up EPUB 3**.

### Arquitetura & Qualidade
- Refatoração completa seguindo o princípio de **Responsabilidade Única (SRP)** em `src/core/` e `src/workspace/`.
- Resolução de parser por domínio do capítulo (`resolveParserForChapterUrl`) para obras multi-domínio e *Juntar Abas*.
- Suíte de testes expandida + E2E Playwright Chromium + validação W3C `EPUBCheck` no CI.

## [1.3.0] - 2026-11-15 (Beta)

- **Suporte ao Mozilla Firefox (128+):** Manifest V3 cross-browser e remoção automática do cabeçalho `Origin: moz-extension://` via `declarativeNetRequest`.
- **Assistente Heurístico de Seletores CSS (`Auto-detectar seletores`)** e regra *"Innermost Node Wins"* em `GenericHtmlParser`.
- **Adaptadores Verificados:** Royal Road, Novel Mania e Scribble Hub com fixtures/snapshots completos.
- **Layout em 2 Colunas & 4 Temas:** Claro, Escuro, Sépia e Meia-noite.

## [1.2.1] - 2026-11-11 (Beta)

- Links clicáveis na aba **Logs**, botões diretos no relatório pós-empacotamento e automação de releases.

## [1.2.0] - 2026-11-11 (Beta)

- Relatório pós-empacotamento com severidade, badges na tabela de capítulos, fallback anônimo em imagens CDN, hardening do sanitizador e suíte `node:test` + `EPUBCheck` + E2E Playwright.

## [1.1.0] - 2026-11-11 (Beta)

- **Modo Seguro (Anti-Bloqueio)** opcional, proteção `HTTP 429`/`503`, cache persistente `IndexedDB` e fallback `i0.wp.com`.

## [1.0.2] - 2026-11-11 (Beta)

- Metadados EPUB 3 (`belongs-to-collection` / `group-position`) e `docs/COMPATIBILITY.md`.

## [1.0.1] - 2026-11-11 (Beta)

- Correção de `META-INF/container.xml`, `dc:subject` e `landmarks` em `nav.xhtml`.

## [1.0.0] - 2026-11-11 (Beta)

- Lançamento inicial open source do WebPullBook (MV3, EPUB 2/3, HTML, Markdown, TXT, SPA tab mode, Juntar Abas e Biblioteca).
