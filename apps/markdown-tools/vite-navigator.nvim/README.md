# vite-navigator.nvim

## Overview

A Neovim plugin that makes the browser follow the file that you edit. It starts
the Vite server of the app that corresponds to the current buffer. Each time you
enter a file of that app, the open pages go to the route of the file.

It uses the `vite-navigator` CLI, so the Vite config of the app must use the
`vite-navigator` plugin. An Astro site works too, such as a Starlight site: its
config must use the `astroNavigator` integration. A file that is not a page is
left alone, and so is a page with dynamic segments, such as `users/[id].tsx`.

## Requirements

- Neovim 0.12 or newer
- A build of the CLI: `pnpm --filter @ryangreenup/vite-navigator-cli build`

## Installation

With lazy.nvim:

```lua
{
  dir = "/path/to/apps/markdown-tools/vite-navigator.nvim",
  event = "VeryLazy",
  opts = {},
}
```

## Usage

| Key          | Command                        | Result                                                    |
| ------------ | ------------------------------ | --------------------------------------------------------- |
| `<leader>mV` | `:ViteNavigator toggle`        | Starts a server and follows it, or stops it               |
| `<leader>mv` | `:ViteNavigator toggle_attach` | Follows a server that you started, or stops following it  |
|              | `:ViteNavigator start`         | Starts the server, and follows the buffers that you enter |
|              | `:ViteNavigator attach`        | Asks for the URL of a running server, and follows it      |
|              | `:ViteNavigator stop`          | Stops the server, or stops following one that you started |
|              | `:ViteNavigator open`          | Opens the app in the browser                              |

There is one server for each app. A server that the plugin starts listens on a
port that the system chose, and stops when Neovim exits.

To use a server that you started yourself, such as `pnpm dev`, press
`<leader>mv` and give the URL of the app, such as `http://localhost:5173/`. The
plugin checks that the route API answers there. It never stops such a server.

## Configuration

The plugin works without `setup()`. These are the defaults:

```lua
require("vite-navigator").setup({
  -- Command that runs the CLI. The default is the build beside this plugin.
  cmd = { "node", ".../vite-navigator-cli/dist/index.mjs" },
  -- Files that mark the root of an app: `vite.config.*` and `astro.config.*`
  -- with the extensions ts, js, mts and mjs.
  root_markers = { "vite.config.ts", "astro.config.mjs", ... },
  -- Open the app in the browser when a server that the plugin started is ready.
  open_browser = true,
  -- Start the server of an app when you first enter one of its files.
  autostart = false,
  -- What the prompt for the URL of a running server suggests.
  attach_url = "http://localhost:5173/",
  -- The key of each action. `false` maps none.
  keys = { toggle_attach = "<leader>mv", toggle = "<leader>mV" },
})
```

With `autostart`, each app is started once in a session, so a server that you
stop stays stopped.

`:checkhealth vite-navigator` checks that the CLI runs. `:help vite-navigator`
has the full reference.

## Development

```sh
make test
```

The tests use `tests/fake-cli.sh` in place of the CLI, so they need no Node and
no Vite.
