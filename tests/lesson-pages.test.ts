import { existsSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import middleware, { isLesson } from '../middleware';
import { LESSONS } from '../src/lessons/list';
import { loadLesson } from '../src/lessons/load';
import { keepProgress, leaveCircuit, lessonIn, readProgress } from '../src/lessons/progress';
import { lessonPage, lessonsPage } from '../src/site/lessons-html';
import { FakeStorage } from './helpers/account';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('The pages of lessons', () => {
  const page = read('lessons/index.html');

  it('list every lesson, with a link to its own page', () => {
    const html = lessonsPage(page);
    for (const { id, title, steps } of LESSONS) {
      expect(html).toContain(`href="/lessons/${id}"`);
      expect(html).toContain(`. ${title}</b>`);
      // The finished circuit for the list, and each step done for the panel.
      for (const name of [id, ...steps.map((_, i) => `${id}-${i + 1}`)])
        expect(existsSync(new URL(`../public/lesson-pictures/${name}.jpg`, import.meta.url)), name).toBe(true);
    }
    expect(html).toContain('/src/site/lessons-page.ts');
  });

  it('are made for each lesson from the page of them all', () => {
    const all = lessonsPage(page);
    for (const lesson of LESSONS) {
      const html = lessonPage(all, lesson);
      for (const step of lesson.steps) expect(html).toContain(`<li>${step}</li>`);
      expect(html).toContain(`<title>${lesson.title} – Lessons – Bredbord</title>`);
      expect(html).toContain(`<link rel="canonical" href="https://bredbord.vercel.app/lessons/${lesson.id}" />`);
      expect(html.match(/name="description"/g)).toHaveLength(1);
      expect(html).toContain(`content="${lesson.goal} `);
      expect(html).toContain(`href="/app/?lesson=${lesson.id}"`);
      expect(html).toContain(`content="https://bredbord.vercel.app/lesson-pictures/${lesson.id}.jpg"`);
      // Nothing of the list is left in it.
      expect(html).not.toContain('data-lesson');
      expect(html.match(/<main/g)).toHaveLength(1);
    }
  });

  it('stop the build when the page isn’t what they go by', () => {
    expect(() => lessonPage('<html></html>', LESSONS[0])).toThrow();
  });

  it('can be found: in the sitemap, and at their addresses on Vercel', () => {
    const map = read('public/sitemap.xml');
    for (const id of ['', ...LESSONS.map((l) => `/${l.id}`)])
      expect(map).toContain(`<loc>https://bredbord.vercel.app/lessons${id}</loc>`);
    expect(map.match(/\/lessons/g)).toHaveLength(LESSONS.length + 1);
    const { rewrites } = JSON.parse(read('vercel.json')) as { rewrites: object[] };
    expect(rewrites).toContainEqual({ source: '/lessons', destination: '/lessons/index.html' });
    expect(rewrites).toContainEqual({ source: '/lessons/:id', destination: '/lessons/:id.html' });
  });

  it('say what the steps are called', async () => {
    for (const { id, steps } of LESSONS)
      expect(
        (await loadLesson(id))!.steps.map((s) => s.title),
        id,
      ).toEqual(steps);
  });

  it('open on a phone in the site’s own desk, which has lessons', async () => {
    expect(isLesson('https://bredbord.test/app/?lesson=light')).toBe(true);
    expect(isLesson('/app?x=1&lesson=light')).toBe(true);
    expect(isLesson('/app/')).toBe(false);
    expect(isLesson('/community?q=lesson=')).toBe(false);
    const headers = { 'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/143.0 Mobile Safari/537.36' };
    expect(await middleware(new Request('https://bredbord.test/app/?lesson=light', { headers }))).toBeUndefined();
    expect(await middleware(new Request('https://bredbord.test/app/', { headers }))).toBeTruthy();
  });
});

describe('What’s been done of the lessons', () => {
  let kept: FakeStorage;
  beforeEach(() => vi.stubGlobal('localStorage', (kept = new FakeStorage())));

  it('is kept in this browser, one lesson at a time', () => {
    expect(readProgress()).toEqual({});
    keepProgress('light', { done: 2, circuit: 'a' });
    keepProgress('fade', { done: 3, finished: true });
    expect(readProgress()).toEqual({ light: { done: 2, circuit: 'a' }, fade: { done: 3, finished: true } });
    // Begun again: how far it was goes, and that it was done once stays.
    keepProgress('fade', { done: 0, circuit: undefined, shut: undefined });
    expect(readProgress().fade).toEqual({ done: 0, finished: true });
  });

  it('says which lesson a circuit is for, unless its panel was closed there', () => {
    keepProgress('light', { done: 2, circuit: 'a' });
    expect(lessonIn('a')).toBe('light');
    expect(lessonIn('b')).toBeNull();
    keepProgress('light', { shut: true });
    expect(lessonIn('a')).toBeNull();
    keepProgress('light', { shut: undefined });
    expect(lessonIn('a')).toBe('light');
    // The same circuit for another lesson isn't that one's any more.
    keepProgress('button', { done: 0, circuit: 'a' });
    expect(lessonIn('a')).toBe('button');
    expect(readProgress().light).toEqual({ done: 2 });
  });

  it('lets go of a circuit that was emptied and is used for something else', () => {
    keepProgress('light', { done: 2, circuit: 'a' });
    keepProgress('fade', { done: 1, circuit: 'b' });
    leaveCircuit('a');
    expect(lessonIn('a')).toBeNull();
    expect(readProgress()).toEqual({ light: { done: 2 }, fade: { done: 1, circuit: 'b' } });
  });

  it('is read whatever has got into it', () => {
    for (const text of ['', '{', 'null', '[]', '7', '"x"']) {
      kept.setItem('bredbord/lessons', text);
      expect(readProgress()).toEqual({});
    }
    kept.setItem(
      'bredbord/lessons',
      JSON.stringify({
        light: { done: -1 },
        button: null,
        fade: { done: 1, circuit: 5, shut: 'x' },
        gone: { done: 1 },
      }),
    );
    expect(readProgress()).toEqual({ fade: { done: 1 } });
  });
});
