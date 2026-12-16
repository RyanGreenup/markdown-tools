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

| Command    | Result                                             |
| ---------- | -------------------------------------------------- |
| `routes`   | Prints each route file with its pattern and params |
| `navigate` | Sends every open page to a route                   |
| `html`     | Prints the HTML that the server sends for a route  |
| `reload`   | Fully reloads every open page                      |

`vite-navigator complete <shell>` prints a completion script.
