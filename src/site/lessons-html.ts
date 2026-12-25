// What /lessons and each lesson's own page say, written into the page as it's built (vite.config.ts), so that a
// search engine or a chat reads it without running anything. How far somebody has got is put in by the page
// itself (lessons-page.ts).

import { LESSONS, type LessonInfo } from '../lessons/list';

const ADDRESS = 'https://bredbord.vercel.app/lessons';

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Puts something else in a page, which has to be there: a page that isn't as expected stops the build. */
function put(html: string, what: RegExp, to: string): string {
  if (!what.test(html)) throw new Error(`The page of lessons has no ${what}`);
  return html.replace(what, () => to);
}

const MAIN = /<main[^>]* id="lessons"[^>]*>[\s\S]*?<\/main>/;
const withMain = (html: string, inside: string): string =>
  put(html, MAIN, `<main class="page prose" id="lessons">\n${inside}\n    </main>`);

/** The page of them all. */
export function lessonsPage(html: string): string {
  const items = LESSONS.map(
    ({ id, title, goal, minutes }) => `        <li>
          <a href="/lessons/${id}" data-lesson="${id}">
            <b>${escape(title)}</b>
            <span>${escape(goal)}</span>
            <small data-far>${minutes} min</small>
          </a>
        </li>`,
  );
  return withMain(
    html,
    `      <h1 class="pxh"><svg data-px="Lessons" role="img" aria-label="Lessons"></svg></h1>
      <p>
        Learn electronics by building it, a step at a time, on a breadboard in your browser. You don’t need to know
        anything first, and nothing can burn out for real.
      </p>
      <ol class="lessons">
${items.join('\n')}
      </ol>
      <p class="muted">
        For a class: send the link of a lesson’s page, or of the desk with the lesson on it. There’s nothing to sign up
        for, and how far somebody has got is kept in their own browser.
      </p>`,
  );
}

/** One lesson's own page. */
export function lessonPage(html: string, lesson: LessonInfo): string {
  const { id, title, goal, about, minutes, steps } = lesson;
  const at = LESSONS.indexOf(lesson);
  const link = (l: LessonInfo | undefined, what: string): string =>
    l ? `<a href="/lessons/${l.id}">${what}: ${escape(l.title)}</a>` : '';
  let out = put(html, /<title>[^<]*<\/title>/, `<title>${escape(title)} – Lessons – Bredbord</title>`);
  out = put(
    out,
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/,
    `<meta name="description" content="${escape(`${goal} ${about} A free lesson on a 3D breadboard in your browser.`)}" />`,
  );
  out = put(out, /<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${ADDRESS}/${id}" />`);
  return withMain(
    out,
    `      <p class="muted"><a href="/lessons">All lessons</a></p>
      <h1>${escape(title)}</h1>
      <p>${escape(goal)}</p>
      <p>${escape(about)}</p>
      <p class="muted">Lesson ${at + 1} of ${LESSONS.length}. ${steps} steps, about ${minutes} minutes.</p>
      <p><a class="primary" href="/app/?lesson=${id}" data-start="${id}">Start</a></p>
      <p class="muted lesson-next">${[link(LESSONS[at - 1], 'Before'), link(LESSONS[at + 1], 'Next')].filter(Boolean).join('\n        ')}</p>`,
  );
}
