local child = MiniTest.new_child_neovim()
local eq = MiniTest.expect.equality
local new_set = MiniTest.new_set

local api_url = "http://localhost:1/__routes"
local page_url = "http://localhost:1/"

local app
local log

---@param relative string
---@return string
local function in_app(relative)
  return vim.fs.joinpath(app, relative)
end

---@param condition string Lua expression that the child evaluates
local function wait_for(condition)
  local met = child.lua_get(("vim.wait(5000, function() return %s end, 10)"):format(condition))
  eq(met, true)
end

---@return string[]
local function navigations()
  return vim.fn.filereadable(log) == 1 and vim.fn.readfile(log) or {}
end

local function start_at(relative)
  child.cmd("edit " .. vim.fn.fnameescape(in_app(relative)))
  child.cmd("ViteNavigator start")
  wait_for("#_G.opened == 1")
end

local T = new_set({
  hooks = {
    pre_case = function()
      local temp_dir = vim.uv.fs_realpath(vim.fn.fnamemodify(vim.fn.tempname(), ":h"))
      app = vim.fs.joinpath(temp_dir, "app-" .. vim.uv.hrtime())
      log = app .. ".log"
      vim.fn.mkdir(in_app("src/routes"), "p")
      for _, file in ipairs({ "vite.config.js", "src/routes/index.js", "src/routes/about.js" }) do
        vim.fn.writefile({}, in_app(file))
      end

      child.restart({ "-u", "scripts/minimal_init.lua" })
      child.lua(
        [[
          local fake_cli, log = ...
          vim.env.FAKE_CLI_LOG = log
          _G.opened, _G.notified = {}, {}
          vim.ui.open = function(url) table.insert(_G.opened, url) end
          vim.notify = function(message, level) table.insert(_G.notified, { message, level }) end
          require("vite-navigator").setup({ cmd = { fake_cli } })
        ]],
        { vim.fn.fnamemodify("tests/fake-cli.sh", ":p"), log }
      )
    end,
    post_case = function()
      child.lua([[require("vite-navigator.server").stop_all()]])
      vim.fn.delete(app, "rf")
      vim.fn.delete(log)
    end,
    post_once = child.stop,
  },
})

T["start"] = new_set()

T["start"]["opens the app and sends its pages to the current file"] = function()
  start_at("src/routes/index.js")

  eq(child.lua_get("_G.opened"), { page_url })
  eq(child.lua_get([[require("vite-navigator").open()]]), page_url)
  wait_for(("vim.fn.filereadable(%q) == 1"):format(log))
  eq(navigations(), { ("navigate %s --url %s"):format(in_app("src/routes/index.js"), api_url) })
end

T["start"]["serves an Astro site"] = function()
  vim.fn.rename(in_app("vite.config.js"), in_app("astro.config.mjs"))
  vim.fn.mkdir(in_app("src/content/docs"), "p")
  vim.fn.writefile({}, in_app("src/content/docs/index.mdx"))

  start_at("src/content/docs/index.mdx")

  wait_for(("vim.fn.filereadable(%q) == 1"):format(log))
  eq(navigations(), { ("navigate %s --url %s"):format(in_app("src/content/docs/index.mdx"), api_url) })
end

T["start"]["warns and starts nothing outside a Vite app"] = function()
  child.cmd("edit " .. vim.fn.fnameescape(app .. "-elsewhere.js"))
  child.cmd("ViteNavigator start")

  eq(child.lua_get("_G.notified[1][1]"), "This buffer is not in a Vite or Astro app.")
  eq(child.lua_get([[require("vite-navigator.server").any()]]), false)
end

T["start"]["warns when the server of the app already runs"] = function()
  start_at("src/routes/index.js")
  child.cmd("ViteNavigator start")

  eq(child.lua_get("_G.notified[#_G.notified][1]"), "A Vite server already runs for " .. app)
end

