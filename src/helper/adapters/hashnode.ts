import {
  check,
  Fault,
  Rejected,
  type Article,
  type BlogAdapter,
  type Remote,
} from "../../contracts.js";
import { digest } from "./devto.js";

const endpoint = "https://gql-beta.hashnode.com/";
const fields =
  "id author { id } publication { id } title content { markdown } tags { slug } canonicalUrl scheduledDate isSubmittedForReview updatedAt";
export const hashnodeDocuments = Object.freeze({
  identity: "query Identity { me { id username } }",
  publications:
    "query Publications($after:String){ me { id username publications(first:10,after:$after) { edges { node { id url isTeam } } pageInfo { hasNextPage endCursor } } } }",
  drafts: `query Drafts($id:ObjectId!,$after:String){ publication(id:$id){ id drafts(first:20,after:$after){ edges { node { ${fields} } } pageInfo { hasNextPage endCursor } } } }`,
  createDraft:
    "mutation CreateDraft($input:CreateDraftInput!){ createDraft(input:$input){ draft { id } } }",
  updateDraft:
    "mutation UpdateDraft($input:UpdateDraftInput!){ updateDraft(input:$input){ draft { id } } }",
});
function objectId(id: unknown): string {
  check(
    typeof id === "string" && /^[a-f\d]{24}$/i.test(id),
    "Invalid Hashnode ID",
  );
  return id;
}
export function draftInput(
  publicationId: string,
  id: string | null,
  a: Article,
) {
  return {
    ...(id
      ? { draftId: objectId(id) }
      : { publicationId: objectId(publicationId) }),
    title: a.title,
    contentMarkdown: a.body_markdown,
    originalArticleURL: a.canonical_url,
    tags: a.tags ? a.tags.split(",").map((slug) => ({ slug })) : [],
    settings: { activateNewsletter: false },
  };
}
function next(connection: any) {
  const page = connection?.pageInfo;
  check(
    Array.isArray(connection?.edges) && typeof page?.hasNextPage === "boolean",
    "Incomplete Hashnode page",
  );
  if (!page.hasNextPage) return null;
  check(
    typeof page.endCursor === "string" && page.endCursor,
    "Missing Hashnode cursor",
  );
  return page.endCursor as string;
}
export class Hashnode implements BlogAdapter {
  private owner = "";
  private editable = new Set<string>();
  constructor(
    private account: string,
    private token: string,
    private publicationId: string,
    private request = fetch,
  ) {}
  private async query(
    op: keyof typeof hashnodeDocuments,
    variables: Record<string, unknown> = {},
  ) {
    try {
      const res = await this.request(endpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(20000),
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + this.token,
          "x-hashnode-client": "omni-publish",
        },
        body: JSON.stringify({ query: hashnodeDocuments[op], variables }),
      });
      const json = await res.json().catch(() => null);
      const code = json?.errors?.[0]?.extensions?.code;
      if (!(res.status !== 401 && code !== "UNAUTHENTICATED"))
        throw new Rejected("Hashnode token rejected");
      if (!(res.status !== 403 && code !== "FORBIDDEN"))
        throw new Rejected(
          "Hashnode denied access. Check publication Pro plan and permissions.",
        );
      if (!(res.status !== 429 && code !== "RATE_LIMITED"))
        throw new Rejected("Hashnode rate limit reached");
      // Stated outright and nothing came back, so the write did not happen.
      if (
        res.status === 400 ||
        (!json?.data &&
          ["BAD_USER_INPUT", "GRAPHQL_VALIDATION_FAILED"].includes(code))
      )
        throw new Rejected("Hashnode rejected the request");
      check(
        res.ok &&
          json?.data &&
          !json.errors?.length &&
          !JSON.stringify(json.data).includes(this.token),
        "Hashnode rejected the operation or returned incomplete data",
      );
      return json.data;
    } catch (e) {
      if (e instanceof Fault) throw e;
      throw new Fault("Hashnode unavailable or invalid response");
    }
  }
  async verify() {
    this.owner = "";
    this.editable.clear();
    const { me } = await this.query("identity");
    check(me?.username === this.account, "Hashnode account mismatch");
    this.owner = objectId(me.id);
    return { accountId: this.owner, scopes: null, remaining: null };
  }
  async publications() {
    const { accountId } = await this.verify();
    const pubs: { id: string; url: string; personal: boolean }[] = [];
    let after: string | null = null;
    for (let page = 0; page < 100; page++) {
      const { me } = await this.query("publications", { after });
      check(me?.id === accountId, "Hashnode identity changed");
      const c = me.publications;
      after = next(c);
      for (const { node } of c.edges)
        pubs.push({
          id: objectId(node.id),
          url: node.url ? new URL(node.url).origin : "",
          personal: node.isTeam === false,
        });
      if (!after) return pubs;
    }
    throw new Fault("Incomplete publication list");
  }
  async owned() {
    check(this.owner, "Verify Hashnode first");
    this.editable.clear();
    const id = objectId(this.publicationId),
      results: Remote[] = [];
    const seen = new Set<string>();
    let after: string | null = null;
    for (let page = 0; page < 100; page++) {
      const { publication } = await this.query("drafts", { id, after });
      check(publication?.id === id, "Hashnode publication mismatch");
      const c = publication.drafts;
      after = next(c);
      for (const { node: d } of c.edges) {
        const remote = objectId(d.id);
        check(
          !seen.has(remote) &&
            d.author?.id === this.owner &&
            d.publication?.id === id,
          "Inconsistent Hashnode draft owner or publication",
        );
        seen.add(remote);
        const article = {
          title: d.title ?? "",
          body_markdown: d.content?.markdown?.trim() ?? "",
          canonical_url: d.canonicalUrl ?? "",
          tags: (d.tags ?? []).map((t: { slug: string }) => t.slug).join(","),
        };
        const blocked =
          d.scheduledDate !== null || d.isSubmittedForReview !== false;
        if (!blocked) this.editable.add(remote);
        results.push({
          id: remote,
          article,
          live: false,
          revision: digest([remote, article, d.updatedAt, blocked]),
          blocked,
        });
      }
      if (!after) return results;
    }
    throw new Fault("Incomplete Hashnode draft list");
  }
  async write(id: string | null, a: Article, live: boolean) {
    check(
      !live && this.owner && (!id || this.editable.has(id)),
      "Hashnode only supports your unscheduled drafts",
    );
    const op = id ? "updateDraft" : "createDraft";
    const data = await this.query(op, {
      input: draftInput(this.publicationId, id, a),
    });
    const remote = objectId(data[op]?.draft?.id);
    check(!id || id === remote, "Hashnode returned another draft");
    return remote;
  }
}
