import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The build's CSS minifier turns an animation shorthand with no keyframes name, such as
// "animation: 1.8s steps(51, end) infinite", into "animation: none". That drops the duration, so an
// animation-name set in another rule or inline then does nothing. The loader's spark heads stood still
// on the built site for this reason, but moved with the dev server, which does not minify.

const KEYWORDS = new Set([
  'infinite',
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
  'forwards',
  'backwards',
  'both',
  'running',
  'paused',
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'step-start',
  'step-end',
]);

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return cssFiles(path);
    return e.name.endsWith('.css') ? [path] : [];
  });
}

/** Each layer of an animation shorthand that has no keyframes name. */
function namelessLayers(value: string): string[] {
  const v = value.trim();
  if (v === 'none') return [];
  // Functions (steps(), cubic-bezier(), var()) are never the name here.
  const flat = v.replace(/[a-z-]+\([^()]*\)/gi, ' ');
  return flat.split(',').filter((layer) => {
    const words = layer.trim().split(/\s+/).filter(Boolean);
    return !words.some((w) => !KEYWORDS.has(w) && !/^-?[\d.]+(m?s)?$/.test(w));
  });
}

describe('CSS animations', () => {
  const declarations = cssFiles('src').flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/(?<![-\w])animation:\s*([^;}]+)/g)].map((m) => ({
      file,
      value: m[1].replace(/\s+/g, ' ').trim(),
    })),
  );

  it('finds the animation shorthands', () => {
    expect(declarations.some((d) => d.value.includes('bb-red-head'))).toBe(true);
  });

  it('names the keyframes in every animation shorthand, so the minifier keeps it', () => {
    const bad = declarations.filter((d) => namelessLayers(d.value).length > 0);
    expect(bad).toEqual([]);
  });

  it('finds a shorthand with no name', () => {
    expect(namelessLayers('1.8s steps(51, end) infinite')).toHaveLength(1);
    expect(namelessLayers('boot-show 0s linear 0.333s forwards')).toHaveLength(0);
    expect(namelessLayers('rise 0.22s var(--ease) both')).toHaveLength(0);
  });
});
