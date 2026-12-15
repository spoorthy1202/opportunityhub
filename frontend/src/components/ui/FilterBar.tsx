'use client';

import type { ReactNode } from 'react';

export interface SelectFilterOption {
  value: string;
  label: string;
}

export interface SelectFilterConfig {
  id: string;
  label: string;
  value: string;
  options: SelectFilterOption[];
  onChange: (value: string) => void;
}

interface FilterBarProps {
  search?: {
    label?: string;
    placeholder?: string;
    value: string;
    onChange: (value: string) => void;
  };
  selects?: SelectFilterConfig[];
  onReset?: () => void;
  hasActiveFilters?: boolean;
  actions?: ReactNode;
}

export function FilterBar({ search, selects = [], onReset, hasActiveFilters, actions }: FilterBarProps) {
  return (
    <div className="filter-bar" role="search">
      {search && (
        <label className="filter-field-search">
          {search.label ?? 'Search'}
          <input
            type="search"
            value={search.value}
            placeholder={search.placeholder ?? 'Filter records...'}
            onChange={(e) => search.onChange(e.target.value)}
          />
        </label>
      )}

      {selects.map((sel) => (
        <label key={sel.id} className="filter-field">
          {sel.label}
          <select value={sel.value} onChange={(e) => sel.onChange(e.target.value)}>
            {sel.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      ))}

      {onReset && hasActiveFilters && (
        <button type="button" className="btn secondary sm" onClick={onReset}>
          Reset
        </button>
      )}

      {actions}
    </div>
  );
}
