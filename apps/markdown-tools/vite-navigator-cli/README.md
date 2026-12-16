# Vite Navigator CLI

## Overview

A CLI for the route API that the `vite-navigator` plugin serves. It uses
`vite-navigator-client`. This is useful for iteration and testing whilst also
showcasing how one may use the client library.

## Usage

```sh
vite-navigator routes
vite-navigator navigate 'src/routes/users/[id].tsx' id=1
vite-navigator navigate --route /users/:id id=1
vite-navigator html --route /about
vite-navigator reload
```

| Command    | Result                                                |
| ---------- | ----------------------------------------------------- |
| `routes`   | Prints each route file with its pattern and params    |
| `navigate` | Sends every open page to a route                      |
| `html`     | Prints the HTML that the server sends for a route     |
| `reload`   | Fully reloads every open page                         |
| `serve`    | Starts the dev server of the app, and prints its URLs |

These commands take `--url`, the URL of the route API. The default is
`http://localhost:5173/__routes`.

## Serve

`serve [root]` starts the Vite that the app installed. The Vite config of the
app must use the `vite-navigator` plugin. Vite listens on a port that the system
chose, unless you pass `--port`. `--preview` serves the built app.

When the root has an `astro.config.*` file, `serve` starts `astro dev` instead.
The Astro config must use the `astroNavigator` integration. `serve` passes
`--ignore-lock`, so the server stays in the foreground and can run beside one
that you started yourself. `--preview` does not apply to Astro.

When Vite listens, `serve` prints one line of JSON to stdout, and nothing else:

```json
{
  "apiUrl": "http://localhost:40123/__routes",
  "pageUrl": "http://localhost:40123/"
}
```

The output of Vite goes to stderr. Read the line, then pass `apiUrl` to the
other commands as `--url`, or to `createNavigatorClient` as `baseUrl`:

```sh
vite-navigator serve > urls.json &
vite-navigator reload --url "$(jq -r .apiUrl urls.json)"
```

Vite stops when `serve` stops, even when `serve` is killed.

`vite-navigator complete <shell>` prints a completion script.
