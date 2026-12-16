local M = {}

local this_file = vim.fn.fnamemodify(debug.getinfo(1, "S").source:sub(2), ":p")
local plugin_root = vim.fs.dirname(vim.fs.dirname(vim.fs.dirname(this_file)))
local sibling_cli = vim.fs.normalize(vim.fs.joinpath(plugin_root, "..", "vite-navigator-cli", "dist", "index.mjs"))

---@class vite-navigator.Config
---@field cmd? string[] Command that runs the vite-navigator CLI
---@field root_markers? string[] Files that mark the root of a Vite or Astro app
---@field open_browser? boolean Open the app in the browser when a server that the plugin started is ready
---@field autostart? boolean Start the server of an app when you first enter one of its files
---@field attach_url? string What the prompt for the URL of a running server suggests
---@field keys? table<string, string|false> Key for each action; `false` maps none
local defaults = {
  cmd = { "node", sibling_cli },
  root_markers = {
    "vite.config.ts",
    "vite.config.js",
    "vite.config.mts",
    "vite.config.mjs",
    "astro.config.mjs",
    "astro.config.ts",
    "astro.config.js",
    "astro.config.mts",
  },
  open_browser = true,
  autostart = false,
  attach_url = "http://localhost:5173/",
  keys = {
    toggle_attach = "<leader>mv",
    toggle = "<leader>mV",
  },
}

---@type vite-navigator.Config
M.options = vim.deepcopy(defaults)

---@param opts? vite-navigator.Config
---@return vite-navigator.Config
function M.setup(opts)
  opts = opts or {}
  vim.validate("opts", opts, "table")
  vim.validate("opts.cmd", opts.cmd, "table", true)
  vim.validate("opts.root_markers", opts.root_markers, "table", true)
  vim.validate("opts.open_browser", opts.open_browser, "boolean", true)
  vim.validate("opts.autostart", opts.autostart, "boolean", true)
  vim.validate("opts.attach_url", opts.attach_url, "string", true)
  vim.validate("opts.keys", opts.keys, "table", true)
  M.options = vim.tbl_deep_extend("force", {}, defaults, opts)
  return M.options
end

return M
