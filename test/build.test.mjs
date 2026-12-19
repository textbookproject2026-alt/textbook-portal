/**
 * The rule under test, above all others (PORTAL-CUTOVER §5c): the build must
 * never fail because one book's entry is odd. That is invisible by eye — the
 * registry is well-formed today — so it is pinned here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { selectBooks, renderPage, escapeHtml, BuildError, STATUS_LABELS, FONTS_HREF, GUIDE_URL, graphSummary } from '../scripts/build.mjs';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

const liveBook = () => ({
  slug: 'social-research-methods',
  status: 'live',
  title: 'Education Tool Project 2026',
  summary: 'An open-access textbook on ontology and social research methods.',
  maintainer: { name: 'Brandon', github: 'textbookproject2026-alt' },
  site: { domain: 'social-research-methods.confused4now.org' },
  editions: { template_preview: 'https://textbook-edition-template.pages.dev' },
});

const previewBook = () => ({
  slug: 'platform-test-book',
  status: 'preview',
  title: 'Platform test book',
  summary: 'A throwaway book used to test the shared services with two books. Not for readers.',
  maintainer: { name: 'Platform test', github: 'dept-coordinator-test' },
  site: { domain: 'platform-test-book.pages.dev' },
  editions: null,
});

const registry = (...books) => ({ schema_version: 1, platform: {}, books });
const render = (reg) => renderPage({ books: selectBooks(reg).listed, sha: 'a'.repeat(40), css });

/* --- what gets listed --------------------------------------------------- */

test('lists live and preview books that have a domain', () => {
  const { listed, skipped } = selectBooks(registry(liveBook(), previewBook()));
  assert.deepEqual(listed.map((b) => b.slug), ['social-research-methods', 'platform-test-book']);
  assert.deepEqual(skipped, []);
});

test('live books sort before preview, whatever order the registry has them in', () => {
  const { listed } = selectBooks(registry(previewBook(), liveBook()));
  assert.deepEqual(listed.map((b) => b.status), ['live', 'preview']);
});

test('a retired book is never listed, and is not a warning', () => {
  const retired = { ...liveBook(), slug: 'gone', status: 'retired' };
  const { listed, skipped } = selectBooks(registry(liveBook(), retired));
  assert.deepEqual(listed.map((b) => b.slug), ['social-research-methods']);
  assert.deepEqual(skipped, []);
});

test('a listed: false book appears nowhere: not in the list, the graph, topics, authors or recent changes', () => {
  const guide = { ...liveBook(), slug: 'author-guide', title: 'Author guide', site: { domain: 'guide.confused4now.org' }, listed: false };
  const { listed, skipped } = selectBooks(registry(liveBook(), guide));
  assert.deepEqual(listed.map((b) => b.slug), ['social-research-methods']);
  assert.deepEqual(skipped, []);
  const catalogs = new Map([['author-guide', { pages: [{ path: '/', title: 'Author guide', tags: ['authors-only-tag'], concept: false, links: [] }], recent: [{ path: '/', date: '2026-10-06' }] }]]);
  const html = renderPage({ books: listed, sha: 'a'.repeat(40), css, catalogs });
  const withoutGuideLinks = html.replaceAll('<a href="https://guide.confused4now.org">Guide for authors</a>', '');
  assert.ok(!withoutGuideLinks.includes('guide.confused4now.org') && !html.includes('Author guide') && !html.includes('authors-only-tag'));
});

test('a book with a null domain is skipped, not rendered as a dead link', () => {
  const noDomain = { ...previewBook(), slug: 'unbound', site: { domain: null } };
  const { listed, skipped } = selectBooks(registry(liveBook(), noDomain));
  assert.deepEqual(listed.map((b) => b.slug), ['social-research-methods']);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0].reason, /site\.domain/);
});

/* --- the hard rule ------------------------------------------------------ */

for (const [name, book] of [
  ['no slug', { ...previewBook(), slug: null }],
  ['no title', { ...previewBook(), title: '' }],
  ['no summary', { ...previewBook(), summary: '   ' }],
  ['an unknown status', { ...previewBook(), status: 'archived' }],
  ['a domain with a scheme', { ...previewBook(), site: { domain: 'https://x.example' } }],
  ['a domain with a path', { ...previewBook(), site: { domain: 'x.example/book' } }],
  ['no site object', { ...previewBook(), site: undefined }],
  ['a wholly empty object', {}],
  ['null', null],
]) {
  test(`one book with ${name} is skipped, and the rest still build`, () => {
    const { listed, skipped } = selectBooks(registry(liveBook(), book));
    assert.deepEqual(listed.map((b) => b.slug), ['social-research-methods']);
    assert.equal(skipped.length, 1, 'the odd book should be reported, not silently dropped');
    const html = renderPage({ books: listed, sha: 'a'.repeat(40), css });
    assert.match(html, /Education Tool Project 2026/);
  });
}

test('a broken optional field costs the book its extra, never its place in the list', () => {
  const odd = { ...liveBook(), maintainer: null, editions: { template_preview: 'javascript:alert(1)' } };
  const { listed, skipped } = selectBooks(registry(odd));
  assert.deepEqual(skipped, []);
  assert.equal(listed[0].maintainer, null);
  assert.equal(listed[0].templatePreview, null);
  assert.doesNotMatch(render(registry(odd)), /javascript:/);
});

/* --- when the build SHOULD fail ----------------------------------------- */

test('an unknown schema_version fails the build rather than guessing', () => {
  assert.throws(() => selectBooks({ schema_version: 2, books: [liveBook()] }), BuildError);
});

test('a registry with nothing listable fails the build rather than publishing an empty page', () => {
  assert.throws(() => selectBooks(registry({ ...liveBook(), status: 'retired' })), /would be empty/);
  assert.throws(() => selectBooks(registry()), /would be empty/);
});