T["start"]["reports a CLI that cannot run"] = function()
  child.lua([[require("vite-navigator").setup({ cmd = { "no-such-vite-navigator" } })]])
  child.cmd("edit " .. vim.fn.fnameescape(in_app("src/routes/index.js")))
  child.cmd("ViteNavigator start")

  eq(child.lua_get([[_G.notified[1][1]:find("Could not run the vite-navigator CLI", 1, true)]]), 1)
  eq(child.lua_get([[pcall(vim.api.nvim_get_autocmds, { group = "ViteNavigator" })]]), false)
end

T["tracking"] = new_set()

T["tracking"]["follows each file that is entered, once"] = function()
  start_at("src/routes/index.js")
  child.cmd("edit " .. vim.fn.fnameescape(in_app("src/routes/about.js")))
  child.cmd("doautocmd BufEnter")
  wait_for(("#vim.fn.readfile(%q) == 2"):format(log))

  eq(navigations()[2], ("navigate %s --url %s"):format(in_app("src/routes/about.js"), api_url))
end

T["tracking"]["leaves files outside the app alone"] = function()
  start_at("src/routes/index.js")
  wait_for(("vim.fn.filereadable(%q) == 1"):format(log))
  child.cmd("edit " .. vim.fn.fnameescape(app .. "-elsewhere.js"))
  child.lua("vim.wait(200)")

  eq(#navigations(), 1)
end

T["tracking"]["stays quiet about a file that is not a page"] = function()
  child.lua([[vim.env.FAKE_CLI_ERROR = "unknown_route: No such route"]])
  start_at("vite.config.js")
  wait_for(("vim.fn.filereadable(%q) == 1"):format(log))
  child.lua("vim.wait(200)")

  eq(child.lua_get("#_G.notified"), 1)
end

T["tracking"]["warns about any other failure"] = function()
  child.lua([[vim.env.FAKE_CLI_ERROR = "Could not reach the route API at " .. ...]], { api_url })
  start_at("src/routes/index.js")
  wait_for("#_G.notified == 2")

  eq(child.lua_get("_G.notified[2]"), { "Could not reach the route API at " .. api_url, vim.log.levels.WARN })
end

T["stop"] = new_set()

T["stop"]["ends the server and the tracking"] = function()
  start_at("src/routes/index.js")
  local pid = child.lua_get(([[require("vite-navigator.server").get(%q).job.pid]]):format(app))
  child.cmd("ViteNavigator stop")

  eq(child.lua_get([[require("vite-navigator.server").any()]]), false)
  eq(child.lua_get([[pcall(vim.api.nvim_get_autocmds, { group = "ViteNavigator" })]]), false)
  wait_for(("vim.uv.kill(%d, 0) ~= 0"):format(pid))
  eq(child.lua_get("#_G.notified"), 1)
end

T["stop"]["is what toggle does to a running server"] = function()
  start_at("src/routes/index.js")
  child.cmd("ViteNavigator toggle")

  eq(child.lua_get([[require("vite-navigator.server").any()]]), false)
end

T["attach"] = new_set()

---@param answer string? What the user types at the prompt; nil cancels it
local function attach_with(answer)
  child.lua("local answer = ...; vim.ui.input = function(_, on_confirm) on_confirm(answer) end", { answer })
  child.cmd("edit " .. vim.fn.fnameescape(in_app("src/routes/index.js")))
  child.cmd("ViteNavigator attach")
end

T["attach"]["follows the server at the URL that the user gives"] = function()
  attach_with("http://localhost:9")
  wait_for(("vim.fn.filereadable(%q) == 1 and #vim.fn.readfile(%q) == 2"):format(log, log))

  eq(navigations(), {
    "routes --url http://localhost:9/__routes",
    ("navigate %s --url http://localhost:9/__routes"):format(in_app("src/routes/index.js")),
  })
  eq(child.lua_get("_G.notified[1][1]"), "Following http://localhost:9/")
  eq(child.lua_get("_G.opened"), {})
end

T["attach"]["accepts the URL of the route API"] = function()
  attach_with("http://localhost:9/docs/__routes ")
  wait_for(("vim.fn.filereadable(%q) == 1"):format(log))

  eq(navigations()[1], "routes --url http://localhost:9/docs/__routes")
end

T["attach"]["suggests the configured URL"] = function()
  child.lua([[
    vim.ui.input = function(prompt) _G.suggested = prompt.default end
    require("vite-navigator").setup({ attach_url = "http://localhost:3000/" })
  ]])
  child.cmd("edit " .. vim.fn.fnameescape(in_app("src/routes/index.js")))
  child.cmd("ViteNavigator attach")

  eq(child.lua_get("_G.suggested"), "http://localhost:3000/")
end

T["attach"]["follows nothing when the prompt is cancelled"] = function()
  attach_with(nil)
  child.lua("vim.wait(200)")

  eq(navigations(), {})
  eq(child.lua_get([[require("vite-navigator.server").any()]]), false)
end

T["attach"]["reports a URL that has no route API"] = function()
  child.lua([[vim.env.FAKE_CLI_ERROR = "Could not reach the route API at http://localhost:9/__routes"]])
  attach_with("http://localhost:9/")
  wait_for("#_G.notified == 1")

  eq(child.lua_get("_G.notified[1]"), {
    "No vite-navigator server at http://localhost:9/\nCould not reach the route API at http://localhost:9/__routes",
    vim.log.levels.ERROR,
  })
  eq(child.lua_get([[require("vite-navigator.server").any()]]), false)
end

T["attach"]["is undone by its toggle, which leaves the server alone"] = function()
  attach_with("http://localhost:9/")
  wait_for("#_G.notified == 1")
  child.cmd("ViteNavigator toggle_attach")

  eq(child.lua_get([[require("vite-navigator.server").any()]]), false)
  eq(child.lua_get([[pcall(vim.api.nvim_get_autocmds, { group = "ViteNavigator" })]]), false)
end

T["keys"] = new_set()

T["keys"]["are mapped by default"] = function()
  eq(child.fn.maparg("\\mv", "n"), "<Plug>(ViteNavigatorToggleAttach)")
  eq(child.fn.maparg("\\mV", "n"), "<Plug>(ViteNavigatorToggle)")
end

T["keys"]["can be moved or turned off"] = function()
  child.lua([[require("vite-navigator").setup({ keys = { toggle_attach = false, toggle = "gV" } })]])

  eq(child.fn.maparg("\\mv", "n"), "")
  eq(child.fn.maparg("\\mV", "n"), "")
  eq(child.fn.maparg("gV", "n"), "<Plug>(ViteNavigatorToggle)")
end

T["autostart"] = new_set()

T["autostart"]["starts the server of an app once"] = function()
  child.lua([[
    local options = vim.deepcopy(require("vite-navigator.config").options)
    options.autostart = true
    require("vite-navigator").setup(options)
  ]])
  child.cmd("edit " .. vim.fn.fnameescape(in_app("src/routes/index.js")))
  wait_for("#_G.opened == 1")
  child.cmd("ViteNavigator stop")
  child.cmd("edit " .. vim.fn.fnameescape(in_app("src/routes/about.js")))
  child.lua("vim.wait(200)")

  eq(child.lua_get([[require("vite-navigator.server").any()]]), false)
end

T["autostart"]["is off by default"] = function()
  child.cmd("edit " .. vim.fn.fnameescape(in_app("src/routes/index.js")))
  child.lua("vim.wait(200)")

  eq(child.lua_get([[require("vite-navigator.server").any()]]), false)
end

T["command"] = new_set()

T["command"]["completes its actions and rejects others"] = function()
  eq(child.fn.getcompletion("ViteNavigator st", "cmdline"), { "start", "stop" })
  eq(child.fn.getcompletion("ViteNavigator a", "cmdline"), { "attach" })
  child.cmd("ViteNavigator nonsense")

  eq(child.lua_get("_G.notified[1][1]"), "Unknown action: nonsense")
end

return T
