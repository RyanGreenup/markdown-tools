local M = {}

---@param level vim.log.levels
---@return fun(message: string)
local function at(level)
  return function(message)
    vim.notify(message, level, { title = "vite-navigator" })
  end
end

M.info = at(vim.log.levels.INFO)
M.warn = at(vim.log.levels.WARN)
M.error = at(vim.log.levels.ERROR)

return M
