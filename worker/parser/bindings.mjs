import ts from "typescript";

// Compiler binding only: all input is supplied source, with no disk resolver,
// default libraries, repository configuration, plugins or emitted code.
export function createInMemoryChecker(sources) {
  const sourceMap = new Map(sources.map((source) => [source.fileName, source]));
  return ts.createProgram([...sourceMap.keys()], { noLib: true, noResolve: true, allowJs: true, target: ts.ScriptTarget.Latest }, {
    getSourceFile: (path) => sourceMap.get(path), getDefaultLibFileName: () => "", writeFile() {},
    getCurrentDirectory: () => "", getDirectories: () => [], fileExists: (path) => sourceMap.has(path),
    readFile: () => undefined, getCanonicalFileName: (path) => path, useCaseSensitiveFileNames: () => true, getNewLine: () => "\n",
  }).getTypeChecker();
}
