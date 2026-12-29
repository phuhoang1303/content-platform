/** In-memory Sanity for tests: understands the few queries and mutations the adapter uses. */
import { createHash } from "node:crypto";
import type { SanityMutation, SanityWriter } from "./sanity";

type Doc = Record<string, unknown> & { _id: string; _type: string };

export function createFakeSanity(initial: Doc[] = [], opts: { failMutate?: string } = {}) {
  const docs = new Map<string, Doc>(initial.map((d) => [d._id, structuredClone(d)]));
  const mutations: SanityMutation[][] = [];
  const uploads: { id: string; filename: string; bytes: Buffer }[] = [];
  const writer: SanityWriter & { docs: Map<string, Doc>; mutations: SanityMutation[][]; uploads: typeof uploads } = {
    docs,
    mutations,
    uploads,
    // like Sanity: the asset id comes from the content hash, so identical bytes give the same asset
    async uploadImage(data, filename) {
      const id = `image-${createHash("sha1").update(data).digest("hex")}-1x1-jpg`;
      uploads.push({ id, filename, bytes: data });
      if (!docs.has(id)) docs.set(id, { _id: id, _type: "sanity.imageAsset", originalFilename: filename });
      return { _id: id };
    },
    async fetch<T>(query: string, params: Record<string, unknown> = {}): Promise<T> {
      const published = () => [...docs.values()].filter((d) => !d._id.startsWith("drafts.") && !d._type.startsWith("sanity."));
      const notSelf = (d: Doc) => d._id !== String(params.id) && d._id !== `drafts.${String(params.id)}`;
      if (query.startsWith("*[_id == $id][0]")) {
        const d = docs.get(String(params.id));
        return (d ? { _id: d._id } : null) as T;
      }
      if (query === "count(*[_type == $type])") return [...docs.values()].filter((d) => d._type === params.type).length as T;
      const slug = /^count\(\*\[_type == \$type && (\w+)\.current == \$slug/.exec(query);
      if (slug) {
        return [...docs.values()].filter((d) => d._type === params.type && (d[slug[1]] as { current?: string } | undefined)?.current === params.slug && notSelf(d)).length as T;
      }
      const titles = /\{_id, "t": (\w+)\}$/.exec(query);
      if (titles) return [...docs.values()].filter((d) => d._type === params.type && notSelf(d)).map((d) => ({ _id: d._id, t: d[titles[1]] ?? null })) as T;
      if (query.startsWith("*[_type == $type && !(_id in path(\"drafts.**\"))] | order(_updatedAt desc)[0]")) {
        const list = published().filter((d) => d._type === params.type);
        return (list.length ? structuredClone(list[list.length - 1]) : null) as T;
      }
      if (query.startsWith("array::unique(")) return [...new Set(published().map((d) => d._type))] as T;
      throw new Error(`fake sanity: unsupported query ${query}`);
    },
    async mutate(batch) {
      if (opts.failMutate) throw new Error(opts.failMutate);
      mutations.push(batch);
      for (const m of batch) {
        if ("delete" in m) {
          docs.delete(m.delete.id);
        } else if ("createIfNotExists" in m) {
          if (!docs.has(m.createIfNotExists._id)) docs.set(m.createIfNotExists._id, structuredClone(m.createIfNotExists));
        } else {
          const d = docs.get(m.patch.id);
          if (!d) throw new Error(`fake sanity: patch on missing ${m.patch.id}`);
          for (const [k, v] of Object.entries(m.patch.setIfMissing ?? {})) if (d[k] === undefined) d[k] = structuredClone(v);
          for (const [k, v] of Object.entries(m.patch.set ?? {})) d[k] = structuredClone(v);
        }
      }
    },
  };
  return writer;
}
