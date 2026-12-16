import { render } from "@solidjs/web";

import App from "../../src/App";

// Client-only entry for the Electron renderer. The web build instead uses the
// entries @solidjs/vite-plugin generates around src/App.tsx and
// src/Document.tsx; electron/renderer/index.html stands in for the document.
render(() => <App />, document.body);
