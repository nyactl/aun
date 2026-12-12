if vim.g.loaded_lantern then
  return
end
vim.g.loaded_lantern = true

vim.api.nvim_create_user_command("LanternOpen", function()
  require("lantern").open()
end, { desc = "Open the current buffer in lantern" })

vim.api.nvim_create_user_command("LanternStop", function()
  require("lantern").stop()
end, { desc = "Stop lantern for the current buffer" })

vim.api.nvim_create_user_command("LanternToggle", function()
  require("lantern").toggle()
end, { desc = "Open the current buffer in lantern, or stop it" })
