// What a circuit's page (src/shared) and the player it opens in a frame (src/play) say to each other. The page has the
// circuit and knows whose it is; the player has the desk.

/** What's said of a circuit next to the desk. */
export interface PlayedCircuit {
  title: string;
  /** Who made it, with their page if they have one, and when: "shared 3 days ago". */
  by: string;
  byHref: string | null;
  when: string;
  description: string;
  /** Where it's opened to be changed: itself if it's the visitor's own, or else a remix. */
  changeHref: string;
  own: boolean;
  /** Made from somebody else's, so what's in it may be theirs. */
  remix: boolean;
}

export type ToPlayer =
  | { type: 'about'; about: PlayedCircuit }
  /** The circuit as it was saved. */
  | { type: 'circuit'; doc: unknown }
  /** It can't be had: deleted or made private, or the connection's gone. */
  | { type: 'gone'; why: 'missing' | 'offline' };

export type FromPlayer =
  /** Its bar shows and it listens: the page sends it the circuit. */
  | { type: 'ready' }
  /** Back to the circuit's page. */
  | { type: 'back' }
  /** From the start, in a new frame: with no connection, a frame that loads itself again is a browser's error page. */
  | { type: 'again' };

/** Whether a message is one of ours: from this site, and from the one window it can come from. */
export const isFrom = (e: MessageEvent, from: Window | null): boolean =>
  !!from && e.origin === location.origin && e.source === from;
