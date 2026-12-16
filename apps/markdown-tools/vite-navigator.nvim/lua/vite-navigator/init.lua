local M = {}

---@param bufnr? integer Defaults to the current buffer
---@return string? root
local function app_of(bufnr)
  local app = require("vite-navigator.root").of(bufnr or vim.api.nvim_get_current_buf())
  if not app then
    require("vite-navigator.notify").warn("This buffer is not in a Vite app.")
  end
  return app
end

---@param opts? vite-navigator.Config
function M.setup(opts)
  require("vite-navigator.config").setup(opts)
end

---Start the Vite server of the app, and make its pages follow the current buffer.
---@param bufnr? integer Defaults to the current buffer
function M.start(bufnr)
  local notify = require("vite-navigator.notify")
  local server = require("vite-navigator.server")
  local tracker = require("vite-navigator.tracker")

  local app = app_of(bufnr)
  if not app then
    return
  end
  if server.get(app) then
    notify.warn("A Vite server already runs for " .. app)
    return
  end

  local started = server.start(app, {
    on_ready = function(urls)
      notify.info("Serving " .. urls.pageUrl)
      if require("vite-navigator.config").options.open_browser then
        vim.ui.open(urls.pageUrl)
      end
      tracker.sync(vim.api.nvim_get_current_buf())
    end,
    on_exit = function()
      if not server.any() then
        tracker.disable()
      end
    end,
  })
  if started then
    tracker.enable()
  end
end

---@param bufnr? integer Defaults to the current buffer
function M.stop(bufnr)
  local server = require("vite-navigator.server")
  local app = app_of(bufnr)
  if not app then
    return
  end
  server.stop(app)
  if not server.any() then
    require("vite-navigator.tracker").disable()
  end
end

---@param bufnr? integer Defaults to the current buffer
function M.toggle(bufnr)
  local app = app_of(bufnr)
  if not app then
    return
  end
  if require("vite-navigator.server").get(app) then
    M.stop(bufnr)
  else
    M.start(bufnr)
  end
end

---Open the app in the browser.
---@param bufnr? integer Defaults to the current buffer
---@return string? page_url
function M.open(bufnr)
  local app = app_of(bufnr)
  local running = app and require("vite-navigator.server").get(app)
  if not (running and running.urls) then
    if app then
      require("vite-navigator.notify").warn("No Vite server is ready for " .. app)
    end
    return nil
  end
  vim.ui.open(running.urls.pageUrl)
  return running.urls.pageUrl
end

return M
