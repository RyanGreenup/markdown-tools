import type { FastifySchema } from "fastify";

/**
 * The JSON schemas of the route API.
 *
 * Fastify validates and serializes with them, and `@fastify/swagger` builds
 * the OpenAPI document from them. Each `$id` becomes the name of a component
 * schema, which is also the name of the type in a generated client.
 */

const routeParam = {
  $id: "RouteParam",
  additionalProperties: false,
  properties: {
    name: {
      description:
        "Name of the param, which is also the query param that fills it.",
      type: "string",
    },
    optional: {
      description: "`true` when the segment can be left out.",
      type: "boolean",
    },
    wildcard: {
      description: "`true` when the param matches the rest of the path.",
      type: "boolean",
    },
  },
  required: ["name", "optional", "wildcard"],
  type: "object",
} as const;

const navigatorRoute = {
  $id: "NavigatorRoute",
  additionalProperties: false,
  properties: {
    file: {
      description:
        "Route file, relative to the Vite root, with forward slashes.",
      type: "string",
    },
    params: {
      description: "The params of the pattern, in path order.",
      items: { $ref: "RouteParam#" },
      type: "array",
    },
    path: {
      description: "Route pattern, such as `/users/:id`.",
      type: "string",
    },
  },
  required: ["file", "params", "path"],
  type: "object",
} as const;

const routeListing = {
  $id: "RouteListing",
  additionalProperties: false,
  properties: {
    routes: {
      description: "Each page route, in scan order.",
      items: { $ref: "NavigatorRoute#" },
      type: "array",
    },
  },
  required: ["routes"],
  type: "object",
} as const;

const clients = {
  description: "The number of open pages that received the event.",
  type: "integer",
} as const;

const navigation = {
  $id: "Navigation",
  additionalProperties: false,
  properties: {
    clients,
    href: {
      description:
        "The path with the Vite `base` in front: what a page navigates to.",
      type: "string",
    },
    path: {
      description: "The route pattern with its params filled.",
      type: "string",
    },
  },
  required: ["clients", "href", "path"],
  type: "object",
} as const;

const reload = {
  $id: "Reload",
  additionalProperties: false,
  properties: { clients },
  required: ["clients"],
  type: "object",
} as const;

const apiErrorBody = {
  $id: "ApiError",
  additionalProperties: false,
  properties: {
    error: {
      additionalProperties: true,
      description: "The code, the message, and any details of the error.",
      properties: {
        code: {
          description: "A stable identifier that a consumer can branch on.",
          type: "string",
        },
        message: {
          description: "A sentence that tells a person what went wrong.",
          type: "string",
        },
      },
      required: ["code", "message"],
      type: "object",
    },
  },
  required: ["error"],
  type: "object",
} as const;

/** The query that names one route and fills its params. */
const targetQuery = {
  additionalProperties: { type: "string" },
  properties: {
    file: {
      description:
        "Route file, absolute or relative to the Vite root. Pass this or `route`.",
      type: "string",
    },
    route: {
      description:
        "Route pattern from the listing, such as `/users/:id`. Pass this or `file`.",
      type: "string",
    },
  },
  type: "object",
} as const;

/**
 * The OpenAPI parameter for the query params that fill the dynamic segments.
 *
 * A JSON schema cannot name them, because each route has its own. OpenAPI
 * describes such free-form query params as an exploded object.
 */
const routeParamsParameter = {
  description:
    "Query params that fill the dynamic segments of the route, by name: `?route=/users/:id&id=1`.",
  explode: true,
  in: "query",
  name: "params",
  required: false,
  schema: { additionalProperties: { type: "string" }, type: "object" },
  style: "form",
} as const;

/** The schemas that other schemas refer to, in dependency order. */
const sharedSchemas: readonly object[] = [
  routeParam,
  navigatorRoute,
  routeListing,
  navigation,
  reload,
  apiErrorBody,
];

/** The error response of every endpoint. */
const errorResponse = {
  $ref: "ApiError#",
  description: "The request failed.",
} as const;

const listRoutesSchema: FastifySchema = {
  operationId: "listRoutes",
  response: {
    200: { $ref: "RouteListing#", description: "The routes." },
    default: errorResponse,
  },
  summary: "List each route file with its pattern and params.",
};

const eventsSchema: FastifySchema = {
  description:
    "A `text/event-stream` of `navigate`, `reload`, and `ping` events. The data of `navigate` is `{ href, path }`.",
  operationId: "events",
  response: {
    200: {
      content: { "text/event-stream": { schema: { type: "string" } } },
      description: "The events, until the page closes the stream.",
    },
    default: errorResponse,
  },
  summary: "The event stream that the page listener reads.",
  tags: ["events"],
};

const navigateSchema: FastifySchema = {
  operationId: "navigate",
  querystring: targetQuery,
  response: {
    200: {
      $ref: "Navigation#",
      description: "Where the pages went, and how many pages there are.",
    },
    default: errorResponse,
  },
  summary: "Send every open page to a route.",
};

const reloadSchema: FastifySchema = {
  operationId: "reload",
  response: {
    200: { $ref: "Reload#", description: "How many pages reloaded." },
    default: errorResponse,
  },
  summary: "Fully reload every open page.",
};

const getHtmlSchema: FastifySchema = {
  description:
    "For an app that renders in the browser, this is the app shell, not the rendered page. The status is the status of the page.",
  operationId: "getHtml",
  querystring: targetQuery,
  response: {
    200: {
      content: { "text/html": { schema: { type: "string" } } },
      description: "The HTML of the page.",
    },
    default: errorResponse,
  },
  summary: "Return the HTML that the server sends for a route.",
};

export {
  eventsSchema,
  getHtmlSchema,
  listRoutesSchema,
  navigateSchema,
  reloadSchema,
  routeParamsParameter,
  sharedSchemas,
};
