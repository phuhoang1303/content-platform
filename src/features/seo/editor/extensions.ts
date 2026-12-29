/**
 * TipTap setup for the SEO editor. Markdown is the canonical format (in and out); fact markers
 * `[[fc:<id>]]` are an inline atom node so they show as a small "nguồn" chip and survive editing;
 * image positions `[[img:<key>]]` are a block atom node.
 */
import { Markdown } from "@tiptap/markdown";
import { mergeAttributes, Node, type AnyExtension } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";

export const FactRef = Node.create({
  name: "factRef",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el) => Number(el.getAttribute("data-fc")),
        renderHTML: (attrs) => ({ "data-fc": attrs.id }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-fc]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "fact-ref",
        title: `Thẻ dữ kiện #${node.attrs.id}`,
        contenteditable: "false",
      }),
      `nguồn ${node.attrs.id}`,
    ];
  },

  renderText({ node }) {
    return `[[fc:${node.attrs.id}]]`;
  },

  markdownTokenizer: {
    name: "factRef",
    level: "inline",
    start: (src: string) => src.indexOf("[[fc:"),
    tokenize(src: string) {
      const m = /^\[\[fc:(\d+)\]\]/.exec(src);
      if (!m) return undefined;
      return { type: "factRef", raw: m[0], id: Number(m[1]) };
    },
  },

  parseMarkdown(token) {
    return { type: "factRef", attrs: { id: Number((token as { id?: number }).id) } };
  },

  renderMarkdown(node) {
    return `[[fc:${node.attrs?.id}]]`;
  },
});

/**
 * Image position `[[img:<key>]]` on its own line: a block atom. The editor shows the chosen image
 * through a React node view (added in the editor component); Markdown keeps only the marker.
 */
export const ImageSlotNode = Node.create({
  name: "imageSlot",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      slotKey: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-img"),
        renderHTML: (attrs) => ({ "data-img": attrs.slotKey }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-img]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { class: "image-slot", contenteditable: "false" }), `Ảnh: ${node.attrs.slotKey}`];
  },

  renderText({ node }) {
    return `[[img:${node.attrs.slotKey}]]`;
  },

  markdownTokenizer: {
    name: "imageSlot",
    level: "block",
    start: (src: string) => src.indexOf("[[img:"),
    tokenize(src: string) {
      const m = /^\[\[img:([a-z0-9-]{1,40})\]\][ \t]*(?:\n|$)/.exec(src);
      if (!m) return undefined;
      return { type: "imageSlot", raw: m[0], slotKey: m[1] };
    },
  },

  parseMarkdown(token) {
    return { type: "imageSlot", attrs: { slotKey: String((token as { slotKey?: string }).slotKey) } };
  },

  renderMarkdown(node) {
    return `[[img:${node.attrs?.slotKey}]]`;
  },
});

/** Extensions shared by the editor and by Markdown round-trip tests. */
export function editorExtensions(): AnyExtension[] {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3] },
      codeBlock: false,
      code: false,
      horizontalRule: false,
      strike: false,
      underline: false,
      link: { openOnClick: false, autolink: false, HTMLAttributes: { rel: null, target: null } },
    }),
    FactRef,
    ImageSlotNode,
    Markdown.configure({ indentation: { style: "space", size: 2 } }),
  ];
}
