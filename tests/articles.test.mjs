import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { convert } from "../dist/source/markdown.js";

const site = "https://example.org/blog/";
function article(t, text, name = "my-post.mdx", more = {}) {
  const root = realpathSync(mkdtempSync(tmpdir() + "/omni-article-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, body] of Object.entries({ [name]: text, ...more })) {
    mkdirSync(root + "/" + path.replace(/[^/]*$/, ""), { recursive: true });
    writeFileSync(root + "/" + path, body);
  }
  return { root, run: (path = name) => convert(root, path, site) };
}
const head = "---\nid: a\nslug: a\ntitle: A\n---\n";

test("an article without frontmatter takes its details from the file", (t) => {
  const { run } = article(
    t,
    "# Hello world\n\nFirst line.\n",
    "2026-01-02-My Post.md",
  );
  const { snapshot, warnings } = run();
  assert.equal(snapshot.article.title, "Hello world");
  assert.equal(snapshot.slug, "my-post");
  assert.equal(snapshot.article.canonical_url, site + "my-post");
  assert.equal(snapshot.article.body_markdown, "First line.");
  assert.match(warnings.join("\n"), /my-post/);
  assert.deepEqual(run(), { snapshot, warnings });
});
test("files that share a name keep separate drafts", (t) => {
  const { run } = article(t, "# One\n\nx", "one/index.md", {
    "two/index.md": "# Two\n\nx",
    "one-index.md": "# Three\n\nx",
  });
  const all = ["one/index.md", "two/index.md", "one-index.md"].map(
    (p) => run(p).snapshot,
  );
  assert.equal(new Set(all.map((s) => s.source)).size, 3);
  assert.match(
    article(t, "# A\n\nx", "README.md").run().snapshot.slug,
    /^omni-article-/,
  );
  assert.deepEqual(
    all.map((s) => s.slug),
    ["one", "two", "one-index"],
  );
});
test("ordinary tags are tidied and extra tags are reported", (t) => {
  const { run } = article(
    t,
    "---\nid: a\nslug: a\ntitle: A\ntags: Web Dev, Node.js, webdev, AI, css, html\n---\nx",
  );
  const { snapshot, warnings } = run();
  assert.equal(snapshot.article.tags, "webdev,nodejs,ai,css");
  assert.match(warnings.join("\n"), /html/);
});
test("common MDX converts and says what it changed", (t) => {
  const { run } = article(
    t,
    head +
      'import Tabs from "x"\n\n{/* note */}\n\n<Tabs>\n<Tab label="npm">\n\nRun **this**.\n\n</Tab>\n</Tabs>\n\nPress <kbd>Esc</kbd>{" "}now<br/>then [go](http://localhost:3000) or <a href="mailto:me@example.org">write</a>.\n\n<img src="/shot.png" alt="Shot" />\n\n<Sandpack code={`const a = 1`} />\n',
  );
  const { snapshot, warnings } = run();
  const body = snapshot.article.body_markdown;
  assert.match(body, /^Run \*\*this\*\*\./);
  assert.match(
    body,
    /Press Esc now\\\nthen \[go\]\(http:\/\/localhost:3000\) or \[write\]\(mailto:me@example\.org\)/,
  );
  assert.match(body, /!\[Shot\]\(https:\/\/example\.org\/shot\.png\)/);
  assert.match(body, /```tsx\nconst a = 1\n```/);
  assert.doesNotMatch(body, /import|note|Tabs|kbd/);
  assert.match(warnings.join("\n"), /Line 6.*import/);
  assert.match(warnings.join("\n"), /<Tabs>/);
});
test("harmless HTML in Markdown converts", (t) => {
  const { run } = article(
    t,
    head +
      '<!-- todo -->\n\nPress <kbd>Esc</kbd><br>now.\n\n<img src="https://example.org/a.png" alt="A">\n',
    "a.md",
  );
  const body = run().snapshot.article.body_markdown;
  assert.equal(body, "Press Esc\\\nnow.\n\n![A](https://example.org/a.png)");
});
test("links to other articles use their published address", (t) => {
  const { run } = article(
    t,
    head + "[b](./b.md#top) [about](/about)\n",
    "a.md",
    {
      "b.md": "---\nslug: second-post\n---\n# B",
    },
  );
  assert.match(
    run().snapshot.article.body_markdown,
    /\[b\]\(https:\/\/example\.org\/blog\/second-post#top\) \[about\]\(https:\/\/example\.org\/about\)/,
  );
});
test("every problem is reported at once with its line", (t) => {
  const { run } = article(
    t,
    head +
      '<YouTube id="x" />\n\n{props.name}\n\n![shot](shot.png)\n\n[gone](lost.md)\n\n[jump](#nowhere)\n\n[bad](javascript:alert)\n',
    "a.mdx",
    { "shot.png": "x" },
  );
  assert.throws(run, (e) => {
    assert.match(e.message, /Line 6.*<YouTube>/);
    assert.match(e.message, /Line 8.*\{props\.name\}/);
    assert.match(e.message, /Line 10.*shot\.png.*HTTPS/);
    assert.match(e.message, /Line 12.*lost\.md/);
    assert.match(e.message, /Line 14.*#nowhere/);
    assert.match(e.message, /Line 16.*javascript:/);
    return true;
  });
});
test("HTML that would lose content is refused by name", (t) => {
  const { run } = article(
    t,
    head + "<details><summary>More</summary>Hidden</details>\n",
    "a.md",
  );
  assert.throws(run, /Line 6.*<details>/);
});
test("syntax errors name the line", (t) => {
  assert.throws(
    article(t, "---\ntitle: One: two\n---\nx").run,
    /Frontmatter.*line 2/i,
  );
  assert.throws(article(t, head + "\n<Open>\n").run, /Line 7/);
  assert.throws(article(t, "Just text", "a.md").run, /title/);
  assert.throws(article(t, "# লেখা\n\nx", "লেখা.md").run, /slug/);
  assert.throws(
    article(t, "---\nslug: My Post\ntitle: A\n---\nx").run,
    /my-post/,
  );
});
test("a canonical address in the article wins only on the same site", (t) => {
  const at = (url) =>
    article(t, "---\ntitle: A\ncanonical_url: " + url + "\n---\nx").run;
  assert.equal(
    at("https://example.org/2026/a")().snapshot.article.canonical_url,
    "https://example.org/2026/a",
  );
  assert.throws(at("https://other.example/a"), /canonical_url/);
});
test("an absolute path inside the content folder works, outside does not", (t) => {
  const { root, run } = article(t, head + "x", "a.md");
  assert.equal(run(root + "/a.md").snapshot.path, "a.md");
  assert.throws(() => run("/etc/hosts.md"));
  assert.throws(() => run("missing.md"), /missing\.md/);
});
