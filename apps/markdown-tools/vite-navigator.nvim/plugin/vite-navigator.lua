if vim.g.loaded_vite_navigator then
  return
end
vim.g.loaded_vite_navigator = true

local actions = { "attach", "open", "start", "stop", "toggle", "toggle_attach" }

vim.api.nvim_create_user_command("ViteNavigator", function(input)
  if not vim.list_contains(actions, input.args) then
    vim.notify("Unknown action: " .. input.args, vim.log.levels.ERROR, { title = "vite-navigator" })
    return
  end
  require("vite-navigator")[input.args]()
end, {
  nargs = 1,
  complete = function(lead)
    return vim.tbl_filter(function(action)
      return vim.startswith(action, lead)
    end, actions)
  end,
  desc = "Make the browser follow the file that is being edited",
})

vim.keymap.set("n", "<Plug>(ViteNavigatorToggle)", function()
  require("vite-navigator").toggle()
end, { desc = "Toggle the Vite server that follows this buffer" })

vim.keymap.set("n", "<Plug>(ViteNavigatorToggleAttach)", function()
  require("vite-navigator").toggle_attach()
end, { desc = "Follow a running Vite server, or stop following it" })

vim.keymap.set("n", "<Plug>(ViteNavigatorOpen)", function()
  require("vite-navigator").open()
end, { desc = "Open the Vite app of this buffer in the browser" })

-- Apply the defaults, so that the plugin works without a call to setup().
require("vite-navigator").setup(require("vite-navigator.config").options)
