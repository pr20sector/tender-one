import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { TenderStage } from '../types/tender';

export interface StageOptionStyle {
  value: TenderStage;
  label: string;
  textClass: string;
  hoverClass: string;
  borderClass: string;
}

export const STAGE_OPTIONS: StageOptionStyle[] = [
  {
    value: 'none',
    label: 'Без этапа',
    textClass: 'text-slate-600',
    hoverClass: 'hover:bg-slate-100',
    borderClass: 'border-slate-200',
  },
  {
    value: 'studying',
    label: 'Изучаем',
    textClass: 'text-blue-700',
    hoverClass: 'hover:bg-blue-50',
    borderClass: 'border-blue-200',
  },
  {
    value: 'preparing',
    label: 'Готовим документы',
    textClass: 'text-amber-700',
    hoverClass: 'hover:bg-amber-50',
    borderClass: 'border-amber-200',
  },
  {
    value: 'submitted',
    label: 'Документы поданы',
    textClass: 'text-violet-700',
    hoverClass: 'hover:bg-violet-50',
    borderClass: 'border-violet-200',
  },
  {
    value: 'won',
    label: 'Выигран',
    textClass: 'text-emerald-700',
    hoverClass: 'hover:bg-emerald-50',
    borderClass: 'border-emerald-200',
  },
];

interface StageDropdownProps {
  value: TenderStage;
  onChange: (stage: TenderStage) => void;
  align?: 'left' | 'right';
}

export function StageDropdown({ value, onChange, align = 'left' }: StageDropdownProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const current = STAGE_OPTIONS.find((opt) => opt.value === value) || STAGE_OPTIONS[0];

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center justify-between gap-1.5 px-2.5 py-1 text-xs font-medium bg-white border rounded-md transition-colors whitespace-nowrap ${current.borderClass} ${current.textClass} hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-600`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span>{current.label}</span>
        <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" />
      </button>

      {open && (
        <div
          role="listbox"
          className={`absolute z-40 mt-1 w-48 bg-white border border-slate-200 rounded-lg shadow-lg py-1 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {STAGE_OPTIONS.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full px-3 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${opt.textClass} ${opt.hoverClass}`}
              >
                <span>{opt.label}</span>
                {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
