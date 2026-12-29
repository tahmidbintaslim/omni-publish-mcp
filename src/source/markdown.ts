import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import {
  resolve,
  relative,
  isAbsolute,
  dirname,
  basename,
  extname,
  sep,
} from "node:path";
import { unified } from "unified";
import parse from "remark-parse";
import mdx from "remark-mdx";
import frontmatter from "remark-frontmatter";
import gfm from "remark-gfm";
import stringify from "remark-stringify";
import { parse as yaml, YAMLParseError } from "yaml";
import { check, Fault, type Snapshot } from "../contracts.js";

function local(root: string, path: string) {
  const shown = isAbsolute(path) ? relative(root, path) : path;
  let file: string;
  try {
    file = realpathSync(resolve(root, path));
  } catch {
    throw new Fault("Can't find " + shown + " in the content folder.");
  }
  const rel = relative(root, file);
  check(
    rel &&
      !isAbsolute(rel) &&
      !rel.split(sep).some((x) => x.startsWith(".") || x === "node_modules") &&
      statSync(file).isFile(),
    shown + " is hidden, not a file, or outside the content folder.",
  );
  return file;
}
type Node = {
  type: string;
  name?: string | null;
  value?: string;
  url?: string;
  alt?: string;
  children?: Node[];
  attributes?: { type: string; name: string; value: unknown }[];
  lang?: string;
  position?: { start: { line: number } };
};
const slugify = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;
function slugFromPath(path: string) {
  const name = basename(path, extname(path));
  return slugify(
    /^(index|readme)$/i.test(name)
      ? basename(dirname(path))
      : name.replace(/^\d{4}-\d{2}-\d{2}-/, ""),
  );
}
function readMeta(value: string): Record<string, unknown> {
  const data = yaml(value, {
    schema: "core",
    maxAliasCount: 0,
    logLevel: "error",
  });
  check(
    data === null || (typeof data === "object" && !Array.isArray(data)),
    "Frontmatter needs one setting per line, such as title: My article.",
  );
  return data ?? {};
}
// A link to another article should open where that article is published.
function slugOf(file: string) {
  const head = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(
    readFileSync(file, "utf8"),
  );
  try {
    const { slug } = head ? readMeta(head[1]) : {};
    if (typeof slug === "string" && slugPattern.test(slug)) return slug;
  } catch {
    // The other article reports its own frontmatter errors when it is converted.
  }
  return slugFromPath(file);
}
const plain = (n: Node): string =>
  n.value ?? (n.children ?? []).map(plain).join("");
