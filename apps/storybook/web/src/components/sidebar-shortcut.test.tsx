import type { JSX } from "@solidjs/web";

import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppStateProvider, useAppState } from "../state/app-state";
import { SidebarProvider, useSidebar } from "./ui/sidebar";

// jsdom does not have `matchMedia`; report a desktop viewport.
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: false,
  media: query,
  addEventListener: vi.fn<() => void>(),
  removeEventListener: vi.fn<() => void>(),
}));

/** Shows the sidebar state as text. */
const SidebarState = (): JSX.Element => <output>{useSidebar().state()}</output>;

const pressWithCtrl = (key: string): void => {
  fireEvent.keyDown(globalThis.window, { key, ctrlKey: true });
  flush();
};

/**
 * Guards the local patch to the vendored sidebar
 *
 * `src/components/ui/sidebar.tsx` comes from the Solid UI CLI, which has a
 * fixed Ctrl+B shortcut. This repo adds a `keyboardShortcut` prop to
 * `SidebarProvider`. `solidui-cli add sidebar --overwrite` removes that prop,
 * and these tests then fail. To fix them, put the prop back (see the
 * "LOCAL PATCH" comments in that file).
 */
describe("the keyboardShortcut prop of SidebarProvider (local patch)", () => {
  // Unmount each render, so its window key listener does not outlive the test.
  afterEach(cleanup);

  it("toggles on the given key and not on Ctrl+B", { timeout: 5000 }, () => {
    render(() => (
      <SidebarProvider keyboardShortcut="k">
        <SidebarState />
      </SidebarProvider>
    ));
    const state = screen.getByRole("status");

    pressWithCtrl("b");

    expect(state).toHaveTextContent("expanded");

    pressWithCtrl("k");

    expect(state).toHaveTextContent("collapsed");
  });

  it("has no shortcut when the prop is false", { timeout: 5000 }, () => {
    render(() => (
      <SidebarProvider keyboardShortcut={false}>
        <SidebarState />
      </SidebarProvider>
    ));

    pressWithCtrl("b");

    expect(screen.getByRole("status")).toHaveTextContent("expanded");
  });
});

/** A sidebar that takes its shortcut from the app state, as `AppShell` does. */
const BoundSidebar = (): JSX.Element => {
  const [state, { setKeybinding }] = useAppState();
  return (
    <SidebarProvider keyboardShortcut={state.keybindings.toggleSidebar}>
      <SidebarState />
      <button
        type="button"
        onClick={() => {
          setKeybinding("toggleSidebar", "j");
        }}
      >
        Rebind
      </button>
    </SidebarProvider>
  );
};

describe("the sidebar keybinding in the app state", () => {
  // Unmount each render, so its window key listener does not outlive the test.
  afterEach(cleanup);

  it("defaults to Ctrl+B and follows a rebind", { timeout: 5000 }, () => {
    render(() => (
      <AppStateProvider>
        <BoundSidebar />
      </AppStateProvider>
    ));
    const state = screen.getByRole("status");

    pressWithCtrl("b");

    expect(state).toHaveTextContent("collapsed");

    fireEvent.click(screen.getByRole("button", { name: "Rebind" }));
    flush();
    pressWithCtrl("b");

    expect(state).toHaveTextContent("collapsed");

    pressWithCtrl("j");

    expect(state).toHaveTextContent("expanded");
  });
});
