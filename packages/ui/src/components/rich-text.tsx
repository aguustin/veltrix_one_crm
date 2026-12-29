'use client';

import { Bold } from '@tiptap/extension-bold';
import { Document } from '@tiptap/extension-document';
import { HardBreak } from '@tiptap/extension-hard-break';
import { Italic } from '@tiptap/extension-italic';
import { Link } from '@tiptap/extension-link';
import { Mention } from '@tiptap/extension-mention';
import { BulletList, ListItem, ListKeymap, OrderedList } from '@tiptap/extension-list';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Text } from '@tiptap/extension-text';
import { Placeholder, UndoRedo } from '@tiptap/extensions';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import {
  BoldIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  type LucideIcon,
} from 'lucide-react';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import { cn } from '../cn';
import { useUiLabels } from '../provider';
import { Button, IconButton } from './button';
import { Input } from './field';

/** Documento JSON con párrafos, listas, negrita, cursiva y enlaces. */
export interface RichTextDoc {
  type: string;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: RichTextDoc[];
}

const bodyClass = cn(
  'text-sm break-words [&_li>p]:my-0 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p+p]:mt-2',
  '[&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_a]:text-accent-ink [&_a]:underline',
);
const SAFE_LINK = /^(https?:\/\/|mailto:|tel:)/i;
const mentionClass = 'bg-accent-subtle text-accent-ink rounded-sm px-0.5 font-medium';

/** E13: persona que se puede mencionar con «@». `note`: aclaración (p. ej. que no ve el registro). */
export interface MentionOption {
  id: string;
  label: string;
  note?: string;
}

interface Suggest {
  items: MentionOption[];
  index: number;
  rect: DOMRect | null;
  pick: (item: MentionOption) => void;
}

/** Completa el protocolo de lo que escribe una persona. null si no es un enlace admitido. */
const toHref = (value: string): string | null => {
  const text = value.trim();
  if (!text) return null;
  const href = SAFE_LINK.test(text)
    ? text
    : text.includes('@') && !text.includes('/')
      ? `mailto:${text}`
      : `https://${text}`;
  return URL.canParse(href) ? href : null;
};

