# Vite Navigator Client

## Overview

Typed API client that exposes a Typescript client for use with `vite-navigator`
plugin. Allows a consumer to orchestrate Vite to navigate routes given a file
path among other things.

The request functions and the types in `src/generated` are generated with
[Orval] [^@6967add] from the OpenAPI document of `vite-navigator`.

## Usage

```ts
import {
  createNavigatorClient,
  NavigatorApiError,
} from "@ryangreenup/vite-navigator-client";

// The origin of the Vite server, its `base`, and `__routes`.
const client = createNavigatorClient({
  baseUrl: "http://localhost:5173/__routes",
});

const { routes } = await client.listRoutes();
await client.navigate({
  file: "src/routes/users/[id].tsx",
  params: { id: "1" },
});
await client.navigate({ route: "/about" });
const html = await client.getHtml({ route: "/about" });
await client.reload();
```

A method rejects with a `NavigatorApiError` when the API answers comes back with
an error. The error has the `code`, the `status`, and `details`:

```ts
try {
  await client.navigate({ route: "/users/:id" });
} catch (error) {
  if (error instanceof NavigatorApiError && error.code === "missing_params") {
    console.error(error.details["missing"]); // ["id"]
  }
}
```

The client does not read the event stream (`GET /events`). The page listener
that the plugin adds to the app reads it.

## Generate

`orval.config.ts` reads `../vite-navigator/openapi.json`. After that file
changes, generate the code again:

```sh
pnpm run generate
```

Do not edit `src/generated`. `src/fetcher.ts` sends each request: it adds the
base URL and turns an error answer into a `NavigatorApiError`.

[^@6967add]:
    Orval - Generate type-safe API clients from OpenAPI. (n.d.). Retrieved
    December 16, 2026, from https://orval.dev/

[Orval]: https://orval.dev/
