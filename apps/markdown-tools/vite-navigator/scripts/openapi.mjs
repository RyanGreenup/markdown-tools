// Write the OpenAPI document of the route API to openapi.json, from which
// vite-navigator-client generates its code. Run it through `pnpm run openapi`,
// which builds the package first.
import { writeFile } from "node:fs/promises";

import { createOpenApiDocument } from "../dist/index.mjs";

const document = await createOpenApiDocument();
await writeFile(
  new URL("../openapi.json", import.meta.url),
  `${JSON.stringify(document, undefined, 2)}\n`,
);
