local cli = require("vite-navigator.cli")
local notify = require("vite-navigator.notify")
local root = require("vite-navigator.root")
local server = require("vite-navigator.server")

local M = {}

local augroup_name = "ViteNavigator"

-- A file that is no page, or a page that needs params, has nowhere to go.
local expected_errors = { "unknown_route", "missing_params" }

---@param stderr string
---@return boolean
local function is_expected(stderr)
  return vim.iter(expected_errors):any(function(code)
    return vim.startswith(stderr, code .. ":")
  end)
end

---Send the pages of the app to the file of the buffer.
---@param bufnr integer
function M.sync(bufnr)
  local app = root.of(bufnr)
  local running = app and server.get(app)
  if not (running and running.urls) then
    return
  end
  local file = vim.api.nvim_buf_get_name(bufnr)
  if running.navigated_file == file then
    return
  end
  running.navigated_file = file

  cli.navigate(running.urls.apiUrl, file, function(result)
    local stderr = vim.trim(result.stderr or "")
    if result.code ~= 0 and not is_expected(stderr) then
      vim.schedule(function()
        notify.warn(stderr)
      end)
    end
  end)
end

function M.enable()
  local augroup = vim.api.nvim_create_augroup(augroup_name, { clear = true })
  vim.api.nvim_create_autocmd("BufEnter", {
    group = augroup,
    callback = function(args)
      M.sync(args.buf)
    end,
  })
  vim.api.nvim_create_autocmd("VimLeavePre", {
    group = augroup,
    callback = server.stop_all,
  })
end

function M.disable()
  pcall(vim.api.nvim_del_augroup_by_name, augroup_name)
end

return M
