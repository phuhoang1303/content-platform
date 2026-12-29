"use client";

import { forwardRef, useImperativeHandle } from "react";
import { EditorContent, ReactNodeViewRenderer, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { Bold, Heading2, Heading3, ImagePlus, Italic, Link2, List, ListOrdered, Quote, Sparkles, Undo2, Redo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { editorExtensions, ImageSlotNode } from "../editor/extensions";
import { ImageSlotView } from "./image-slot-view";

/** The shared extensions, with image positions drawn by a React view (thumbnail, alt, status). */
function extensionsWithViews() {
  const view = ImageSlotNode.extend({ addNodeView: () => ReactNodeViewRenderer(ImageSlotView) });
  return editorExtensions().map((e) => (e.name === ImageSlotNode.name ? view : e));
}

export type ArticleEditorHandle = {
  getMarkdown: () => string;
  /** Markdown of the current selection and its range, or null when nothing is selected. */
  getSelection: () => { markdown: string; from: number; to: number } | null;
  /** Replaces [from, to] with Markdown if that range still holds `expected`. */
  replaceRange: (from: number, to: number, expected: string, markdown: string) => boolean;
};

function selectionMarkdown(editor: Editor, from: number, to: number): string {
  return editor.markdown?.serialize(editor.state.doc.cut(from, to).toJSON()) ?? "";
}

/** TipTap with Markdown in/out (H2/H3, paragraphs, lists, bold/italic, links, blockquote, fact chips). */
export const ArticleEditor = forwardRef<
  ArticleEditorHandle,
  {
    initialMarkdown: string;
    readOnly?: boolean;
    onChange: () => void;
    onRewrite: () => void;
    internalLinks: { path: string; label: string }[];
    /** Creates a body image position; returns its key, or null when it failed. */
    onInsertImage?: () => Promise<string | null>;
  }
>(function ArticleEditor({ initialMarkdown, readOnly, onChange, onRewrite, internalLinks, onInsertImage }, ref) {
  const editor = useEditor({
    extensions: extensionsWithViews(),
    content: initialMarkdown,
    contentType: "markdown",
    editable: !readOnly,
    immediatelyRender: false,
    editorProps: { attributes: { class: "seo-prose min-h-[480px] px-5 py-4 outline-none", "aria-label": "Nội dung bài" } },
    onUpdate: () => onChange(),
  });

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            bold: e.isActive("bold"),
            italic: e.isActive("italic"),
            h2: e.isActive("heading", { level: 2 }),
            h3: e.isActive("heading", { level: 3 }),
            bullet: e.isActive("bulletList"),
            ordered: e.isActive("orderedList"),
            quote: e.isActive("blockquote"),
            link: e.isActive("link"),
            hasSelection: !e.state.selection.empty,
          }
        : null,
  });

  useImperativeHandle(
    ref,
    () => ({
      getMarkdown: () => editor?.getMarkdown() ?? initialMarkdown,
      getSelection: () => {
        if (!editor || editor.state.selection.empty) return null;
        const { from, to } = editor.state.selection;
        return { markdown: selectionMarkdown(editor, from, to), from, to };
      },
      replaceRange: (from, to, expected, markdown) => {
        if (!editor) return false;
        const size = editor.state.doc.content.size;
        if (to > size || selectionMarkdown(editor, from, to) !== expected) return false;
        return editor.chain().focus().insertContentAt({ from, to }, markdown, { contentType: "markdown" }).run();
      },
    }),
    [editor, initialMarkdown],
  );

  function setLink() {
    if (!editor) return;
    const current = editor.getAttributes("link").href as string | undefined;
    const hint = internalLinks.length ? `\nĐường dẫn nội bộ: ${internalLinks.map((l) => l.path).join(", ")}` : "";
    const url = window.prompt(`Địa chỉ link (để trống để bỏ link)${hint}`, current ?? internalLinks[0]?.path ?? "/");
    if (url === null) return;
    if (!url.trim()) editor.chain().focus().extendMarkRange("link").unsetLink().run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href: url.trim() }).run();
  }

  async function insertImage() {
    if (!editor || !onInsertImage) return;
    const key = await onInsertImage();
    if (key) editor.chain().focus().insertContent({ type: "imageSlot", attrs: { slotKey: key } }).run();
  }

  const tool = (label: string, active: boolean | undefined, onClick: () => void, Icon: typeof Bold) => (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      aria-label={label}
      title={label}
      aria-pressed={Boolean(active)}
      className={cn(active && "bg-accent text-accent-foreground")}
      disabled={readOnly || !editor}
      onClick={onClick}
    >
      <Icon />
    </Button>
  );

  return (
    <div className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-0.5 border-b px-2 py-1.5" role="toolbar" aria-label="Định dạng">
        {tool("Đậm", state?.bold, () => editor?.chain().focus().toggleBold().run(), Bold)}
        {tool("Nghiêng", state?.italic, () => editor?.chain().focus().toggleItalic().run(), Italic)}
        {tool("Tiêu đề H2", state?.h2, () => editor?.chain().focus().toggleHeading({ level: 2 }).run(), Heading2)}
        {tool("Tiêu đề H3", state?.h3, () => editor?.chain().focus().toggleHeading({ level: 3 }).run(), Heading3)}
        {tool("Danh sách", state?.bullet, () => editor?.chain().focus().toggleBulletList().run(), List)}
        {tool("Danh sách số", state?.ordered, () => editor?.chain().focus().toggleOrderedList().run(), ListOrdered)}
        {tool("Trích dẫn", state?.quote, () => editor?.chain().focus().toggleBlockquote().run(), Quote)}
        {tool("Link", state?.link, setLink, Link2)}
        {onInsertImage ? tool("Chèn ảnh", false, () => void insertImage(), ImagePlus) : null}
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        {tool("Hoàn tác", false, () => editor?.chain().focus().undo().run(), Undo2)}
        {tool("Làm lại", false, () => editor?.chain().focus().redo().run(), Redo2)}
        <Button type="button" size="sm" variant="outline" className="ml-auto" disabled={readOnly || !state?.hasSelection} onClick={onRewrite}>
          <Sparkles />
          Viết lại đoạn chọn
        </Button>
      </div>
      <EditorContent editor={editor} />
    </div>
  );
});
