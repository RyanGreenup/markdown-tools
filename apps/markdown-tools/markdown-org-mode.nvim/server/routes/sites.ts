/**
 * Site routes: which file a site serves at a path, and the other way round.
 *
 * The maps come from outside. The editor works out what each site serves
 * (vite-navigator does, for the sites it knows) and sends the result here;
 * this module only looks things up in it. With no map, nothing here answers
 * and links are plain paths.
 */

import { posix } from "node:path";
import { isDocument } from "../workspace/paths.ts";
import type { Routes } from "../workspace/workspace.ts";

/** What one site serves, as the editor reports it. */
export interface SiteMap {
  /** Absolute path of the root of the site. */
  root: string;
  /** What comes before every path: `/`, or a prefix such as `/docs/`. */
  base: string;
  /** Each page: its file relative to the root, and its path below the base. */
  routes: { file: string; path: string }[];
  /** Folders served as they are, such as `public`. */
  assets: { dir: string; prefix: string }[];
}

interface Indexed {
  site: SiteMap;
  /** Normalized route to absolute file. */
  by_route: Map<string, string>;
  /** Absolute file to the route as the site writes it. */
  by_file: Map<string, string>;
  /** One mapped page of each folder, which is what a new page there is modelled on. */
  by_dir: Map<string, string>;
  /** Routes with a `:param`, as patterns over normalized routes. */
  patterns: { pattern: RegExp; file: string }[];
}

const INDEX_NAMES = new Set(["index", "README", "readme"]);

/** `(group)`: a folder that organizes files and adds nothing to the route. */
const GROUP = /^\(.*\)$/;

const join = (...parts: string[]): string => `/${parts.join("/")}`.replace(/\/+/g, "/");

/**
 * One spelling for every way a route is written: `/a/`, `/a/index.html` and
 * `/a.html` all name what `/a` names.
 */
function normalize(route: string): string {
  let path = route;
  try {
    path = decodeURI(route);
  } catch {
    // Not valid percent-encoding: compared as it is written.
  }
  path = path
    .replace(/\/index\.html$/, "")
    .replace(/\.html$/, "")
    .replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

const without_extension = (name: string): string => name.replace(/\.[^./]+$/, "");

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export class SiteRoutes implements Routes {
  private readonly sites = new Map<string, Indexed>();
  private readonly exists: (path: string) => boolean;

  /** @param exists Whether a file is there, which decides if an asset path names anything. */
  constructor(exists: (path: string) => boolean) {
    this.exists = exists;
  }

  /** The roots of the sites that are mapped. */
  get roots(): string[] {
    return [...this.sites.keys()];
  }

  /** Take the map of a site, in place of any earlier map of it. */
  set(site: SiteMap): void {
    const indexed: Indexed = {
      site,
      by_route: new Map(),
      by_file: new Map(),
      by_dir: new Map(),
      patterns: [],
    };
    for (const route of site.routes) {
      const file = posix.join(site.root, route.file);
      const written = join(site.base, route.path);

      if (/(^|\/)\*/.test(route.path)) {
        // A catch-all would answer for every path below it, and a link to a
        // page that is not there would stop being reported.
        continue;
      }
      if (/(^|\/):/.test(route.path)) {
        const segments = normalize(written)
          .split("/")
          .map((segment) =>
            segment.startsWith(":")
              ? segment.endsWith("?")
                ? "(?:[^/]+)?"
                : "[^/]+"
              : escape(segment),
          );
        indexed.patterns.push({ pattern: new RegExp(`^${segments.join("/")}/?$`), file });
        continue;
      }

      if (!indexed.by_route.has(normalize(written))) indexed.by_route.set(normalize(written), file);
      indexed.by_file.set(file, written);
      if (!indexed.by_dir.has(posix.dirname(file))) indexed.by_dir.set(posix.dirname(file), file);
    }
    this.sites.set(site.root, indexed);
  }

  /** Forget the site at `root`. */
  drop(root: string): void {
    this.sites.delete(root);
  }

  /** The site that holds `path`: the innermost, where one site sits inside another. */
  private site_of(path: string): Indexed | undefined {
    let best: Indexed | undefined;
    for (const [root, indexed] of this.sites) {
      if (path.startsWith(`${root}/`) && (best === undefined || root.length > best.site.root.length)) {
        best = indexed;
      }
    }
    return best;
  }

  /**
   * The file served at `route`.
   *
   * A link written inside a site means a route of that site. One written
   * outside every site is looked up in all of them.
   */
  toFile(route: string, from?: string): string | undefined {
    const home = from === undefined ? undefined : this.site_of(from);
    const wanted = normalize(route);

    for (const indexed of home === undefined ? this.sites.values() : [home]) {
      const page = indexed.by_route.get(wanted);
      if (page !== undefined) return page;

      const { site } = indexed;
      for (const assets of site.assets) {
        const prefix = join(site.base, assets.prefix, "/");
        let below: string;
        try {
          below = decodeURI(route);
        } catch {
          below = route;
        }
        if (!below.startsWith(prefix)) continue;
        const file = posix.join(site.root, assets.dir, below.slice(prefix.length));
        // A page is reached by its route, not as a file of the folder it is in.
        if (file !== site.root && !indexed.by_file.has(file) && this.exists(file)) return file;
      }

      const dynamic = indexed.patterns.find(({ pattern }) => pattern.test(wanted));
      if (dynamic !== undefined) return dynamic.file;
    }
    return undefined;
  }

  /**
   * The route `file` is served at.
   *
   * A document the map does not hold yet, because it was just made or just
   * moved, is given the route its neighbours have: the map is redrawn only
   * after the move, and the links have to be written before it.
   */
  toRoute(file: string): string | undefined {
    const indexed = this.site_of(file);
    if (indexed === undefined) return undefined;

    const known = indexed.by_file.get(file);
    if (known !== undefined) return known;
    if (isDocument(file)) return this.inferred(indexed, file);

    const { site } = indexed;
    for (const assets of site.assets) {
      const dir = posix.join(site.root, assets.dir);
      if (file.startsWith(`${dir}/`)) return join(site.base, assets.prefix, file.slice(dir.length + 1));
    }
    return undefined;
  }

  /** The route of an unmapped document, by analogy with a mapped one in the nearest folder that has any. */
  private inferred(indexed: Indexed, file: string): string | undefined {
    const tail = [without_extension(posix.basename(file))];
    for (
      let dir = posix.dirname(file);
      dir.startsWith(indexed.site.root);
      tail.unshift(posix.basename(dir)), dir = posix.dirname(dir)
    ) {
      const neighbour = indexed.by_dir.get(dir);
      if (neighbour === undefined) {
        if (dir === indexed.site.root) break;
        continue;
      }
      const route = indexed.by_file.get(neighbour);
      if (route === undefined) return undefined;

      // The route of the folder: that of its index page, or what is left of
      // any other page's route without the page.
      const is_index = INDEX_NAMES.has(without_extension(posix.basename(neighbour)));
      const folder = is_index ? normalize(route) : posix.dirname(normalize(route));

      const segments = tail.filter((segment) => !GROUP.test(segment));
      const names_folder = INDEX_NAMES.has(segments.at(-1) ?? "");
      if (names_folder) segments.pop();
      const plain = join(folder, ...segments);

      // Written the way the site writes the neighbour.
      if (route.endsWith(".html")) return names_folder ? join(plain, "index.html") : `${plain}.html`;
      if (route.endsWith("/") && plain !== "/") return `${plain}/`;
      return plain;
    }
    return undefined;
  }
}
