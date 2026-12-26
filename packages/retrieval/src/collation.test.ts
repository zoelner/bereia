/**
 * O tie-break textual não pode depender do locale do banco (CLAUDE.md §2/§7):
 * a mesma projeção em bancos com collations diferentes devolve a MESMA lista,
 * na MESMA ordem. Monta fixtures idênticas (sintéticas, sem valor teológico)
 * em um banco `en_US.utf8` (locale da imagem do compose) e em um `C`. Quem
 * garante a regra é a migration `0002_phase2_retrieval.sql` (ADR-012).
 *
 * Os ids `LEV_1_1`/`LEV_12_1` e as traduções `mock-B`/`mock-a` foram escolhidos
 * porque as duas collations discordam sobre a ordem deles.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CanonicalId, User } from "@bereia/core";
import type { QueryEmbedder } from "./embedder.js";
import { PgRetrieval } from "./pg-retrieval.js";
import { scoreVersesByIds } from "./search-theme.js";

const ADMIN_DATABASE_URL = process.env["DATABASE_URL"] ?? "postgres://bereia:bereia@localhost:5432/bereia";
const LOCALES = ["en_US.utf8", "C"] as const;
const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../core/drizzle");
const USER: User = { id: "mock", accessLevels: ["public"] };
const VECTOR = Array.from({ length: 1024 }, (_, index) => (index === 0 ? 1 : 0));
const VECTOR_LITERAL = `[${VECTOR.join(",")}]`;
const embedder: QueryEmbedder = { embedQuery: () => Promise.resolve(VECTOR) };

/** Exige os DOIS locales no servidor — sem o par, a comparação não prova nada. */
async function probeLocalesAvailable(): Promise<boolean> {
  const sql = postgres(ADMIN_DATABASE_URL, { max: 1, connect_timeout: 2 });
  try {
    const rows = await sql`SELECT 1 FROM pg_collation WHERE collname = 'en_US.utf8'`;
    return rows.length > 0;
  } catch {
    return false;
  } finally {
    await sql.end({ timeout: 1 });
  }
}

const localesAvailable = await probeLocalesAvailable();
if (!localesAvailable) {
  process.stderr.write("collation.test.ts: pulado — Postgres fora do ar ou sem en_US.utf8. Nunca verde-falso.\n");
}

describe.skipIf(!localesAvailable)("tie-break independe do locale do banco", () => {
  const databases: { locale: string; name: string; sql: postgres.Sql }[] = [];

  beforeAll(async () => {
    const admin = postgres(ADMIN_DATABASE_URL, { max: 1 });
    try {
      for (const [index, locale] of LOCALES.entries()) {
        const name = `bereia_test_collation_${String(Date.now())}_${String(index)}`;
        await admin.unsafe(`CREATE DATABASE "${name}" TEMPLATE template0 ENCODING 'UTF8' LOCALE '${locale}'`);
        const url = new URL(ADMIN_DATABASE_URL);
        url.pathname = `/${name}`;
        const sql = postgres(url.toString(), { max: 4 });
        databases.push({ locale, name, sql });

        for (const file of [
          "0000_init.sql",
          "0001_original_words_edition.sql",
          "0002_phase2_retrieval.sql",
        ]) {
          const migration = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
          await sql.begin((tx) => tx.unsafe(migration));
        }
        await sql`
          INSERT INTO canonical_verses (id, book, chapter, verse, canon_status)
          VALUES ('LEV_1_1', 'LEV', 1, 1, 'protestant'), ('LEV_12_1', 'LEV', 12, 1, 'protestant')
        `;
        await sql`
          INSERT INTO verse_texts (canonical_id, translation, text, embedding, authorized_levels)
          SELECT cv.id, t.translation, 'texto sintético de mock', ${VECTOR_LITERAL}::vector, '{public}'
          FROM canonical_verses cv CROSS JOIN (VALUES ('mock-a'), ('mock-B')) AS t(translation)
        `;
      }
    } finally {
      await admin.end();
    }
  }, 30_000);

  afterAll(async () => {
    const admin = postgres(ADMIN_DATABASE_URL, { max: 1 });
    try {
      for (const { name, sql } of databases) {
        await sql.end();
        await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      }
    } finally {
      await admin.end();
    }
  }, 30_000);

  /** Roda `query` em cada banco e devolve o resultado por locale. */
  async function byLocale<T>(query: (sql: postgres.Sql) => Promise<T>): Promise<Record<string, T>> {
    const results: Record<string, T> = {};
    for (const { locale, sql } of databases) results[locale] = await query(sql);
    return results;
  }

  const ALL_ROWS = ["LEV_12_1/mock-B", "LEV_12_1/mock-a", "LEV_1_1/mock-B", "LEV_1_1/mock-a"];
  const key = (row: { canonicalId: string; translation: string }): string => `${row.canonicalId}/${row.translation}`;

  it("searchByTheme: versos empatados saem na mesma ordem", async () => {
    const results = await byLocale(async (sql) =>
      (await new PgRetrieval({ sql, embedder }).searchByTheme("consulta sintética", USER)).map(key),
    );
    expect(results).toEqual({ "en_US.utf8": ALL_ROWS, C: ALL_ROWS });
  });

  it("searchByTheme: quando o empate cai no corte do limit, o MESMO verso entra", async () => {
    const results = await byLocale(async (sql) =>
      (await new PgRetrieval({ sql, embedder }).searchByTheme("consulta sintética", USER, { limit: 1 })).map(key),
    );
    expect(results).toEqual({ "en_US.utf8": ["LEV_12_1/mock-B"], C: ["LEV_12_1/mock-B"] });
  });

  it("scoreVersesByIds: mesma ordem", async () => {
    const ids: CanonicalId[] = ["LEV_1_1", "LEV_12_1"];
    const results = await byLocale(async (sql) =>
      (await scoreVersesByIds(sql, VECTOR_LITERAL, ids, { user: USER })).map(key),
    );
    expect(results).toEqual({ "en_US.utf8": ALL_ROWS, C: ALL_ROWS });
  });

  it("toda coluna de id/tradução do schema tem collation C (coluna nova esquecida falha aqui)", async () => {
    const results = await byLocale(
      (sql) => sql<{ table_name: string; column_name: string }[]>`
        SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND data_type = 'text' AND collation_name IS DISTINCT FROM 'C'
          AND (column_name IN ('canonical_id', 'source_id', 'target_id', 'translation')
               OR (table_name = 'canonical_verses' AND column_name = 'id'))
      `,
    );
    expect(Object.values(results).map((rows) => [...rows])).toEqual([[], []]);
  });

  it("getVerse e getExegesis: traduções na mesma ordem", async () => {
    const results = await byLocale(async (sql) => {
      const retrieval = new PgRetrieval({ sql, embedder });
      const verse = await retrieval.getVerse("LEV_1_1", USER);
      const exegesis = await retrieval.getExegesis("LEV_1_1", USER);
      return [verse?.texts, exegesis?.texts].map((texts) => texts?.map((text) => text.translation));
    });
    const expected = [["mock-B", "mock-a"], ["mock-B", "mock-a"]];
    expect(results).toEqual({ "en_US.utf8": expected, C: expected });
  });
});
