import type { FastifyInstance } from "fastify";
import type { ServerResponse } from "node:http";
import type { PreviewServer, ViteDevServer } from "vite";

import swagger from "@fastify/swagger";
import fastify from "fastify";

import type { RouteLocation } from "./routes.js";

import { ApiError, apiError, errorBody, STATUS } from "./errors.js";
import { resolveTarget, scanRoutes } from "./routes.js";
import {
  eventsSchema,
  getHtmlSchema,
  listRoutesSchema,
  navigateSchema,
  reloadSchema,
  routeParamsParameter,
  sharedSchemas,
} from "./schemas.js";

type Server = PreviewServer | ViteDevServer;

interface ApiInput {
  /** Where the routes are. */
  location: Readonly<RouteLocation>;
  /** The server that serves the pages. */
  server: Pick<Server, "resolvedUrls">;
}

/** The query of a request that names one route. */
interface TargetRequest {
  Querystring: Record<string, string>;
}

/** Milliseconds between the pings that keep an event stream open. */
const PING_INTERVAL = 30_000;

/** Milliseconds to wait for the server to return a page. */
const PAGE_TIMEOUT = 10_000;

/** The operations that take `?file=` or `?route=`. */
const TARGET_OPERATIONS = new Set(["getHtml", "navigate"]);

/**
 * Fetch a page from the server itself.
 *
 * @param server - The server that serves the page.
 * @param href - The path of the page, with the Vite `base` in front.
 * @returns The response of the server.
 * @throws {ApiError} 502 or 503 when the server cannot be reached.
 */
const fetchPage = async (
  server: ApiInput["server"],
  href: string,
): Promise<Response> => {
  // Use the address of the server, never the Host header of the request.
  const [origin] = server.resolvedUrls?.local ?? [];
  if (origin === undefined) {
    throw apiError({
      code: "not_listening",
      message: "The server has no local URL yet",
      status: STATUS.unavailable,
    });
  }
  try {
    return await fetch(new URL(href, origin), {
      headers: { Accept: "text/html" },
      signal: AbortSignal.timeout(PAGE_TIMEOUT),
    });
  } catch (error) {
    throw apiError({
      code: "page_fetch_failed",
      details: { href },
      message: `Could not fetch ${href}: ${String(error)}`,
      status: STATUS.badGateway,
    });
  }
};

/**
 * Answer every failure as `{ error: { code, message, ...details } }`.
 *
 * @param app - The Fastify app of the API.
 */
const answerErrors = (app: FastifyInstance): void => {
  app.setNotFoundHandler((request, reply) =>
    reply.code(STATUS.notFound).send(
      errorBody({
        code: "not_found",
        message: `No endpoint at ${request.method} ${request.url}`,
      }),
    ),
  );
  app.setErrorHandler((thrown, _request, reply) => {
    if (thrown instanceof ApiError) {
      return reply.code(thrown.status).send(errorBody(thrown));
    }
    const failure =
      thrown instanceof Error ? thrown : new Error(String(thrown));
    // Fastify marks a request that its schema rejects with `validation`.
    const invalid = "validation" in failure;

    return reply.code(invalid ? STATUS.badRequest : STATUS.internal).send(
      errorBody({
        code: invalid ? "bad_request" : "internal_error",
        message: failure.message,
      }),
    );
  });
};

/**
 * Refuse each request that a page on another site sent.
 *
 * A browser labels a cross-site request. curl and scripts send neither
 * header, so they pass.
 *
 * @param app - The Fastify app of the API.
 */
const refuseCrossSite = (app: FastifyInstance): void => {
  // oxlint-disable-next-line require-await, typescript/require-await -- Fastify waits for the promise of a hook; a hook that is not `async` must call a callback
  app.addHook("onRequest", async (request, reply) => {
    const { host, origin } = request.headers;
    const site = request.headers["sec-fetch-site"];
    const crossSite =
      site === undefined
        ? origin !== undefined && URL.parse(origin)?.host !== host
        : site !== "same-origin" && site !== "none";
    if (crossSite) {
      throw apiError({
        code: "cross_site",
        message: "Cross-site requests are not allowed",
        status: STATUS.forbidden,
      });
    }
    reply.header("Cache-Control", "no-store");
  });
};

/**
 * Register `@fastify/swagger`, which builds the OpenAPI document.
 *
 * Register it before the routes: it only sees a route that is added after it.
 *
 * @param app - The Fastify app of the API.
 */
