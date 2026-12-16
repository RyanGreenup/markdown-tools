import { colorScheme } from "@ryangreenup/color-scheme";
import { ColorSchemeProvider } from "@ryangreenup/color-scheme/solid";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ModeToggle } from "./mode-toggle";

// jsdom has no `matchMedia`; report a light device.
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: false,
  media: query,
  addEventListener: vi.fn<() => void>(),
  removeEventListener: vi.fn<() => void>(),
}));

const renderToggle = (): void => {
  render(() => (
    <ColorSchemeProvider>
      <ModeToggle />
    </ColorSchemeProvider>
  ));
};

/**
 * Opens the menu and picks `name`, which should close the menu. The menu
 * renders in a portal, so `screen` queries the whole document.
 */
const pick = async (name: string): Promise<void> => {
  const trigger = screen.getByRole("button", { name: "Toggle theme" });
  fireEvent.click(trigger);
  // jsdom does not open native popovers, so it reports the items as hidden.
  fireEvent.click(
    await screen.findByRole("menuitemradio", { name, hidden: true }),
  );
  await waitFor(() => {
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });
};

describe("<ModeToggle />", () => {
  beforeAll(() => {
    // jsdom has no `scrollIntoView`; the menu scrolls its highlighted item.
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn<() => void>(),
    });
  });

  afterEach(() => {
    colorScheme.set("system");
    localStorage.clear();
  });

  it(
    "applies, saves and reopens for each choice",
    { timeout: 5000 },
    async () => {
      renderToggle();
      const root = document.documentElement;

      await pick("Dark");
      await waitFor(() => {
        expect(root.classList.contains("dark")).toBe(true);
      });

      expect(root.dataset["colorScheme"]).toBe("dark");
      expect(localStorage.getItem("color-scheme")).toBe("dark");

      // The menu must open again after a pick.
      await pick("Light");
      await waitFor(() => {
        expect(root.classList.contains("dark")).toBe(false);
      });

      expect(root.style.colorScheme).toBe("light");

      // "System" follows the (light) device.
      await pick("System");
      await waitFor(() => {
        expect(root.dataset["colorScheme"]).toBe("system");
      });

      expect(root.classList.contains("dark")).toBe(false);
    },
  );
});
