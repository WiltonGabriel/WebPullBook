# Privacidade, Arquitetura e Permissões — WebPullBook

> **English:** Consulte [PRIVACY.md](../PRIVACY.md) para a versão oficial em inglês.  
> **Página na Web:** [wiltongabriel.github.io/WebPullBook/pt/privacy.html](https://wiltongabriel.github.io/WebPullBook/pt/privacy.html)

Este documento descreve o que é executado no navegador pelo **WebPullBook**, como funcionam as requisições para os sites escolhidos, o que o **Assistente de IA opcional** envia (e o que nunca é enviado), como preferências e caches ficam salvos no dispositivo e a justificativa de cada permissão em [manifest.json](../../manifest.json).

---

## 1. Arquitetura e Escopo Sem Coleta

- **Sem Servidor Próprio ou Contas:** O WebPullBook não possui backend mantido pelo desenvolvedor, sistema de login, sincronização em nuvem (`chrome.storage.sync` nunca é usado), relatórios automáticos de erro nem telemetria na extensão.
- **Sem SDKs de Terceiros ou Bundler:** `dependencies` em [package.json](../../package.json) é vazio (`{}`); módulos ES nativos em `src/` rodam diretamente sob CSP estrita do Manifest V3 (`script-src 'self'`).
- **Declaração Mozilla Add-ons:** Alinhada com `data_collection_permissions: { "required": ["none"] }`.
- **Execução no Navegador:** Busca HTML, sanitização XHTML por whitelist (`HtmlSanitizer`), validação de imagens por *magic bytes*, geração de EPUB/CBZ/HTML/Markdown/TXT e empacotamento ZIP rodam dentro do navegador.

### O Que a Extensão Nunca Coleta

- Identificadores pessoais (nome, e-mail, dados financeiros, bases de IP ou impressão digital do dispositivo).
- Histórico de navegação fora das execuções iniciadas pelo usuário ou verificações da Biblioteca.
- Senhas salvas, tokens de login ou cookies brutos.

---

## 2. Requisições aos Sites de Origem e Sessão

- **Conexões Diretas aos Sites Escolhidos:** Ao carregar uma obra, verificar atualizações ou gerar um arquivo, o navegador acessa apenas os sites HTTP/HTTPS e CDNs de imagem selecionados por você.
- **Sessão do Navegador & Fallback de Imagens:** Requisições padrão usam `credentials: 'include'` para funcionar em páginas abertas na sua sessão; recusas de hotlink em CDNs recorrem a tentativas anônimas (`credentials: 'omit'`, `referrerPolicy: 'no-referrer'`) e regras temporárias de `Referer` em sessão (IDs `120..129`) removidas ao fechar o workspace (preservando a regra ID `1` no Firefox).
- **Sem Contorno de Restrições:** O WebPullBook não contorna DRM, paywalls, autenticação obrigatória ou desafios anti-bot; desafios Cloudflare/anti-bot acionam o disjuntor de domínio (`isSpaDomainCircuitOpen`) e pausam para intervenção do usuário em aba normal.

---

## 3. Assistente de IA Opcional (`src/core/ai/ai-analyzer.js`)

O **Assistente de IA** embutido no **Universal Smart Extractor** (`generic-html`) vem **desativado por padrão** e só executa quando configurado e acionado explicitamente pelo usuário.

### Princípios e Responsabilidade

- **Confirmação Prévia (`#ai-disclaimer-modal`):** Ao ativar ou acionar a IA pela primeira vez, um aviso explica o envio do resumo estrutural e deixa claro que o WebPullBook não usa servidor próprio e não possui vínculo ou responsabilidade sobre o provedor ou chave escolhida pelo usuário.
- **Provedores Suportados (`AI_PROVIDERS`):**
  - **APIs em Nuvem (chave própria):** Google Gemini (`https://generativelanguage.googleapis.com/v1beta`, enviando a chave no cabeçalho `x-goog-api-key`, nunca na URL) e OpenAI / ChatGPT ou endpoints compatíveis via HTTPS (`Authorization: Bearer ...`).
  - **Modelos Locais (Loopback):** Ollama (`http://localhost:11434/api/chat`, exige CORS liberado via `OLLAMA_ORIGINS` para páginas de extensão) e LM Studio / servidor local compatível com OpenAI (`http://localhost:1234/v1/chat/completions`).
- **Validação de Endpoint (`assertSafeAiEndpointUrl`):** Endpoints remotos exigem `https://`. `http://` é aceito exclusivamente em endereços locais (`localhost`, `127.0.0.1`, `[::1]`, `::1`); esquemas `file:` e `javascript:` são bloqueados.

### Conteúdo Exato do Resumo Estrutural (`buildAiDomDigest`)

Antes da chamada, `buildAiDomDigest` gera um resumo JSON compacto (`index`, `chapter` opcional e `userHint` opcional), visível em **Ver resumo estrutural enviado à IA** (`#smart-ai-digest-details`):

| Campo | O Que É Incluído | O Que Fica De Fora |
| :--- | :--- | :--- |
| `index` | URL HTTP/HTTPS da série, `<title>`, `<h1>`, `hasMain`/`hasArticle`, principais grupos de links (seletor CSS, quantidade, títulos/URLs de amostra e esqueletos HTML podados `sampleFirstHtml`/`sampleLastHtml`), metadados de linhas JS sem link (`count`, `minNum`, `maxNum`, seletor, amostras), links CTA iniciais, amostras de `<select>`, botões de paginação e `metadataHints` opcionais (sem URL de capa) | HTML completo da página, scripts (`<script>`), estilos (`<style>`), cookies, tokens de sessão, formulários, campos ocultos, URLs de capa e outras abas abertas |
| `chapter` *(opcional)* | URL de amostra do 1º capítulo (se informada), `<title>`, `<h1>`, até 5 blocos candidatos a conteúdo (seletor, contagens de texto/parágrafos/imagens, densidade de links, trecho curto de até 110 caracteres e esqueleto `sampleHtml`) e candidatos a botão Próximo | Texto integral dos capítulos, anotações do usuário e arquivos de imagem |
| `userHint` *(opcional)* | Até 300 caracteres digitados pelo usuário em `#smart-ai-hint` | Configurações salvas ou chaves de API |

### Validação Local e Proteção da Chave

1. O modelo retorna um plano JSON restrito aos mecanismos reais do WebPullBook (`css_links`, `nonlink_rows_with_seed`, `url_template`, `select_dropdown`, `next_crawl`, filtros regex/título v2 ou `needsDedicatedParser: true` quando o site exige ferramentas inexistentes como DRM, `<canvas>`, APIs fechadas ou URLs opacas). Ferramentas locais de leitura (`inspect_html`, `test_rule`) rodam apenas sobre o DOM em memória, sem novas requisições externas.
2. `validateAiExtractionPlan` testa o plano contra nós reais do DOM antes de exibir qualquer botão de aplicação (preservando a capa nativa da obra e preenchendo apenas metadados vazios).
3. A chave `aiApiKey` usa campo somente gravação (limpo imediatamente ao salvar e sem opção de revelar), permanece exclusivamente em `chrome.storage.local` (`wpbOptions`) e é removida automaticamente por `stripSensitiveOptions()` ao exportar ou importar backups de configuração.

---

## 4. Inventário de Dados Armazenados no Dispositivo

| Mecanismo | Chave / Banco | Finalidade e Controle |
| :--- | :--- | :--- |
| `chrome.storage.local` | `wpbOptions` | Preferências globais, Perfis de Exportação, tipografia, modelos de pastas, rede/SPA e opções da IA (`aiApiKey` omitido em exportações JSON; seletores de sites excluídos). Limpo em **Configurações -> Restaurar Tudo**. |
| `chrome.storage.local` | `wpbLibrary` | URLs de obras, metadados e capítulos conhecidos para **Verificar Todas**. Removido por item no botão **Remover**. |
| `chrome.storage.local` | `wpbDomainRules` | Seletores CSS (`listSelector`, `contentSelector`, `excludeSelector`, `nextSelector`), filtros regex e Modo SPA salvos por domínio via **Salvar p/ Domínio**. |
| `IndexedDB` | `WebPullBookCache` | XHTML sanitizado e sessões retomáveis (limite LRU de 64 MB, validade configurável com padrão de 7 dias, botão **Limpar Cache**). |
| `IndexedDB` | `WebPullBookHandles` | Referência opcional `FileSystemDirectoryHandle` para pasta personalizada em navegadores Chromium no computador. |
| `localStorage` | `wpb-color-scheme` | Token do tema selecionado (`light`, `dark`, `sepia`, `midnight`) para evitar flash visual ao carregar o workspace. |

---

## 5. Permissões Manifest V3 e Métricas do Site Público

- **`tabs`:** Lê URL da aba inicial, lista abas HTTP/HTTPS em **Juntar Abas**, ativa a aba-alvo no seletor visual e gerencia uma aba auxiliar reutilizável no Modo SPA.
- **`scripting`:** Zero `content_scripts` automáticos; executa somente em ações explícitas do usuário (captura do DOM ativo, SPA hidratado e injeção temporária do seletor visual).
- **`storage` e `downloads`:** Armazenamento local e salvamento de arquivos gerados na pasta `Downloads` (ou subpastas configuradas).
- **`declarativeNetRequestWithHostAccess` e `http://*/*` / `https://*/*`:** Regras temporárias de `Referer`/cabeçalho durante extrações ativas nos sites escolhidos pelo usuário.
- **Site Público (`wiltongabriel.github.io/WebPullBook`):** Separado da extensão, utiliza o GoatCounter para contagem agregada sem cookies nem rastreamento individual.

---

## 6. Relato Privado de Segurança

Para comunicar vulnerabilidades em privado (como falhas de sanitização XHTML, CSP ou path traversal), consulte [SECURITY.pt.md](SECURITY.pt.md) ou o original em [.github/SECURITY.md](../../.github/SECURITY.md).
