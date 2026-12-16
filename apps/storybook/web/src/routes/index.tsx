import type { JSX } from "@solidjs/web";

import { createFileRoute } from "@tanstack/solid-router";

import { Counter } from "../components/counter";
import logo from "../logo.svg";

function Home(): JSX.Element {
  return (
    <div class="flex flex-col items-center gap-4 py-8 text-center">
      <img src={logo} class="logo" alt="Solid logo" />
      <h1>Hello Solid!</h1>
      <Counter />
      <p>
        Edit <code>src/routes/index.tsx</code> and save to reload.
      </p>
      <a
        href="https://v2.solidjs.com/"
        class="underline underline-offset-4"
        target="_blank"
        rel="noopener noreferrer"
      >
        Learn Solid
      </a>
    </div>
  );
}

export const Route = createFileRoute("/")({
  staticData: { crumb: "Home" },
  head: () => ({ meta: [{ title: "Home - Solid App" }] }),
  component: Home,
});
