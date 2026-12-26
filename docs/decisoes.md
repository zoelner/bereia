# Decisões (ADRs) — `bereia`

> Identificadores de código e campos de dados em **inglês**; conteúdo teológico, docs e commits em **português**.
> Status geral: **PROPOSTO** — aguarda aprovação antes de virar código/JSONL.

## ADR-000 — Glossário PT→EN

Nomes definitivos dos identificadores (os campos do JSONL são irreversíveis):

- **Pastas:** `data/` (`sources/`, `canonical/`, `derived/`)
- **Tabelas:** `canonical_verses`, `verse_texts`, `original_words`, `strongs`, `edges`, `curation_log`, `reports`
- **Colunas-chave:** `book`, `chapter`, `verse`, `canon_status` (`protestant`|`deuterocanonical`), `theological_category`, `translation` (não `version`), `text`, `embedding`, `embedding_model`, `position`, `lexeme`, `strong_id`, `morphology`, `source_id`, `target_id`, `kind` (`tsk`|`thematic`|`manual`)
- **Metadados:** `thematic_tags`, `cultural_context`, `human_reviewed`, `reviewed_by`, `authorized_levels`
- **JSONL:** `canonical_id`; log de curadoria `{canonical_id, field, new_value, author, timestamp}`
- **Tipos Zod:** `CanonicalVerse`, `VerseText`, `Edge`, `CurationEntry`, `Report`, `User`
- **Tools MCP:** `search_theme`, `verse_exegesis`, `cross_references`

## ADR-001 — Códigos de livro USFM

`canonical_id` = `BOOK_CHAPTER_VERSE` com códigos **USFM/Paratext** de 3 letras (`GEN`…`REV`). Padrão da indústria e neutro de idioma. Parsers mapeiam os nomes de cada fonte → USFM via tabela versionada.

## ADR-002 — Versificação via TVTMS (gate da Fase 1)

Versificação-mestre KJV, normalizada via STEPBible TVTMS **antes** de gravar JSONL. Erro aqui contamina `canonical_id` sistematicamente, então: spike isolado do TVTMS + suíte de casos-ouro (títulos de Salmos, Ml 3/4, Jl 2/3, 3Jo, Rm 16:25-27, versos ausentes em textos críticos como At 8:37) com 100% de aprovação antes do primeiro `data/canonical/*.jsonl`.

## ADR-003 — Embedding: verso como base, perícope aditiva

1 vetor por verso é a base (precisão de ID + determinismo). Para recall temático, espaço adicional por perícope: tabela `passage_texts(passage_id, book, chapter, verse_start, verse_end, embedding, …)`, criada já na Fase 0 (vazia), populada quando o eval justificar. `search_theme` pode consultar perícopes e expandir para IDs de verso.

## ADR-004 — Ajustes de schema

- **Interpretações múltiplas:** tabela `interpretations(id, canonical_id, view_label, text, tradition, source, human_reviewed, reviewed_by)` em vez de flag. A geração apresenta as linhas **separadas**, nunca fundidas.
- **`theological_category`** = taxonomia fechada e curada (1 valor); **`thematic_tags`** = rótulos abertos (array, podem vir de IA não revisada).
- **Acesso:** enum `access_level` + tipo `User { id, access_levels }` desde a Fase 0 (hardcoded na PoC). Hard filter aplicado **antes** do ranking vetorial.

## ADR-005 — Determinismo por build de embedder

Vetores são reprodutíveis por **build** (modelo + revisão HF + deps pinadas), não entre builds distintos. `embedding_model` carimba a revisão em cada linha; `GET /health` expõe modelo+revisão e trava ingestão contra build divergente; teste de regressão (hash de vetores de um conjunto fixo) no CI. Re-embed exige bump explícito de revisão.

## ADR-006 — Fontes brutas: proveniência versionada, não redistribuição

Arquivos brutos de `data/sources/` ficam **fora do Git**: o STEPBible pede explicitamente para não redistribuir (atualizações fluem da fonte única) e o volume (dezenas de MB) incharia o repo. A auditabilidade vem de `data/sources/manifest.json`, versionado, com URL, commit do upstream, **sha256** e data de cada fonte — o pipeline de download da Fase 1 verifica os hashes, e um auditor reproduz o dado byte a byte a partir da origem oficial. Cadeia auditável: manifest (hash pinado) → parsers determinísticos → JSONL canônico (no Git) → Postgres (projeção).

## ADR-007 — Arquitetura hexagonal: alinhamento sem cerimônia

O desenho atual **já é hexagonal no que importa**: `packages/core` é o hexágono (domínio + ports: `RetrievalService`, futuro `HomileticGenerator`; `VersificationMapper`/`SourceInventory` são ports da ingestão), `apps/mcp-server` é adapter primário, parsers/embedder/Postgres são adapters secundários. Decisão: **não introduzir cerimônia** (pastas ports/adapters, DI container) na PoC — o custo não paga em repo solo cujo moat é dado, não framework. O que vale desde já é a **regra de dependência**, verificada em revisão: `core` não importa de `ingestion` nem de `apps`; `ingestion` não importa de `apps`; adapters dependem de ports, nunca o contrário. Desvio consciente e aceito: o schema Drizzle vive no `core` (é contrato declarativo da projeção, sem I/O); na Fase 2 o `PgRetrieval` nasce **fora** do `core` (adapter próprio) e, se a pureza apertar, o schema migra junto — reavaliar nesse momento, não antes.

## ADR-008 — Testes ancorados em requisito, não em implementação

