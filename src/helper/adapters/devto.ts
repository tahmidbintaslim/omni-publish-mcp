import {
  check,
  Fault,
  Rejected,
  type BlogAdapter,
  type Article,
  type Remote,
} from "../../contracts.js";
import { createHash } from "node:crypto";
export const digest = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
export const payload = (article: Article, published: boolean) => ({
  article: {
    ...article,
    tags: article.tags ? article.tags.split(",") : [],
    published,
  },
});
function numeric(n: unknown) {
  check(
    typeof n === "number" && Number.isSafeInteger(n) && n > 0,
    "Invalid DEV response",
  );
  return String(n);
}
function authorId(user?: { user_id?: unknown; id?: unknown }) {
  const id = numeric(user?.user_id ?? user?.id);
  if (user?.id !== undefined)
    check(numeric(user.id) === id, "Conflicting DEV author IDs");
  return id;
}
export class DevTo implements BlogAdapter {
  private owner = "";
  constructor(
    private account: string,
    private token: string,
    private request = fetch,
  ) {}
  private async api(path: string, method = "GET", body?: unknown) {
    try {
      const res = await this.request("https://dev.to/api/" + path, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          "api-key": this.token,
          Accept: "application/vnd.forem.api-v1+json",
          "Content-Type": "application/json",
          "User-Agent": "OmniPublish/0.1",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 401 || res.status === 403)
        throw new Rejected("DEV credentials rejected");
      // 408 can arrive after the server began the write.
      if (res.status >= 400 && res.status < 500 && res.status !== 408)
        throw new Rejected("DEV rejected the request (" + res.status + ")");
      check(res.ok, "DEV request failed");
      const remaining =
        res.headers.get("x-ratelimit-remaining") ??
        res.headers.get("ratelimit-remaining");
      const data = await res.json();
      check(
        !JSON.stringify(data).includes(this.token),
        "Unexpected credential in DEV response",
      );
      return {
        data,
        remaining:
          remaining && /^\d{1,9}$/.test(remaining) ? Number(remaining) : null,
      };
    } catch (e) {
      if (e instanceof Fault) throw e;
      throw new Fault("DEV unavailable or invalid response");
    }
  }
  async verify() {
    const { data, remaining } = await this.api("users/me");
    check(data?.username === this.account, "DEV account mismatch");
    this.owner = numeric(data.id);
    return { accountId: this.owner, remaining, scopes: null };
  }
  async owned() {
    check(this.owner, "Verify DEV first");
    const results: Remote[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= 100; page++) {
      const { data } = await this.api(
        "articles/me/all?per_page=100&page=" + page,
      );
      check(Array.isArray(data), "Invalid article list");
      if (!data.length) return results;
      for (const item of data) {
        const id = numeric(item.id);
        check(
          !seen.has(id) && authorId(item.user) === this.owner,
          "Inconsistent DEV account list",
        );
        seen.add(id);
        check(
          typeof item.published === "boolean" &&
            typeof item.body_markdown === "string" &&
            typeof item.title === "string",
          "Incomplete DEV article",
        );
        const article = {
          title: item.title,
          body_markdown: item.body_markdown.trim(),
          canonical_url: item.canonical_url ?? "",
          tags: Array.isArray(item.tag_list)
            ? item.tag_list.join(",")
            : String(item.tag_list ?? "").replace(/, /g, ","),
        };
        const live = item.published;
        const url =
          live && /^https:\/\/dev\.to\/[\w-]+\/[\w-]+$/.test(item.url)
            ? item.url
            : undefined;
        results.push({
          id,
          live,
          article,
          revision: digest([
            id,
            live,
            article,
            item.edited_at,
            item.updated_at,
          ]),
          url,
        });
      }
    }
    throw new Fault("DEV pagination incomplete");
  }
  async write(id: string | null, article: Article, live: boolean) {
    check(
      this.owner && (id ? /^[1-9]\d*$/.test(id) : !live),
      "Invalid DEV operation",
    );
    const { data } = await this.api(
      id ? "articles/" + id : "articles",
      id ? "PUT" : "POST",
      payload(article, live),
    );
    const result = numeric(data.id);
    check(
      (!id || id === result) && authorId(data.user) === this.owner,
      "Unexpected DEV write result",
    );
    return result;
  }
}
