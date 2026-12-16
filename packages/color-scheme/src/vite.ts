import type { Plugin } from "vite";

import { createHash } from "node:crypto";

import { colorSchemeScript } from "./script.js";

/** The `script-src` value a strict page starts with. */
const policy = "script-src 'self'";

const scriptHash = createHash("sha256")
  .update(colorSchemeScript)
  .digest("base64");

/**
 * The CSP source that allows the color scheme script, such as `'sha256-...'`.
 */
export const colorSchemeScriptCspSource: string = `'sha256-${scriptHash}'`;

/**
 * Color Scheme Script Plugin
 *
 * Adds the color scheme script to the `<head>` of an `index.html` and allows it
 * by hash in the page's Content Security Policy, which otherwise blocks inline
 * scripts. The build fails if the page has no `script-src 'self'` to extend.
 *
 * For a page with a CSP `<meta>` tag, such as an Electron renderer. A page
 * without one can render `colorSchemeScript` itself.
 */
export function colorSchemeScriptPlugin(): Plugin {
  return {
    name: "color-scheme-script",
    transformIndexHtml: (html) => {
      if (!html.includes(policy)) {
        throw new Error(`color-scheme-script: no "${policy}" in index.html`);
      }
      return {
        html: html.replace(policy, `${policy} ${colorSchemeScriptCspSource}`),
        tags: [
          {
            tag: "script",
            children: colorSchemeScript,
            // After the CSP meta tag, so the policy (and its hash) applies.
            injectTo: "head",
          },
        ],
      };
    },
  };
}
