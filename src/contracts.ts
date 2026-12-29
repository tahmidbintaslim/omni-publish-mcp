import { z } from "zod";
const site = z.string().refine((s) => {
  const u = URL.parse(s);
  return (
    u?.protocol === "https:" &&
    !u.username &&
    !u.password &&
    !u.search &&
    !u.hash
  );
}, "Use the HTTPS address your articles live under, such as https://example.org/blog/");
const id = z.string().uuid();
const targets = z.tuple([z.enum(["devto", "hashnode"])]);
const ids = z.tuple([id]);
export const inputs = {
  buffer_channels: z.strictObject({}),
  buffer_save_draft: z.strictObject({
    source_id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
    channel_id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
    text: z.string().trim().min(1).max(280),
  }),
  export_drafts: z.strictObject({
    file_path: z.string().min(1).max(1024),
    platforms: z
      .array(z.enum(["devto", "hashnode", "medium", "substack"]))
      .min(1)
      .max(4)
      .refine((list) => new Set(list).size === list.length),
    site: site
      .optional()
      .describe(
        "HTTPS address the original articles live under, such as https://example.org/blog/. Needed only when this folder has no saved site. Ask the author, never guess.",
      ),
  }),
  validate_and_prepare: z.strictObject({
    file_path: z.string().min(1).max(1024),
    target_platforms: targets,
  }),
  verify_connections: z.strictObject({}),
  create_drafts: z.strictObject({ snapshot_id: id, platforms: targets }),
  preview_payload: z.strictObject({ draft_ids: ids }),
  publish_and_syndicate: z.strictObject({ draft_ids: ids, preview_id: id }),
};
export const config = z.strictObject({
  site,
  account: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  allowDrafts: z.boolean(),
  hashnodePublicationId: z
    .string()
    .regex(/^[a-f0-9]{24}$/i)
    .optional(),
});
export type Config = z.infer<typeof config>;
export type Article = {
  title: string;
  body_markdown: string;
  canonical_url: string;
  tags: string;
};
export type Snapshot = {
  source: string;
  slug: string;
  path: string;
  article: Article;
};
export type Remote = {
  id: string;
  live: boolean;
  article: Article;
  revision: string;
  url?: string;
  blocked?: boolean;
};
export interface BlogAdapter {
  verify(): Promise<{
    accountId: string;
    remaining: number | null;
    scopes: null;
  }>;
  owned(): Promise<Remote[]>;
  write(id: string | null, article: Article, live: boolean): Promise<string>;
}
export class Fault extends Error {}
// The provider answered and refused: nothing was written, so a retry is safe.
export class Rejected extends Fault {}
export function explain(e: unknown, fallback: string) {
  if (e instanceof Fault) return e.message;
  if (e instanceof z.ZodError)
    return e.issues
      .map((i) => (i.path.length ? i.path.join(".") + ": " : "") + i.message)
      .join("\n");
  return fallback;
}
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Fault(message);
}
