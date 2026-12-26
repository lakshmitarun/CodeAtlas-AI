import { analyze } from "./analyze.mjs";

try {
  let size = 0;
  const chunks = [];
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 64 * 1024 * 1024) throw new Error("INPUT_LIMIT");
    chunks.push(chunk);
  }
  const { files, excludedEntries } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!Array.isArray(files) || files.length < 1 || files.length > 1000 || files.some((f) =>
    typeof f.path !== "string" || f.path.length > 1024 || typeof f.content !== "string" || Buffer.byteLength(f.content) > 262144)) throw new Error("INPUT_LIMIT");
  const output = JSON.stringify(analyze(files, excludedEntries));
  if (Buffer.byteLength(output) > 8 * 1024 * 1024) throw new Error("RESULT_LIMIT");
  process.stdout.write(output);
} catch {
  // Never print source, parser diagnostics, secrets, or attacker-controlled text.
  process.stderr.write("PARSER_FAILED\n");
  process.exitCode = 1;
}
