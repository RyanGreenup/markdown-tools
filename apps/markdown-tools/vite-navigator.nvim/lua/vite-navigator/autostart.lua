local M = {}

local augroup_name = "ViteNavigatorAutostart"

-- Each app is tried once, so that a server that you stop stays stopped.
---@type table<string, true>
local tried = {}

---@param bufnr integer
local function start_once(bufnr)
  local app = require("vite-navigator.root").of(bufnr)
  if not app or tried[app] then
    return
  end
  tried[app] = true
  if not require("vite-navigator.server").get(app) then
    require("vite-navigator").start(bufnr)
  end
end

---@param enabled boolean
function M.apply(enabled)
  local augroup = vim.api.nvim_create_augroup(augroup_name, { clear = true })
  if not enabled then
    return
  end
  vim.api.nvim_create_autocmd("BufEnter", {
    group = augroup,
    callback = function(args)
      start_once(args.buf)
    end,
  })
  if vim.v.vim_did_enter == 1 then
    start_once(vim.api.nvim_get_current_buf())
  end
end

return M
