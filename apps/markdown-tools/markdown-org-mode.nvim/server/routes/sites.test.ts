import { describe, expect, it } from "vitest";
import { SiteRoutes, type SiteMap } from "./sites.ts";

const DOCS: SiteMap = {
  root: "/repo/site",
  base: "/",
  routes: [
    { file: "content/docs/index.mdx", path: "/docs" },
    { file: "content/docs/guide/setup.mdx", path: "/docs/guide/setup" },
    { file: "content/docs/guide/index.mdx", path: "/docs/guide" },
    { file: "src/routes/index.tsx", path: "/" },
    { file: "src/routes/users/$id.tsx", path: "/users/:id" },
    { file: "src/routes/_docs/docs/$.tsx", path: "/docs/*splat" },
  ],
  assets: [{ dir: "public", prefix: "/" }],
};

const MKDOCS: SiteMap = {
  root: "/repo/handbook",
  base: "/handbook/",
  routes: [
    { file: "docs/index.md", path: "/" },
    { file: "docs/guide/setup.md", path: "/guide/setup/" },
  ],
  assets: [{ dir: "docs", prefix: "/" }],
};

const BOOK: SiteMap = {
  root: "/repo/book",
  base: "/",
  routes: [
    { file: "src/README.md", path: "/index.html" },
    { file: "src/guide/setup.md", path: "/guide/setup.html" },
  ],
  assets: [{ dir: "src", prefix: "/" }],
};

/** Routes over the given sites, in a workspace that holds `files` besides the pages. */
function routes(sites: SiteMap[], files: string[] = []): SiteRoutes {
  const present = new Set(files);
  const built = new SiteRoutes((path) => present.has(path));
  for (const site of sites) built.set(site);
  return built;
}

describe("A route to its file", () => {
  it("Finds a page however the route is spelled", () => {
    const built = routes([DOCS]);

    for (const route of ["/docs/guide/setup", "/docs/guide/setup/", "/docs/guide/setup.html"]) {
      expect(built.toFile(route)).toBe("/repo/site/content/docs/guide/setup.mdx");
    }
    expect(built.toFile("/docs/")).toBe("/repo/site/content/docs/index.mdx");
    expect(built.toFile("/")).toBe("/repo/site/src/routes/index.tsx");
  });

  it("Finds a file of an asset folder, and only one that is there", () => {
    const built = routes([DOCS], ["/repo/site/public/img/logo.svg"]);

    expect(built.toFile("/img/logo.svg")).toBe("/repo/site/public/img/logo.svg");
    expect(built.toFile("/img/missing.svg")).toBeUndefined();
  });

  it("Finds the page behind a route with a param", () => {
    expect(routes([DOCS]).toFile("/users/42")).toBe("/repo/site/src/routes/users/$id.tsx");
  });

  it("Does not let a catch-all answer for a page that is not there", () => {
    expect(routes([DOCS]).toFile("/docs/no-such-page")).toBeUndefined();
  });

  it("Wants the base of the site in front", () => {
    const built = routes([MKDOCS]);

    expect(built.toFile("/handbook/guide/setup/")).toBe("/repo/handbook/docs/guide/setup.md");
    expect(built.toFile("/handbook/")).toBe("/repo/handbook/docs/index.md");
    expect(built.toFile("/guide/setup/")).toBeUndefined();
  });

  it("Reads a link inside a site as a route of that site alone", () => {
    const built = routes([DOCS, MKDOCS]);

    expect(built.toFile("/docs", "/repo/handbook/docs/index.md")).toBeUndefined();
    expect(built.toFile("/docs", "/repo/site/content/docs/guide/setup.mdx")).toBe(
      "/repo/site/content/docs/index.mdx",
    );
    // Outside every site, any site may answer.
    expect(built.toFile("/docs", "/repo/README.md")).toBe("/repo/site/content/docs/index.mdx");
  });
});

describe("A file to its route", () => {
  it("Gives the route the site wrote, with its base", () => {
    expect(routes([DOCS]).toRoute("/repo/site/content/docs/guide/setup.mdx")).toBe("/docs/guide/setup");
    expect(routes([MKDOCS]).toRoute("/repo/handbook/docs/guide/setup.md")).toBe("/handbook/guide/setup/");
  });

  it("Gives the path an asset is served at", () => {
    expect(routes([DOCS]).toRoute("/repo/site/public/img/logo.svg")).toBe("/img/logo.svg");
    expect(routes([MKDOCS]).toRoute("/repo/handbook/docs/img/logo.png")).toBe("/handbook/img/logo.png");
  });

  it("Gives nothing for a file outside every site, or one the site does not serve", () => {
    expect(routes([DOCS]).toRoute("/repo/README.md")).toBeUndefined();
    expect(routes([DOCS]).toRoute("/repo/site/vite.config.ts")).toBeUndefined();
    expect(routes([DOCS]).toRoute("/repo/site/src/routes/users/$id.tsx")).toBeUndefined();
  });

  it("Gives a new document the route its neighbours have", () => {
    const built = routes([DOCS]);

    expect(built.toRoute("/repo/site/content/docs/guide/usage.mdx")).toBe("/docs/guide/usage");
    expect(built.toRoute("/repo/site/content/docs/faq.md")).toBe("/docs/faq");
    // A folder no page is in yet hangs off the nearest folder that has one.
    expect(built.toRoute("/repo/site/content/docs/api/v2/index.mdx")).toBe("/docs/api/v2");
    expect(built.toRoute("/repo/site/content/docs/(extra)/notes.mdx")).toBe("/docs/notes");
  });

  it("Writes a new document's route the way the site writes its others", () => {
    expect(routes([MKDOCS]).toRoute("/repo/handbook/docs/guide/usage.md")).toBe("/handbook/guide/usage/");
    expect(routes([BOOK]).toRoute("/repo/book/src/guide/usage.md")).toBe("/guide/usage.html");
    expect(routes([BOOK]).toRoute("/repo/book/src/api/README.md")).toBe("/api/index.html");
  });

  it("Forgets a site that is dropped", () => {
    const built = routes([DOCS]);
    built.drop("/repo/site");

    expect(built.roots).toEqual([]);
    expect(built.toRoute("/repo/site/content/docs/index.mdx")).toBeUndefined();
  });
});
