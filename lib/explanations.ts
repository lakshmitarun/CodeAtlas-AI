export function databaseAccessLabel(provider: string) {
  return provider === "mongoose" ? "MongoDB (Mongoose)" : provider === "mongodb" ? "MongoDB (native driver)" : provider === "supabase" ? "Supabase (PostgreSQL)" : provider === "prisma" ? "Prisma · database engine not identified" : "Database type not identified";
}

export function findingGuide(ruleId: string) {
  if (ruleId === "security/raw-html") return {
    title: "Review HTML inserted into the page",
    meaning: "This code inserts content directly into the page. The analyzer could not confirm the supported JSON-LD escaping pattern. Unsafe input could let unwanted scripts run.",
    steps: ["Open the linked file and line, then find the value passed to dangerouslySetInnerHTML.", "For JSON-LD scripts, serialize data with JSON.stringify, then escape every less-than character as a literal JSON Unicode escape before insertion.", "For visible HTML, prefer ordinary React text rendering. If HTML is required, sanitize untrusted content with a maintained HTML sanitizer and test the result."],
    caution: "This pattern needs review. Its presence alone does not prove a vulnerability.",
  };
  if (ruleId.startsWith("syntax/")) return {
    title: "Check a syntax error",
    meaning: "The parser could not understand part of this file. A missing bracket, invalid expression or unsupported syntax may be responsible.",
    steps: ["Open the linked location and check the surrounding statement.", "Compare it with the language and framework syntax the project expects.", "Run the project's own typecheck, tests or build after making the correction."],
    caution: "The exact cause needs source review; parser errors can point just after the original mistake.",
  };
  if (["security/dynamic-eval", "security/function-constructor"].includes(ruleId)) return {
    title: "Review code created from text",
    meaning: "This pattern can turn a string into executable code. Unsafe input could change what the program runs.",
    steps: ["Open the linked call and trace the input string.", "Prefer explicit functions, a fixed lookup of allowed operations, or data parsing where possible.", "Test the change with expected inputs and rejected inputs."],
    caution: "The analyzer has not established whether the input is attacker-controlled.",
  };
  return { title: "Review a potential code issue", meaning: "A static check flagged a pattern that needs a developer's review.",
    steps: ["Open the linked file and line.", "Read the explanation and surrounding code before changing it.", "Verify any change with the project's tests and build."], caution: "A finding is a review prompt, not a confirmed runtime failure." };
}

export function explainDatabaseOperation(provider: string, target: string, operation: string) {
  const storage = provider === "mongoose" ? `the ${target} model in MongoDB` : provider === "mongodb" ? `the ${target} collection in MongoDB` : provider === "prisma" ? `the ${target} model through Prisma` : `the ${target} table through Supabase`;
  if (operation === "bulkWrite") return `Runs a batch of database changes using ${storage}. Inspect the source for the individual changes.`;
  if (operation === "save") return `Saves a document using ${storage}. This may insert or update data.`;
  if (/upsert/i.test(operation)) return `Creates or updates data using ${storage}.`;
  if (/delete|remove/i.test(operation)) return `Removes data using ${storage}.`;
  if (/update|replace/i.test(operation)) return `Updates data using ${storage}.`;
  if (/create|insert/i.test(operation)) return `Creates data using ${storage}.`;
  if (/count|aggregate|groupBy|distinct/i.test(operation)) return `Calculates a result from data using ${storage}.`;
  if (/findOne|findById|findUnique|findFirst/i.test(operation)) return `Looks for one record using ${storage}.`;
  if (/find|select/i.test(operation)) return `Reads records using ${storage}.`;
  return `Calls ${operation} using ${storage}.`;
}
