-- Migration da Fase 2 (retrieval). Aplicada inteira ou não aplicada (uma transação).

-- 1. Votos da OpenBible por cross-reference (ADR-011).
-- Nullable: edges de origens sem votação ('thematic', 'manual') gravam null.
-- Pode ser negativo (ligação contestada); nenhum filtro é aplicado na carga.
ALTER TABLE edges ADD COLUMN votes integer;

-- 2. Ordenação de IDs e siglas de tradução independente do locale do banco (ADR-012).
-- São CÓDIGOS, não texto em um idioma: com COLLATE "C" todo `ORDER BY` compara bytes,
-- igual em qualquer banco. Todas as colunas que guardam o id entram juntas.
ALTER TABLE canonical_verses ALTER COLUMN id TYPE text COLLATE "C";
ALTER TABLE verse_texts
  ALTER COLUMN canonical_id TYPE text COLLATE "C",
  ALTER COLUMN translation TYPE text COLLATE "C";
ALTER TABLE original_words ALTER COLUMN canonical_id TYPE text COLLATE "C";
ALTER TABLE edges
  ALTER COLUMN source_id TYPE text COLLATE "C",
  ALTER COLUMN target_id TYPE text COLLATE "C";
ALTER TABLE interpretations ALTER COLUMN canonical_id TYPE text COLLATE "C";
ALTER TABLE reports ALTER COLUMN canonical_id TYPE text COLLATE "C";
ALTER TABLE curation_log ALTER COLUMN canonical_id TYPE text COLLATE "C";
ALTER TABLE passage_texts ALTER COLUMN translation TYPE text COLLATE "C";

-- 3. Índice do lado de destino da FK: sem ele, cada verso apagado na recarga varre
-- `edges` inteira (a PK só atende buscas por source_id) e a recarga passa de 4 min.
CREATE INDEX edges_target_id_idx ON edges (target_id);