Testes só mudam quando um **requisito** muda; refatorar implementação não pode exigir reescrever teste — se exigir, ou o teste estava acoplado errado, ou o contrato mudou de fato (e isso pede ADR/decisão, não ajuste silencioso). Âncoras válidas: (1) **ports públicos** (ex.: `toKjv`, estrutura retornada por `parseUsfx`, `RetrievalService`); (2) **formatos de upstream pinados** — a gramática TVTMS/USFX é requisito externo, então testes de gramática são testes de contrato, não de implementação; (3) **números exatos atrelados ao sha256 do manifest** (ex.: 15.933 regras, 31.102 versos) — mudam somente com bump consciente da fonte. Suítes de integração contra `data/sources/` fazem skip explícito quando o arquivo falta (CI), nunca verde falso; unitários usam estrutura sintética marcada como mock, jamais conteúdo teológico inventado.

## ADR-009 — Dado canônico em repo próprio (bereia-data)

O JSONL canônico sai do repo de código e passa a viver em **`zoelner/bereia-data`** (público), com o layout OQ-1 sob `canonical/` na raiz e README/NOTICE/LICENSE próprios (CC BY 4.0 para os derivados de fontes CC BY; domínio público preservado). Motivos: (1) o dado é 100% derivável enquanto não há curadoria — 136MB no repo de código só pesariam o clone; (2) a cisão já estava prevista (§2: `DATA_DIR` por env) e antecipa o destino da curadoria da Fase 5, que escreverá na fonte de verdade **sem migração futura**; (3) removê-lo depois do merge exigiria reescrita de histórico na `main` — a assimetria de custo decidiu o momento. O que NÃO muda: o dado continua **versionado em Git** (o `git diff` auditável entre builds é peça do gate de determinismo — só muda o repo onde acontece) e o Postgres continua projeção descartável. Ligação código↔dado: `CANONICAL_DIR`/`OUT_DIR` por env (default local `DATA_DIR/canonical`, gitignorado); sincronia auditada regenerando com `OUT_DIR` no clone do bereia-data e exigindo `git diff` vazio — o `BUILD_MANIFEST.json` (contagens + sha256 das fontes, sem timestamp) é a âncora. Atenção operacional: `build:canonical` **apaga o OUT_DIR inteiro**; por isso o alvo é o subdiretório `canonical/`, nunca a raiz do clone.

## ADR-010 — Port de exegese e localização do schema Drizzle (Fase 2)

Duas decisões tomadas na aprovação do plano da Fase 2 (2026-07-23). **(1) `getExegesis` é operação
NOVA** do `RetrievalService`: devolve verso + textos + `originalWords` (join com `strongs`, preservando
`strongId:null` dos estendidos) + `interpretations` como array cru — a separação de interpretações
divergentes é garantida PELO TIPO (fundir é impossível sem violar o contrato; anti-ambiguidade da §1).
`getVerse` permanece intocado (âncora ADR-008 preservada; operação simples continua barata). O shape
alinha com o que o stub do mcp-server já declara em `verse_exegesis` — a Fase 3 liga sem retrabalho.
**(2) O schema Drizzle PERMANECE em `packages/core`** (desfecho da reavaliação prevista no ADR-007):
é contrato declarativo sem I/O, consumido por dois adapters (ingestion/load e retrieval); movê-lo para
um deles criaria dependência adapter→adapter. `PgRetrieval` nasce em `packages/retrieval` (adapter
próprio, fora do core), com thin client de embedding de query pinado pela mesma trava ADR-005.

## ADR-011 — Votos das cross-references preservados (revisa a OQ-3 da Fase 1)

A Fase 1 lia o voto da OpenBible e o descartava, porque `edges` não tinha coluna de peso (OQ-3; peso ficou
no backlog). Sem ele, todas as 614.208 ligações valem o mesmo e a Fase 2 não consegue distinguir uma forte de
uma contestada. Decisões (2026-12-26): **(1)** `edges` ganha `votes` (inteiro, pode ser negativo; `null` para
origens sem votação). **(2)** Todas as edges continuam carregadas, inclusive as contestadas; filtrar é papel do
retrieval. `getCrossReferences` ordena por saltos, depois por mais votos e, em empate, pelo ID (critério fixo, sem
significado). O peso do voto na fusão da busca por tema fica para depois da medição. **(3)** Num range, cada verso de destino herda o voto da linha; par repetido fica com o
**maior** voto, o que independe da ordem da fonte. **(4)** Voto mede popularidade entre leitores, **não**
correção doutrinária, e não substitui curadoria. **(5)** `build:edges` regenera só as cross-references: a
eBible.org e a OpenBible publicam sempre na mesma URL, sem versão antiga, então atualizar uma fonte não pode
obrigar a trocar as outras. Consequência aceita: o canônico combina fontes de datas diferentes (textos de
2026-07-21, votos de 2026-12-21), e o sha256 de cada uma no `BUILD_MANIFEST.json` é o que identifica a origem.

## ADR-012 — IDs e siglas de tradução com collation fixa no banco

O desempate por ID (§2) só é determinístico se todo banco ordenar o ID do mesmo jeito, e a ordem de `text` depende
do locale: em `en_US.utf8` (a imagem do compose) `LEV_1_1` vem antes de `LEV_12_1`; em `C`, depois. Num empate
no corte do `limit`, isso troca o versículo devolvido. Decisão (2026-12-26): as colunas de `canonical_id` e
`translation` passam a ter `COLLATE "C"` na migration `0002`, porque são códigos, não texto em um idioma. A
alternativa, repetir `COLLATE "C"` em cada consulta, foi descartada: depende de alguém lembrar em toda consulta nova.
Um teste compara dois bancos de locales diferentes e falha se uma coluna dessas ficar sem a regra.
