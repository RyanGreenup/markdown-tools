local M = {}

---@param bufnr integer
---@return string? root The Vite app that holds the file of the buffer
function M.of(bufnr)
  local is_file = vim.bo[bufnr].buftype == "" and vim.api.nvim_buf_get_name(bufnr) ~= ""
  if not is_file then
    return nil
  end
  return vim.fs.root(bufnr, require("vite-navigator.config").options.root_markers)
end

return M
