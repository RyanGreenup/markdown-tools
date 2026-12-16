/**
 * Heading anchors, as GitHub derives them.
 *
 * GitHub's is the rule most renderers copy, and the one a link written by hand
 * is most likely to have been written against: lowercase, drop everything that
 * is not a letter, digit, space, hyphen or underscore, then turn spaces into
 * hyphens.
 */

const DROPPED = /[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu;

/** The anchor for one heading, before duplicates are told apart. */
export function slugOf(text: string): string {
  return text.trim().toLowerCase().replace(DROPPED, "").replace(/ /g, "-");
}

/**
 * Hands out anchors for the headings of one document, in order.
 *
 * A repeated heading gets `-1`, `-2` and so on, counted per document, so the
 * same slugger has to see every heading from the top.
 */
export function createSlugger(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text) => {
    const base = slugOf(text);
    const count = seen.get(base);
    seen.set(base, (count ?? 0) + 1);
    return count === undefined ? base : `${base}-${String(count)}`;
  };
}

/**
 * Whether two anchors name the same heading.
 *
 * Compared as slugs, so `#Hello World`, `#hello-world` and `#hello%20world` all
 * find `# Hello World`: wiki links are written with the heading's own words.
 */
export function sameAnchor(written: string, slug: string): boolean {
  if (written === slug) return true;
  let decoded = written;
  try {
    decoded = decodeURIComponent(written);
  } catch {
    // Not percent-encoded after all; compare it as written.
  }
  return slugOf(decoded) === slug;
}