const describeApi = async (app: FastifyInstance): Promise<void> => {
  await app.register(swagger, {
    openapi: {
      info: {
        description:
          "List, navigate to, render, and reload the file-system routes of a Vite app. The endpoints are under `<base>__routes`.",
        title: "Vite Navigator",
        version: "0.0.1",
      },
      openapi: "3.0.3",
    },
    refResolver: {
      // Name each component schema after its `$id`. Every schema has one.
      buildLocalReference: (json) => {
        const id = json["$id"];

        return typeof id === "string" ? id : "Schema";
      },
    },
    transformObject: (document) => {
      if (!("openapiObject" in document)) {
        return document.swaggerObject;
      }
      const { openapiObject } = document;
      for (const item of Object.values(openapiObject.paths ?? {})) {
        for (const operation of [item?.get, item?.post]) {
          if (TARGET_OPERATIONS.has(operation?.operationId ?? "")) {
            operation?.parameters?.push(routeParamsParameter);
          }
        }
      }

      return openapiObject;
    },
  });
  for (const schema of sharedSchemas) {
    app.addSchema(schema);
  }
  app.get("/openapi.json", { schema: { hide: true } }, () => app.swagger());
};

/**
 * Add the endpoints that push an event to every open page.
 *
 * @param app - The Fastify app of the API.
 * @param location - Where the routes are.
 */
const addEvents = (
  app: FastifyInstance,
  location: Readonly<RouteLocation>,
): void => {
  const clients = new Set<ServerResponse>();
  const push = (event: string, data: object = {}): { clients: number } => {
    for (const client of clients) {
      client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }

    return { clients: clients.size };
  };
  app.get("/events", { schema: eventsSchema }, (_request, reply) => {
    // The stream stays open, so write to the socket without Fastify.
    reply.hijack();
    const stream = reply.raw;
    stream.writeHead(STATUS.ok, {
      "Cache-Control": "no-store",
      "Content-Type": "text/event-stream",
    });
    const ping = (): void => {
      stream.write("event: ping\ndata: \n\n");
    };
    ping();
    // The pings stop a proxy from timing the stream out.
    const timer = setInterval(ping, PING_INTERVAL);
    clients.add(stream);
    stream.once("close", () => {
      clearInterval(timer);
      clients.delete(stream);
    });
  });
  app.post<TargetRequest>(
    "/navigate",
    { schema: navigateSchema },
    // oxlint-disable-next-line oxc/no-async-endpoint-handlers -- the rule is for Express; Fastify answers a rejected handler through its error handler
    async (request) => {
      const to = await resolveTarget(
        location,
        new URLSearchParams(request.query),
      );

      return { ...to, ...push("navigate", to) };
    },
  );
  app.post("/reload", { schema: reloadSchema }, () => push("reload"));
};

/**
 * Build the route API. `viteNavigator` documents the endpoints.
 *
 * @param input - The route location and the server that serves the pages.
 * @returns The Fastify app, ready, with its paths relative to `<base>__routes`.
 */
const createApi = async (
  input: Readonly<ApiInput>,
): Promise<FastifyInstance> => {
  const { location, server } = input;
  const app = fastify();
  answerErrors(app);
  refuseCrossSite(app);
  await describeApi(app);
  addEvents(app, location);
  app.get("/", { schema: listRoutesSchema }, async () => ({
    routes: await scanRoutes(location),
  }));
  app.get<TargetRequest>(
    "/html",
    { schema: getHtmlSchema },
    async (request, reply) => {
      const to = await resolveTarget(
        location,
        new URLSearchParams(request.query),
      );
      const page = await fetchPage(server, to.href);

      return reply
        .code(page.status)
        .type("text/html; charset=UTF-8")
        .send(await page.text());
    },
  );
  await app.ready();

  return app;
};

/**
 * Build the OpenAPI document of the route API.
 *
 * A running server also serves it at `<base>__routes/openapi.json`.
 *
 * @returns The OpenAPI 3.0 document.
 */
const createOpenApiDocument = async (): Promise<object> => {
  const app = await createApi({
    location: { base: "/", root: "", routesDir: "" },
    // oxlint-disable-next-line unicorn/no-null -- Vite reports a server that is not listening with `null`
    server: { resolvedUrls: null },
  });

  return app.swagger();
};

export { createApi, createOpenApiDocument };
export type { Server };