test('the failure names the books it skipped, so the cause is in the build log', () => {
  assert.throws(() => selectBooks(registry({ slug: 'broken', status: 'live', site: {} })), /broken/);
});

/* --- rendering ---------------------------------------------------------- */

test('a preview book appears nowhere on the page, and a live book carries no badge', () => {
  // The page body only: the inlined stylesheet's header names platform-test-book as a source.
  const body = render(registry(liveBook(), previewBook())).split('<main>')[1];
  assert.doesNotMatch(body, /platform-test-book|Platform test book/);
  assert.doesNotMatch(body, /Not for readers|section--preview/);
  assert.doesNotMatch(body, /class="badge"/);
});

test('a live book links to its own https address', () => {
  const html = render(registry(liveBook(), previewBook()));
  assert.match(html, /href="https:\/\/social-research-methods\.confused4now\.org"/);
});

test('the page carries the registry SHA it was built from', () => {
  assert.match(render(registry(liveBook())), new RegExp('a'.repeat(40)));
});

test('registry text is escaped, not interpolated', () => {
  const nasty = { ...liveBook(), title: '<script>alert(1)</script>', summary: 'Tom & "Jerry"' };
  const html = render(registry(nasty));
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Tom &amp; &quot;Jerry&quot;/);
  assert.equal(escapeHtml(`<&>"'`), '&lt;&amp;&gt;&quot;&#39;');
});

test('the heading is singular when there is only one live book', () => {
  assert.match(render(registry(liveBook())), /The book<\/h2>/);
  assert.match(render(registry(liveBook(), { ...liveBook(), slug: 'two' })), /The books<\/h2>/);
});

