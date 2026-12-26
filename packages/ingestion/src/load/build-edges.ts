#!/usr/bin/env node
/**
 * CLI `build:edges` (ADR-011): regenera SÓ `edges.jsonl` num diretório canônico
 * já existente, sem tocar em versos, textos, palavras ou Strong.
 *
 * Existe porque as fontes não envelhecem juntas: a OpenBible e a eBible.org
 * publicam sempre na mesma URL, sem versão antiga. Atualizar as cross-references
 * não pode obrigar a trocar também o texto bíblico já versionado.
 *
 * - Inventário-mestre: lido do `canonical_verses.jsonl` do próprio `OUT_DIR`.
 * - Proveniência: só `openbible-xrefs` é conferida (sha256) e só ela muda no
 *   `BUILD_MANIFEST.json`; as demais fontes conservam o sha256 que as gerou.
 * - Determinístico: mesmas entradas → mesmos bytes.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseXrefs } from "../parsers/xrefs/parser.js";
import { resolveDataDir, resolveOutDir, verifySourceManifest } from "./build-canonical.js";
import { buildManifestSchema, serializeBuildManifest, type BuildManifest } from "./build-manifest.js";
import { buildEdges, type BuildEdgesStats } from "./edges.js";
import { readCanonicalVerses, writeEdges } from "./jsonl.js";

const XREFS_SOURCE = "openbible-xrefs";

export interface BuildEdgesOnlyOptions {
  /** Raiz de `data/` (contém `sources/`). */
  dataDir: string;
  /** Diretório canônico EXISTENTE; só `edges.jsonl` e `BUILD_MANIFEST.json` são regravados. */
  outDir: string;
}

function readRequired(filePath: string): string {
  if (!existsSync(filePath)) {
    throw new Error(`build-edges: "${filePath}" não existe — o build parcial exige um diretório canônico completo`);
  }
  return readFileSync(filePath, "utf8");
}

export function buildEdgesOnly(options: BuildEdgesOnlyOptions): { manifest: BuildManifest; stats: BuildEdgesStats } {
  const sourcesDir = path.join(options.dataDir, "sources");
  const manifestPath = path.join(options.outDir, "BUILD_MANIFEST.json");

  // Tudo é lido e validado ANTES da primeira gravação.
  const [xrefsProvenance] = verifySourceManifest(sourcesDir, [XREFS_SOURCE]);
  if (xrefsProvenance === undefined) throw new Error(`build-edges: proveniência de "${XREFS_SOURCE}" ausente`);
  const previous = buildManifestSchema.parse(JSON.parse(readRequired(manifestPath)));
  const inventory = readCanonicalVerses(readRequired(path.join(options.outDir, "canonical_verses.jsonl")));
  if (inventory.length !== previous.tables.canonicalVerses.count) {
    throw new Error(
      `build-edges: canonical_verses.jsonl tem ${String(inventory.length)} linhas, ` +
        `BUILD_MANIFEST.json registra ${String(previous.tables.canonicalVerses.count)}`,
    );
  }

  const parsed = parseXrefs(readRequired(path.join(sourcesDir, XREFS_SOURCE, "cross_references.txt")));
  const { edges, stats } = buildEdges({
    edges: parsed.edges,
    deferredRanges: parsed.deferredRanges,
    inventory,
  });

  const manifest = buildManifestSchema.parse({
    ...previous,
    tables: { ...previous.tables, edges: { ...previous.tables.edges, count: edges.length } },
    sources: { ...previous.sources, [XREFS_SOURCE]: xrefsProvenance[1] },
  });
  writeFileSync(path.join(options.outDir, "edges.jsonl"), writeEdges(edges));
  writeFileSync(manifestPath, serializeBuildManifest(manifest));
  return { manifest, stats };
}

const isMainModule = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  try {
    const dataDir = resolveDataDir();
    const outDir = resolveOutDir(dataDir);
    process.stdout.write(`build:edges — DATA_DIR=${dataDir} OUT_DIR=${outDir}\n`);
    const { stats } = buildEdgesOnly({ dataDir, outDir });
    process.stdout.write(`build:edges — OK: ${JSON.stringify(stats, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
