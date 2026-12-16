import { describe, expect, it, vi } from "vitest";

import { createCliCommand } from "../src/index.js";

vi.setConfig({ testTimeout: 5000 });

describe("createCliCommand", () => {
  it.each(["html", "navigate", "reload", "routes", "serve"])(
    "creates a CLI with the subcommand %s",
    (name) => {
      expect(createCliCommand()).toHaveProperty(`subCommands.${name}`);
    },
  );
});
