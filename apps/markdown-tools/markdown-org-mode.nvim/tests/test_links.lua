-- Links across files, end to end: a real folder, the real server, and
-- Neovim's own LSP client doing what a user's keys would make it do.
--
-- The server's answers are tested in server/. What is shown here is that
-- Neovim asks: that the client is rooted at the project, that the built-in
-- handlers accept what comes back, and that a file rename goes through the
-- server on its way to the disk.

local new_set = MiniTest.new_set
local helpers = dofile("tests/helpers.lua")

local child = helpers.new_child_neovim()
local eq = helpers.expect.equality

---Create a project of `files` (relative path to lines) and return its root.
---
---A `.git` folder marks the root, since that is what the client looks for.
---It is empty, so git itself does not treat the folder as a repository and
---the server falls back to walking it.
---@param files table<string, string[]>
---@return string root
local function project(files)
  return child.lua_get(
    [==[(function(files)
      local root = vim.uv.fs_realpath(vim.fn.tempname() .. '-project') or (vim.fn.tempname() .. '-project')
      vim.fn.mkdir(root .. '/.git', 'p')
      root = vim.uv.fs_realpath(root)
      for name, lines in pairs(files) do
        local path = root .. '/' .. name
        vim.fn.mkdir(vim.fs.dirname(path), 'p')
        vim.fn.writefile(lines, path)
      end
      return root
    end)(...)]==],
    { files }
  )
end

---Open `path` and wait until the server has indexed the project around it.
---
---Document symbols for the file are the signal: they are answered from the
---same index a link is followed through.
---@param path string
---@param other string a file the editor has not opened, which only the scan can know
local function open(path, other)
  child.lua(
    [==[(function(path, other)
      vim.cmd.edit(path)
      local ready = vim.wait(20000, function()
        local client = vim.lsp.get_clients({ bufnr = 0, name = 'markdown-org-mode-lsp' })[1]
        if not client then return false end
        local response = client:request_sync('textDocument/documentSymbol', {
          textDocument = { uri = vim.uri_from_fname(other) },
        }, 1000, 0)
        return response ~= nil and response.result ~= nil and #response.result > 0
      end, 50)
      assert(ready, 'the server never indexed ' .. other)
    end)(...)]==],
    { path, other }
  )
end

local T = new_set({
  hooks = {
    pre_case = function()
      child.setup()
      child.load()
    end,
    post_once = child.stop,
  },
})

T["links"] = new_set({ parametrize = { { "md" }, { "mdx" } } })

T["links"]["roots the client at the project"] = function(extension)
  local root = project({
    ["index." .. extension] = { "# Home" },
    ["guide/intro.md"] = { "# Intro" },
  })
  open(root .. "/index." .. extension, root .. "/guide/intro.md")

  eq(
    child.lua_get([[vim.lsp.get_clients({ bufnr = 0, name = 'markdown-org-mode-lsp' })[1].config.root_dir]]),
    root
  )
end

T["links"]["goes to the heading a link names"] = function(extension)
  local root = project({
    ["index." .. extension] = { "# Home", "", "See [the guide](guide/intro.md#setup)." },
    ["guide/intro.md"] = { "# Intro", "", "## Setup", "", "Steps." },
  })
  open(root .. "/index." .. extension, root .. "/guide/intro.md")

  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 20 })
    vim.lsp.buf.definition()
    vim.wait(5000, function() return vim.api.nvim_buf_get_name(0):match('intro%.md$') ~= nil end, 20)]])

  eq(child.lua_get([[vim.api.nvim_buf_get_name(0)]]), root .. "/guide/intro.md")
  eq(child.lua_get([[vim.api.nvim_win_get_cursor(0)[1] ]]), 3)
end

T["links"]["rewrites links when a file is renamed"] = function(extension)
  local index = "index." .. extension
  local root = project({
    [index] = { "# Home", "", "See [the guide](guide/intro.md#setup) and ![cat](cat.png)." },
    ["guide/intro.md"] = { "# Intro", "", "## Setup", "", "Back [home](../" .. index .. ")." },
    ["cat.png"] = { "" },
  })
  open(root .. "/" .. index, root .. "/guide/intro.md")

  -- What a file explorer does on rename (Snacks.rename, yazi.nvim): ask the
  -- server first, apply what it answers, move the file, then say it moved.
  -- `vim.lsp.util.rename` alone only moves the file.
  child.lua(
    [==[(function(root)
      local client = vim.lsp.get_clients({ name = 'markdown-org-mode-lsp' })[1]
      local function rename(from, to)
        local files = { files = { { oldUri = vim.uri_from_fname(from), newUri = vim.uri_from_fname(to) } } }
        local response = client:request_sync('workspace/willRenameFiles', files, 5000, 0)
        if response and response.result then
          vim.lsp.util.apply_workspace_edit(response.result, client.offset_encoding)
        end
        vim.lsp.util.rename(from, to)
        client:notify('workspace/didRenameFiles', files)
      end
      rename(root .. '/guide/intro.md', root .. '/start.md')
      rename(root .. '/cat.png', root .. '/img/cat.png')
    end)(...)]==],
    { root }
  )

  eq(
    child.lua_get([[vim.api.nvim_buf_get_lines(vim.fn.bufnr(...), 0, -1, false)]], { root .. "/" .. index }),
    { "# Home", "", "See [the guide](start.md#setup) and ![cat](img/cat.png)." }
  )
  -- The moved document's own links are rewritten too, from where it now is.
  eq(
    child.lua_get([[vim.api.nvim_buf_get_lines(vim.fn.bufnr(...), 0, -1, false)]], { root .. "/start.md" }),
    { "# Intro", "", "## Setup", "", "Back [home](" .. index .. ")." }
  )
