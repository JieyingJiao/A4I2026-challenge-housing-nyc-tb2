"use client";

import React from "react";

function renderInline(text: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      tokens.push(
        <strong key={`b-${keyIdx++}`} className="font-semibold text-[var(--text-primary)]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      tokens.push(
        <code
          key={`c-${keyIdx++}`}
          className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--text-primary)]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      tokens.push(
        <em key={`i-${keyIdx++}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(token);
      if (linkMatch) {
        tokens.push(
          <a
            key={`a-${keyIdx++}`}
            href={linkMatch[2]}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-[var(--accent-primary)] underline decoration-[var(--accent-primary)]/40 underline-offset-2 hover:decoration-[var(--accent-primary)]"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        tokens.push(token);
      }
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }

  return tokens;
}

export function FormattedMarkdown({
  content,
  className = "",
  compact = false,
}: {
  content: string;
  className?: string;
  compact?: boolean;
}) {
  if (!content || !content.trim()) return null;

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      const headingClass =
        level === 1
          ? "text-sm font-extrabold tracking-tight text-[var(--text-primary)]"
          : level === 2
          ? "text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)] pt-1"
          : "text-xs font-bold text-[var(--text-primary)]";
      blocks.push(
        <div key={`h-${blockKey++}`} className={headingClass}>
          {renderInline(headingText)}
        </div>
      );
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote
          key={`q-${blockKey++}`}
          className="border-l-2 border-[var(--accent-primary)] bg-[var(--surface-muted)]/50 pl-3 pr-2 py-1.5 text-xs italic text-[var(--text-secondary)] rounded-r-lg"
        >
          {renderInline(quoteLines.join(" "))}
        </blockquote>
      );
      continue;
    }

    // Bullet list
    if (/^\s*[-*•]\s+/.test(rawLine)) {
      const items: Array<{ text: string; nested: boolean }> = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const line = lines[i];
        const nested = /^\s{2,}[-*•]\s+/.test(line);
        items.push({
          text: line.replace(/^\s*[-*•]\s+/, "").trim(),
          nested,
        });
        i++;
      }
      blocks.push(
        <ul key={`ul-${blockKey++}`} className={compact ? "space-y-1" : "space-y-1.5"}>
          {items.map((item, idx) => (
            <li
              key={idx}
              className={`flex items-start gap-2 ${
                item.nested ? "ml-4 text-xs" : ""
              } text-[var(--text-secondary)] leading-relaxed`}
            >
              <span
                aria-hidden="true"
                className={`mt-2 shrink-0 rounded-full ${
                  item.nested
                    ? "h-1 w-1 bg-[var(--text-muted)]"
                    : "h-1.5 w-1.5 bg-[var(--accent-primary)]"
                }`}
              />
              <span className="flex-1">{renderInline(item.text)}</span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list
    if (/^\s*\d+\.\s+/.test(rawLine)) {
      const items: Array<{ num: string; text: string }> = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const m = /^\s*(\d+)\.\s+(.+)$/.exec(lines[i]);
        if (m) {
          items.push({ num: m[1], text: m[2].trim() });
        }
        i++;
      }
      blocks.push(
        <ol key={`ol-${blockKey++}`} className={compact ? "space-y-1" : "space-y-1.5"}>
          {items.map((item, idx) => (
            <li
              key={idx}
              className="flex items-start gap-2 text-[var(--text-secondary)] leading-relaxed"
            >
              <span className="mt-0.5 inline-flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded bg-[var(--accent-soft)] px-1 font-mono text-[10px] font-bold text-[var(--accent-primary)]">
                {item.num}
              </span>
              <span className="flex-1">{renderInline(item.text)}</span>
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (collect consecutive non-special lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,4})\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith(">") &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={`p-${blockKey++}`} className="text-[var(--text-secondary)] leading-relaxed">
        {renderInline(paraLines.join(" "))}
      </p>
    );
  }

  return (
    <div className={`${compact ? "space-y-1.5 text-xs" : "space-y-2 text-sm"} ${className}`}>
      {blocks}
    </div>
  );
}