const literal = (code: unknown) =>
  typeof code === "string"
    ? /^\s*(["'`])((?:(?!\1|\\|\$\{)[\s\S])*)\1\s*$/.exec(code)?.[2]
    : undefined;
const short = (s: string) =>
  s.replace(/\s+/g, " ").slice(0, 60) + (s.length > 60 ? "..." : "");
// Tags that only style or group their content. Dropping them keeps every word.
const wrapper =
  /^<\/?(abbr|b|center|cite|del|details|div|em|figcaption|figure|i|ins|kbd|mark|p|q|s|samp|section|small|span|strong|sub|summary|sup|u|var)(\s[^<>]*)?>$/i;

export function convert(
  root: string,
  path: string,
  site: string,
): { snapshot: Snapshot; warnings: string[] } {
  check(/\.mdx?$/i.test(path), "Choose a .md or .mdx file.");
  const file = local(root, path);
  if (isAbsolute(path)) path = relative(root, file);
  check(
    /\.mdx?$/i.test(file) && statSync(file).size <= 512000,
    "The article must be a .md or .mdx file of up to 512,000 bytes.",
  );
  const parser = unified().use(parse).use(frontmatter, ["yaml"]).use(gfm);
  if (/\.mdx$/i.test(file)) parser.use(mdx);
  const source = readFileSync(file, "utf8");
  let tree: ReturnType<typeof parser.parse>;
  try {
    tree = parser.parse(source);
  } catch (e) {
    const { line, reason = "" } = e as { line?: number; reason?: string };
    throw new Fault(
      "Line " +
        (line ?? /\((\d+):\d+/.exec(reason)?.[1] ?? "?") +
        ": MDX syntax error. " +
        reason,
    );
  }

  const problems: string[] = [];
  const noted = new Set<string>(),
    warnings: string[] = [];
  const at = (n: Node) =>
    n.position ? "Line " + n.position.start.line + ": " : "";
  const problem = (n: Node, text: string): Node[] => {
    problems.push(at(n) + text);
    return [];
  };
  const warn = (n: Node | null, text: string) => {
    if (noted.has(text)) return;
    noted.add(text);
    warnings.push((n ? at(n) : "") + text);
  };

  let info: Record<string, unknown> = {};
  const nodes = tree.children as Node[];
  if (nodes[0]?.type === "yaml") {
    try {
      info = readMeta(nodes.shift()!.value!);
    } catch (e) {
      if (!(e instanceof YAMLParseError)) throw e;
      const [message] = e.message.split(/ at line \d/);
      throw new Fault(
        "Frontmatter error on line " +
          ((e.linePos?.[0].line ?? 0) + 1) +
          ": " +
          message +
          ". Put quotes around text that contains a colon.",
      );
    }
  }

  let slug = slugFromPath(resolve(root, path));
  const file_id =
    slug.slice(0, 80) +
    "-" +
    createHash("sha256").update(path).digest("hex").slice(0, 8);
  if (info.slug !== undefined) {
    const given = String(info.slug);
    if (slugPattern.test(given)) slug = given;
    else
      problems.push(
        'slug "' +
          short(given) +
          '" can use only lowercase letters, numbers and single hyphens' +
          (slugify(given) ? ", for example " + slugify(given) : "") +
          ".",
      );
  } else if (!slug)
    problems.push(
      "Add a slug to the frontmatter, such as slug: my-article. The file name can't be used in a web address.",
    );
  let id = file_id;
  if (info.id !== undefined) {
    id = String(info.id);
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id))
      problems.push(
        "id can use only letters, numbers, hyphens and underscores, up to 100 characters.",
      );
  } else
    warn(
      null,
      "No id in the frontmatter, so drafts follow the file name. Add id: " +
        file_id +
        " to keep updating the same draft if you rename the file.",
    );

  const base = site.replace(/\/?$/, "/");
  let canonical = base + slug;
  const original = info.canonical_url ?? info.canonicalUrl;
  if (original !== undefined) {
    const url = URL.parse(String(original));
    if (
      url?.protocol === "https:" &&
      url.origin === new URL(site).origin &&
      !url.username &&
      !url.password
    )
      canonical = url.href;
    else
      problems.push(
        "canonical_url in the frontmatter must be an HTTPS address on " +
          new URL(site).origin +
          ".",
      );
  } else if (info.slug === undefined)
    warn(
      null,
      "No slug in the frontmatter, so the original article address is " +
        canonical +
        ".",
    );

  const anchors = new Map<string, number>(),
    fragments: [Node, string][] = [];
  function address(node: Node, url: string): string | null {
    const image = node.type === "image";
    const fail = (text: string) => {
      problem(node, text);
      return null;
    };
    let target: string;
    try {
      target = decodeURIComponent(url.split(/[?#]/)[0]);
      if (url.startsWith("#")) {
        fragments.push([node, decodeURIComponent(url.slice(1))]);
        return url;
      }
    } catch {
      return fail("the link " + short(url) + " is not a valid address.");
    }
    if (/^https?:\/\//i.test(url)) {
      const u = URL.parse(url);
      if (!u)
        return fail("the link " + short(url) + " is not a valid address.");
      return u.username || u.password
        ? fail("remove the user name or password from the link to " + u.host)
        : url;
    }
    if (/^mailto:/i.test(url) && !image) return url;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url))
      return fail(
        "the link " +
          short(url) +
          " must start with https://, http:// or mailto:.",
      );
    if (url.startsWith("/")) {
      const absolute = new URL(url, site).href;
      warn(node, url + " now points to " + absolute + ". Check that it opens.");
      return absolute;
    }
    if (image || /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(target))
      return fail(
        "the image " +
          short(url) +
          " is on your computer. Upload it and use its HTTPS address.",
      );
    let linked: string;
    try {
      linked = local(root, resolve(dirname(file), target));
    } catch (e) {
      return fail((e as Error).message);
    }
    return /\.mdx?$/i.test(linked)
      ? base + slugOf(linked) + url.slice(url.split(/[?#]/)[0].length)
      : new URL(url, base + slug).href;
  }
  function jsx(node: Node): Node[] {
    const tag = node.name ? "<" + node.name + ">" : "<>";
    const flow = node.type === "mdxJsxFlowElement";
    const attrs = node.attributes ?? [];
    const attr = (name: string) => {
      const value = attrs.find((a) => a.name === name)?.value;
      return typeof value === "string"
        ? value
        : literal((value as { value?: unknown } | undefined)?.value);
    };
    const inline = (made: Node) =>
      clean(
        flow
          ? { type: "paragraph", children: [made], position: node.position }
          : made,
        node.type,
      );
    const { position, children = [] } = node;
    if (node.name === "br") return flow ? [] : [{ type: "break" }];
    if (node.name === "hr") return [{ type: "thematicBreak" }];
    if (node.name === "img" && attr("src"))
      return inline({
        type: "image",
        url: attr("src"),
        alt: attr("alt") ?? "",
        position,
      });
    if (node.name === "a" && attr("href"))
      return inline({
        type: "link",
        url: attr("href"),
        children: children.flatMap((c) =>
          c.type === "paragraph" ? (c.children ?? []) : [c],
        ),
        position,
      });
    if (node.name === "Sandpack" && !children.length) {
      const code = attr("code");
      return code === undefined
        ? problem(node, "<Sandpack> needs its code as plain text in code.")
        : [{ type: "code", lang: "tsx", value: code }];
    }
    if (!children.length)
      return problem(
        node,
        tag +
          " has no text to keep. Replace it with Markdown, such as a link or an image.",
      );
    if (node.name !== "Callout" || attrs.some((a) => a.name !== "type"))
      warn(
        node,
        "removed the " +
          tag +
          " tag and kept what is inside" +
          (attrs.length ? ". Its settings are not in the draft." : "."),
      );
    return children.flatMap((c) => clean(c, node.type));
  }
  function html(node: Node, parent: string): Node[] {
    const value = node.value!.trim();
    const flow = ["root", "blockquote", "listItem"].includes(parent);
    if (/^<!--(?:(?!-->)[\s\S])*-->$/.test(value)) return [];
    if (/^<br\s*\/?>$/i.test(value)) return flow ? [] : [{ type: "break" }];
    if (/^<hr\s*\/?>$/i.test(value)) return [{ type: "thematicBreak" }];
    const name = /^<\/?([a-z][\w-]*)/i.exec(value)?.[1] ?? "HTML";
    if (/^<img\s[^<>]*>$/i.test(value)) {
      const attr = (key: string) => {
        const m = new RegExp(
          "\\s" + key + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')",
          "i",
        ).exec(value);
        return (m?.[1] ?? m?.[2])?.replaceAll("&amp;", "&");
      };
      const { position } = node;
      const image = {
        type: "image",
        url: attr("src"),
        alt: attr("alt") ?? "",
        position,
      };
      if (image.url)
        return clean(
          flow ? { type: "paragraph", children: [image], position } : image,
          parent,
        );
    }
    if (wrapper.test(value)) {
      warn(node, "removed the <" + name + "> tag and kept what is inside.");
      return [];
    }
    return problem(
      node,
      "<" +
        name +
        "> HTML is not supported. Write this part in Markdown, or put it in backticks to show it as text.",
    );
  }
  function clean(node: Node, parent: string): Node[] {
    if (node.type === "html") return html(node, parent);
    if (node.type === "yaml")
      return problem(node, "a second frontmatter block is not supported.");
    if (node.type === "mdxjsEsm") {
      warn(node, "removed import and export lines.");
      return [];
    }
    if (/^mdx(Flow|Text)Expression$/.test(node.type)) {
      const code = node.value ?? "";
      if (/^\s*(\/\*(?:(?!\*\/)[\s\S])*\*\/\s*)*$/.test(code)) return [];
      const text = literal(code);
      if (text === undefined)
        return problem(
          node,
          "{" +
            short(code) +
            "} is code, and Omni Publish never runs code from an article. Write the result as text.",
        );
      const made = { type: "text", value: text };
      return node.type === "mdxFlowExpression"
        ? text.trim()
          ? [{ type: "paragraph", children: [made] }]
          : []
        : [made];
    }
    if (node.type.startsWith("mdx")) return jsx(node);
    if (node.type === "heading") {
      const name = plain(node)
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N} _-]/gu, "")
        .replace(/ /g, "-");
      const seen = anchors.get(name) ?? 0;
      anchors.set(name, seen + 1);
      if (seen) anchors.set(name + "-" + seen, 1);
    }
    if (node.url !== undefined) {
      const url = address(node, node.url);
      if (url === null) return [];
      node.url = url;
    }
    if (node.children)
      node.children = node.children.flatMap((c) => clean(c, node.type));
    return [node];
  }
  clean(tree as Node, "");
  for (const [node, name] of fragments)
    if (!anchors.has(name))
      problem(node, "no heading matches the link #" + short(name) + ".");

  let title = info.title;
  if (title === undefined) {
    const [first] = tree.children as (Node & { depth?: number })[];
    if (first?.type === "heading" && first.depth === 1) {
      title = plain(first);
      tree.children.shift();
    }
  }
  title = ["string", "number"].includes(typeof title)
    ? String(title).trim()
    : "";
  if (!/^[^\p{Cc}\p{Cf}]{1,128}$/u.test(title as string))
    problems.push(
      title
        ? "The title must be one line of up to 128 characters."
        : "Add a title, either title: in the frontmatter or a # heading on the first line.",
    );

  const listed =
    typeof info.tags === "string" ? info.tags.split(",") : (info.tags ?? []);
  if (!Array.isArray(listed))
    problems.push("Write tags as a list, such as tags: [webdev, ai].");
  const tags = [
    ...new Set(
      (Array.isArray(listed) ? listed : [])
        .map((t) =>
          String(t)
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "")
            .slice(0, 30),
        )
        .filter(Boolean),
    ),
  ];
  if (tags.length > 4)
    warn(
      null,
      "Kept the first four tags. Left out " + tags.splice(4).join(", ") + ".",
    );

  const body = unified()
    .use(gfm)
    .use(stringify, { rule: "-", ruleSpaces: false })
    .stringify(tree)
    .trim();
  if (!problems.length && !body) problems.push("The article has no text.");
  if (
    /^(?:---|\\---)/.test(body) ||
    /^\s*---(?:\s*\n)/.test(
      source.replace(/^\uFEFF?---[^\n]*\n[\s\S]*?\n---[ \t]*\r?\n/, ""),
    )
  )
    problems.push(
      "The text starts with ---, which blogs read as settings. Remove that line.",
    );
  if (problems.length)
    throw new Fault(
      path +
        (problems.length === 1
          ? " needs one fix:"
          : " needs " + problems.length + " fixes:") +
        "\n- " +
        problems.join("\n- "),
    );
  return {
    snapshot: {
      source: id,
      slug,
      path,
      article: {
        title: title as string,
        body_markdown: body,
        canonical_url: canonical,
        tags: tags.join(","),
      },
    },
    warnings,
  };
}
export const prepare = (root: string, path: string, site: string) =>
  convert(root, path, site).snapshot;
