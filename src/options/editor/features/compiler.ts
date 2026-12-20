import { fontDiagnostics } from "@/options/editor/features/fontDiagnostics";
import { type CompletionContext } from "@codemirror/autocomplete";
import { type Diagnostic, linter } from "@codemirror/lint";
import { toDiagnostics } from "codemirror-lang-rics";
import { compileTheme, completeTheme, prepareTheme } from "@core/lyricsTheme/compile";

let previous: { source: string; result: ReturnType<typeof compileTheme> } | undefined;

export async function compileEditorTheme(source: string) {
  if (previous?.source === source) return previous.result;
  await prepareTheme(source);
  const result = compileTheme(source);
  previous = { source, result };
  return result;
}

export const themeLinter = linter(
  async view => {
    const doc = view.state.doc;
    try {
      const sourceText = doc.toString();
      const result = await compileEditorTheme(sourceText);
      const diagnostics: Diagnostic[] = toDiagnostics(
        [...result.errors.filter(e => !e.report), ...result.warnings],
        doc
      );
      for (const { message, report } of result.errors) {
        if (!report) continue;
        const { from, to, code, replacement, related } = report;
        const source = "lyrics " + code;
        diagnostics.push({
          from,
          to,
          message,
          source,
          severity: "error",
          actions: replacement
            ? [
                {
                  name: replacement,
                  apply(editor, start, end) {
                    editor.dispatch({ changes: { from: start, to: end, insert: replacement } });
                  },
                },
              ]
            : undefined,
        });
        for (const label of related) diagnostics.push({ ...label, source, severity: "info" });
      }
      return diagnostics.concat(fontDiagnostics(sourceText));
    } catch (error) {
      return [{ from: 0, to: doc.line(1).to, severity: "error", source: "lyrics", message: String(error) }];
    }
  },
  { delay: 150 }
);

export async function themeCompletions(context: CompletionContext) {
  const token = context.matchBefore(/[@a-z.:-]*/);
  if (!token || (!token.text && !context.explicit)) return null;
  if (token.text.startsWith("@") && "@lyrics".startsWith(token.text))
    return { from: token.from, options: [{ label: "@lyrics", type: "keyword" }] };
  const source = context.state.sliceDoc(0, context.pos);
  if (!source.includes("@lyrics")) return null;
  await prepareTheme(source);
  if (context.aborted) return null;
  const names = completeTheme(source, token.text);
  if (!names.length) return null;
  const inputs = names[0].includes(".");
  const from = inputs ? token.from + token.text.lastIndexOf(":") + 1 : token.from;
  return { from, options: names.map(label => ({ label, type: inputs ? "variable" : "property" })) };
}
