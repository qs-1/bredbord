// What /lessons and each lesson's own page say, written into the page as it's built (vite.config.ts), so that a
// search engine or a chat reads it without running anything. How far somebody has got is put in by the page
// itself (lessons-page.ts).

import { LESSONS, type LessonInfo } from '../lessons/list';
import { lessonDrawing } from './lesson-drawings';

const ADDRESS = 'https://bredbord.vercel.app/lessons';

/** A lesson's finished circuit, 480 by 360. */
const picture = (id: string): string => `/lesson-pictures/${id}.jpg`;

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Puts something else in a page, which has to be there: a page that isn't as expected stops the build. */
function put(html: string, what: RegExp, to: string): string {
  if (!what.test(html)) throw new Error(`The page of lessons has no ${what}`);
  return html.replace(what, () => to);
}

const MAIN = /<main[^>]* id="lessons"[^>]*>[\s\S]*?<\/main>/;
const withMain = (html: string, look: string, inside: string): string =>
  put(html, MAIN, `<main class="${look}" id="lessons">\n${inside}\n    </main>`);

/** The page of them all: a card each, numbered, under what they're about. */
export function lessonsPage(html: string): string {
  const card = (lesson: LessonInfo): string => {
    const { id, title, steps } = lesson;
    return `          <li>
            <a href="/lessons/${id}" data-lesson="${id}">
              ${lessonDrawing(id)}
              <b>${LESSONS.indexOf(lesson) + 1}. ${escape(title)}</b>
              <small data-far>${steps.length} steps</small>
            </a>
          </li>`;
  };
  const groups = [...new Set(LESSONS.map((l) => l.group))].map(
    (group) => `      <section>
        <h2>${group}</h2>
        <ol class="lessons">
${LESSONS.filter((l) => l.group === group)
  .map(card)
  .join('\n')}
        </ol>
      </section>`,
  );
  return withMain(
    html,
    'page',
    `      <h1 class="pxh"><svg data-px="Lessons" role="img" aria-label="Lessons"></svg></h1>
${groups.join('\n')}`,
  );
}

/** One lesson's own page, with what its steps are called. */
export function lessonPage(html: string, lesson: LessonInfo): string {
  const { id, title, goal, steps } = lesson;
  const at = LESSONS.indexOf(lesson);
  const link = (l: LessonInfo | undefined, what: string): string =>
    l ? `<a href="/lessons/${l.id}">${what}: ${escape(l.title)}</a>` : '';
  let out = put(html, /<title>[^<]*<\/title>/, `<title>${escape(title)} – Lessons – Bredbord</title>`);
  out = put(
    out,
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/,
    `<meta name="description" content="${escape(`${goal} A free lesson on a 3D breadboard in your browser.`)}" />`,
  );
  // What a chat shows of a link to it.
  const tags = [
    ['og:type', 'website'],
    ['og:site_name', 'Bredbord'],
    ['og:url', `${ADDRESS}/${id}`],
    ['og:title', title],
    ['og:description', goal],
    ['og:image', new URL(picture(id), ADDRESS).href],
    ['og:image:width', '480'],
    ['og:image:height', '360'],
  ].map(([key, value]) => `<meta property="${key}" content="${escape(value)}" />`);
  tags.push('<meta name="twitter:card" content="summary_large_image" />');
  out = put(
    out,
    /<link rel="canonical"[^>]*>/,
    [`<link rel="canonical" href="${ADDRESS}/${id}" />`, ...tags].join('\n    '),
  );
  return withMain(
    out,
    'page prose',
    `      <p class="muted"><a href="/lessons">All lessons</a></p>
      <h1>${at + 1}. ${escape(title)}</h1>
      <img class="lesson-picture" src="${picture(id)}" alt="" width="480" height="360" />
      <ol class="lesson-steps">
${steps.map((step) => `        <li>${escape(step)}</li>`).join('\n')}
      </ol>
      <p><a class="primary" href="/app/?lesson=${id}" data-start="${id}">Start</a></p>
      <p class="muted lesson-next">${[link(LESSONS[at - 1], 'Previous'), link(LESSONS[at + 1], 'Next')].filter(Boolean).join('\n        ')}</p>`,
  );
}
