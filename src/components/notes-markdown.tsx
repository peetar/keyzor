/** Item notes as formatted Markdown, sized for a list row. Works on the server and in the browser. */
import React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const LINK = "text-indigo-700 underline underline-offset-2 break-words";
const heading = ({ children }: { children?: React.ReactNode }) => (
  <p className="font-semibold text-slate-900 pt-2 first:pt-0">{children}</p>
);

const components: Components = {
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  h5: heading,
  h6: heading,
  // Notes typed by hand rely on single line breaks, which Markdown would join.
  p: ({ children }) => <p className="whitespace-pre-line">{children}</p>,
  ul: ({ children }) => <ul className="list-disc pl-5 space-y-1">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="list-decimal pl-5 space-y-1">
      {children}
    </ol>
  ),
  blockquote: ({ children }) => <blockquote className="border-l-2 border-slate-300 pl-3 text-slate-600">{children}</blockquote>,
  code: ({ children }) => <code className="rounded bg-slate-100 px-1 font-mono text-[0.9em]">{children}</code>,
  pre: ({ children }) => <pre className="overflow-x-auto rounded-lg bg-slate-100 p-3">{children}</pre>,
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table className="min-w-full border-collapse">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border border-slate-200 bg-slate-50 px-2 py-1 text-left font-semibold">{children}</th>,
  td: ({ children }) => <td className="border border-slate-200 px-2 py-1 align-top">{children}</td>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
      {children}
    </a>
  ),
  // A link instead of the picture: loading one would tell its site that the user opened their notes.
  img: ({ src, alt }) =>
    typeof src === "string" && src ? (
      <a href={src} target="_blank" rel="noopener noreferrer" className={LINK}>
        {alt || "Image"}
      </a>
    ) : null,
  hr: () => <hr className="border-slate-200" />,
};

export default function NotesMarkdown({ text, compact }: { text: string; compact?: boolean }) {
  return (
    <div className={`space-y-2 text-slate-700 break-words min-w-0 ${compact ? "text-xs" : "text-sm leading-relaxed"}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
