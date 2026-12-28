export type FindingGuide = {
  title: string;
  meaning: string;
  confirm: string;
  whyItMatters: string;
  steps: string[];
  verify: string[];
  reviewContext: string;
  caution: string;
  examples?: { title: string; when: string; code: string }[];
};

const guides: Record<string, FindingGuide> = {
  "security/raw-html": {
    title: "Review HTML inserted into the page",
    meaning: "A dangerouslySetInnerHTML value was found without a supported HTML-handling pattern recorded for this scan.",
    confirm: "Trace the actual value before editing. Confirm whether outside input can reach markup or script content without protection appropriate to that exact context. A warning by itself does not establish a bug.",
    whyItMatters: "If untrusted content reaches this value without appropriate sanitization, it may change page markup or allow unwanted scripts to run.",
    steps: ["Find the value passed to dangerouslySetInnerHTML at the highlighted lines.", "Trace its origin and any transformations. Decide whether this is visible HTML or a JSON-LD data script.", "For visible text, use normal React rendering. For required HTML, review trust and use an appropriate maintained HTML sanitizer.", "For JSON-LD, serialize data with JSON.stringify and then replace every less-than character with its literal JSON Unicode escape."],
    verify: ["Test text containing angle brackets and quotes; it should remain data rather than creating markup.", "For JSON-LD, test data containing a closing script tag and confirm it cannot close the data script. Validate that the structured data still parses.", "Run the repository's existing tests/build, then rescan the updated commit. Unsupported sanitizers may still need manual review."],
    reviewContext: "Inert constant markup, appropriate HTML sanitization or correctly escaped JSON-LD may make this intentional. Current scans recognize narrow forms; older scans and unsupported helpers can still require manual verification. Keep verified behavior rather than rewriting safe code solely to remove a warning.",
    caution: "This pattern needs review. Its presence alone does not prove a vulnerability.",
    examples: [
      {title:"Render a value as text",when:"Use when markup is unnecessary. React escapes text values; this changes the behavior of HTML-rendering code.",code:"<p>{value}</p>"},
      {title:"Sanitize required HTML",when:"Illustrative client-side HTML example using a maintained, compatible DOMPurify setup. Keep the output unchanged, review configuration/hooks, and test in the actual browser. This is not a JSON-LD or JavaScript escaping solution.",code:'import DOMPurify from "dompurify";\nconst cleanHtml = DOMPurify.sanitize(html);\nconst content = <div dangerouslySetInnerHTML={{ __html: cleanHtml }} />;'},
      {title:"Escape serialized JSON-LD",when:"Only for a native JSON-LD script. This is not an HTML sanitizer and does not validate the structured-data schema.",code:String.raw`<script
  type="application/ld+json"
  dangerouslySetInnerHTML={{
    __html: JSON.stringify(data).replace(/</g, "\\u003c"),
  }}
/>`},
    ],
  },
  "security/dynamic-eval": {
    title:"Review a call to eval",
    meaning:"A call resolves to the global eval API. It treats a string as JavaScript code.",
    confirm:"Check whether the argument can be a string and who controls it. Definite primitive non-string and empty operands are excluded by current scans; dynamic or non-empty code strings remain review candidates.",
    whyItMatters:"If outside input can influence that string, it may choose code that runs with the application's privileges.",
    steps:["Trace the argument back to its source, including request values, stored content and string construction.","If the input represents JSON, parse and validate JSON rather than evaluating JavaScript. If it selects an action, use a fixed set of allowed functions.","Preserve required behavior and handle invalid or unsupported inputs explicitly."],
    verify:["Test normal inputs and rejected inputs through the same caller.","Confirm external values stay data and cannot select arbitrary code.","Run existing tests/build and rescan the changed commit. A removed warning alone does not prove that every execution path is safe."],
    reviewContext:"A constant trusted expression may be intentional. This check does not establish input provenance, browser/server privileges or whether the call runs.",
    caution:"The call pattern was identified; attacker control and exploitability have not been confirmed.",
    examples:[{title:"Parse data instead of code",when:"Only when the input contract is JSON. Add schema validation and invalid-input handling; JSON.parse is not an equivalent replacement for arbitrary JavaScript expressions.",code:"const value = JSON.parse(input);\n// Validate value against the expected data schema."}],
  },
  "security/function-constructor": {
    title:"Review code compiled from strings",
    meaning:"Function(...) or new Function(...) resolves to the global constructor and compiles strings into a callable function.",
    confirm:"Inspect both parameter and body strings, then find where the created function is called. Construction alone does not prove that the body runs or that outside input controls it.",
    whyItMatters:"If external data reaches a parameter or body string, it may change the code that the application later runs.",
    steps:["Inspect every constructor argument and follow how the generated function is used.","Replace generated code with explicit functions or a fixed allowlist where possible.","Keep external values as function arguments rather than inserting them into code strings."],
    verify:["Test each supported action with ordinary values and confirm unknown actions are rejected.","Check both the creation and invocation paths; constructing the function does not prove its body executes.","Run existing tests/build and rescan the updated commit."],
    reviewContext:"Some trusted code-generation systems use this deliberately. Review the trust boundary and runtime restrictions before making a change.",
    caution:"This is a review candidate, not a confirmed code-execution vulnerability.",
  },
  "security/dom-html": {
    title:"Review direct DOM HTML insertion",
    meaning:"HTML is assigned or inserted through a statically traced DOM element, using innerHTML, outerHTML or insertAdjacentHTML.",
    confirm:"Confirm the actual target element and inserted value. HTML sanitization is not JavaScript or CSS escaping; a safe HTML value in an unsupported or script-like target still requires review.",
    whyItMatters:"Untrusted markup may create unwanted elements or script-capable content. The impact depends on the actual value and browser behavior.",
    steps:["Inspect the highlighted assignment or call and trace the inserted value.","Use textContent when the value is plain text. Use explicit DOM construction when you need a small known structure.","If arbitrary markup is required, review the source and apply an appropriate maintained HTML sanitizer before insertion."],
    verify:["Test angle brackets, quotes and unexpected markup as input; plain text should stay text.","If using a sanitizer, test the application's allowed markup and rejected content in its target browser.","Check that replacing nodes or content still preserves required event behavior, then run existing tests and rescan."],
    reviewContext:"Cleared content, inert constants and supported sanitizer calls in known HTML containers can be excluded by current scans. Other verified sanitizers or target contexts may be safe even when the rule cannot recognize them. Verify that evidence before changing behavior; appending to existing HTML still requires review.",
    caution:"The HTML insertion was detected; a harmful input path has not been confirmed.",
    examples:[{title:"Insert plain text",when:"Only when the value should be displayed as text. This intentionally prevents HTML interpretation.",code:"element.textContent = value;"}],
  },
  "security/string-timer": {
    title:"Pass a function to the timer",
    meaning:"A global setTimeout or setInterval call receives a string or template-string expression.",
    confirm:"Check the target runtime and whether outside values are interpolated. A fixed string may be deliberate browser behavior, while dynamic strings or runtimes requiring functions can justify a change.",
    whyItMatters:"Browsers can interpret the string as code. Other runtimes may reject it, so the call may also behave differently across environments.",
    steps:["Check the timer's first argument and the values interpolated into it.","Pass a function callback, keeping external values as callback data.","Preserve the delay, repeat behavior, cancellation and any values captured by the callback."],
    verify:["Use the project's timer tests or controlled timers to check when and how often the callback runs.","Test cancellation and changing input values; a closure may capture values differently from a string.","Test in the target runtime, run existing checks and rescan the changed commit."],
    reviewContext:"A constant string can be intentional in browser code, but a function callback avoids string evaluation. This rule does not infer the deployment runtime.",
    caution:"A string timer was identified. External control and actual execution are not established.",
    examples:[{title:"Pass a callback",when:"Illustrative only. Adapt updateStatus, value and delay to the existing behavior and test closure semantics.",code:"setTimeout(() => updateStatus(value), delay);"}],
  },
};

