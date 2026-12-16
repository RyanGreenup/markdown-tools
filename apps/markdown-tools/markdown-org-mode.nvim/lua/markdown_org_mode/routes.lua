---Links as site routes.
---
---A site generator serves `content/docs/guide/setup.mdx` at `/docs/guide/setup`,
---and that is how its pages link to each other. The language server can follow,
---complete, check and rewrite such links once it knows what the site serves.
---vite-navigator.nvim works that out; this module carries its answer to the
---server, and again each time the answer changes.
---
---Without vite-navigator.nvim installed nothing here does anything, and links
---are paths.
local M = {}

local SITE = "markdownOrgMode/site"

---The map last sent to each client for each site root, so that the same map
---is not sent for every buffer that opens.
---@type table<integer, table<string, table>>
local sent = {}

---@return table? site The `vite-navigator.site` module, when the plugin is installed
local function provider()
  local found, site = pcall(require, "vite-navigator.site")
  return found and site or nil
end

---Run `action` once `client` has finished starting. A notification sent
---before that reaches a server that is not listening for it yet.
---@param client vim.lsp.Client
---@param action fun()
---@param tries? integer
local function when_ready(client, action, tries)
  tries = tries or 0
  if client.initialized then
    action()
  elseif tries < 200 and not client:is_stopped() then
    vim.defer_fn(function()
      when_ready(client, action, tries + 1)
    end, 25)
  end
end

---@param client vim.lsp.Client
---@param site table A site, as vite-navigator maps it
local function send(client, site)
  local known = sent[client.id] or {}
  sent[client.id] = known
  if known[site.root] == site then
    return
  end
  known[site.root] = site

  -- Only what the server reads: a page's params say nothing its path does not.
  client:notify(SITE, {
    root = site.root,
    base = site.base,
    assets = site.assets,
    routes = vim
      .iter(site.routes)
      :map(function(route)
        return { file = route.file, path = route.path }
      end)
      :totable(),
  })
end

---Tell the server of `client_id` what the site of `bufnr` serves.
---@param client_id integer
---@param bufnr integer
function M.attach(client_id, bufnr)
  local sites = provider()
  if not sites then
    return
  end
  sites.of(bufnr, function(site)
    local client = vim.lsp.get_client_by_id(client_id)
    if site and client then
      when_ready(client, function()
        send(client, site)
      end)
    end
  end)
end

---The server saw files come or go: have the sites it knows mapped again.
---The new maps reach it through `watch`.
---@param params { roots: string[] }
function M.refresh(params)
  local sites = provider()
  if not sites then
    return
  end
  for _, root in ipairs(params.roots or {}) do
    sites.load(root)
  end
end

---Send each redrawn map on to the servers that had the old one.
---@param group integer
---@param client_name string
function M.watch(group, client_name)
  vim.api.nvim_create_autocmd("User", {
    group = group,
    pattern = "ViteNavigatorSite",
    desc = "Pass a redrawn site map to the markdown language server",
    callback = function(args)
      local sites = provider()
      local root = args.data and args.data.root
      if not (sites and root) then
        return
      end
      local site = sites.get(root)
      for _, client in ipairs(vim.lsp.get_clients({ name = client_name })) do
        local known = sent[client.id]
        if known and known[root] then
          if site then
            send(client, site)
          else
            -- The site could not be mapped any more: withdraw it.
            known[root] = nil
            client:notify(SITE, { root = root })
          end
        end
      end
    end,
  })
  vim.api.nvim_create_autocmd("LspDetach", {
    group = group,
    callback = function(args)
      sent[args.data.client_id] = nil
    end,
  })
end

return M
