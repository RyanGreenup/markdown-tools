import type { JSX } from "@solidjs/web";
import type { ParentProps } from "solid-js";

import { colorSchemeScript } from "@ryangreenup/color-scheme/script";
import { HydrationScript } from "@solidjs/web";

/**
 * Inline Script to apply the color scheme
 *
 * This adds `<script>` inline to set the color scheme before first paint
 */
function ColorSchemeInlineScript(): JSX.Element {
  return (
    <>
      {/* oxlint-disable-next-line solid/no-innerhtml -- a constant script; as a text child it would be HTML-escaped */}
      <script innerHTML={colorSchemeScript} />
    </>
  );
}

/**
 * The HTML document shell around the app.
 *
 * The document shell (the `index.html` replacement), picked up by the
 * `src/Document.*` convention.
 *
 * It must render the full <html> and does not provide any Javascript outside of
 * the inline script for the colorScheme (which must be before first paint to
 * prevent a flash).
 *
 * The  <HydrationScript /> is stripped from the prerendered shell in client mode
 * and activates under `ssr: true`.
 *
 * Delete this file to fall back to the plugin's built-in shell.
 */
export default function Document(props: ParentProps): JSX.Element {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <ColorSchemeInlineScript />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.ico" />
        <title>Solid App</title>
        <HydrationScript />
      </head>
      <body>{props.children}</body>
    </html>
  );
}
