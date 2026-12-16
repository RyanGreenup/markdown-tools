---@class MarkdownOrgLsp.Filetypes
local M = {}

-- Neovim resolves `.md` to `markdown` and `.Rmd`/`.rmd` to `rmd` on its own,
-- but nothing claims `.mdx` or `.mdoc`. Without a mapping the FileType event
-- never fires under those names, so the server would never start for them.
--
-- Both are markdown supersets: MDX adds JSX, Markdoc adds `{% %}` tags. Neither
-- changes how ATX headings are written, which is all the server touches.
local EXTENSION_FILETYPES = { mdx = "mdx", mdoc = "mdoc" }

---Teach Neovim the extensions it has no mapping for.
---
---Only fills gaps: an extension another config already claims is left alone,
---so a user who maps `.mdx` to `markdown` keeps that choice.
function M.register()
  local missing = {}
  for extension, filetype in pairs(EXTENSION_FILETYPES) do
    if vim.filetype.match({ filename = "file." .. extension }) == nil then
      missing[extension] = filetype
    end
  end

  if not vim.tbl_isempty(missing) then
    vim.filetype.add({ extension = missing })
  end

  M.register_parsers()
end

---Whether tree-sitter has a parser of its own for `lang`.
---@param lang string
---@return boolean
local function has_parser(lang)
  local ok, found = pcall(vim.treesitter.language.add, lang)
  return ok and found == true
end

---Have the superset filetypes parsed by the markdown tree-sitter parser.
---
---Table cell motion, folding and highlighting all read the buffer's own tree,
---and there is no `mdx` or `mdoc` parser to build one, so without this those
---buffers have no tree and behave unlike a `.md` file. A filetype that does
---have its own parser installed keeps it.
function M.register_parsers()
  local unparsed = {}
  for _, filetype in pairs(EXTENSION_FILETYPES) do
    if not has_parser(filetype) then
      table.insert(unparsed, filetype)
    end
  end

  if #unparsed > 0 then
    vim.treesitter.language.register("markdown", unparsed)
  end
end

return M
