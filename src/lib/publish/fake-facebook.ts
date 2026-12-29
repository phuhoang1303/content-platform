/**
 * In-memory Facebook Page for tests (rule: every integration has a fake). Records every call, can be
 * told to fail the next N calls of a kind, and can "crash" after Facebook accepted a post (to test the
 * anti-duplicate path).
 */
import { FacebookApiError, type FacebookClient, type FbErrorKind, type FbRecentPost } from "./facebook-graph";

export type FakePost = { id: string; message: string; link?: string; photoIds: string[]; createdTime: number; deleted: boolean };

export type FakeFacebook = FacebookClient & {
  page: { id: string; name: string; tasks: string[] };
  posts: FakePost[];
  photos: { id: string; filename: string; bytes: number; published: boolean }[];
  calls: string[];
  /** The next calls fail with this kind (e.g. "auth", "transient"). */
  failNext(kind: FbErrorKind, times?: number, code?: number): void;
  /** The next post-creating call succeeds on "Facebook" but then throws, as if the worker died. */
  crashAfterNextPost(): void;
  tokenInfo: { isValid: boolean; expiresAt: number | null; dataAccessExpiresAt: number | null; scopes: string[] } | null;
};

export function createFakeFacebook(opts: { pageId?: string; pageName?: string; now?: () => number } = {}): FakeFacebook {
  const now = opts.now ?? (() => Date.now());
  let seq = 1;
  const failures: { kind: FbErrorKind; code?: number }[] = [];
  let crashAfterPost = false;
  const pageId = opts.pageId ?? "111111111111";

  const maybeFail = (name: string) => {
    fake.calls.push(name);
    const f = failures.shift();
    if (f) throw new FacebookApiError(`fake ${f.kind}`, f.kind, f.code ?? (f.kind === "auth" ? 190 : f.kind === "permission" ? 200 : null), f.kind === "transient" ? 500 : 400);
  };
  const afterPost = () => {
    if (crashAfterPost) {
      crashAfterPost = false;
      throw new Error("worker crashed after the post was created");
    }
  };

  const fake: FakeFacebook = {
    page: { id: pageId, name: opts.pageName ?? "Fanpage thử nghiệm", tasks: ["CREATE_CONTENT", "MANAGE", "MODERATE"] },
    posts: [],
    photos: [],
    calls: [],
    tokenInfo: { isValid: true, expiresAt: 0, dataAccessExpiresAt: null, scopes: ["pages_manage_posts", "pages_read_engagement", "pages_show_list"] },
    failNext(kind, times = 1, code) {
      for (let i = 0; i < times; i++) failures.push({ kind, code });
    },
    crashAfterNextPost() {
      crashAfterPost = true;
    },
    async getPage() {
      maybeFail("getPage");
      return { ...fake.page };
    },
    async debugToken() {
      maybeFail("debugToken");
      return fake.tokenInfo ? { ...fake.tokenInfo, expiresAt: fake.tokenInfo.expiresAt || null } : null;
    },
    async createFeedPost({ message, link, attachedMedia }) {
      maybeFail("createFeedPost");
      const post: FakePost = { id: `${pageId}_${seq++}`, message, link, photoIds: attachedMedia ?? [], createdTime: now(), deleted: false };
      fake.posts.push(post);
      afterPost();
      return { id: post.id };
    },
    async uploadPhoto({ data, filename, caption, published }) {
      maybeFail("uploadPhoto");
      const id = `photo_${seq++}`;
      fake.photos.push({ id, filename, bytes: data.length, published });
      if (!published) return { id, postId: null };
      const post: FakePost = { id: `${pageId}_${seq++}`, message: caption ?? "", photoIds: [id], createdTime: now(), deleted: false };
      fake.posts.push(post);
      afterPost();
      return { id, postId: post.id };
    },
    async recentPosts(sinceMs): Promise<FbRecentPost[]> {
      maybeFail("recentPosts");
      return fake.posts.filter((p) => !p.deleted && p.createdTime >= sinceMs - 60_000).map((p) => ({ id: p.id, message: p.message, createdTime: p.createdTime }));
    },
    async permalink(postId) {
      fake.calls.push("permalink");
      return `https://www.facebook.com/${postId}`;
    },
    async editPost(postId, message) {
      maybeFail("editPost");
      const p = fake.posts.find((x) => x.id === postId && !x.deleted);
      if (!p) throw new FacebookApiError("not found", "invalid", 100, 400);
      p.message = message;
    },
    async deletePost(postId) {
      maybeFail("deletePost");
      const p = fake.posts.find((x) => x.id === postId && !x.deleted);
      if (!p) throw new FacebookApiError("not found", "invalid", 100, 400);
      p.deleted = true;
    },
  };
  return fake;
}