test('the stylesheet is inlined; the only stylesheet URL is the fonts, from this site', () => {
  const html = render(registry(liveBook()));
  assert.match(html, /--portal-accent/);
  const links = [...html.matchAll(/<link[^>]+stylesheet[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual(links, [`<link rel="stylesheet" href="${FONTS_HREF}">`]);
  assert.equal(FONTS_HREF, '/fonts/fonts.css');
  assert.doesNotMatch(html, /fonts\.(googleapis|gstatic)\.com/);
  assert.match(html, /<link rel="preload" href="\/fonts\/source-sans-3-latin-wght-normal\.woff2" as="font" type="font\/woff2" crossorigin>/);
});

test('dark mode: the saved choice is applied in <head>, and the tokens exist for both themes', () => {
  const html = render(registry(liveBook()));
  const head = html.split('<body>')[0];
  assert.match(head, /localStorage\.getItem\("theme"\)/);
  assert.match(head, /:root\[data-theme="dark"\]/);
  assert.match(head, /prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)/);
  assert.match(html, /class="icon-btn theme-toggle"/);
});

test('only live and preview are listable statuses', () => {
  assert.deepEqual(Object.keys(STATUS_LABELS).sort(), ['live', 'preview']);
});

/* --- catalogs: key words, recent changes, authors, topics ---------------- */

import { readCatalog, keywords, recentChanges, authors, pageUrl, catalogUrl, fetchCatalogs, topicSlots, TOPIC_SLOTS } from '../scripts/catalog.mjs';
import { layout, VIEW } from '../scripts/graph.mjs';

const builderBook = () => ({
  ...liveBook(),
  site: {
    domain: 'social-research-methods.confused4now.org',
    host: { kind: 'static', provider: 'cloudflare-pages', project: 'social-research-methods', builder: 'quartz-book' },
  },
});

const catalog = (over = {}) => ({
  version: 1,
  slug: 'social-research-methods',
  book_commit: 'c'.repeat(40),
  authors: [],
  pages: [
    { path: '/', source: 'index.md', title: 'Home', tags: [], concept: false, authors: [], links: ['/chapters/Definitions/Emergence', '/chapters/Definitions/Monism'] },
    { path: '/chapters/chapter-03', source: 'chapters/chapter-03.md', title: 'Chapter 3', tags: ['ontology'], concept: false, authors: [], links: ['/chapters/Definitions/Emergence', '/chapters/Definitions/Monism'] },
    { path: '/chapters/Definitions/Emergence', source: 'chapters/Definitions/Emergence.md', title: 'Emergence', tags: [], concept: true, authors: [], links: [] },
    { path: '/chapters/Definitions/Monism', source: 'chapters/Definitions/Monism.md', title: 'Monism', tags: ['ontology'], concept: true, authors: [], links: [] },
  ],
  recent: [
    { date: '2026-09-01T10:00:00+02:00', path: '/chapters/Definitions/Emergence', change: 'updated' },
    { date: '2026-09-01T10:00:00+02:00', path: '/chapters/Definitions/Monism', change: 'updated' },
    { date: '2026-09-20T10:00:00+02:00', path: '/chapters/chapter-03', change: 'added' },
    { date: 'not a date', path: '/chapters/chapter-03', change: 'added' },
    { date: '2026-09-21T10:00:00+02:00', path: '/nowhere', change: 'added' },
  ],
  ...over,
});

const withCatalog = (over) => {
  const { listed } = selectBooks(registry(builderBook(), previewBook()));
  return { listed, catalogs: new Map([['social-research-methods', readCatalog(catalog(over), 'social-research-methods')]]) };
};

test('the catalog is read from the Pages project, and only for builder books', () => {
  assert.equal(catalogUrl(builderBook()), 'https://social-research-methods.pages.dev/.well-known/textbook-catalog.json');
  assert.equal(catalogUrl(liveBook()), null);
  assert.equal(catalogUrl(previewBook()), null);
});

test('a catalog of the wrong version or book is refused; odd entries inside it are dropped', () => {
  assert.throws(() => readCatalog(catalog({ version: 2 }), 'social-research-methods'), /version/);
  assert.throws(() => readCatalog(catalog(), 'another-book'), /catalog, not/);
  const c = readCatalog(catalog({ pages: [...catalog().pages, { path: 'javascript:x', title: 'x' }, null] }), 'social-research-methods');
  assert.equal(c.pages.length, 4);
  assert.equal(c.recent.length, 3, 'unparseable dates and unknown pages are dropped');
});

test('a catalog that fails to load costs the book its extras, never the build', async () => {
  const { listed } = selectBooks(registry(builderBook()));
  const failing = async () => ({ ok: false, status: 404, text: async () => '' });
  const { catalogs, warnings } = await fetchCatalogs(listed, { fetchImpl: failing });
  assert.equal(catalogs.size, 0);
  assert.match(warnings[0], /404/);
  const html = renderPage({ books: listed, sha: 'a'.repeat(40), css, catalogs });
  assert.match(html, /Education Tool Project 2026/);
  assert.doesNotMatch(html, /id="keywords"/);
});

test('key words: tags and concepts, linked by the pages they share; the home page does not count', () => {
  const { listed, catalogs } = withCatalog();
  const kw = keywords(listed, catalogs);
  assert.deepEqual(kw.nodes.map((n) => [n.label, n.kind]), [['Emergence', 'concept'], ['Monism', 'concept'], ['ontology', 'tag']]);
  const emergence = kw.nodes.find((n) => n.label === 'Emergence');
  assert.deepEqual(emergence.pages.map((p) => p.title), ['Emergence', 'Chapter 3'], 'its own page first; not Home');
  const w = (a, b) => kw.edges.find((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a))?.weight ?? 0;
  assert.equal(w('emergence', 'monism'), 1);
  assert.equal(w('monism', 'ontology'), 2, 'chapter 3, and Monism tagged ontology');
});

test('key words carry a topic, their authors and books, for colour and the filters', () => {
  const pages = catalog().pages.map((p) => ({ ...p }));
  pages[1].topic = 'Ontology'; // Chapter 3
  pages[1].authors = ['A. Author'];
  pages[2].topic = 'Emergence studies'; // the Emergence concept page itself
  pages[3].topic = 'ontology'; // Monism, spelt differently
  const { listed, catalogs } = withCatalog({ pages, authors: ['Brandon Sommer'] });
  const kw = keywords(listed, catalogs);
  const by = (label) => kw.nodes.find((n) => n.label === label);
  assert.equal(by('Emergence').topic, 'Emergence studies', 'a concept takes its own page\'s topic');
  assert.equal(by('ontology').topic, 'Ontology', 'a tag takes the topic most of its pages share');
  assert.deepEqual(by('ontology').authors, ['A. Author', 'Brandon Sommer'], 'page authors, else the book\'s');
  assert.deepEqual(by('Monism').bookSlugs, ['social-research-methods']);
  const slots = topicSlots(kw.nodes);
  assert.deepEqual(slots.map((t) => [t.label, t.slot]), [['Ontology', 0], ['Emergence studies', 1]]);
  // An older catalog has no topics: nothing breaks, everything is "Other".
  const old = withCatalog();
  assert.ok(keywords(old.listed, old.catalogs).nodes.every((n) => n.topic === null));
});

test('topics past the last colour slot are Other, never a new colour', () => {
  const nodes = Array.from({ length: TOPIC_SLOTS + 3 }, (_, i) => ({ topic: `T${String(i).padStart(2, '0')}` }));
  assert.equal(topicSlots(nodes).length, TOPIC_SLOTS);
});

test('the graph is coloured by topic and carries its filters', () => {
  const pages = catalog().pages.map((p) => ({ ...p }));
  pages[3].topic = 'Ontology'; // Monism; Chapter 3 and Emergence have none
  pages[2].authors = ['A. Author'];
  const { listed, catalogs } = withCatalog({ pages });
  const html = renderPage({ books: listed, sha: 'a'.repeat(40), css, catalogs });
  const node = (label) => html.match(new RegExp(`<a class="kw-node[^>]*data-label="${label}"[^>]*>`))[0];
  assert.match(node('Monism'), /data-t="0"/);
  assert.match(node('Emergence'), /data-t="other"/, 'no topic of its own, and its pages have none');
  assert.match(node('Emergence'), /data-authors="\[&quot;A\. Author&quot;,&quot;Brandon&quot;\]"/);
  assert.match(html, /<select data-filter="topic">.*<option value="0">Ontology<\/option><option value="other">Other<\/option>/);
  assert.match(html, /<select data-filter="author">/);
  assert.doesNotMatch(html, /data-filter="book"/, 'one live book: no book filter');
  assert.match(html, /<ul class="kw-topics"[^>]*><li><button type="button" data-t="0" disabled>/);
});

test('recent changes: one row per book per day, newest first', () => {
  const { listed, catalogs } = withCatalog();
  const rows = recentChanges(listed, catalogs);
  assert.deepEqual(rows.map((r) => [r.date.slice(0, 10), r.change, r.pages.length]), [
    ['2026-09-20', 'added', 1],
    ['2026-09-01', 'updated', 2],
  ]);
});

test('authors: the catalog\'s, else the maintainer; preview books never feed reader sections', () => {
  const { listed, catalogs } = withCatalog();
  assert.deepEqual(authors(listed, catalogs).map((a) => a.name), ['Brandon']);
  const named = withCatalog({ authors: ['Brandon Sommer', 'A. Co-Author'] });
  assert.deepEqual(authors(named.listed, named.catalogs).map((a) => a.name), ['A. Co-Author', 'Brandon Sommer']);
  const html = renderPage({ books: listed, sha: 'a'.repeat(40), css, catalogs });
  assert.doesNotMatch(html.split('<main>')[1], /platform-test-book/);
});

test('a book still on Obsidian Publish gets Publish addresses for its pages', () => {
  const book = { url: 'https://x.example', host: 'obsidian-publish' };
  assert.equal(pageUrl(book, { path: '/chapters/Definitions/The-Three-Domains', source: 'chapters/Definitions/The Three Domains.md' }),
    'https://x.example/chapters/Definitions/The+Three+Domains');
  assert.equal(pageUrl({ ...book, host: 'static' }, { path: '/chapters/Definitions/The-Three-Domains' }),
    'https://x.example/chapters/Definitions/The-Three-Domains');
});

test('the page: all four new sections, a graph that works without script, and still two files', () => {
  const { listed, catalogs } = withCatalog();
  const js = readFileSync(new URL('../src/portal.js', import.meta.url), 'utf8');
  const html = renderPage({ books: listed, sha: 'a'.repeat(40), css, js, catalogs });
  for (const id of ['books', 'keywords', 'recent', 'authors', 'topics']) assert.match(html, new RegExp(`id="${id}"`));
  // Every node is a link into the topic index, and every target exists.
  const targets = [...html.matchAll(/class="kw-node[^"]*" href="#(topic-[a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.equal(targets.length, 3);
  for (const t of targets) assert.match(html, new RegExp(`<li class="topic" id="${t}"`));
  assert.match(html, /#ontology/);
  // Inlined: no script, and no same-origin stylesheet but the fonts' (/fonts/ is outside
  // the apex redirect rule's paths, README "Book one's old links"; /static/ is not).
  assert.doesNotMatch(html, /<script[^>]+src=/);
  assert.doesNotMatch(html, /<link[^>]+stylesheet[^>]+href="\/(?!fonts\/)/);
  // The topic list links into the index, like the graph's nodes.
  for (const t of targets) assert.match(html, new RegExp(`<li data-label="[^"]*"><a href="#${t}">`));
});

test('catalog text is escaped too', () => {
  const nasty = catalog();
  nasty.pages[2].title = '<img src=x onerror=alert(1)>';
  const { listed } = selectBooks(registry(builderBook()));
  const catalogs = new Map([['social-research-methods', readCatalog(nasty, 'social-research-methods')]]);
  const html = renderPage({ books: listed, sha: 'a'.repeat(40), css, catalogs });
  assert.doesNotMatch(html, /<img src=x/);
});

test('the graph layout is deterministic and inside the view', () => {
  const { listed, catalogs } = withCatalog();
  const kw = keywords(listed, catalogs);
  const a = layout(kw);
  assert.deepEqual(a, layout(kw));
  for (const n of a) {
    assert.ok(n.x >= 0 && n.x <= VIEW.width && n.y >= 0 && n.y <= VIEW.height, `${n.label} at ${n.x},${n.y}`);
  }
});

/* --- publish your textbook here ----------------------------------------- */

import { requestEndpointOf } from '../scripts/build.mjs';

test('the request endpoint is the suggest-edit endpoint\'s sibling, or nothing', () => {
  const reg = (e) => ({ platform: { suggest_edit_endpoint: e } });
  assert.equal(requestEndpointOf(reg('https://fn.vercel.app/api/suggest-edit')), 'https://fn.vercel.app/api/request-book');
  assert.equal(requestEndpointOf(reg('https://fn.vercel.app/other')), null);
  assert.equal(requestEndpointOf(reg('http://fn.vercel.app/api/suggest-edit')), null);
  assert.equal(requestEndpointOf({}), null);
});

test('the request form is rendered with its endpoint, and left out without one', () => {
  const books = selectBooks(registry(liveBook())).listed;
  const withForm = renderPage({ books, sha: 'a'.repeat(40), css, requestEndpoint: 'https://fn.vercel.app/api/request-book', contact: 'hello@example.org' });
  assert.match(withForm, /id="publish"/);
  assert.match(withForm, /data-endpoint="https:\/\/fn\.vercel\.app\/api\/request-book"/);
  assert.match(withForm, /name="website"/); // honeypot
  assert.match(withForm, /mailto:hello@example\.org/);
  assert.match(withForm, /href="#publish"/);
  const without = renderPage({ books, sha: 'a'.repeat(40), css });
  assert.doesNotMatch(without, /id="publish"/);
});

test('a test book (sandbox: true) appears nowhere: not in the list, the graph, topics, authors or recent changes', () => {
  const t = { ...liveBook(), slug: 'test-smoke', title: 'Smoke', site: { domain: 'test-smoke.confused4now.org' }, sandbox: true };
  const { listed, skipped } = selectBooks(registry(liveBook(), t));
  assert.deepEqual(listed.map((b) => b.slug), ['social-research-methods']);
  assert.deepEqual(skipped, []);
  const html = renderPage({ books: listed, sha: 'a'.repeat(40), css });
  assert.doesNotMatch(html, /test-smoke|Smoke/);
});

/* --- analytics ----------------------------------------------------------- */

import { analyticsOf } from '../scripts/build.mjs';

test('the platform\'s Plausible site, counted only on the portal\'s own domain (D19)', () => {
  const src = 'https://plausible.io/js/pa-abc.js';
  const reg = (plausible, domain = 'portal.example') => ({
    platform: { portal: { domain }, analytics: { plausible } },
  });
  const site = { script_src: src, site: 'portal.example', dashboard_public: true };
  assert.deepEqual(analyticsOf(reg(site)), { src, domain: 'portal.example' });
  assert.equal(analyticsOf(reg(null)), null);
  assert.equal(analyticsOf({ platform: {} }), null);
  assert.equal(analyticsOf(reg({ ...site, script_src: 'https://evil.example/js/pa-abc.js' })), null);
  assert.equal(analyticsOf(reg(site, '')), null);

  const books = selectBooks(registry(liveBook())).listed;
  const html = renderPage({ books, sha: 'a'.repeat(40), css, analytics: analyticsOf(reg(site)) });
  const head = html.slice(0, html.indexOf('</head>'));
  assert.match(head, /location\.hostname !== "portal\.example"\) return/);
  assert.ok(head.includes(JSON.stringify(src)));
  assert.doesNotMatch(renderPage({ books, sha: 'a'.repeat(40), css }), /plausible/);
});

test('landing order: nav in the header; about with its fold-outs and the graph, books, recent beside topics and authors, the index, the form', () => {
  const { listed, catalogs } = withCatalog();
  const body = renderPage({ books: listed, sha: 'a'.repeat(40), css, catalogs, requestEndpoint: 'https://fn.vercel.app/api/request-book' }).split('<main>')[1];
  const at = (s) => body.indexOf(s);
  assert.ok(at('class="jump"') > at('<h1 ') && at('class="jump"') < at('</header>'), 'the section nav is in the header');
  assert.ok(at('class="section section--about"') < at('class="about-folds"'));
  assert.ok(at('class="about-folds"') < at('id="keywords"'), 'the graph is the box beside the about text');
  assert.ok(at('id="keywords"') < at('id="books"'));
  assert.deepEqual([...body.matchAll(/<details class="about-more">\s*<summary>([^<]+)</g)].map((m) => m[1]),
    ['Read more', 'How to contribute', 'Why Confused for Now?']);
  assert.ok(at('id="books"') < at('id="recent"'));
  assert.ok(at('id="recent"') < at('id="topics"') && at('id="topics"') < at('id="authors"'), 'topics and authors share the column beside recent');
  assert.ok(at('id="authors"') < at('id="topic-index"') && at('id="topic-index"') < at('id="publish"'));
  assert.equal((body.match(/<h1[ >]/g) ?? []).length, 1);
  assert.match(body, /<a href="#books">The books?<\/a><a href="#recent">Recent<\/a><a href="#topics">Topics<\/a><a href="#publish">Publish a book<\/a>/);
});

test('the page names the portal commit it was built from, apart from the registry SHA', () => {
  const listed = selectBooks({ schema_version: 1, books: [liveBook()] }).listed;
  const built = renderPage({ books: listed, sha: 'a'.repeat(40), portalSha: 'b'.repeat(40), css });
  assert.match(built, new RegExp(`<meta name="portal-version" content="${'b'.repeat(40)}">`));
  assert.match(built, new RegExp(`from registry ${'a'.repeat(40)}`));
  // A build outside Pages can never be mistaken for a deploy.
  assert.match(renderPage({ books: listed, sha: 'local', css }), /<meta name="portal-version" content="local">/);
});

test('header: the logo links home, top left, inline so it takes the text colour; the h1 stays, visually hidden', () => {
  const { listed } = withCatalog();
  const header = renderPage({ books: listed, sha: 'a'.repeat(40), css }).split('<header class="masthead">')[1].split('</header>')[0];
  const logo = header.match(/^\s*(<div class="wrap">\s*)?<a class="home" href="\/" aria-label="Confused for Now \(home\)"><svg aria-hidden="true" focusable="false" [^>]*fill="currentColor"/);
  assert.ok(logo, 'the logo link is the first thing in the header');
  assert.doesNotMatch(header, /<img/);
  assert.match(header, /<h1 class="sr-only">Confused for Now<\/h1>/);
  assert.match(css, /\.sr-only \{[^}]*clip: rect\(0, 0, 0, 0\)/);
});

test('jump links clear the masthead: portal.js sets scroll-padding-top from its height', async () => {
  const { runInNewContext } = await import('node:vm');
  const js = readFileSync(new URL('../src/portal.js', import.meta.url), 'utf8');
  const masthead = { getBoundingClientRect: () => ({ height: 146.2 }) };
  const root = { style: {} };
  let observed = null;
  const document = {
    documentElement: root,
    querySelector: (s) => (s === '.masthead' ? masthead : null),
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  const window = { ResizeObserver: true };
  runInNewContext(js, {
    window, document, location: { hash: '' },
    ResizeObserver: function (fn) { this.observe = (el) => { observed = [el, fn]; }; },
  });
  assert.equal(root.style.scrollPaddingTop, '159px');
  assert.equal(observed[0], masthead);
  masthead.getBoundingClientRect = () => ({ height: 103 });
  observed[1]();
  assert.equal(root.style.scrollPaddingTop, '115px');
});

test('the css gives .topic no scroll-margin-top (it would stack on the padding)', () => {
  assert.doesNotMatch(css, /\.topic\s*\{[^}]*scroll-margin-top/);
  assert.match(css, /html \{[^}]*scroll-padding-top: 7\.5rem/);
});

test('"Guide for authors" links the guide in the footer and beside the request form', () => {
  const html = renderPage({ books: selectBooks(registry(liveBook())).listed, sha: 'a'.repeat(40), css, requestEndpoint: 'https://fn.example/api/request-book' });
  const links = html.match(new RegExp(`<a href="${GUIDE_URL}">Guide for authors</a>`, 'g')) ?? [];
  assert.equal(links.length, 2);
  assert.ok(html.indexOf('class="rq-guide"') < html.indexOf('class="request-form"'), 'the guide line comes before the form');
});

// --- 9 Oct day run: type, statistics, privacy ------------------------------------------
import { statsOf, statsFor, TYPE_LABELS } from '../scripts/build.mjs';

test('each card says what kind of text it is; absent or unknown is a book; the filter offers every kind', () => {
  const paper = { ...liveBook(), slug: 'a-paper', type: 'paper', site: { domain: 'a-paper.confused4now.org' } };
  const odd = { ...liveBook(), slug: 'odd', type: 'thesis', site: { domain: 'odd.confused4now.org' } };
  const html = renderPage({ books: selectBooks(registry(liveBook(), paper, odd)).listed, sha: 'a'.repeat(40), css });
  assert.match(html, /<li class="result" data-type="book">\s*<p class="badges"><span class="type-badge">Book<\/span>/);
  assert.match(html, /<li class="result" data-type="paper">\s*<p class="badges"><span class="type-badge">Paper<\/span>/);
  assert.equal((html.match(/data-type="book"/g) ?? []).length, 2, 'an unknown type is shown as a book');
  for (const l of Object.values(TYPE_LABELS)) assert.match(html, new RegExp(`<option value="[a-z]+">${l}s</option>`));
  assert.match(html, /<label class="type-filter" hidden>/);
});

test('statistics: the public dashboard; Book statistics on live cards, Platform statistics in the footer', () => {
  const p = { script_src: 'https://plausible.io/js/pa-x.js', site: 'confused4now.org', dashboard_public: true };
  const reg = (plausible) => ({ platform: { analytics: { plausible } } });
  assert.equal(statsOf(reg(p)), 'https://plausible.io/confused4now.org');
  assert.equal(statsOf(reg({ ...p, dashboard_public: false })), null);
  assert.equal(statsFor('https://plausible.io/share/x?auth=k', 'b.example'), 'https://plausible.io/share/x?auth=k&f=is,hostname,b.example');
  const stats = 'https://plausible.io/confused4now.org';
  const html = renderPage({ books: selectBooks(registry(liveBook(), previewBook())).listed, sha: 'a'.repeat(40), css, stats });
  assert.match(html, /<a href="https:\/\/plausible\.io\/confused4now\.org\?f=is,hostname,social-research-methods\.confused4now\.org">Book statistics<\/a>/);
  assert.match(html, /<footer[\s\S]*<a href="https:\/\/plausible\.io\/confused4now\.org">Platform statistics<\/a>/);
  assert.doesNotMatch(renderPage({ books: selectBooks(registry(liveBook())).listed, sha: 'a'.repeat(40), css }), /statistics/);
});

test('privacy: its own page, linked from the footer; not a section of the landing page any more', () => {
  const html = renderPage({ books: selectBooks(registry(liveBook())).listed, sha: 'a'.repeat(40), css });
  assert.doesNotMatch(html, /section--privacy/);
  assert.match(html, /<footer[\s\S]*<a href="\/privacy">Privacy<\/a>/);
  const page = renderPrivacyPage({ css });
  for (const h of ['Reader settings, in this browser', 'Margin comments (Hypothes.is)', 'The author site: your email address and your name', 'How your contributions are handled']) assert.ok(page.includes(h), h);
  // Batch 2b: what is stored for the people on a book, why, by whom, and for how long.
  for (const s of ['<strong>Email address</strong>', '<strong>Display name</strong>', 'resend.com', 'deleted from the author site at once', 'CC BY-SA', 'id="contributions"', 'No email address is asked for or kept', 'Follow your suggestion', 'Neither stores your IP address', 'Neither the API nor the author site writes IP addresses to its logs', '20 sign-in links an hour', 'mailto:hello@confused4now.org']) assert.ok(page.includes(s), s);
  const js = readFileSync(new URL('../src/portal.js', import.meta.url), 'utf8');
  assert.match(js, /location\.hash === '#privacy'\) location\.replace\('\/privacy'\)/);
});

test('the request form asks what kind of text it is', () => {
  const html = renderPage({ books: selectBooks(registry(liveBook())).listed, sha: 'a'.repeat(40), css, requestEndpoint: 'https://fn.vercel.app/api/request-book' });
  assert.match(html, /<select id="rq-type" name="type"><option value="book">Book<\/option><option value="paper">Paper<\/option><option value="report">Report<\/option><option value="article">Article<\/option><\/select>/);
});

import { renderPrivacyPage } from '../scripts/build.mjs';
test('/privacy: the statement as its own page, with the portal masthead and the statistics link', () => {
  const html = renderPrivacyPage({ css, stats: 'https://plausible.io/confused4now.org' });
  assert.match(html, /<title>Privacy — Confused for Now<\/title>/);
  assert.match(html, /<section class="section section--privacy" id="privacy"/);
  assert.match(html, /<a class="home" href="\/"/);
  assert.match(html, /<a href="https:\/\/plausible\.io\/confused4now\.org">Platform statistics<\/a>/);
});

/* ---- The graph across many books: one bad book never costs the others ---- */

const bookAt = (slug, status = 'live') => ({
  ...builderBook(),
  slug,
  title: `Book ${slug}`,
  status,
  site: { domain: `${slug}.confused4now.org`, host: { kind: 'static', provider: 'cloudflare-pages', project: slug, builder: 'quartz-book' } },
});
const catalogOf = (slug, pages) => readCatalog({ ...catalog(), slug, pages, recent: [] }, slug);
const tagged = (slug) =>
  catalogOf(slug, [
    { path: '/a', source: 'a.md', title: 'A', tags: ['agency', 'structure'], concept: false, authors: [], topic: 'Sociology', links: [] },
    { path: '/b', source: 'b.md', title: 'B', tags: ['structure'], concept: false, authors: [], links: [] },
  ]);
const nodesIn = (html) => (html.match(/<a class="kw-node[ "]/g) ?? []).length;

test('the graph: a retired book and a book without a catalog are skipped; the rest are drawn, with their filters', () => {
  const { listed } = selectBooks(registry(bookAt('one'), bookAt('two'), bookAt('gone', 'retired'), bookAt('no-catalog')));
  const catalogs = new Map([
    ['one', tagged('one')],
    ['two', catalogOf('two', [{ path: '/c/emergence', source: 'c/Emergence.md', title: 'Emergence', tags: ['ontology'], concept: true, authors: ['T. Wo'], links: [] }])],
    ['gone', tagged('gone')],
  ]);
  const html = renderPage({ books: listed, sha: 'a'.repeat(40), css, catalogs });
  assert.equal(nodesIn(html), 4, 'agency, structure, ontology, emergence');
  assert.match(html, /<meta name="portal-graph" content="keywords=4 nodes=4">/);
  assert.match(html, /data-filter="topic"/);
  assert.match(html, /data-filter="author"/);
  assert.match(html, /<select data-filter="book">.*Book one.*Book two/s);
  assert.doesNotMatch(html.split('class="kw-graph"')[1].split('</svg>')[0], /gone|no-catalog/);
});

test('a book whose catalog breaks the key words is skipped whole and logged; the other books keep theirs', () => {
  const { listed } = selectBooks(registry(bookAt('one'), bookAt('broken')));
  const broken = tagged('broken');
  Object.defineProperty(broken, 'pages', { get() { throw new Error('bad pages'); } });
  const warn = console.warn;
  const warned = [];
  console.warn = (m) => warned.push(m);
  let kw;
  try {
    kw = keywords(listed, new Map([['one', tagged('one')], ['broken', broken]]));
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(warned, ['build: WARNING broken: key words not used — bad pages']);
  assert.deepEqual(kw.nodes.map((n) => [n.label, n.bookSlugs]), [['agency', ['one']], ['structure', ['one']]]);
});

test('fewer than two key words: no graph, and the page and the build log say why', () => {
  const { listed } = selectBooks(registry(bookAt('one'), bookAt('two')));
  const catalogs = new Map([
    ['one', catalogOf('one', [{ path: '/x', source: 'x.md', title: 'X', tags: [], concept: false, authors: [], links: [] }])],
    ['two', catalogOf('two', [{ path: '/c/e', source: 'c/E.md', title: 'Example concept', tags: [], concept: true, authors: [], links: [] }])],
  ]);
  const html = renderPage({ books: listed, sha: 'a'.repeat(40), css, catalogs });
  assert.equal(nodesIn(html), 0);
  assert.match(html, /<meta name="portal-graph" content="keywords=1 nodes=0">/);
  assert.equal(
    graphSummary(listed, catalogs),
    'WARNING no key-word graph: the live books have 1 key word between them (2 needed: tags, or concept pages) (one 0, two 1)',
  );
});

test('scripts/check-graph.mjs: fails on a graph that draws nothing it should, warns when there is nothing to draw', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(`${tmpdir()}/graph-`);
  const run = (page) => {
    writeFileSync(`${dir}/i.html`, page);
    try {
      return { code: 0, out: execFileSync('node', [new URL('../scripts/check-graph.mjs', import.meta.url).pathname, `${dir}/i.html`], { encoding: 'utf8' }) };
    } catch (e) {
      return { code: e.status, out: e.stdout };
    }
  };
  const node = '<a class="kw-node kw-node--tag" href="#x">';
  const box = '<div class="kw-box" id="keywords">';
  assert.equal(run(`<meta name="portal-graph" content="keywords=3 nodes=2">${box}${node}${node}`).code, 0);
  assert.match(run(`<meta name="portal-graph" content="keywords=3 nodes=2">${node}${node}`).out, /::error::.*no graph section/);
  assert.match(run(`<meta name="portal-graph" content="keywords=0 nodes=0">${box}`).out, /::error::.*an empty box/);
  assert.match(run('<meta name="portal-graph" content="keywords=3 nodes=0">').out, /::error::.*drew no nodes/);
  assert.match(run(`<meta name="portal-graph" content="keywords=3 nodes=2">${node}`).out, /::error::.*says 2 graph nodes but draws 1/);
  assert.equal(run('<p>no meta</p>').code, 1);
  const none = run('<meta name="portal-graph" content="keywords=1 nodes=0">');
  assert.equal(none.code, 0);
  assert.match(none.out, /::warning::.*1 key word between them/);
});

test('the first-visit note and /privacy match the books: no Hypothes.is until comments for classes come', async () => {
  const { renderPrivacyPage } = await import('../scripts/build.mjs');
  const js = readFileSync(new URL('../src/portal.js', import.meta.url), 'utf8');
  assert.match(js, /'No tracking cookies\. Margin comments are coming soon for classes\. '/);
  assert.doesNotMatch(js, /provided by Hypothes\.is/);
  const page = renderPrivacyPage({ css, analytics: null, stats: null, portalSha: 'local' });
  assert.match(page, /Margin comments are switched off on the books for now, and Hypothes\.is isn&#39;t loaded at all\. Comments for classes are coming soon\./);
  assert.doesNotMatch(page, /Public annotations|Turn comments off/);
});

/* --- the graph section is there only when there is a graph (check-graph.mjs) --- */

import { checkGraph } from '../scripts/check-graph.mjs';

test('fewer than two key words: no graph section, filters or legend, and check-graph passes', () => {
  const oneConcept = withCatalog({
    pages: [{ path: '/chapters/Definitions/Emergence', source: 'chapters/Definitions/Emergence.md', title: 'Emergence', tags: [], concept: true, authors: [], links: [] }],
  });
  const ep = 'https://fn.example/api/request-book';
  const none = selectBooks(registry(builderBook())).listed;
  for (const html of [renderPage({ books: none, sha: 'a'.repeat(40), css, requestEndpoint: ep }), renderPage({ books: oneConcept.listed, sha: 'a'.repeat(40), css, catalogs: oneConcept.catalogs, requestEndpoint: ep })]) {
    assert.match(html, /<meta name="portal-graph" content="keywords=[01] nodes=0">/);
    assert.doesNotMatch(html, /id="keywords"|class="kw-/, 'no graph box, filters or legend');
    assert.match(html, /class="wrap about-grid about-grid--alone"/, 'the about text takes the full width');
    assert.match(html, /and a place on this page\. Nothing/);
    assert.doesNotMatch(html, /in the key-word graph/, 'no copy promising a graph that is not there');
    assert.equal(checkGraph(html).ok, true);
  }
  // The check itself catches an empty box left behind.
  const leftover = render(registry(builderBook())).replace('</main>', '<div class="kw-box" id="keywords"></div></main>');
  assert.equal(checkGraph(leftover).ok, false);
});

test('two or more key words: the graph section renders with its nodes and filters, and check-graph passes', () => {
  const { listed, catalogs } = withCatalog();
  const html = renderPage({ books: listed, sha: 'a'.repeat(40), css, catalogs, requestEndpoint: 'https://fn.example/api/request-book' });
  const [, k, n] = html.match(/<meta name="portal-graph" content="keywords=(\d+) nodes=(\d+)">/).map(Number);
  assert.ok(k >= 2 && n >= 2, `keywords=${k} nodes=${n}`);
  assert.match(html, /<div class="kw-box" id="keywords">/);
  assert.match(html, /<div class="kw-filters" hidden>/);
  assert.match(html, /in the key-word graph/);
  assert.deepEqual(checkGraph(html), { ok: true, message: `the graph draws ${n} of ${k} key words` });
  assert.equal(checkGraph(html.replace(/<a class="kw-node[^]*?<\/a>/g, '').replace(/nodes=\d+/, 'nodes=0')).ok, false, 'key words and no nodes is a failure');
});

test("the card's type is the book's own (its catalog's metadata.type, from index.md), else the registry's", () => {
  const book = { ...liveBook(), type: 'report' };
  const listed = selectBooks(registry(book)).listed;
  const withType = (type) => new Map([[book.slug, readCatalog({ ...catalog(), slug: book.slug, metadata: { type } }, book.slug)]]);
  const card = (catalogs) => renderPage({ books: listed, sha: 'a'.repeat(40), css, catalogs });
  assert.match(card(withType('paper')), /data-type="paper">\s*<p class="badges"><span class="type-badge">Paper<\/span>/);
  assert.match(card(withType('poem')), /data-type="report">\s*<p class="badges"><span class="type-badge">Report<\/span>/);
  assert.match(card(new Map()), /data-type="report">/);
});

test('donate_url: a PayPal link shows Donate in the footer and the top navigation; empty shows nothing; anything else fails the build', async () => {
  const { donateOf, renderPrivacyPage } = await import('../scripts/build.mjs');
  const reg = (donate_url) => ({ platform: { donate_url } });
  assert.equal(donateOf({ platform: {} }), '');
  assert.equal(donateOf(reg('')), '');
  assert.equal(donateOf(reg('https://paypal.me/confused4now')), 'https://paypal.me/confused4now');
  for (const bad of ['http://www.paypal.com/donate', 'https://paypal.com/x', 'https://www.paypal.com.evil.example/x', 'https://paypal.me/', 'https://example.org/', 'https://paypal.me/x"y', 7]) {
    assert.throws(() => donateOf(reg(bad)), (e) => e instanceof BuildError && /platform\.donate_url .*https:\/\/www\.paypal\.com\//.test(e.message));
  }
  const books = selectBooks(registry(liveBook(), previewBook())).listed;
  const url = 'https://www.paypal.com/donate/?hosted_button_id=X&amp=1';
  const html = renderPage({ books, sha: 'a'.repeat(40), css, donate: url });
  const link = `href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" aria-label="Donate via PayPal (opens in a new tab)">Donate</a>`;
  assert.match(html, /<nav class="jump"[^]*?class="donate-link"[^]*?<\/nav>/);
  assert.ok(html.includes(`<a class="donate-link" ${link}`));
  assert.ok(html.includes(`<a class="donate-btn" ${link}`));
  assert.match(html, /free to read and free to use\. Donations help pay for hosting, domains and the upkeep of the site\./);
  assert.ok(renderPrivacyPage({ css, donate: url }).includes(`<a class="donate-btn" ${link}`));
  for (const page of [renderPage({ books, sha: 'a'.repeat(40), css }), renderPrivacyPage({ css })]) {
    assert.doesNotMatch(page, /class="donate|>Donate<|free to read/);
  }
});

// --- 19 Dec audit: 404, sitemap, nav label, pitch -------------------------------------------
import { renderNotFoundPage, renderSitemap, portalOrigin } from '../scripts/build.mjs';

test('404: its own page in the portal frame, noindex', () => {
  const html = renderNotFoundPage({ css: '' });
  assert.match(html, /<title>Page not found — Confused for Now<\/title>/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /<header class="masthead">/);
  assert.match(html, /<footer class="colophon">/);
  assert.match(html, /<a href="\/">home page<\/a>/);
});

test('sitemap.xml lists the portal\'s pages on its domain', () => {
  const xml = renderSitemap(portalOrigin({ platform: { portal: { domain: 'confused4now.org' } } }));
  assert.match(xml, /<loc>https:\/\/confused4now\.org\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/confused4now\.org\/privacy<\/loc>/);
});

test('the nav names the browse block by what it holds; the pitch promises no margin comments', () => {
  const books = [{ slug: 'a', status: 'live', title: 'A', maintainer: { name: 'Ann' }, site: { domain: 'a.example.org' }, content: { repo: 'o/a' }, licence: 'CC-BY-SA-4.0' }];
  const html = renderPage({ books, sha: 'x', css: '', requestEndpoint: 'https://example.org/api/request' });
  assert.doesNotMatch(html, /<a href="#topics">Topics<\/a>/);
  assert.doesNotMatch(html, /margin comments, reader suggestions/);
});
