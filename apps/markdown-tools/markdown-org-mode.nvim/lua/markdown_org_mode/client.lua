-- Starting the server on a buffer, and binding the keys that talk to it.
local commands = require("markdown_org_mode.commands")
local routes = require("markdown_org_mode.routes")
local table_cells = require("markdown_org_mode.table-cells")

local M = {}

-- Marks the cell-motion mappings as this plugin's own, so a second attach can
-- tell them from a mapping worth preserving. `FileType` refires on `:e`, and
-- capturing our own mapping as the thing to fall through to would make the key
-- call itself.
local CELL_MOTION = "markdown-org-mode: table cell motion"

---`lhs` written the one way, so `<Tab>` and a literal tab compare equal.
---@param lhs string
---@return string
local function normalise(lhs)
  return vim.fn.keytrans(vim.keycode(lhs))
end

---The buffer-local mapping of `lhs` in `bufnr`, if there is one.
---
---Read off the buffer rather than through `maparg`, which only ever answers for
---the current buffer: `setup` sweeps the buffers that were already open, and the
---one being attached is usually not the one being looked at.
---@return table?
local function buffer_mapping(bufnr, lhs, mode)
  local wanted = normalise(lhs)
  for _, map in ipairs(vim.api.nvim_buf_get_keymap(bufnr, mode)) do
    if normalise(map.lhs) == wanted then
      return map
    end
  end
  return nil
end

---The global mapping of `lhs`, looked up when the key is pressed.
---
---At press time rather than at attach, so a completion plugin that maps `<Tab>`
---after this one attaches is still found. A buffer-local mapping cannot be
---handled that way - ours is the buffer-local one by then - which is why that
---case is captured up front instead.
---@return table?
local function global_mapping(lhs, mode)
  local wanted = normalise(lhs)
  for _, map in ipairs(vim.api.nvim_get_keymap(mode)) do
    if normalise(map.lhs) == wanted then
      return map
    end
  end
  return nil
end

---@param keys string
---@param remap boolean whether the fed keys may themselves be mapped
local function feed(keys, remap)
  vim.api.nvim_feedkeys(vim.keycode(keys), remap and "m" or "n", false)
end

---Do whatever `lhs` meant before this plugin took it.
---
---The whole cost of overloading a key, and the reason the rest of the plugin
---uses keys of its own. It stays this small only because the decision above it
---is synchronous: there is no probe to time out and no keystroke to replay after
---the fact, just the mapping that was already there being run in our place.
---@param prior table? the buffer-local mapping captured at attach
---@param lhs string
---@param mode string
local function replay(prior, lhs, mode)
  local map = prior or global_mapping(lhs, mode)
  if map == nil then
    feed(lhs, false)
    return
  end

  -- `noremap` is a 0/1 from the API, not a boolean.
  local remap = map.noremap ~= 1

  if map.callback ~= nil then
    -- An `expr` callback returns the keys to feed; any other kind has already
    -- done its work by returning.
    if map.expr == 1 then
      local keys = map.callback()
      if type(keys) == "string" and keys ~= "" then
        feed(keys, remap)
      end
    else
      map.callback()
    end
    return
  end

  if type(map.rhs) == "string" and map.rhs ~= "" then
    local rhs = map.rhs
    if map.expr == 1 then
      local ok, evaluated = pcall(vim.api.nvim_eval, rhs)
      if not ok or type(evaluated) ~= "string" then
        return
      end
      rhs = evaluated
    end
    feed(rhs, remap)
    return
  end

  feed(lhs, false)
end

---Bind the cell-motion keys in `bufnr`, if they are configured.
---
---Insert mode only. In normal mode `<Tab>` is `<C-i>`, and taking the jumplist
---away inside every markdown buffer is a worse trade than the motion is worth;
---`commands.table_next_cell` is there for anyone who disagrees.
---@param bufnr integer
---@param cfg MarkdownOrgLsp.Config
local function bind_cell_motion(bufnr, cfg)
  local keys = cfg.table_cell_keys
  if not keys then
    return
  end

  for _, motion in ipairs({
    { lhs = keys.next, direction = 1, desc = "next" },
    { lhs = keys.previous, direction = -1, desc = "previous" },
  }) do
    local lhs = motion.lhs
    if type(lhs) == "string" then
      local prior = buffer_mapping(bufnr, lhs, "i")

      -- Ours already, from an earlier attach: the mapping in place is the right
      -- one, and what it falls through to is still the mapping worth keeping.
      if prior == nil or prior.desc ~= CELL_MOTION then
        vim.keymap.set("i", lhs, function()
          if table_cells.move(motion.direction) then
            return
          end
          replay(prior, lhs, "i")
        end, { buffer = bufnr, desc = CELL_MOTION })
      end
    end
  end
