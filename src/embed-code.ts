// The Code editor as a page of its own (embed/code.html), for the phone app's Code screen:
//
//   app → page   window.bredbord.send(`ToCode`)
//   page → app   ReactNativeWebView.postMessage(JSON of `FromCode`), or to the page around the frame
//
// The circuit is on the desk, in another page: the app hands `state` on from it and `request` back.
import './embed-code.css';
import type { CodeRequest, CodeState } from './code/protocol';
import { CodeView } from './code/view';
import { snapPixels } from './ui/px';

export type ToCode = { type: 'state'; state: CodeState; theme: string | null };
export type FromCode = { type: 'ready' } | { type: 'request'; request: CodeRequest } | { type: 'theme'; theme: string };

const host = (window as unknown as { ReactNativeWebView?: { postMessage(data: string): void } }).ReactNativeWebView;
const post = (message: FromCode): void => {
  const json = JSON.stringify(message);
  if (host) host.postMessage(json);
  else if (window.parent !== window) window.parent.postMessage(json, location.origin);
};

snapPixels();
const root = document.querySelector<HTMLElement>('#code')!;
let view: CodeView | null = null;

const handle = (m: ToCode): void => {
  // Made with the first state, so the theme's colours are there from the start.
  view ??= new CodeView(root, {
    send: (request) => post({ type: 'request', request }),
    theme: m.theme,
    onTheme: (theme) => post({ type: 'theme', theme }),
    keyboardKept: !!host,
  });
  view.show(m.state);
};

Object.assign(window, { bredbord: { send: handle } });
post({ type: 'ready' });
