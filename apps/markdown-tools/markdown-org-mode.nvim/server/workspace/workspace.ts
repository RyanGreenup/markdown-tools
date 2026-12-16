/**
 * The link graph: every document and asset in the workspace, and what each
 * link in each document points at.
 *
 * Pure bookkeeping. Nothing here touches the disk or the protocol: files are
 * told to it (./scan.ts reads them, the server relays edits) and answers come
 * back as paths and offsets for ../features to turn into protocol replies.
 */

import { posix } from "node:path";
import type { Language } from "../parse/document.ts";
import { type DocumentInfo, extractDocument, type HeadingInfo, type LinkInfo } from "./extract.ts";
import { DOCUMENT_EXTENSIONS, MODULE_EXTENSIONS, withoutExtension } from "./paths.ts";
import { sameAnchor } from "./slug.ts";
import { touches } from "./text.ts";

/**
 * Translation between site routes and the files that serve them.
 *
 * Present only when a route provider is connected (see ../routes). Both
 * directions answer undefined for anything the site does not serve, which
 * sends the caller back to plain paths.
 */
export interface Routes {
  /** The file served at `route`, for a link written in the document at `from`. */
  toFile(route: string, from?: string): string | undefined;
  toRoute(file: string): string | undefined;
}

/** How a destination was matched to a file, which is how it is rewritten when the file moves. */
export type Via = "relative" | "root" | "wiki" | "route" | "self";

export interface FileTarget {
  kind: "file";
  path: string;
  /** The part after `#`, as written, if any. */
  anchor: string | undefined;
  via: Via;
  /** Whether the file is known to the workspace. */
  exists: boolean;
  /**
   * What had to be added to the written path to find the file: `.md` for a
   * link that leaves the extension off, `/index.md` for one that names a
   * folder, empty when the path was written in full.
   */
  suffix: string;
}

export type Target = FileTarget | { kind: "external" };

/** One link in one document, with where it leads. */
export interface Edge {
  from: string;
  link: LinkInfo;
  target: FileTarget;
}

