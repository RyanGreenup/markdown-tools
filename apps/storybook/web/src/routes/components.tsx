import type { JSX } from "@solidjs/web";

import { createFileRoute } from "@tanstack/solid-router";
import { createSignal } from "solid-js";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";

/** Example page showing a few Solid UI components. */
function Components(): JSX.Element {
  const [count, setCount] = createSignal(0);
  const increment = (): void => {
    setCount(count() + 1);
  };
  const reset = (): void => {
    setCount(0);
  };

  return (
    <div class="flex flex-col items-center gap-6">
      <h1 class="text-2xl font-semibold">Solid UI components</h1>

      <div class="flex flex-wrap justify-center gap-2">
        <Badge>Default</Badge>
        <Badge variant="secondary">Secondary</Badge>
        <Badge variant="outline">Outline</Badge>
        <Badge variant="destructive">Destructive</Badge>
      </div>

      <Card class="w-full max-w-sm text-left">
        <CardHeader>
          <CardTitle>Project Overview</CardTitle>
          <CardDescription>
            Track progress and recent activity for your Vite app.
          </CardDescription>
        </CardHeader>
        <CardContent>
          Your design system is ready. Start building your next component.
          <p class="mt-2 text-muted-foreground">Clicks: {count()}</p>
        </CardContent>
        <CardFooter class="gap-2">
          <Button onClick={increment}>Increment</Button>
          <Button variant="outline" onClick={reset}>
            Reset
          </Button>
          <Button variant="ghost">Ghost</Button>
        </CardFooter>
      </Card>
    </div>
  );
}

export const Route = createFileRoute("/components")({
  staticData: { crumb: "Components" },
  head: () => ({ meta: [{ title: "Components - Solid App" }] }),
  component: Components,
});
