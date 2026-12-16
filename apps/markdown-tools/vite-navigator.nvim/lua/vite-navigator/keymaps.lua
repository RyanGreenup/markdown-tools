local M = {}

local plugs = {
  toggle_attach = { "<Plug>(ViteNavigatorToggleAttach)", "Follow a running Vite server, or stop following it" },
  toggle = { "<Plug>(ViteNavigatorToggle)", "Start a Vite server that follows this buffer, or stop it" },
}

---@type string[]
local mapped = {}

---Map each action to its key. A key that is `false` is left unmapped.
---@param keys table<string, string|false>
function M.apply(keys)
  for _, lhs in ipairs(mapped) do
    pcall(vim.keymap.del, "n", lhs)
  end
  mapped = {}
  for action, lhs in pairs(keys) do
    local plug = plugs[action]
    if plug and lhs then
      vim.keymap.set("n", lhs, plug[1], { desc = plug[2] })
      table.insert(mapped, lhs)
    end
  end
end

return M