/** A destination split into the parts that are resolved separately. */
export interface DestinationParts {
  path: string;
  /** `?query`, with its `?`, or empty. */
  query: string;
  /** Without its `#`. Undefined when there is none, empty for a bare `#`. */
  anchor: string | undefined;
}

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/** A backslash before punctuation is Markdown's escape, not part of the path. */
const ESCAPE = /\\([!-/:-@[-`{-~])/g;

export function splitDestination(link: Pick<LinkInfo, "kind" | "destination">): DestinationParts {
  const hash = link.destination.indexOf("#");
  const anchor = hash === -1 ? undefined : link.destination.slice(hash + 1);
  const before = hash === -1 ? link.destination : link.destination.slice(0, hash);

  // A wiki link names a page, and a page name may hold a `?`.
  if (link.kind === "wiki") return { path: before.trim(), query: "", anchor };

  const question = before.indexOf("?");
  const raw = question === -1 ? before : before.slice(0, question);
  const query = question === -1 ? "" : before.slice(question);

  let path = raw.replace(ESCAPE, "$1");
  try {
    path = decodeURIComponent(path);
  } catch {
    // A stray `%` that is not an escape: the path is what was written.
  }
  return { path, query, anchor };
}

export class Workspace {
  /** Workspace folders, longest first so the nearest root of a path is found first. */
  private roots: string[] = [];
  private readonly documents = new Map<string, DocumentInfo>();
  private readonly files = new Set<string>();
  routes: Routes | undefined;

  /** Bumped on every change, so anything derived knows when it is stale. */
  private version = 0;
  private derived_at = -1;
  private inbound = new Map<string, Edge[]>();
  private by_name = new Map<string, string[]>();

  setRoots(roots: readonly string[]): void {
    this.roots = [...roots].sort((a, b) => b.length - a.length);
    this.version++;
  }

  /** The workspace folder holding `path`, if any does. */
  rootOf(path: string): string | undefined {
    return this.roots.find((root) => path === root || path.startsWith(`${root}/`));
  }

  /** Say that `path` exists. Assets are known only this way. */
  addFile(path: string): void {
    if (this.files.has(path)) return;
    this.files.add(path);
    this.version++;
  }

  /** Read `text` as the content of the document at `path`. */
  setDocument(path: string, text: string, language: Language): DocumentInfo {
    const info = extractDocument(text, language);
    this.documents.set(path, info);
    this.files.add(path);
    this.version++;
    return info;
  }

  /** Forget `path`, or everything under it when it is a folder. */
  remove(path: string): void {
    const prefix = `${path}/`;
    for (const file of this.files) {
      if (file === path || file.startsWith(prefix)) {
        this.files.delete(file);
        this.documents.delete(file);
      }
    }
    this.version++;
  }

  /** Something outside this class changed what links resolve to, such as the routes. */
  invalidate(): void {
    this.version++;
  }

  document(path: string): DocumentInfo | undefined {
    return this.documents.get(path);
  }

  has(path: string): boolean {
    return this.files.has(path);
  }

  allFiles(): IterableIterator<string> {
    return this.files.values();
  }

  allDocuments(): IterableIterator<[string, DocumentInfo]> {
    return this.documents.entries();
  }

  /** The link of the document at `path` that `offset` is on, innermost first. */
  linkAt(path: string, offset: number): LinkInfo | undefined {
    const links = this.documents.get(path)?.links.filter((link) => touches(link.span, offset));
    // Innermost: an image inside a link is the more specific answer.
    return links?.sort((a, b) => a.span.end - a.span.start - (b.span.end - b.span.start))[0];
  }

  /** The heading of `path` that `anchor` names. */
  heading(path: string, anchor: string): HeadingInfo | undefined {
    return this.documents.get(path)?.headings.find((heading) => sameAnchor(anchor, heading.slug));
  }

  /** Where `link`, written in the document at `from`, leads. Undefined for an empty destination. */
  resolve(from: string, link: Pick<LinkInfo, "kind" | "destination">): Target | undefined {
    if (link.destination.trim() === "") return undefined;

    if (link.kind !== "wiki" && link.kind !== "import") {
      if (SCHEME.test(link.destination) || link.destination.startsWith("//")) {
        return { kind: "external" };
      }
    }

    const { path, anchor } = splitDestination(link);
    if (path === "") {
      return { kind: "file", path: from, anchor, via: "self", exists: true, suffix: "" };
    }

    if (link.kind === "wiki") return this.resolve_wiki(path, anchor);

    if (link.kind !== "import" && path.startsWith("/")) {
      const routed = this.routes?.toFile(path, from);
      if (routed !== undefined) {
        return { kind: "file", path: routed, anchor, via: "route", exists: true, suffix: "" };
      }
    }

    const rooted = path.startsWith("/");
    const base = rooted
      ? posix.join(this.rootOf(from) ?? posix.dirname(from), path)
      : posix.resolve(posix.dirname(from), path);
    const via: Via = rooted ? "root" : "relative";

    const suffix = this.suffix_for(base, link.kind === "import");
    return suffix === undefined
      ? { kind: "file", path: base, anchor, via, exists: false, suffix: "" }
      : { kind: "file", path: base + suffix, anchor, via, exists: true, suffix };
  }

  /**
   * What must be added to `base` to name a file that exists, or undefined when
   * nothing does.
   *
   * The written path is tried first, then the extensions a site generator or
   * bundler would try, then the index file of a folder.
   */
  private suffix_for(base: string, module: boolean): string | undefined {
    if (this.files.has(base)) return "";

    const extensions: readonly string[] = module ? MODULE_EXTENSIONS : DOCUMENT_EXTENSIONS;
    const indexes = module ? ["index"] : ["index", "README"];
    const candidates = [
      ...extensions,
      ...indexes.flatMap((name) => extensions.map((extension) => `/${name}${extension}`)),
    ];
    return candidates.find((suffix) => this.files.has(base + suffix));
  }

  /**
   * The file a wiki link names.
   *
   * A wiki link is a name, not a path: `[[Page]]` finds `Page.md` wherever it
   * lives, and `[[notes/Page]]` narrows it to one under a `notes` folder. Where
   * several match, the one nearest the top of the workspace wins, so adding a
   * same-named file deeper down does not steal existing links.
   */
  private resolve_wiki(name: string, anchor: string | undefined): FileTarget {
    this.derive();
    const wanted = name.toLowerCase().replace(/^\/+/, "");
    const last = posix.basename(wanted);

    const matches = (this.by_name.get(last) ?? []).filter((path) => {
      const lowered = path.toLowerCase();
      return [lowered, withoutExtension(lowered, DOCUMENT_EXTENSIONS)].some(
        (candidate) => candidate === wanted || candidate.endsWith(`/${wanted}`),
      );
    });
    const [best] = matches.sort((a, b) => a.length - b.length || a.localeCompare(b));

    return best === undefined
      ? { kind: "file", path: name, anchor, via: "wiki", exists: false, suffix: "" }
      : {
          kind: "file",
          path: best,
          anchor,
          via: "wiki",
          exists: true,
          // Recorded the way a path's would be, so a rename can tell a name
          // written with its extension from one written without.
          suffix: best.toLowerCase().endsWith(wanted) ? "" : posix.extname(best),
        };
  }

  /** Every link in the workspace that leads to `path`. */
  linksTo(path: string): Edge[] {
    this.derive();
    return this.inbound.get(path) ?? [];
  }

  /** Every link of the document at `path` that leads to a file, with where. */
  linksFrom(path: string): Edge[] {
    const edges: Edge[] = [];
    for (const link of this.documents.get(path)?.links ?? []) {
      const target = this.resolve(path, link);
      if (target?.kind === "file") edges.push({ from: path, link, target });
    }
    return edges;
  }

  /** Rebuild what is derived from the files and documents, if they changed since. */
  private derive(): void {
    if (this.derived_at === this.version) return;
    // Marked current before the work, because resolving a wiki link below asks
    // for this same derivation.
    this.derived_at = this.version;

    this.by_name = new Map();
    for (const file of this.files) {
      const lowered = posix.basename(file).toLowerCase();
      for (const key of new Set([lowered, withoutExtension(lowered, DOCUMENT_EXTENSIONS)])) {
        const paths = this.by_name.get(key);
        if (paths === undefined) this.by_name.set(key, [file]);
        else paths.push(file);
      }
    }

    this.inbound = new Map();
    for (const from of this.documents.keys()) {
      for (const edge of this.linksFrom(from)) {
        const edges = this.inbound.get(edge.target.path);
        if (edges === undefined) this.inbound.set(edge.target.path, [edge]);
        else edges.push(edge);
      }
    }
  }
}
