import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Logic to run at the time of module load
 *
 * Some dependencies trigger pay a tax for cold-start, this provides a place to
 * centralize that where lazy load is undesirable.
 *
 * `tailwind-merge` builds its config on the first call (about 8ms), that's paid
 * here, at module load, so it is not charged to whichever reactive scope  
 * happens to call `cn` first (Solid reports that as HOT_SCOPE_TIME).
 */
function onModuleLoad() {
  twMerge("");
}

onModuleLoad();

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
