import { renderToString } from "@solidjs/web";
import Content from "./dist/content.js";

console.log(renderToString(() => Content({})));
