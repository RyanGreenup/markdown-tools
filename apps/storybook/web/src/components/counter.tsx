import type { Component } from "solid-js";

import { createSignal } from "solid-js";

export const Counter: Component = () => {
  const [count, setCount] = createSignal(0);
  const increment = (): void => {
    setCount(count() + 1);
  };
  return (
    <button class="increment" onClick={increment} type="button">
      Clicks: {count()}
    </button>
  );
};
