local M = {}

---@param ... string
---@return string[]
local function command(...)
  return vim.list_extend(vim.deepcopy(require("vite-navigator.config").options.cmd), { ... })
end

---@param root string
---@param on_stdout fun(err: string?, data: string?)
---@param on_exit fun(result: vim.SystemCompleted)
---@return vim.SystemObj
function M.serve(root, on_stdout, on_exit)
  return vim.system(command("serve", root), { text = true, stdout = on_stdout }, on_exit)
end

---@param api_url string
---@param file string
---@param on_exit fun(result: vim.SystemCompleted)
function M.navigate(api_url, file, on_exit)
  vim.system(command("navigate", file, "--url", api_url), { text = true }, on_exit)
end

---Ask a server for its routes, which shows that the route API is there.
---@param api_url string
---@param on_exit fun(result: vim.SystemCompleted)
function M.routes(api_url, on_exit)
  vim.system(command("routes", "--url", api_url), { text = true }, on_exit)
end

---@return vim.SystemCompleted
function M.version()
  return vim.system(command("--version"), { text = true }):wait()
end

return M
