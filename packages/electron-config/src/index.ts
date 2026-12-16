export type { ExternalOpener, Navigable } from "./navigation";
export { createExternalOpener, guardNavigation } from "./navigation";
export { secureWebPreferences } from "./web-preferences";
export type { ZoomAction, ZoomHandlers, ZoomInput, ZoomLevel } from "./zoom";
export {
  enableZoom,
  maxZoomLevel,
  minZoomLevel,
  nextZoomLevel,
  zoomActionFor,
  zoomHandlers,
  zoomStep,
} from "./zoom";
