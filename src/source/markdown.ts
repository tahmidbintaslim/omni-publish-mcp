import { readFileSync, realpathSync, statSync } from "node:fs";
import { resolve, relative, isAbsolute, dirname, sep } from "node:path";
import { unified } from "unified";
import parse from "remark-parse";
import mdx from "remark-mdx";
import frontmatter from "remark-frontmatter";
import gfm from "remark-gfm";
import stringify from "remark-stringify";
import { parse as yaml } from "yaml";
import { z } from "zod";
import { check, Fault, type Snapshot } from "../contracts.js";

const meta = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  title: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  tags: z
    .array(z.string().regex(/^[a-z0-9]{1,30}$/))
    .max(4)
    .default([]),
});
function local(root: string, path: string) {
  let file: string;
  try {
    file = realpathSync(resolve(root, path));
  } catch {
    throw new Fault("Missing local file or link");
  }
  const rel = relative(root, file);
  check(
    rel &&
      !isAbsolute(rel) &&
      !rel.split(sep).some((x) => x.startsWith(".") || x === "node_modules") &&
      statSync(file).isFile(),
    "File outside content root or hidden",
  );
  return file;
}
type Node = {
  type: string;
  name?: string;
  value?: string;
  url?: string;
  children?: Node[];
  attributes?: { type: string; name: string; value: unknown }[];
  lang?: string;
};
export function prepare(root: string, path: string, site: string): Snapshot {
  check(
    !isAbsolute(path) && /\.mdx?$/i.test(path),
    "Use a relative Markdown or MDX path",
  );
  const file = local(root, path);
  check(
    /\.mdx?$/i.test(file) && statSync(file).size <= 512000,
    "Invalid article type or size",
  );
  const parser = unified().use(parse).use(frontmatter, ["yaml"]).use(gfm);
  if (/\.mdx$/i.test(file)) parser.use(mdx);
  const source = readFileSync(file, "utf8");
  const tree = parser.parse(source);
  const head = tree.children.shift();
  check(head?.type === "yaml", "Missing YAML frontmatter");
  const info = meta.safeParse(
    yaml(head.value, { schema: "core", maxAliasCount: 0, logLevel: "silent" }),
  );
  check(info.success, "Check id, slug, title and up to four lowercase tags");
  const { id, slug, title, tags } = info.data;
  const anchors = new Set<string>(),
    fragments: string[] = [];
  function clean(node: Node): Node[] {
    check(
      !["html", "yaml"].includes(node.type),
      "Raw HTML or embedded metadata blocked",
    );
    if (node.type.startsWith("mdx")) {
      check(
        node.type === "mdxJsxFlowElement" &&
          ["Callout", "Sandpack"].includes(node.name ?? ""),
        "Dynamic or unsupported MDX",
      );
      const attrs = node.attributes ?? [];
      check(
        attrs.every(
          (a) => a.type === "mdxJsxAttribute" && typeof a.value === "string",
        ),
        "Dynamic attributes blocked",
      );
      if (node.name === "Sandpack") {
        const code = attrs.find((a) => a.name === "code")?.value;
        check(
          typeof code === "string" &&
            attrs.length === 1 &&
            !node.children?.length,
          "Use Sandpack with a literal code attribute",
        );
        return [{ type: "code", lang: "tsx", value: code }];
      }
      check(
        attrs.every((a) => a.name === "type"),
        "Unsupported Callout attribute",
      );
      return (node.children ?? []).flatMap(clean);
    }
    if (node.url !== undefined) {
      const url = node.url;
      if (url.startsWith("#")) fragments.push(decodeURIComponent(url.slice(1)));
      else if (/^https:\/\//i.test(url)) {
        const u = new URL(url);
        check(!u.username && !u.password, "Link credentials blocked");
      } else {
        check(!/^(?:[a-z]+:|\/\/)/i.test(url), "Only HTTPS links supported");
        const target = decodeURIComponent(url.split(/[?#]/)[0]);
        local(
          root,
          target.startsWith("/")
            ? target.slice(1)
            : resolve(dirname(file), target),
        );
        check(
          node.type !== "image" && node.type !== "definition",
          "Local media or reference needs an HTTPS URL before drafting",
        );
        const absolute = new URL(url, site.replace(/\/?$/, "/") + slug);
        check(absolute.origin === new URL(site).origin, "Invalid local URL");
        node.url = absolute.href;
      }
    }
    if (node.children) node.children = node.children.flatMap(clean);
    if (node.type === "heading") {
      const plain = (n: Node): string =>
        n.value ?? (n.children ?? []).map(plain).join("");
      anchors.add(
        plain(node)
          .toLowerCase()
          .replace(/[^\p{L}\p{N} _-]/gu, "")
          .replace(/ /g, "-"),
      );
    }
    return [node];
  }
  clean(tree as Node);
  check(
    fragments.every((f) => anchors.has(f)),
    "Missing heading fragment",
  );
  const body = unified()
    .use(gfm)
    .use(stringify, { rule: "-", ruleSpaces: false })
    .stringify(tree)
    .trim();
  check(
    body &&
      !/^(?:---|\\---)/.test(body) &&
      !/^\s*---(?:\s*\n)/.test(
        source.replace(/^\uFEFF?---[^\n]*\n[\s\S]*?\n---[ \t]*\r?\n/, ""),
      ),
    "Empty body or nested YAML",
  );
  return {
    source: id,
    slug,
    path,
    article: {
      title,
      body_markdown: body,
      canonical_url: site.replace(/\/?$/, "/") + slug,
      tags: tags.join(","),
    },
  };
}
