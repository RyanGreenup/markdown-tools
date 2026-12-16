import {
  captureArtifact,
  expectNoDiagnostics,
  expectRerunBudget,
} from "@solidjs/diagnostics";
import { render, fireEvent } from "@solidjs/testing-library";
import { flush } from "solid-js";
import { describe, expect, it } from "vitest";

import { Counter } from "./counter";

describe("<Counter />", () => {
  it("increments on click", { timeout: 5000 }, () => {
    const screen = render(() => <Counter />);
    const button = screen.getByRole("button");

    expect(button).toHaveTextContent("Clicks: 0");

    fireEvent.click(button);
    // Solid batches DOM updates; flush() applies them synchronously.
    flush();

    expect(button).toHaveTextContent("Clicks: 1");
  });

  it(
    "re-runs one scope on click and trips no diagnostic",
    { timeout: 5000 },
    async () => {
      // captureArtifact opens Solid's dev-mode channels around the scenario —
      // diagnostics (coded reactive anti-patterns) and attribution (which
      // scopes re-ran, and why) — and folds what they saw into one artifact.
      const { artifact } = await captureArtifact(
        () => {
          const screen = render(() => <Counter />);
          const button = screen.getByRole("button");

          fireEvent.click(button);
          flush();

          expect(button).toHaveTextContent("Clicks: 1");
        },
        { scenario: "counter-click" },
      );
      // Correctness gate: nothing fired. Each code maps to its repair in
      // node_modules/solid-js/skills/reactivity-diagnostics/SKILL.md.
      expectNoDiagnostics(artifact);
      // Granularity gate: one click re-runs exactly one scope — the button's
      // text binding — and nothing else. Raise the budget only with a reason;
      // `artifact.attribution.reruns` says what ran and what caused it.
      expectRerunBudget(artifact, 1);
    },
  );
});
