# Guia do Universal Smart Extractor (`generic-html`) — WebPullBook

> **English:** Veja [SMART_EXTRACTOR.md](../SMART_EXTRACTOR.md) para a documentação original em inglês.  
> **Página no Site:** [Funcionalidades — Seção 3](https://wiltongabriel.github.io/WebPullBook/pt/features.html#smart-extractor)

O **Universal Smart Extractor** (fachada `src/core/smart/smart-extractor.js` sobre os módulos `src/core/smart/*.js` + `src/parsers/generic-html.js`) extrai páginas e obras de sites sem adaptador dedicado, combinando heurísticas locais, Modos de Extração configuráveis, pista pela URL do 1º capítulo, seletor visual interativo e análise opcional por IA (`src/core/ai/ai-analyzer.js`).

---

## 1. Descoberta Automática de Capítulos e Texto

Ao abrir uma URL via `GenericHtmlParser`:

1. **Múltiplos Sinais de Lista e Feeds (`discoverListCandidates`):**
   - Pontua grupos de links por molde de URL e consistência de caminho, descartando links inline em parágrafos de prosa, nuvens de tags/gêneros, URLs e namespaces utilitários de wiki (`?action=edit`, `redlink`, `oldid`, `diff`, `Special:`/`Especial:`/`Ficheiro:`/`Categoria:`), blocos editoriais de wiki (`.navbox`, `.hatnote`, `.ambox`, `.references`, `.reflist`) e cartões de obras relacionadas (`isGenreOrTagCluster`, `isRelatedSeriesCardCluster`, `isTaxonomyUrl`).
   - Reconhece listas em menus `<select>` (`extractSelectChapters`), blocos JSON-LD `ItemList`, sumários laterais de documentação (`<aside>`/`<nav>`) e feeds RSS/Atom (`parseRssAtomFeed`).
   - Produz diagnóstico estruturado (`smartDiagnostics`) com nível de confiança `high`, `ambiguous` ou `none`.
2. **Linhas JS sem Link e Verificação de "Próximo Capítulo":**
   - Detecta listas construídas sem `<a href>` (botões ou `div`s clicáveis como `CAP. 1`, `CAP. 2`) via `detectNonLinkChapterRows`.
   - Em capítulos sem página de sumário, encontra links de *"Próximo Capítulo"* (`findNextChapterCandidate`), verifica 1 capítulo adiante (`verifyNextChapterCandidate`) e oferece coleta sequencial confirmada com botão **Parar aqui** (`#btn-smart-stop-crawl`).
3. **Isolamento do Texto & Capítulos de Imagem (`findSmartContentRoot`, `scoreComicImageContainer`):**
   - Descarta wrappers enganosos com baixa densidade de texto, mescla blocos irmãos contíguos quando o conteúdo vem dividido e pontua contêineres de leitura de mangá/HQ/webtoon ignorando grades de recomendação e resolvendo atributos `data-*` de lazy-loading.
4. **Fallback Automático via Aba SPA & Auto-Scroll Lazy (`TabRenderPool`, `scrollLazyImages`):**
   - Quando a resposta HTTP estática vem como casca JavaScript vazia (`looksLikeSpaShell`) ou incompleta (`shouldRetrySeriesSpaFallback`), o WebPullBook renderiza em aba auxiliar, pausa no disjuntor `isSpaDomainCircuitOpen` diante de bloqueios anti-bot e executa auto-scroll limitado para carregar imagens lazy quando habilitado.

---

## 2. Modos de Extração e URL do 1º Capítulo

Em **Modo de Extração**:
- **Automático:** Aplica listas de alta confiança automaticamente e pergunta apenas quando há dúvida real.
- **Assistido:** Mantém o Assistente acessível para confirmação em casos ambíguos.
- **Manual:** Usa exclusivamente os seletores salvos/manuais e **Regras por Domínio** (`wpbDomainRules`).

### Campo Dedicado da URL do 1º Capítulo

Com o Universal Smart Extractor ativo, `#smart-seed-section` aparece logo abaixo de *Mais metadados*:
- **URL do 1º capítulo (`#smart-first-url`):** Cole o link do primeiro capítulo ou selecione com **Usar aba aberta** (`#btn-smart-pick-tab`).
- **Inferência (`inferChaptersFromSeed`, `inferChaptersFromNonLinkRowsAndSeed`):** Combina a URL semente com linhas JS da página, clusters de links, URL opcional do 2º capítulo (ancestral comum no DOM) ou faixa numérica informando o último capítulo (`generateNumericUrlRange`).

---

## 3. Seletor Visual na Página (`Selecionar na página` / `Apontar`)

Acionado pelo Assistente ou por **Configurações -> Extração, Parser & Regras** (`src/workspace/tabs/tab-picker.js`):

- **Pausar Seleção (`Pausar seleção` / atalho `P` / `Alt+Clique`):** Libera cliques normais na página para fechar pop-ups, banners de cookies, avisos de anúncio ou expandir abas fechadas; clique em **Retomar seleção** ou pressione `P` novamente para continuar.
- **Teste Ao Vivo & Detecção de Texto Repetido:** Clicar em **Testar seletores** direto no Assistente testa os seletores em uma amostra real e compara capítulos via `detectRepeatedChapterBoilerplate` (executado também após exportações) para sugerir em 1 clique a inclusão de avisos/rodapés repetidos no **Filtro de texto / Regex**.
- **Refinamento e Escopo:** Ao clicar em um capítulo com link, destaca os capítulos correspondentes e exibe **`Refinar (2º cap.)`**, **`+ Escopo`** e **`− Escopo`**. Cliques em elementos isolados sem link (como um botão `X` de pop-up) não voltam para o WebPullBook e orientam o usuário a pausar ou clicar em um capítulo.
- **Modos de Bloco Único (`content`, `exclude`, `next`):** Destaca o bloco escolhido (com `+ Escopo` / `− Escopo` para texto/exclusão) e permite trocar de elemento antes de confirmar.
- **Concluir vs. Cancelar:** **`Concluir ({count})`** / **`Concluir`** aplica o seletor e retorna ao WebPullBook; **`Cancelar`** / **`ESC`** remove a barra mantendo você na aba do site.

---

## 4. Regras Declarativas v2 & Gerenciador de Regras por Domínio (`src/core/parser/declarative-rule.js`)

As receitas salvas por domínio (`wpbDomainRules`) suportam os campos de **Regras Declarativas v2** mantendo retrocompatibilidade total com a v1:

- **Filtros de URL e Limpeza de Títulos:** regex de inclusão/exclusão (`urlIncludeRegex`, `urlExcludeRegex`), descarte automático de links auxiliares (`/pdf/`, `/download/`, comentários), seletores por item (`titleSelector` e `titleExcludeSelector` para remover datas ou selos acoplados), ordenação explícita (`auto`, `asc`, `desc`) e seletores opcionais de metadados e título de capítulo (`bookTitleSelector`, `authorSelector`, `coverSelector`, `synopsisSelector`, `chapterTitleSelector`).
- **Barra Estratégica na Obra & Alerta Nativo (`#active-domain-rule-bar`):** exibe status ativa/pausada, origem (`manual`, `ai`, `imported`), aviso quando há conflito com parser nativo e ações rápidas (**Editar / Pausar-Ativar / Excluir**) direto em **Metadados da Obra** (com confirmação antes de sobrescrever parser dedicado).
- **Gerenciador CRUD Completo (`#domain-rules-modal`):** listar, buscar, criar, editar campos v2, pausar/reativar (`enabled`), excluir com confirmação e importar/exportar receitas JSON individuais ou em lote — sincronizadas também nas verificações da Biblioteca e restauração do Cache.

---

## 5. Análise Opcional com IA Agêntica v2 (`src/core/ai/ai-analyzer.js`)

Quando as heurísticas locais não bastarem, ative em **Configurações -> Assistente de IA (Opcional)** e use **Analisar com IA** no painel **Assistente de IA**:

1. **Consentimento, Provedores & Chave Somente Gravação:** exige confirmação única em `#ai-disclaimer-modal`. Suporta Google Gemini (cabeçalho `x-goog-api-key`), OpenAI / ChatGPT ou endpoints HTTPS compatíveis e servidores locais (`Ollama` em `http://localhost:11434`, `LM Studio` em `http://localhost:1234/v1`) com descoberta de modelos e **Testar conexão**. A chave usa interface somente gravação (**Salvar chave** / **Remover** com limpeza imediata do campo, pontos mascarados e sem opção de revelar).
2. **Digest Cirúrgico & Capas 100% Nativas:** envia apenas esqueletos HTML podados (`buildAiDomDigest` — clusters, `sampleFirstHtml` / `sampleLastHtml` / `sampleHtml`, `metadataHints` e dica opcional de 1 linha em `#smart-ai-hint`), sempre visíveis em **Ver resumo estrutural enviado à IA** (`#smart-ai-digest-preview`). A capa permanece exclusivamente nativa (a IA nunca recebe nem sobrescreve URLs de capa e preenche apenas lacunas vazias de título/autor/sinopse).
3. **Loop de Ferramentas Locais Read-Only, Progresso & Refinamento:**
   - `AI_CAPABILITY_SYSTEM_PROMPT` delimita exatamente o que o WebPullBook executa (`css_links`, `nonlink_rows_with_seed`, `url_template`, `select_dropdown`, `next_crawl`, filtros v2, `contentSelector`, `excludeSelector`, `requiresTabRender`).
   - Gemini, OpenAI-compatível e Ollama contam com loop limitado de ferramentas locais somente leitura (`inspect_html`, `test_rule`), timeout de `75s` por etapa, progresso ao vivo (`#ai-progress-status`), botão **Cancelar** (`#btn-smart-ai-cancel`) e logs `[AI]`.
   - `validateAiExtractionPlan` valida localmente contra o DOM real, exibe prévia paginada (`#ai-preview-modal` com selos v2), oferece **Refinar com IA** (`#btn-smart-ai-refine`) para reenviar o plano com novas dicas e botões **Aplicar e Salvar Regra p/ Domínio** ou **Aplicar só nesta obra**.
   - Se o site depender de recursos inexistentes na extensão (DRM, `<canvas>`, API opaca), a IA sinaliza `needsDedicatedParser: true` e orienta usar o botão sempre visível **Reportar site no GitHub** (`04_parser_support.yml`) com o diagnóstico preenchido.

Para detalhes completos sobre dados enviados e armazenamento de chaves, consulte [PRIVACY.pt.md](PRIVACY.pt.md).
