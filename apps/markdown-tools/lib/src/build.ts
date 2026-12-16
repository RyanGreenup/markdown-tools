import { transform } from "@solidjs/compiler";
import { mkdir, readFile, writeFile } from "node:fs/promises";

/** Compile solid-js Javascript so it's ready to render. */
async function compileSolidJs(
  opts: {
    /** Output directory for the content */
    outputPath = "dist" 
  }
) {
  await mkdir(opts.outputPath, { recursive: true });
  for (const file of ["content.jsx", "Counter.jsx", "mdx-components.jsx"]) {
    const { code } = transform(await readFile(file, "utf8"), {
      filename: file,
      generate: "ssr",
      hydratable: false,
    });
    await writeFile(`dist/${file.replace(".jsx", ".js")}`, code);
  }
}
