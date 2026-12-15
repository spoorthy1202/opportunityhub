'use client';

import { useRef } from 'react';

export interface TabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
}

interface TabsProps<T extends string> {
  items: TabItem<T>[];
  active: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
}

export function Tabs<T extends string>({
  items,
  active,
  onChange,
  ariaLabel = 'Workspace sections',
}: TabsProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (idx: number, key: string) => {
    if (items.length === 0) return;
    let nextIdx: number | null = null;
    if (key === 'ArrowRight') nextIdx = (idx + 1) % items.length;
    else if (key === 'ArrowLeft') nextIdx = (idx - 1 + items.length) % items.length;
    else if (key === 'Home') nextIdx = 0;
    else if (key === 'End') nextIdx = items.length - 1;

    if (nextIdx !== null) {
      onChange(items[nextIdx].id);
      refs.current[nextIdx]?.focus();
    }
  };

  return (
    <div className="tabs-list" role="tablist" aria-label={ariaLabel}>
      {items.map((item, idx) => {
        const selected = item.id === active;
        return (
          <button
            key={item.id}
            ref={(el) => {
              refs.current[idx] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${item.id}`}
            aria-selected={selected}
            aria-controls={`panel-${item.id}`}
            tabIndex={selected ? 0 : -1}
            className="tab-trigger"
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => {
              if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) {
                e.preventDefault();
                handleKeyDown(idx, e.key);
              }
            }}
          >
            <span>{item.label}</span>
            {item.count !== undefined && <span className="tab-count">{item.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