end

T["mdx"] = new_set()

T["mdx"]["answers with TypeScript inside a tag and Markdown outside it"] = function()
  local root = project({
    ["tsconfig.json"] = { '{ "compilerOptions": { "jsx": "preserve", "strict": true }, "include": ["src"] }' },
    ["src/card.tsx"] = {
      "export interface CardProps { title: string }",
      "export function Card(props: CardProps) { return null as any }",
    },
    ["src/guide.md"] = { "# Guide", "", "## Setup" },
    ["src/page.mdx"] = {
      'import { Card } from "./card";',
      "",
      "# Page",
      "",
      '<Card title="First" />',
      "",
      "See the [guide](./guide.md#setup).",
    },
  })
  open(root .. "/src/page.mdx", root .. "/src/guide.md")

  -- One client on the buffer: the TypeScript server is the plugin's own
  -- business, and Neovim is never told about it.
  eq(child.lua_get([[#vim.lsp.get_clients({ bufnr = 0 })]]), 1)

  -- Hover on the component. Asked until it answers, because the TypeScript
  -- server is still starting when the buffer opens.
  local hover = child.lua_get([==[(function()
    local client = vim.lsp.get_clients({ bufnr = 0, name = 'markdown-org-mode-lsp' })[1]
    local value
    vim.wait(30000, function()
      local response = client:request_sync('textDocument/hover', {
        textDocument = { uri = vim.uri_from_bufnr(0) },
        position = { line = 4, character = 2 },
      }, 2000, 0)
      local contents = response and response.result and response.result.contents
      value = contents and (contents.value or vim.inspect(contents))
      return value ~= nil
    end, 200)
    return value
  end)()]==])
  eq(hover:find("CardProps", 1, true) ~= nil, true)

  -- And the Markdown link two lines down still leads to its heading.
  child.lua([[vim.api.nvim_win_set_cursor(0, { 7, 20 })
    vim.lsp.buf.definition()
    vim.wait(5000, function() return vim.api.nvim_buf_get_name(0):match('guide%.md$') ~= nil end, 20)]])
  eq(child.lua_get([[vim.api.nvim_buf_get_name(0)]]), root .. "/src/guide.md")
  eq(child.lua_get([[vim.api.nvim_win_get_cursor(0)[1] ]]), 3)
end

T["routes"] = new_set()

T["routes"]["follows a link that is a route of the site"] = function()
  -- The real vite-navigator.nvim, which lives beside this plugin. Its CLI is
  -- built on install; without the build there is nothing to test against.
  local navigator = vim.fs.normalize(vim.fn.fnamemodify("../vite-navigator.nvim", ":p"))
  if vim.fn.filereadable(navigator .. "/node/vite-navigator-cli/dist/index.mjs") == 0 then
    MiniTest.skip("vite-navigator.nvim is not built")
  end

  local root = project({
    ["mkdocs.yml"] = { "site_name: Example" },
    ["docs/index.md"] = { "# Home", "", "See [setup](/guide/setup/#install) and [gone](/nowhere/)." },
    ["docs/guide/setup.md"] = { "# Setup", "", "## Install" },
  })
  child.lua(
    [[vim.opt.runtimepath:append(...)
      require("vite-navigator").setup({ keys = { toggle = false, toggle_attach = false } })]],
    { navigator }
  )
  open(root .. "/docs/index.md", root .. "/docs/guide/setup.md")

  -- The map of the site reaches the server a moment after the buffer opens.
  -- Until it does, `/guide/setup/` is a path from the root that names nothing.
  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 14 })
    vim.wait(20000, function()
      vim.lsp.buf.definition()
      return vim.wait(300, function()
        return vim.api.nvim_buf_get_name(0):match('setup%.md$') ~= nil
      end, 20)
    end, 50)]])

  eq(child.lua_get([[vim.api.nvim_buf_get_name(0)]]), root .. "/docs/guide/setup.md")
  eq(child.lua_get([[vim.api.nvim_win_get_cursor(0)[1] ]]), 3)

  -- Back in the page, the one link that leads nowhere is the one reported.
  child.cmd("edit " .. root .. "/docs/index.md")
  local reported = child.lua_get([[(function()
    local found
    vim.wait(10000, function()
      found = vim.tbl_map(function(d) return d.code end, vim.diagnostic.get(0))
      return #found == 1
    end, 50)
    return found
  end)()]])
  eq(reported, { "broken-link" })
end

return T
