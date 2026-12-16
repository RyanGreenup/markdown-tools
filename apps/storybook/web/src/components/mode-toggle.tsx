import type { JSX } from "@solidjs/web";

import { colorScheme, isColorSchemeChoice } from "@ryangreenup/color-scheme";
import { useColorScheme } from "@ryangreenup/color-scheme/solid";

import { cn } from "~/lib/utils";

import { buttonVariants } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

/**
 * Classes for the button trigger
 *
 * A constant, so the trigger's attribute effect, which re-runs on every open  and
 * close, reads a string rather than running `cn` each time.
 */
const triggerClass = cn(
  buttonVariants({ variant: "ghost", size: "icon-sm" }),
  "relative",
);

// Inline SVG icons from Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Icons and Contributors.

/** A sun that turns away when the dark scheme shows. */
const SunIcon = (): JSX.Element => (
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
    class="size-[1.2rem] scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90"
  >
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2" />
    <path d="M12 20v2" />
    <path d="m4.93 4.93 1.41 1.41" />
    <path d="m17.66 17.66 1.41 1.41" />
    <path d="M2 12h2" />
    <path d="M20 12h2" />
    <path d="m6.34 17.66-1.41 1.41" />
    <path d="m19.07 4.93-1.41 1.41" />
  </svg>
);

/** A moon that turns in when the dark scheme shows. */
const MoonIcon = (): JSX.Element => (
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
    class="absolute size-[1.2rem] scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0"
  >
    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
  </svg>
);

/**
 * Color Mode Toggle
 *
 * A button that opens a menu to pick the light, dark or system color scheme.
 *
 * The menu indicates the current choice.
 */
export function ModeToggle(): JSX.Element {
  const state = useColorScheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger class={triggerClass}>
        <SunIcon />
        <MoonIcon />
        <span class="sr-only">Toggle theme</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {/* Radio items keep the menu open by default; a theme pick should close it. */}
        <DropdownMenuRadioGroup
          value={state().value}
          onValueChange={(value) => {
            if (isColorSchemeChoice(value)) {
              colorScheme.set(value);
            }
          }}
        >
          <DropdownMenuRadioItem value="light" closeOnSelect>
            Light
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark" closeOnSelect>
            Dark
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system" closeOnSelect>
            System
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
