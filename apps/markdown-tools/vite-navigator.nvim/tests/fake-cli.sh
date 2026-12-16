#!/bin/sh
# Stands in for the vite-navigator CLI, so that the tests need no Node or Vite.
case "$1" in
serve)
  printf '{"apiUrl":"http://localhost:1/__routes","pageUrl":"http://localhost:1/"}\n'
  exec sleep 600
  ;;
navigate | routes)
  echo "$*" >>"$FAKE_CLI_LOG"
  if [ -n "$FAKE_CLI_ERROR" ]; then
    echo "$FAKE_CLI_ERROR" >&2
    exit 1
  fi
  ;;
esac