export function RichTextEditor({
  label,
  placeholder,
  initial,
  autoFocus,
  onChange,
  onSubmit,
  mentions,
}: {
  label: string;
  placeholder?: string;
  initial?: RichTextDoc;
  autoFocus?: boolean;
  onChange: (doc: RichTextDoc, isEmpty: boolean) => void;
  /** Ctrl/⌘ Enter. */
  onSubmit?: () => void;
  /** E13: con «@» se buscan personas para mencionar. */
  mentions?: ((query: string) => Promise<MentionOption[]>) | undefined;
}) {
  const labels = useUiLabels();
  const [link, setLink] = useState<string | null>(null);
  const [suggest, setSuggest] = useState<Suggest | null>(null);
  const suggestRef = useRef<Suggest | null>(null);
  suggestRef.current = suggest;
  const searchRef = useRef(mentions);
  searchRef.current = mentions;
  const show = (props: {
    items: MentionOption[];
    clientRect?: (() => DOMRect | null) | null;
    command: (attrs: { id: string; label: string }) => void;
  }) =>
    setSuggest({
      items: props.items,
      index: 0,
      rect: props.clientRect?.() ?? null,
      pick: (item) => props.command({ id: item.id, label: item.label }),
    });
  const editor = useEditor({
    immediatelyRender: false,
    autofocus: autoFocus ? 'end' : false,
    content: initial,
    extensions: [
      Document,
      Paragraph,
      Text,
      Bold,
      Italic,
      HardBreak,
      BulletList,
      OrderedList,
      ListItem,
      ListKeymap,
      UndoRedo,
      Link.configure({ openOnClick: false, isAllowedUri: (url) => SAFE_LINK.test(url ?? '') }),
      Placeholder.configure({ placeholder: placeholder ?? '' }),
      ...(mentions
        ? [
            Mention.configure({
              HTMLAttributes: { class: mentionClass },
              renderText: ({ node }) => `@${String(node.attrs.label ?? '')}`,
              suggestion: {
                char: '@',
                items: async ({ query }) => (await searchRef.current?.(query)) ?? [],
                render: () => ({
                  onStart: (p) => show(p as Parameters<typeof show>[0]),
                  onUpdate: (p) => show(p as Parameters<typeof show>[0]),
                  onExit: () => setSuggest(null),
                  onKeyDown: ({ event }) => {
                    const current = suggestRef.current;
                    if (!current || current.items.length === 0) return false;
                    const n = current.items.length;
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                      const step = event.key === 'ArrowDown' ? 1 : n - 1;
                      setSuggest({ ...current, index: (current.index + step) % n });
                      return true;
                    }
                    if (event.key === 'Enter' || event.key === 'Tab') {
                      const item = current.items[current.index];
                      if (item) current.pick(item);
                      return true;
                    }
                    if (event.key === 'Escape') {
                      setSuggest(null);
                      return true;
                    }
                    return false;
                  },
                }),
              },
            }),
          ]
        : []),
    ],
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        class: cn(bodyClass, 'min-h-20 px-3 py-2 outline-none'),
      },
    },
    onUpdate: ({ editor: e }) => onChange(e.getJSON() as RichTextDoc, e.getText().trim() === ''),
  });
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e?.isActive('bold') ?? false,
      italic: e?.isActive('italic') ?? false,
      bulletList: e?.isActive('bulletList') ?? false,
      orderedList: e?.isActive('orderedList') ?? false,
      link: e?.isActive('link') ?? false,
    }),
  });

  const tools: { id: keyof NonNullable<typeof active>; icon: LucideIcon; run: () => void }[] = [
    { id: 'bold', icon: BoldIcon, run: () => editor?.chain().focus().toggleBold().run() },
    { id: 'italic', icon: ItalicIcon, run: () => editor?.chain().focus().toggleItalic().run() },
    {
      id: 'bulletList',
      icon: ListIcon,
      run: () => editor?.chain().focus().toggleBulletList().run(),
    },
    {
      id: 'orderedList',
      icon: ListOrderedIcon,
      run: () => editor?.chain().focus().toggleOrderedList().run(),
    },
    {
      id: 'link',
      icon: LinkIcon,
      run: () => setLink((editor?.getAttributes('link').href as string | undefined) ?? ''),
    },
  ];
  const applyLink = () => {
    const chain = editor?.chain().focus().extendMarkRange('link');
    const href = toHref(link ?? '');
    if (!href) chain?.unsetLink().run();
    else if (editor?.state.selection.empty && !active?.link)
      chain
        ?.insertContent({
          type: 'text',
          text: link ?? '',
          marks: [{ type: 'link', attrs: { href } }],
        })
        .run();
    else chain?.setLink({ href }).run();
    setLink(null);
  };

  return (
    <div
      className="border-line-control has-[.ProseMirror-focused]:outline-accent bg-surface rounded-sm border has-[.ProseMirror-focused]:outline-2"
      onKeyDownCapture={(e) => {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || !onSubmit) return;
        e.preventDefault();
        e.stopPropagation();
        onSubmit();
      }}
    >
      <div className="border-line flex items-center gap-0.5 border-b p-1">
        {tools.map(({ id, icon, run }) => (
          <IconButton
            key={id}
            icon={icon}
            size="sm"
            label={labels[id]}
            aria-pressed={active?.[id] ?? false}
            onClick={run}
            className={cn(active?.[id] && 'bg-muted text-ink')}
          />
        ))}
      </div>
      {link !== null ? (
        <div className="border-line flex items-center gap-2 border-b p-2">
          <Input
            autoFocus
            aria-label={labels.linkUrl}
            placeholder={'https://'}
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyLink();
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                setLink(null);
              }
            }}
          />
          <Button onClick={applyLink}>{labels.apply}</Button>
        </div>
      ) : null}
      <EditorContent editor={editor} />
      {suggest && suggest.items.length > 0 && suggest.rect ? (
        <ul
          role="listbox"
          aria-label={labels.mention}
          className="border-line-strong bg-raised shadow-menu fixed z-50 max-h-60 min-w-56 overflow-auto rounded-md border p-1"
          style={{ top: suggest.rect.bottom + 4, left: suggest.rect.left }}
        >
          {suggest.items.map((item, i) => (
            <li
              key={item.id}
              role="option"
              aria-selected={i === suggest.index}
              className={cn(
                'flex cursor-default flex-col rounded-sm px-2 py-1 text-sm',
                i === suggest.index && 'bg-raised-hover',
              )}
              onMouseDown={(e) => {
                e.preventDefault();
                suggest.pick(item);
              }}
            >
              <span>{item.label}</span>
              {item.note ? <span className="text-ink-3 text-xs">{item.note}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Muestra un documento con elementos de React: nunca se interpreta HTML. */
export function RichText({ doc, className }: { doc: RichTextDoc; className?: string }) {
  return <div className={cn(bodyClass, className)}>{renderAll(doc.content)}</div>;
}

const renderAll = (nodes: RichTextDoc[] = []): ReactNode =>
  nodes.map((node, i) => <Fragment key={i}>{renderNode(node)}</Fragment>);

function renderNode(node: RichTextDoc): ReactNode {
  switch (node.type) {
    case 'text':
      return (node.marks ?? []).reduce<ReactNode>((inner, mark) => {
        if (mark.type === 'bold') return <strong>{inner}</strong>;
        if (mark.type === 'italic') return <em>{inner}</em>;
        const href = mark.attrs?.href;
        return mark.type === 'link' && typeof href === 'string' && SAFE_LINK.test(href) ? (
          <a href={href} target="_blank" rel="noopener noreferrer nofollow">
            {inner}
          </a>
        ) : (
          inner
        );
      }, node.text);
    case 'hardBreak':
      return <br />;
    case 'mention':
      return <span className={mentionClass}>{`@${String(node.attrs?.label ?? '')}`}</span>;
    case 'paragraph':
      return <p>{node.content?.length ? renderAll(node.content) : <br />}</p>;
    case 'bulletList':
      return <ul>{renderAll(node.content)}</ul>;
    case 'orderedList':
      return <ol>{renderAll(node.content)}</ol>;
    case 'listItem':
      return <li>{renderAll(node.content)}</li>;
    default:
      return renderAll(node.content);
  }
}
