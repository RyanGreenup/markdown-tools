local ex = require("markdown_org_mode.execute-lsp-command")

---@class MarkdownOrgLsp.RegionEditor
---@field lang_filetypes table<string, string> Info-string language to Neovim filetype
---@field lang_extensions table<string, string> Info-string language to file extension
---@field lsp boolean Whether the popup buffer is one a language server can attach to
---@field abort_key string Key that discards the popup and closes it
local M = { lang_filetypes = {}, lang_extensions = {}, lsp = true, abort_key = "<C-c>" }

---What the popup edits. `"auto"` lets the server pick the innermost of the six.
---@alias MarkdownOrgLsp.RegionKind "auto"|"code"|"list"|"heading"|"admonition"|"math"|"footnote"

-- The server command pair behind each kind. Naming them here rather than
-- building the strings from the kind keeps the wire names greppable, and the
-- server's own table is the other half of this contract.
local COMMANDS = {
  auto = { get = "markdown.region.get", set = "markdown.region.setText" },
  code = { get = "markdown.codeBlock.get", set = "markdown.codeBlock.setText" },
  list = { get = "markdown.listItem.get", set = "markdown.listItem.setText" },
  heading = { get = "markdown.heading.get", set = "markdown.heading.setText" },
  admonition = { get = "markdown.admonition.get", set = "markdown.admonition.setText" },
  math = { get = "markdown.math.get", set = "markdown.math.setText" },
  footnote = { get = "markdown.footnote.get", set = "markdown.footnote.setText" },
}

-- The extension for an info string that spells its language out rather than
-- abbreviating it to one Neovim already reads as a suffix. It names the same
-- languages `server/code-execution.ts` does, so the two stay recognisably in
-- sync, but picks the extension a language server expects over the one an
-- interpreter will take: `.js`, not the `.mjs` node is run with.
--
-- `latex` is in for the same reason without being an info string at all: it is
-- what a math region reports, and Neovim resolves `.latex` happily while texlab
-- reads only `.tex`.
local LANG_EXTENSIONS = {
  javascript = "js",
  node = "js",
  typescript = "ts",
  python = "py",
  python3 = "py",
  rust = "rs",
  bash = "sh",
  shell = "sh",
  shellscript = "sh",
  posix = "sh",
  ["posix-shell"] = "sh",
  ruby = "rb",
  perl = "pl",
  julia = "jl",
  golang = "go",
  csharp = "cs",
  powershell = "ps1",
  pwsh = "ps1",
  latex = "tex",
}

---The filetype and file extension a region's popup buffer gets.
---
---A fenced block is written in its own language, so its info string decides,
---and a math block reports `latex` for the same reason. Everything else is
---still markdown, and inherits the source buffer's filetype and extension so a
---`.mdx` document's children stay `mdx`.
---
---The extension is half of putting a language server on the right language: it
---ends the popup's name, and a server reads the language off that name's URI.
---@param region table The server's reply
---@param source integer Buffer the region was read from
---@return string? filetype nil when nothing better than the default is known
---@return string extension without the leading dot
local function identity_for(region, source)
  local tag = type(region.lang) == "string" and region.lang:lower() or nil
  if tag == nil or tag == "" then
    local suffix = vim.fn.fnamemodify(vim.api.nvim_buf_get_name(source), ":e")
    return vim.bo[source].filetype, suffix ~= "" and suffix or "md"
  end

  local known = vim.filetype.match({ filename = "x." .. tag })
  -- The table first, then the tag itself. Resolving is not enough to make a tag
  -- the right suffix: Neovim reads `x.javascript` as javascript quite happily,
  -- and no language server reads `.javascript` as anything at all.
  local extension = M.lang_extensions[tag] or LANG_EXTENSIONS[tag] or (known and tag) or tag
  return M.lang_filetypes[tag] or known or tag, extension
end

---Where the popup buffer claims to live.
---
---Beside the source document, because that is where `vim.fs.root` starts from
---when a server looks for the `pyproject.toml` or `tsconfig.json` that decides
---the project root. Nothing is ever written there: `BufWriteCmd` takes every
---`:w` and sends it to the server instead.
---@param source integer Buffer the region was read from
---@param region table The server's reply
---@param extension string Without the leading dot
---@param buf integer The popup buffer, for the collision suffix
---@return string path
local function popup_path(source, region, extension, buf)
  local name = vim.api.nvim_buf_get_name(source)
  local directory = name ~= "" and vim.fs.dirname(name) or assert(vim.uv.cwd())
  local stem = name ~= "" and vim.fn.fnamemodify(name, ":t:r") or "markdown-org-mode"
  -- Keyed by the anchor so reopening a block reuses the identity the server
  -- already has cached for it.
  local base = ("%s.%s-%d"):format(stem, region.kind, region.anchor_line or 0)

  local path = vim.fs.joinpath(directory, base .. "." .. extension)
  -- Two popups on one block would otherwise take the same name, and
  -- `nvim_buf_set_name` throws on a name another buffer already holds.
  if vim.fn.bufexists(path) == 1 then
    path = vim.fs.joinpath(directory, ("%s-%d.%s"):format(base, buf, extension))
  end
  return path
end

