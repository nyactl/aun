if vim.g.loaded_aun then
  return
end
vim.g.loaded_aun = true

vim.api.nvim_create_user_command("AunOpen", function()
  require("aun").open()
end, { desc = "Open the current buffer in aun" })

vim.api.nvim_create_user_command("AunStop", function()
  require("aun").stop()
end, { desc = "Stop aun for the current buffer" })

vim.api.nvim_create_user_command("AunToggle", function()
  require("aun").toggle()
end, { desc = "Open the current buffer in aun, or stop it" })
