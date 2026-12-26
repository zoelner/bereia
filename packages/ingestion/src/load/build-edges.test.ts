import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CanonicalVerse } from "@bereia/core";
import { buildEdgesOnly } from "./build-edges.js";
import { buildManifest, serializeBuildManifest } from "./build-manifest.js";
import { readEdges, writeCanonicalVerses } from "./jsonl.js";

/**
 * Requisito (ADR-011): atualizar as cross-references NÃO pode alterar nenhum
 * outro dado canônico. Estrutura sintética (mock), sem conteúdo teológico.
 */

const sha256 = (content: string): string => createHash("sha256").update(content).digest("hex");
const OLD_SHA = "a".repeat(64);
const VERSE_TEXTS_SENTINEL = "mock: conteúdo que o build parcial não pode tocar\n";
const XREFS_TSV = "From Verse\tTo Verse\tVotes\t#mock\nGen.1.1\tGen.1.2\t5\nGen.1.2\tGen.1.1\t-4\n";

const verse = (n: number): CanonicalVerse => ({
  id: `GEN_1_${String(n)}`,
  book: "GEN",
  chapter: 1,
  verse: n,
  canonStatus: "protestant",
  theologicalCategory: null,
});

describe("build:edges — build parcial", () => {
  let root: string;
  let dataDir: string;
  let outDir: string;
  const out = (rel: string): string => path.join(outDir, rel);

  function writeSourceManifest(zipSha: string): void {
    writeFileSync(
      path.join(dataDir, "sources/manifest.json"),
      JSON.stringify({ sources: { "openbible-xrefs": { file: "openbible-xrefs/mock.zip", sha256: zipSha } } }),
    );
  }

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "bereia-build-edges-"));
    dataDir = path.join(root, "data");
    outDir = path.join(root, "canonical");
    mkdirSync(path.join(dataDir, "sources/openbible-xrefs"), { recursive: true });
    mkdirSync(out("verse_texts"), { recursive: true });
    writeFileSync(path.join(dataDir, "sources/openbible-xrefs/mock.zip"), "mock zip");
    writeFileSync(path.join(dataDir, "sources/openbible-xrefs/cross_references.txt"), XREFS_TSV);
    writeSourceManifest(sha256("mock zip"));
    writeFileSync(out("canonical_verses.jsonl"), writeCanonicalVerses([verse(1), verse(2)]));
    writeFileSync(out("verse_texts/GEN.jsonl"), VERSE_TEXTS_SENTINEL);
    writeFileSync(out("edges.jsonl"), "");
    writeFileSync(
      out("BUILD_MANIFEST.json"),
      serializeBuildManifest(
        buildManifest({
          canonicalVersesCount: 2,
          verseTextsByTranslation: { KJV: 2, BLIVRE: 0, WEB: 0 },
          originalWordsCount: 0,
          strongsByLanguage: { hebrew: 0, greek: 0 },
          edgesCount: 0,
          sources: [
            ["eng-kjv", { kind: "single", path: "eng-kjv/mock.zip", sha256: OLD_SHA }],
            ["openbible-xrefs", { kind: "single", path: "openbible-xrefs/mock.zip", sha256: OLD_SHA }],
          ],
        }),
      ),
    );
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("regrava só as edges, com votos; textos e proveniência das outras fontes ficam intactos", () => {
    const { manifest } = buildEdgesOnly({ dataDir, outDir });
    expect(readEdges(readFileSync(out("edges.jsonl"), "utf8")).map((e) => e.votes)).toEqual([5, -4]);
    expect(readFileSync(out("verse_texts/GEN.jsonl"), "utf8")).toBe(VERSE_TEXTS_SENTINEL);
    expect(manifest.tables.edges.count).toBe(2);
    expect(manifest.tables.verseTexts.count).toBe(2);
    expect(manifest.sources["eng-kjv"]).toMatchObject({ sha256: OLD_SHA });
    expect(manifest.sources["openbible-xrefs"]).toMatchObject({ sha256: sha256("mock zip") });
  });

  it("re-run é byte-idêntico", () => {
    buildEdgesOnly({ dataDir, outDir });
    const first = [readFileSync(out("edges.jsonl"), "utf8"), readFileSync(out("BUILD_MANIFEST.json"), "utf8")];
    buildEdgesOnly({ dataDir, outDir });
    expect([readFileSync(out("edges.jsonl"), "utf8"), readFileSync(out("BUILD_MANIFEST.json"), "utf8")]).toEqual(first);
  });

  it("fonte com sha256 divergente ABORTA sem gravar nada", () => {
    writeSourceManifest(OLD_SHA);
    expect(() => buildEdgesOnly({ dataDir, outDir })).toThrow(/sha256/);
    expect(readFileSync(out("edges.jsonl"), "utf8")).toBe("");
  });
});
