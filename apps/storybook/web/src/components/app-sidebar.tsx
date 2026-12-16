// Inline SVG icons from Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Icons and Contributors.
import type { JSX } from "@solidjs/web";

import { Link, useLocation } from "@tanstack/solid-router";
import { For } from "solid-js";

import logo from "../logo.svg";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "./ui/sidebar";

function Icon(props: { readonly children: JSX.Element }): JSX.Element {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  );
}

function HouseIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
      <path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </Icon>
  );
}

function UsersIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </Icon>
  );
}

function BlocksIcon(): JSX.Element {
  return (
    <Icon>
      <rect width="7" height="7" x="14" y="3" rx="1" />
      <path d="M10 21V8a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H3" />
    </Icon>
  );
}

// The primary navigation. `exact` marks routes that are only active on their
// own path; the rest stay active for everything beneath them (/users/1).
const NAV_ITEMS = [
  { title: "Home", to: "/", icon: HouseIcon, exact: true },
  { title: "Users", to: "/users", icon: UsersIcon, exact: false },
  { title: "Components", to: "/components", icon: BlocksIcon, exact: false },
] as const;

type NavItem = (typeof NAV_ITEMS)[number];

const isActivePath = (pathname: string, item: NavItem): boolean =>
  item.exact
    ? pathname === item.to
    : pathname === item.to || pathname.startsWith(`${item.to}/`);

/**
 * The application sidebar: brand header plus the primary navigation. It
 * collapses to an icon rail, where each item shows its title as a tooltip.
 */
export function AppSidebar(): JSX.Element {
  const location = useLocation();
  const sidebar = useSidebar();
  // On small screens the sidebar is a sheet over the page; close it once the
  // user has picked a destination.
  const closeMobile = (): void => {
    sidebar.setOpenMobile(false);
  };

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton as={Link} to="/" size="lg" onClick={closeMobile}>
              <img src={logo} alt="" class="size-8 shrink-0" />
              <span class="font-medium">Solid App</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Application</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <For each={NAV_ITEMS}>
                {(item) => (
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      as={Link}
                      to={item.to}
                      tooltip={item.title}
                      onClick={closeMobile}
                      isActive={isActivePath(location().pathname, item)}
                    >
                      <item.icon />
                      <span>{item.title}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
              </For>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}
