local cli = require("vite-navigator.cli")
local notify = require("vite-navigator.notify")

local M = {}

---@class vite-navigator.Urls
---@field apiUrl string
---@field pageUrl string

---@class vite-navigator.Server
---@field job? vim.SystemObj Absent for a server that someone else started
---@field urls? vite-navigator.Urls Known once the server listens
---@field stdout string Stdout so far, because the first line can arrive in pieces
---@field stopping boolean
---@field navigated_file? string

---@class vite-navigator.ServerHandlers
---@field on_ready fun(urls: vite-navigator.Urls)
---@field on_exit fun()

---@type table<string, vite-navigator.Server>
local servers = {}

---@param server vite-navigator.Server
---@param data string?
---@param on_ready fun(urls: vite-navigator.Urls)
local function read_urls(server, data, on_ready)
  if server.urls or not data then
    return
  end
  server.stdout = server.stdout .. data
  local first_line = server.stdout:match("^(.-)\n")
  if not first_line then
    return
  end
  local decoded, urls = pcall(vim.json.decode, first_line)
  if decoded and type(urls) == "table" and urls.apiUrl and urls.pageUrl then
    server.urls = urls
    on_ready(urls)
  end
end

---@param root string
---@param handlers vite-navigator.ServerHandlers
---@return boolean started
function M.start(root, handlers)
  ---@type vite-navigator.Server
  local server = { stdout = "", stopping = false }

  local spawned, job = pcall(cli.serve, root, function(_, data)
    vim.schedule(function()
      read_urls(server, data, handlers.on_ready)
    end)
  end, function(result)
    vim.schedule(function()
      if servers[root] == server then
        servers[root] = nil
      end
      if not server.stopping then
        notify.error("The Vite server stopped:\n" .. vim.trim(result.stderr or ""))
      end
      handlers.on_exit()
    end)
  end)

  if not spawned then
    notify.error("Could not run the vite-navigator CLI: " .. tostring(job))
    return false
  end
  server.job = job
  servers[root] = server
  return true
end

---Follow a server that already runs. Stopping it later only forgets it.
---@param root string
---@param urls vite-navigator.Urls
function M.attach(root, urls)
  servers[root] = { urls = urls, stdout = "", stopping = false }
end

---@param root string
function M.stop(root)
  local server = servers[root]
  if not server then
    return
  end
  server.stopping = true
  servers[root] = nil
  if server.job then
    -- Vite stops by itself when the CLI that started it goes away.
    server.job:kill("sigterm")
  end
end

function M.stop_all()
  for root in pairs(servers) do
    M.stop(root)
  end
end

---@param root string
---@return vite-navigator.Server?
function M.get(root)
  return servers[root]
end

---@return boolean
function M.any()
  return next(servers) ~= nil
end

return M
