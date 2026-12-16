local M = {}

---@param bufnr? integer Defaults to the current buffer
---@return string? root
local function app_of(bufnr)
  local app = require("vite-navigator.root").of(bufnr or vim.api.nvim_get_current_buf())
  if not app then
    require("vite-navigator.notify").warn("This buffer is not in a Vite or Astro app.")
  end
  return app
end

---@param input string The URL of the app or of its route API
---@return vite-navigator.Urls
local function urls_from(input)
  local page_url = vim.trim(input):gsub("__routes/*$", ""):gsub("/*$", "") .. "/"
  return { apiUrl = page_url .. "__routes", pageUrl = page_url }
end

---@param opts? vite-navigator.Config
function M.setup(opts)
  local options = require("vite-navigator.config").setup(opts)
  require("vite-navigator.keymaps").apply(options.keys)
  require("vite-navigator.autostart").apply(options.autostart)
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

---Ask for the URL of a Vite server that already runs, and make its pages follow the current buffer.
---@param bufnr? integer Defaults to the current buffer
function M.attach(bufnr)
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

  local prompt =
    { prompt = "URL of the running Vite server: ", default = require("vite-navigator.config").options.attach_url }
  vim.ui.input(prompt, function(input)
    if not input or vim.trim(input) == "" then
      return
    end
    local urls = urls_from(input)
    require("vite-navigator.cli").routes(urls.apiUrl, function(result)
      vim.schedule(function()
        if result.code ~= 0 then
          notify.error(("No vite-navigator server at %s\n%s"):format(urls.pageUrl, vim.trim(result.stderr or "")))
          return
        end
        server.attach(app, urls)
        tracker.enable()
        notify.info("Following " .. urls.pageUrl)
        tracker.sync(vim.api.nvim_get_current_buf())
      end)
    end)
  end)
end

---Stop the server of the app, or stop following one that someone else started.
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

---@param bufnr? integer
---@param begin fun(bufnr?: integer) What to do when no server runs for the app
local function stop_or(bufnr, begin)
  local app = app_of(bufnr)
  if not app then
    return
  end
  if require("vite-navigator.server").get(app) then
    M.stop(bufnr)
  else
    begin(bufnr)
  end
end

---@param bufnr? integer Defaults to the current buffer
function M.toggle(bufnr)
  stop_or(bufnr, M.start)
end

---@param bufnr? integer Defaults to the current buffer
function M.toggle_attach(bufnr)
  stop_or(bufnr, M.attach)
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