---Edit the region under the cursor in a floating buffer.
---
---`:w` sends its contents back through the attached language server; Neovim API
---errors propagate, while server errors and an absent region are notified.
---`on_close` runs exactly once on every path: after the popup's window closes,
---or straight away when no popup opens at all, so a caller waiting to give the
---source buffer its cursor and mode back is never left waiting.
---@param opts { bufnr?: integer, client_name: string, kind?: MarkdownOrgLsp.RegionKind, on_close?: fun() }
---@return boolean sent whether the request reached an attached server
function M.open(opts)
  local source = opts.bufnr
  if source == nil or source == 0 then source = vim.api.nvim_get_current_buf() end

  local kind = opts.kind or "auto"
  local commands = COMMANDS[kind]
  assert(commands, "markdown-org-mode: unknown region kind " .. tostring(kind))

  local closed = false
  local function close()
    if closed then return end
    closed = true
    if opts.on_close then opts.on_close() end
  end

  local sent = ex.execute_with({
    command = commands.get,
    bufnr = source,
    client_name = opts.client_name,
    handler = function(err, result)
      if err then
        vim.notify("markdown-org-mode: " .. tostring(err.message or err), vim.log.levels.ERROR)
        close()
        return
      end
      if type(result) ~= "table" or not result.ok then
        local message = type(result) == "table" and result.message or "nothing to edit here"
        vim.notify("markdown-org-mode: " .. message, vim.log.levels.WARN)
        close()
        return
      end

      local region = result.region
      local filetype, extension = identity_for(region, source)

      local buf = vim.api.nvim_create_buf(false, true)
      vim.bo[buf].bufhidden = "wipe"
      vim.bo[buf].swapfile = false
      if M.lsp then
        -- Neovim attaches a language server only to a buffer that stands for a
        -- file: its own enable callback returns early on any other 'buftype',
        -- and a server wants a `file://` URI it can find a project root above.
        -- So the popup takes an empty buftype and a name beside the document.
        -- The name is only a claim - the `BufWriteCmd` below intercepts every
        -- write, so nothing is ever created there.
        vim.bo[buf].buftype = ""
        vim.api.nvim_buf_set_name(buf, popup_path(source, region, extension, buf))
      else
        vim.bo[buf].buftype = "acwrite"
        vim.api.nvim_buf_set_name(buf, ("markdown-org-mode://%s/%d"):format(region.kind, buf))
      end
      vim.api.nvim_buf_set_lines(buf, 0, -1, false, vim.split(region.value or "", "\n"))
      vim.bo[buf].modified = false

      -- Registered before anything else can run, so there is never a moment in
      -- which a write on a buffer that now names a real path reaches the disk.
      vim.api.nvim_create_autocmd("BufWriteCmd", {
        buffer = buf,
        callback = function()
          -- The buffer's lines are exactly the region's lines, which is the
          -- shape the server's `setText` takes: a trailing empty line here
          -- means a trailing blank line there.
          local text = table.concat(vim.api.nvim_buf_get_lines(buf, 0, -1, false), "\n")
          local sent = ex.execute_with({
            command = commands.set,
            bufnr = source,
            client_name = opts.client_name,
            -- The anchor, not the cursor: the fence, bullet or heading that
            -- owns the region, captured when it was read so the write still
            -- lands after the source buffer has been moved around.
            arguments = { vim.uri_from_bufnr(source), region.anchor_line, text },
          })
          if sent then
            vim.bo[buf].modified = false
          else
            vim.notify("markdown-org-mode: source language server is gone", vim.log.levels.WARN)
          end
        end,
      })

      -- Only the height follows the content, so a three line region does not
      -- open two thirds of the screen tall. The top edge sits where a full
      -- height window's would and growth goes downward into room already
      -- reserved, so nothing has to be clamped against the last line.
      -- Recentring instead would slide the text out from under the cursor on
      -- every keystroke.
      local width, max_height = math.floor(vim.o.columns * 0.8), math.floor(vim.o.lines * 0.8)
      local function fit()
        return math.max(1, math.min(vim.api.nvim_buf_line_count(buf), max_height))
      end

      local win = vim.api.nvim_open_win(buf, true, {
        relative = "editor",
        width = width,
        height = fit(),
        row = math.floor((vim.o.lines - max_height) / 2) - 1,
        col = math.floor((vim.o.columns - width) / 2),
        style = "minimal",
        border = "rounded",
        footer = (" %s abort "):format(M.abort_key),
        footer_pos = "center",
      })

      -- `on_lines`, not TextChanged: that event is suppressed while there is
      -- typeahead, and never fires for a programmatic edit, which is how a
      -- future "run this block" would fill the buffer. It arrives in a fast
      -- event context, where the window API is off limits, hence the schedule.
      vim.api.nvim_buf_attach(buf, false, {
        on_lines = function()
          vim.schedule(function()
            if vim.api.nvim_win_is_valid(win) then
              vim.api.nvim_win_set_height(win, fit())
            end
          end)
        end,
      })

      -- Last, because this is the write that starts a language server:
      -- `vim.lsp.enable` hangs its client off `FileType`. Everything the server
      -- reads about the buffer - name, contents, options - is already in place.
      if filetype and filetype ~= "" then
        -- `nvim-lspconfig` is loaded on `BufReadPre`/`BufNewFile`, so a source
        -- document that was never read from disk leaves no `FileType` handler
        -- to fire. Harmless in the usual case, where it is long since loaded.
        if M.lsp then
          vim.api.nvim_exec_autocmds("BufNewFile", { buffer = buf, modeline = false })
        end
        vim.bo[buf].filetype = filetype
      end

      vim.keymap.set("n", M.abort_key, function()
        vim.bo[buf].modified = false
        vim.api.nvim_win_close(0, true)
      end, { buffer = buf, desc = "Abort editing the region" })

      -- Whichever way the popup goes away - the abort key, `:q`, `:wq`, a
      -- window command - this is the one event all of them end at. `WinClosed`
      -- matches on the window id spelled as its pattern.
      vim.api.nvim_create_autocmd("WinClosed", {
        pattern = tostring(win),
        once = true,
        callback = close,
      })
    end,
  })

  -- The handler never ran, so nothing above will ever call this.
  if not sent then close() end
  return sent
end

return M
