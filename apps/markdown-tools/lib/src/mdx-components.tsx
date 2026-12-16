import type { JSX } from "@solidjs/web";
import type { Component } from "solid-js";

import { dynamic } from "@solidjs/web";

/**
 * MDX passes Markdown elements over as strings ("h1")
 *
 * Solid needs components and this list enumerates them to map over.
 */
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

/**
 * Map of html elements to Solid-JS JSX components
 *
 * HTML elements are keys which map to the Solid-JS JSX component, a component is
 * a function to generate the JS for that HTML element.
 *
 * This is module scope because the HTML tags are static.
 */
const components = Object.fromEntries(
  tags.map((tag) => [tag, dynamic(() => tag)]),
);

// any type is sufficient, otherwise we'd hand write the mechanical mapping of
// element to component which is a bit pointless.
// oxlint-disable-next-line typescript/no-explicit-any
export const useMDXComponents = (): Record<string, Component<any>> =>
  components;
