-- The whole plugin, in one screen: start a language server on markdown
-- buffers, bind keys that name a command to it, and let the server push its
-- edits back. What a promote, a region edit or a code block run actually means
-- is in `server/`, in TypeScript, and no line of Lua here reads a document.
--
-- The require path is the directory on 'runtimepath', `lua/markdown_org_mode/`,
-- not the `MarkdownOrgLsp` name used for the LuaLS classes. Those are
-- annotations and need not match the module path.
--
--   commands.lua      one function per command, each a `workspace/executeCommand`
--   config.lua        the defaults, and how a user's table merges over them
--   client.lua        `vim.lsp.start` and the keymaps
--   filetypes.lua     the markdown extensions Neovim does not know on its own
--   region-editor.lua the popup that edits a block, list item or section
--   mode.lua          the cursor and mode an insert-mode key has to give back
local client = require("markdown_org_mode.client")
local commands = require("markdown_org_mode.commands")
local config = require("markdown_org_mode.config")
local filetypes = require("markdown_org_mode.filetypes")
local region_editor = require("markdown_org_mode.region-editor")

---@class MarkdownOrgLsp : MarkdownOrgLsp.Commands
local M = {}
local AUTO_CMD_GROUP = "markdown-org-mode-lsp.start"

-- Every command is `M.<name>()` on the module a user requires, but is defined
-- in `commands.lua`, beside the tables the shift and region ones are generated
-- from. Read through rather than copied so `admonition_types`, which `setup`
-- writes and `insert_admonition` reads, cannot end up with two values.
setmetatable(M, {
  __index = commands,
  __newindex = function(t, key, value)
    if commands[key] ~= nil then
      commands[key] = value
    else
      rawset(t, key, value)
    end
  end,
})

-- <root>/lua/markdown_org_mode/init.lua, so climb three directories. `:p` because a
-- 'runtimepath' entry of "." would otherwise make this relative.
M.root = vim.fs.normalize(vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p:h:h:h"))

---@param opts? MarkdownOrgLsp.Config
function M.setup(opts)
  local merged = config.resolve(opts)

  if merged.register_filetypes then
    M.register_filetypes()
  end

  region_editor.lang_filetypes = merged.lang_filetypes
  region_editor.lang_extensions = merged.lang_extensions
  region_editor.lsp = merged.popup_lsp
  region_editor.abort_key = merged.popup_abort_key
  M.admonition_types = merged.admonition_types

  local group = vim.api.nvim_create_augroup(AUTO_CMD_GROUP, { clear = true })

  if merged.routes.enabled then
    require("markdown_org_mode.routes").watch(group, require("markdown_org_mode.commands").CLIENT_NAME)
  end

  -- Auto commands to Start the LSP server and register keybindings
  vim.api.nvim_create_autocmd("FileType", {
    group = group,
    pattern = merged.filetypes,
    callback = function(args)
      client.start(args.buf, merged, M.root, group)
    end,
  })

  -- An autocmd only sees events that have not happened yet, so catch up on
  -- buffers that were already open when this ran.
  for _, bufnr in ipairs(vim.api.nvim_list_bufs()) do
    local filetype = vim.bo[bufnr].filetype
    if vim.api.nvim_buf_is_loaded(bufnr) and vim.tbl_contains(merged.filetypes, filetype) then
      client.start(bufnr, merged, M.root, group)
    end
  end

  if merged.register_commands then
    M.register()
  end
end

---Teach Neovim the extensions it has no mapping for. See `filetypes.lua`.
function M.register_filetypes()
  filetypes.register()
end

--- Stop the plugin
function M.stop()
  --- Clearing the group is what empties the autocommands in it
  vim.api.nvim_create_augroup(AUTO_CMD_GROUP, { clear = true })
end

return M
