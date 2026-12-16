import type { JSX } from "@solidjs/web";

import { useAppState } from "../state/app-state";
import { AppBreadcrumb } from "./app-breadcrumb";
import { AppSidebar } from "./app-sidebar";
import { ModeToggle } from "./mode-toggle";
import { Separator } from "./ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "./ui/sidebar";

/**
 * The primary layout
 *
 * A collapsible sidebar beside an inset which has the header (sidebar trigger and
 * breadcrumb) and the page content.
 *
 * The inset renders the page's `<main>` so pages cannot render on there own.
 *
 * The key that toggles the sidebar comes from the app state.
 */
export function AppShell(props: {
  readonly children: JSX.Element;
}): JSX.Element {
  const [state] = useAppState();
  return (
    <SidebarProvider keyboardShortcut={state.keybindings.toggleSidebar}>
      <AppSidebar />
      <SidebarInset>
        <header class="flex h-16 shrink-0 items-center gap-2 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
          <div class="flex items-center gap-2 px-4">
            <SidebarTrigger class="-ml-1" />
            <Separator
              orientation="vertical"
              class="mr-2 data-[orientation=vertical]:h-4 data-[orientation=vertical]:self-center"
            />
            <AppBreadcrumb />
          </div>
          <div class="ml-auto px-4">
            <ModeToggle />
          </div>
        </header>
        <div class="flex flex-1 flex-col gap-4 p-4 pt-0">{props.children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
