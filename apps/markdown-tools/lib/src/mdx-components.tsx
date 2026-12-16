import type { JSX } from "@solidjs/web";
import type { Component } from "solid-js";

import { dynamic } from "@solidjs/web";

// MDX hands Markdown elements over as strings ("h1"); Solid needs components.
const tags = [
  "a",
  "blockquote",
  "br",
  "code",
  "del",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "img",
  "input",
  "li",
  "ol",
  "p",
  "pre",
  "strong",
  "sup",
  "section",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
] as const satisfies readonly (keyof JSX.IntrinsicElements)[];

// One factory per tag, hoisted to module scope because the tag never changes.
const components = Object.fromEntries(
  tags.map((tag) => [tag, dynamic(() => tag)]),
);

// oxlint-disable-next-line typescript/no-explicit-any
export const useMDXComponents = (): Record<string, Component<any>> =>
  components;
