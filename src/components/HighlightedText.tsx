import { splitHighlightSegments } from '../utils/keywordMatcher';

interface HighlightedTextProps {
  text: string;
  keywords: string[];
  className?: string;
}

export function HighlightedText({ text, keywords, className }: HighlightedTextProps) {
  const segments = splitHighlightSegments(text, keywords);
  return (
    <span className={className}>
      {segments.map((seg, idx) =>
        seg.highlighted ? (
          <mark key={idx} className="bg-amber-200/90 text-slate-900 px-0.5 rounded-xs font-semibold">
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        )
      )}
    </span>
  );
}
