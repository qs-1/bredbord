// The Code editor's colour themes. They colour the code and its gutter only; the app around it is light.

export interface Theme {
  id: string;
  name: string;
  dark: boolean;
  colors: Readonly<Record<ThemeColor, string>>;
}

/** Each becomes `--code-<name>` (see code.css). */
export type ThemeColor =
  | 'bg'
  | 'text'
  | 'gutter'
  | 'gutter-text'
  /** The line the cursor is on. */
  | 'line'
  | 'cursor'
  | 'selection'
  /** What Find has found. */
  | 'found'
  | 'comment'
  | 'keyword'
  | 'meta'
  | 'name'
  | 'number'
  | 'string'
  | 'operator'
  | 'error'
  | 'error-line';

export const THEMES: readonly [Theme, ...Theme[]] = [
  {
    id: 'solarized-light',
    name: 'Solarized Light',
    dark: false,
    colors: {
      bg: '#fdf6e3',
      text: '#586e75',
      gutter: '#eee8d5',
      'gutter-text': '#7f9092',
      line: '#f5eed9',
      cursor: '#586e75',
      selection: '#d9dccb',
      found: '#f0dc9c',
      comment: '#93a1a1',
      keyword: '#859900',
      meta: '#cb4b16',
      name: '#268bd2',
      number: '#2aa198',
      string: '#2aa198',
      operator: '#657b83',
      error: '#dc322f',
      'error-line': '#fbe3d3',
    },
  },
  {
    id: 'solarized-dark',
    name: 'Solarized Dark',
    dark: true,
    colors: {
      bg: '#002b36',
      text: '#93a1a1',
      gutter: '#073642',
      'gutter-text': '#657b83',
      line: '#04313d',
      cursor: '#93a1a1',
      selection: '#17505e',
      found: '#5a5215',
      comment: '#657b83',
      keyword: '#859900',
      meta: '#cb4b16',
      name: '#268bd2',
      number: '#2aa198',
      string: '#2aa198',
      operator: '#839496',
      error: '#ff6c5f',
      'error-line': '#3b2a30',
    },
  },
  {
    id: 'bredbord',
    name: 'Bredbord',
    dark: false,
    colors: {
      bg: '#ffffff',
      text: '#1f1d1a',
      gutter: '#fbfaf7',
      'gutter-text': '#7b756b',
      line: '#f7f5f1',
      cursor: '#1f1d1a',
      selection: '#f5dfae',
      found: '#f5dfae',
      comment: '#8d877c',
      keyword: '#1f1d1a',
      meta: '#4d5f7d',
      name: '#2f6b4f',
      number: '#9b4f1a',
      string: '#9b4f1a',
      operator: '#57524a',
      error: '#c8352b',
      'error-line': '#fbebe9',
    },
  },
  {
    id: 'monokai',
    name: 'Monokai',
    dark: true,
    colors: {
      bg: '#272822',
      text: '#f8f8f2',
      gutter: '#272822',
      'gutter-text': '#90908a',
      line: '#32332b',
      cursor: '#f8f8f0',
      selection: '#49483e',
      found: '#665c1e',
      comment: '#88846f',
      keyword: '#f92672',
      meta: '#66d9ef',
      name: '#a6e22e',
      number: '#ae81ff',
      string: '#e6db74',
      operator: '#f8f8f2',
      error: '#ff6b80',
      'error-line': '#4a2c30',
    },
  },
];

/** The theme by its id; the first one for an id that isn't known (none chosen yet, say). */
export const themeOf = (id: string | null | undefined): Theme => THEMES.find((t) => t.id === id) ?? THEMES[0];
