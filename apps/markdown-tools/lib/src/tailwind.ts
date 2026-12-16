import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";

interface BuildTailwindCssInput {
  /**
   * HTML source that determines the tokens to use
   *
   * This is the HTML source that Tailwind uses to determine which tokens will have
   * corresponding CSS generated. If the HTML doesn't have a token (e.g.
   * `bg-blue-600`) then it won't be in the CSS file.
   */
  html: string;
  /**
   * Tailwind entry stylesheet
   *
   *
   * This is helpful for a custom theme or plugins (e.g. DaisyUI).
   *
   * Defaults to the ordinary `@import "tailwindcss";` which sets preflight etc.
   */
  stylesheet?: string;
}

const DEFAULT_STYLESHEET = '@import "tailwindcss";';

/**
 * Generate Tailwind CSS
 *
 * This generates the CSS using tailwind that is required by `html` (and inferred
 * from). It includes  the base styles plus one rule for each utility class that
 * appears in it.
 *
 * @param input - The HTML to scan and the stylesheet to compile.
 * @returns The generated CSS.
 */
const buildTailwindCss = async (
  input: BuildTailwindCssInput,
): Promise<string> => {
  const compiler = await compile(input.stylesheet ?? DEFAULT_STYLESHEET, {
    // Imports resolve from this library, which ships Tailwind.
    base: import.meta.dirname,
    onDependency: () => {
      // Nothing watches the stylesheet's dependencies in a one-off build.
    },
  });
  const candidates = new Scanner({}).scanFiles([
    { content: input.html, extension: "html" },
  ]);

  return compiler.build(candidates);
};

export { buildTailwindCss };
export type { BuildTailwindCssInput };
