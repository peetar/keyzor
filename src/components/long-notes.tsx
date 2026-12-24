"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import { ChevronDown, ChevronRight } from "lucide-react";

/** The formatter loads when someone first opens a note, so the list itself stays light. */
const NotesMarkdown = dynamic(() => import("@/components/notes-markdown"), {
  loading: () => <p className="text-xs text-slate-500">Loading notes…</p>,
});

export function LongNotes({ title, preview, text }: { title: string; preview: string; text: string }) {
  const [open, setOpen] = useState(false);
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <div className="space-y-1.5">
      {!open && preview && <p className="text-xs text-slate-600 break-words">{preview}</p>}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`${open ? "Hide" : "Read"} notes for ${title}`}
        className="inline-flex items-center gap-1 py-1 text-xs font-medium text-indigo-700"
      >
        <Icon className="w-3.5 h-3.5" aria-hidden />
        {open ? "Hide notes" : "Read notes"}
      </button>
      {open && (
        <div className="border-l-2 border-indigo-100 pl-3">
          <NotesMarkdown text={text} />
        </div>
      )}
    </div>
  );
}
