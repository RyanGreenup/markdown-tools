import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";

interface BuildTailwindCssInput {
  /** HTML whose class names decide which utilities are generated. */
  html: string;
  /**
   * Tailwind entry stylesheet, for a custom theme or plugins. Defaults to
   * plain `@import "tailwindcss";`.
   */
  stylesheet?: string;
}

const DEFAULT_STYLESHEET = '@import "tailwindcss";';

/**
 * Generate the Tailwind CSS that `html` needs: the base styles plus one rule
 * for each utility class that appears in it.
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
