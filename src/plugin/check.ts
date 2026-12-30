import { join, resolve } from "node:path";
import ts from "typescript";

const files = process.argv.slice(2);
if (!files.length) {
  console.error("Usage: node check.js <workflow.ts> [...]");
  process.exit(1);
}

const dist = resolve(import.meta.dirname, "..");
const program = ts.createProgram(files, {
  noEmit: true,
  strict: true,
  erasableSyntaxOnly: true,
  verbatimModuleSyntax: true,
  allowImportingTsExtensions: true,
  target: ts.ScriptTarget.ESNext,
  lib: ["lib.esnext.d.ts"],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  paths: { maniple: [join(dist, "index.d.ts")] },
  types: ["node"],
  typeRoots: [resolve(dist, "../node_modules/@types")],
});
const diagnostics = ts.getPreEmitDiagnostics(program);
if (diagnostics.length) {
  process.stderr.write(
    ts.formatDiagnostics(diagnostics, {
      getCanonicalFileName: (file) => file,
      getCurrentDirectory: process.cwd,
      getNewLine: () => ts.sys.newLine,
    }),
  );
  process.exitCode = 1;
}
