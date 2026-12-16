import { render, fireEvent } from "@solidjs/testing-library";
import {
  RouterProvider,
  createMemoryHistory,
  createRouter,
} from "@tanstack/solid-router";
import { flush } from "solid-js";
import { describe, expect, it, vi } from "vitest";

import { routeTree } from "../routeTree.gen";
import { AppStateProvider } from "../state/app-state";

// jsdom does not have `matchMedia`; the sidebar's mobile check needs it.
// Report a desktop viewport so the sidebar renders inline, not as a sheet.
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: false,
  media: query,
  addEventListener: vi.fn<() => void>(),
  removeEventListener: vi.fn<() => void>(),
}));

const renderAt = async (path: string): Promise<ReturnType<typeof render>> => {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  const screen = render(() => (
    <AppStateProvider>
      <RouterProvider router={router} />
    </AppStateProvider>
  ));
  flush();
  return screen;
};

describe("<AppShell />", () => {
  it(
    "marks the current section in the sidebar",
    { timeout: 5000 },
    async () => {
      const screen = await renderAt("/users");

      // The breadcrumb's current page is also exposed as a "Users" link, so
      // select the sidebar entries by their target instead of by name.
      await screen.findByRole("link", { name: "Home" });
      const entry = (href: string): Element | null =>
        screen.container.querySelector(
          `[data-slot='sidebar'] a[href='${href}']`,
        );

      expect(entry("/users")).toHaveAttribute("data-active");
      expect(entry("/")).not.toHaveAttribute("data-active");
      expect(entry("/components")).toHaveTextContent("Components");
    },
  );

  it(
    "builds the breadcrumb from the matched routes",
    { timeout: 5000 },
    async () => {
      const screen = await renderAt("/users/1");

      /**
       * Breadcrumbs Element
       *
       * The detail page's crumb comes from its loader data, which lands a tick after the
       * first render; the section crumb comes from staticData.
       */
      const page = await screen.findByText("Ada Lovelace", {
        selector: "[data-slot='breadcrumb-page']",
      });
      const trail = screen.getByRole("navigation", { name: "breadcrumb" });

      expect(page).toHaveAttribute("aria-current", "page");
      expect(trail).toHaveTextContent("Users");
    },
  );

  it(
    "collapses the sidebar from the header trigger",
    { timeout: 5000 },
    async () => {
      const screen = await renderAt("/");

      const trigger = await screen.findByRole("button", {
        name: "Toggle Sidebar",
        // The rail is a second "Toggle Sidebar" button, kept out of tab order.
        description: "",
      });
      const sidebar = screen.container.querySelector("[data-slot='sidebar']");

      expect(sidebar).toHaveAttribute("data-state", "expanded");

      fireEvent.click(trigger);
      flush();

      expect(sidebar).toHaveAttribute("data-state", "collapsed");
    },
  );
});