export function findingGuide(ruleId: string): FindingGuide {
  if (guides[ruleId]) return guides[ruleId];
  if (ruleId.startsWith("syntax/")) return {
    title:"Check a parser-reported syntax issue",
    meaning:"The JavaScript/TypeScript parser could not understand part of this file at the reported location.",
    confirm:"Reproduce the diagnostic with the repository's own compiler/build first. If that toolchain accepts the code, investigate analyzer syntax support before rewriting valid code.",
    whyItMatters:"If the project's own compiler reports the same issue, the affected file may fail to build or load. Unsupported syntax or different parser settings can also explain the result.",
    steps:["Inspect the highlighted location and the statement immediately before it; the original mistake can precede the reported line.","Check brackets, quotes, separators and the syntax supported by the project's language/framework version.","Reproduce the issue with the repository's own build or typecheck before changing valid code to satisfy this parser."],
    verify:["Run the repository's existing build/typecheck and confirm the reported syntax issue is resolved.","Run tests for the affected module or page.","Rescan the updated commit. If only this analyzer reports the issue, investigate unsupported syntax or parser configuration."],
    reviewContext:"This is a parser diagnostic, not a full typecheck or confirmed runtime failure. The exact cause still needs source review.",
    caution:"The parser reported a syntax issue; compatibility with the repository's own toolchain must be checked.",
  };
  return {title:"Review a potential code issue",meaning:"A static check flagged a pattern at this location.",confirm:"Read the evidence and reproduce or confirm the behavior before deciding that a fix is needed.",whyItMatters:"The effect depends on the surrounding code, inputs and execution environment.",
    steps:["Read the source evidence and rule message.","Trace the relevant values and compare the behavior with the intended design.","Make a targeted change only after reproducing or confirming the issue."],
    verify:["Run the repository's relevant tests and build.","Test the original scenario and expected behavior.","Rescan the changed commit and review any remaining warning."],
    reviewContext:"This analyzer has no specific guide for this rule. Use the original message and source evidence for review.",caution:"A finding is a review prompt, not a confirmed runtime failure."};
}

export function findingAssessment(ruleId: string) {
  return ruleId.startsWith("syntax/") ? "Parser-reported syntax issue" : "Potential issue · needs review";
}

export function findingCheckLabel(ruleId: string) {
  if (ruleId === "syntax/parser") return "JavaScript/TypeScript parser syntax";
  return guides[ruleId]?.title ?? ruleId;
}
