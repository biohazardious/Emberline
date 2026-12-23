/** API contract: the element a person points at in the Live Browser (`browser-action` `inspect`). */
import { z } from 'zod';

const short = (max: number) => z.string().transform((v) => v.slice(0, max));
const fraction = z.number().transform((v) => Math.min(1, Math.max(0, v)));

/** How many elements around the one under the pointer can be chosen instead. */
export const BROWSER_PICK_UP_MAX = 30;

/**
 * An element of the shown page. Every text is the page's own and untrusted, so each is cut to a
 * bounded length here, whatever the runner sent.
 */
export const BrowserPickedElement = z.object({
  tag: short(40),
  /** What a person calls it: its label, else its text. */
  label: short(60),
  /** Finds this element alone on the page (inside its shadow root when `inShadowRoot`). */
  selector: short(400),
  inShadowRoot: z.boolean(),
  /** The elements it is in, outermost first, such as `main.page`. */
  inside: z.array(short(120)).transform((v) => v.slice(-6)),
  text: short(500),
  /** Its markup without scripts, comments, long attributes and what passwords and hidden fields hold. */
  html: short(2_000),
  styles: z.array(z.tuple([short(40), short(200)])).transform((v) => v.slice(0, 40)),
  /** Its place on the picture, as fractions of it. */
  box: z.object({ x: fraction, y: fraction, width: fraction, height: fraction }),
  /** Its size in CSS pixels. */
  width: z.number(),
  height: z.number(),
  viewport: z.object({ width: z.number(), height: z.number() }),
  url: short(500),
  title: short(150),
  /** How many elements further out than the one under the pointer it is. */
  up: z.number().int(),
  /** There is a larger element around it. */
  canGoUp: z.boolean(),
});
export type BrowserPickedElement = z.infer<typeof BrowserPickedElement>;
