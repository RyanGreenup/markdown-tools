---@class ExecuteLspCommand
local M = {}

---@class ExecuteLspCommand.Opts
---@field command string
---@field bufnr integer
---@field client_name string
---@field arguments? any[] Replaces the default `{ uri, cursor_line }` entirely
---@field handler? lsp.Handler Called with the server's reply, for commands that answer with data

---Send a `workspace/executeCommand` to the attached server.
---
---The default arguments are the plugin's calling convention: the document's
---URI and the cursor's line, 0-indexed to match LSP. Pass `arguments` to
---override that, which the code-block commands need since they carry a payload.
---
---`exec_cmd` checks the server's advertised command list and silently does
---nothing for a command that is missing from it, so a command added on the
---TypeScript side must also be added to `executeCommandProvider`.
---@param opts ExecuteLspCommand.Opts
---@return boolean sent whether a client was found to send to
function M.execute_with(opts)
  local client = vim.lsp.get_clients({ bufnr = opts.bufnr, name = opts.client_name })[1]
  if not client then
    return false
  end

  local arguments = opts.arguments
  if arguments == nil then
    arguments = { vim.uri_from_bufnr(opts.bufnr), vim.api.nvim_win_get_cursor(0)[1] - 1 }
  end

  client:exec_cmd(
    { command = opts.command, arguments = arguments },
    { bufnr = opts.bufnr },
    opts.handler
  )
  return true
end

---@param command string
---@param bufnr integer
---@param client_name string
---@return boolean sent
function M.execute(command, bufnr, client_name)
  return M.execute_with({ command = command, bufnr = bufnr, client_name = client_name })
end

return M
