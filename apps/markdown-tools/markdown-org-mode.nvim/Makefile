.PHONY: test test_lua test_ts test_file

# Everything: the server's own unit tests, then the editor integration ones.
test: test_ts test_lua

# vitest over server/**/*.test.ts
test_ts:
	npm test

# Run every tests/**/test_*.lua
test_lua:
	nvim --headless --noplugin -u scripts/minimal_init.lua \
	  -c "lua MiniTest.run()"

# Run one file: make test_file FILE=tests/test_markdown_org_mode.lua
test_file:
	nvim --headless --noplugin -u scripts/minimal_init.lua \
	  -c "lua MiniTest.run_file('$(FILE)')"
