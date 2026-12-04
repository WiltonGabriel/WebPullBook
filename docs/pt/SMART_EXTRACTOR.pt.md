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
3. **Isolamento do Corpo do Texto (`findSmartContentRoot`):**
   - Descarta wrappers enganosos com baixa densidade de texto e mescla blocos irmãos contíguos quando o conteúdo vem dividido.
4. **Fallback Automático via Aba SPA (`TabRenderPool`):**
   - Quando a resposta HTTP estática vem como casca JavaScript vazia (`looksLikeSpaShell`) ou incompleta (`shouldRetrySeriesSpaFallback`), o WebPullBook renderiza em aba auxiliar e pausa no disjuntor `isSpaDomainCircuitOpen` diante de bloqueios anti-bot.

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

## 4. Análise Opcional com IA Embutida (`src/core/ai/ai-analyzer.js`)

Quando as heurísticas locais não bastarem, ative em **Configurações -> Assistente de IA (Opcional)** e use **Analisar com IA** no Assistente:

1. **Consentimento e Provedores:** Exige confirmação única no aviso inicial (`#ai-disclaimer-modal`). Suporta Google Gemini (chave própria via cabeçalho `x-goog-api-key`), OpenAI / ChatGPT ou endpoints HTTPS compatíveis e servidores locais (`Ollama` em `http://localhost:11434`, `LM Studio` em `http://localhost:1234/v1`), com botão **Testar conexão** e alternância de visibilidade da chave.
2. **Resumo Estrutural e Dica Opcional:** Envia apenas metadados estruturais (`buildAiDomDigest` + dica de até 1 linha em `#smart-ai-hint`), sempre visíveis em **Ver resumo estrutural enviado à IA** (`#smart-ai-digest-preview`).
3. **Limites Conhecidos & Validação Local:**
   - O prompt do sistema (`AI_CAPABILITY_SYSTEM_PROMPT`) delimita exatamente o que o WebPullBook consegue executar (`css_links`, `nonlink_rows_with_seed`, `url_template`, `select_dropdown`, `next_crawl`, `contentSelector`, `excludeSelector`, `requiresTabRender`).
   - `validateAiExtractionPlan` testa o plano contra nós reais do DOM (com até 1 retentativa automática). Se aprovado, exibe **Aplicar e Salvar Regra p/ Domínio** ou **Aplicar só nesta obra**.
   - Se o site depender de recursos inexistentes na extensão (DRM, `<canvas>`, API opaca), a IA sinaliza `needsDedicatedParser: true` e orienta abrir **Reportar site no GitHub** (`04_parser_support.yml`) com o diagnóstico preenchido.

Para detalhes completos sobre dados enviados e armazenamento de chaves, consulte [PRIVACY.pt.md](PRIVACY.pt.md).
