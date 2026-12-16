# vite-navigator.nvim

## Overview

A Neovim plugin that makes the browser follow the file that you edit. It starts
the Vite server of the app that corresponds to the current buffer. Each time you
enter a file of that app, the open pages go to the route of the file.

It uses the `vite-navigator` CLI, so the Vite config of the app must use the
`vite-navigator` plugin. A file that is not a page is left alone, and so is a
page with dynamic segments, such as `users/[id].tsx`.

## Requirements

- Neovim 0.12 or newer
- A build of the CLI: `pnpm --filter @ryangreenup/vite-navigator-cli build`

## Installation

With lazy.nvim:

```lua
{
  dir = "/path/to/apps/markdown-tools/vite-navigator.nvim",
  cmd = "ViteNavigator",
  keys = {
    { "<leader>vt", "<Plug>(ViteNavigatorToggle)", desc = "Toggle Vite navigator" },
    { "<leader>vo", "<Plug>(ViteNavigatorOpen)", desc = "Open Vite app" },
  },
}
```

## Usage

| Command                 | Result                                                    |
| ----------------------- | --------------------------------------------------------- |
| `:ViteNavigator start`  | Starts the server, and follows the buffers that you enter |
| `:ViteNavigator stop`   | Stops the server                                          |
| `:ViteNavigator toggle` | Starts the server, or stops it when it runs               |
| `:ViteNavigator open`   | Opens the app in the browser                              |

There is one server for each Vite app, on port 0. Every server stops when Neovim
exits.

## Configuration

The plugin works without `setup()`. These are the defaults:

```lua
require("vite-navigator").setup({
  -- Command that runs the CLI. The default is the build beside this plugin.
  cmd = { "node", ".../vite-navigator-cli/dist/index.mjs" },
  root_markers = { "vite.config.ts", "vite.config.js", "vite.config.mts", "vite.config.mjs" },
  open_browser = true,
})
```

`:checkhealth vite-navigator` checks that the CLI runs. `:help vite-navigator`
has the full reference.

## Development

```sh
make test
```

The tests use `tests/fake-cli.sh` in place of the CLI, so they need no Node and
no Vite.