end

---The directory the server should treat as the workspace of `bufnr`.
---
---The link graph is only as wide as this: a link to a file outside it cannot be
---followed, and a rename outside it updates nothing. So the groups in
---`root_markers` are tried in order and the first group that matches anywhere
---above the file wins, which puts a repository root ahead of the nearer
---`package.json` of one package inside it.
---@param bufnr integer
---@param root_markers string[][] Marker groups, most preferred first
---@return string
local function workspace_root(bufnr, root_markers)
  for _, group in ipairs(root_markers) do
    local found = vim.fs.root(bufnr, group)
    if found ~= nil then
      return found
    end
  end

  -- A loose file: its own directory is the most that can honestly be claimed.
  local name = vim.api.nvim_buf_get_name(bufnr)
  if name ~= "" then
    return vim.fs.dirname(vim.fs.normalize(name))
  end
  return vim.fn.getcwd()
end

---Attach the language server to `bufnr` and bind the configured keys there.
---@param bufnr integer
---@param cfg MarkdownOrgLsp.Config Already merged, as `config.resolve` returns it
---@param root string Plugin root, the directory holding `server/`
---@param group? integer Augroup owning the buffer-local autocmds; when nil, none are made
function M.start(bufnr, cfg, root, group)
  -- Start the lsp server
  local client_id = vim.lsp.start({
    name = commands.CLIENT_NAME,
    handlers = {
      ["markdownOrgMode/refreshSites"] = function(_, params)
        routes.refresh(params)
      end,
    },
    -- No build step: node 22.18+ strips the types itself.
    cmd = { "node", root .. "/server/markdown-org-mode-lsp.ts" },
    -- Keeps a mise `node` shim from reading an untrusted mise.toml in the user's cwd.
    cmd_cwd = root,
    -- The user's project, not the plugin: `vim.lsp.start` reuses a client only
    -- for the same root, so each project gets its own server and its own link
    -- graph.
    root_dir = workspace_root(bufnr, cfg.root_markers),
    -- Settings, not command arguments: they say what an operation means in
    -- this editor, and every caller of every command wants the same answer.
    init_options = {
      keep_within_list = cfg.keep_within_list,
      output_mode = cfg.output_mode,
      execute_timeout_ms = cfg.execute_timeout_ms,
      footnote_key_length = cfg.footnote_key_length,
      link_reference = cfg.link_reference,
      -- Which TypeScript server answers inside the JSX of an mdx buffer. A nil
      -- `cmd` is dropped from the table, which the server reads as "use the
      -- copy installed beside you".
      typescript = { enabled = cfg.typescript.enabled, cmd = cfg.typescript.cmd },
      -- `vim.empty_dict()` so an empty table crosses the wire as `{}` and not
      -- as `[]`, which the server would read as an array and ignore.
      interpreters = vim.tbl_isempty(cfg.interpreters) and vim.empty_dict() or cfg.interpreters,
    },
  }, { bufnr = bufnr })

  if client_id ~= nil and cfg.routes.enabled then
    routes.attach(client_id, bufnr)
  end

  -- Register the keybindings
  for _, value in pairs(cfg.keys) do
    --- Merged key opts, favouring user, if they override buffer, we assume they had a reason
    local keyOpts = vim.tbl_deep_extend("force", { buffer = bufnr }, value.opts)
    if value.i ~= nil then
      vim.keymap.set({ "i" }, value.i, value.rhs, keyOpts)
    end
    if value.n ~= nil then
      vim.keymap.set({ "n" }, value.n, value.rhs, keyOpts)
    end
    if value.x ~= nil then
      vim.keymap.set({ "x" }, value.x, value.rhs, keyOpts)
    end
  end

  bind_cell_motion(bufnr, cfg)

  -- `InsertLeave`, not `TextChangedI`: rewriting a half-typed cell fights the typing.
  -- `FileType` refires on `:e`, so clear by buffer first, or a reopened file formats
  -- twice; clearing by buffer spares the group's pattern-registered `FileType` entry.
  if group ~= nil then
    vim.api.nvim_clear_autocmds({ group = group, buffer = bufnr })

    if cfg.format_table_on_insert_leave then
      vim.api.nvim_create_autocmd("InsertLeave", {
        group = group,
        buffer = bufnr,
        desc = "Format the table under the cursor, if there is one",
        -- Wrapped, not passed: the command returns whether it reached a server, and
        -- a truthy autocmd callback deletes itself. Quiet, because this fires on
        -- every trip through insert mode and off a table there is nothing to say.
        callback = function()
          commands.format_table_quiet()
        end,
      })
    end
  end
end

return M
