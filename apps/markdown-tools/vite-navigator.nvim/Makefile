.PHONY: test test_file

test:
	nvim --headless --noplugin -u scripts/minimal_init.lua \
	  -c "lua MiniTest.run()"

test_file:
	nvim --headless --noplugin -u scripts/minimal_init.lua \
	  -c "lua MiniTest.run_file('$(FILE)')"
