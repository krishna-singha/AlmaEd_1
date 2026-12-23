'use client';

import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useMemo,
  useState,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type TdHTMLAttributes,
  type ThHTMLAttributes,
} from 'react';
import { cn } from './cn';

type SortDir = 'asc' | 'desc';

interface TableSortContextValue {
  sortable: boolean;
  sortCol: number | null;
  sortDir: SortDir;
  toggleSort: (col: number) => void;
}

const TableSortContext = createContext<TableSortContextValue>({
  sortable: false,
  sortCol: null,
  sortDir: 'asc',
  toggleSort: () => {},
});

const HeaderRowContext = createContext(false);

function extractSortText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractSortText).join(' ').trim();
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (props['data-sort-value'] != null) return String(props['data-sort-value']);
    if (props.children != null) return extractSortText(props.children as ReactNode);
    if (typeof props.status === 'string') return props.status;
  }
  return '';
}

function parseSortableValue(raw: string): number | string {
  const s = raw.trim();
  if (!s || s === '—' || s === '-') return '';

  // Match "YYYY-MM-DD · h:mm AM/PM" (IST class schedule format)
  const istMatch = /^(\d{4}-\d{2}-\d{2})\s*[·•]\s*(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(s);
  if (istMatch) {
    const [, ymd, hhStr, mmStr, ampm] = istMatch;
    let hh = Number(hhStr) % 12;
    if (ampm!.toUpperCase() === 'PM') hh += 12;
    return `${ymd} ${String(hh).padStart(2, '0')}:${mmStr}`;
  }

  // Match currency or plain numbers like "₹1,500", "12", "-3"
  const numCandidate = s.replace(/[₹$,\s]/g, '');
  if (/^-?\d+(\.\d+)?$/.test(numCandidate)) {
    const n = Number(numCandidate);
    if (Number.isFinite(n)) return n;
  }

  return s.toLowerCase();
}

function compareSortText(aRaw: string, bRaw: string): number {
  const a = parseSortableValue(aRaw);
  const b = parseSortableValue(bRaw);
  if (a === b) return 0;
  if (a === '') return 1;
  if (b === '') return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

export function Table({
  className,
  sortable = true,
  ...props
}: HTMLAttributes<HTMLTableElement> & { sortable?: boolean }) {
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  function toggleSort(col: number) {
    if (sortCol === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(col);
      setSortDir('asc');
    }
  }

  return (
    <TableSortContext.Provider value={{ sortable, sortCol, sortDir, toggleSort }}>
      <div className="overflow-x-auto">
        <table className={cn('w-full border-collapse text-sm', className)} {...props} />
      </div>
    </TableSortContext.Provider>
  );
}

export function TableHeader({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <HeaderRowContext.Provider value={true}>
      <thead className={className} {...props} />
    </HeaderRowContext.Provider>
  );
}

export function TableBody({ className, children, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  const { sortable, sortCol, sortDir } = useContext(TableSortContext);

  const sortedChildren = useMemo(() => {
    const rows = Children.toArray(children);
    if (!sortable || sortCol === null || rows.length <= 1) return rows;

    const hasColSpanRow = rows.some((r) => {
      if (!isValidElement(r)) return false;
      const cells = Children.toArray((r.props as { children?: ReactNode }).children);
      return cells.length === 1 && isValidElement(cells[0]) && Number((cells[0].props as { colSpan?: number }).colSpan ?? 1) > 1;
    });
    if (hasColSpanRow) return rows;

    const mult = sortDir === 'asc' ? 1 : -1;
    return [...rows].sort((rowA, rowB) => {
      if (!isValidElement(rowA) || !isValidElement(rowB)) return 0;
      const cellsA = Children.toArray((rowA.props as { children?: ReactNode }).children);
      const cellsB = Children.toArray((rowB.props as { children?: ReactNode }).children);
      const textA = extractSortText(cellsA[sortCol]);
      const textB = extractSortText(cellsB[sortCol]);
      return compareSortText(textA, textB) * mult;
    });
  }, [children, sortable, sortCol, sortDir]);

  return (
    <tbody className={cn('divide-y divide-line', className)} {...props}>
      {sortedChildren}
    </tbody>
  );
}

export function TableRow({ className, children, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  const isHeader = useContext(HeaderRowContext);

  const renderedChildren = isHeader
    ? Children.map(children, (child, idx) => {
        if (isValidElement(child)) {
          return cloneElement(child as ReactElement<{ 'data-col-index'?: number }>, {
            'data-col-index': idx,
          });
        }
        return child;
      })
    : children;

  return (
    <tr className={cn('transition-colors duration-150 hover:bg-surface-muted/60', className)} {...props}>
      {renderedChildren}
    </tr>
  );
}

export function TableHead({
  className,
  children,
  sortable: colSortable = true,
  ...props
}: ThHTMLAttributes<HTMLTableCellElement> & { sortable?: boolean; 'data-col-index'?: number }) {
  const { sortable, sortCol, sortDir, toggleSort } = useContext(TableSortContext);
  const colIndex = (props as { 'data-col-index'?: number })['data-col-index'];
  const restProps = { ...props };
  delete (restProps as { 'data-col-index'?: number })['data-col-index'];

  const hasText = extractSortText(children).length > 0;
  const canSort = sortable && colSortable && typeof colIndex === 'number' && hasText;
  const isActive = canSort && sortCol === colIndex;
  const icon = isActive ? (sortDir === 'asc' ? '↑' : '↓') : '↕';

  return (
    <th
      className={cn(
        'whitespace-nowrap bg-surface-muted px-3 py-2.5 text-left text-sm font-normal text-ink first:rounded-l-lg last:rounded-r-lg',
        className,
      )}
      {...restProps}
    >
      {canSort ? (
        <button
          type="button"
          onClick={() => toggleSort(colIndex)}
          className="inline-flex items-center gap-1 font-medium text-ink-muted hover:text-ink"
        >
          <span>{children}</span>
          <span className={cn('text-[11px]', isActive ? 'text-primary-600' : 'text-ink-subtle')}>
            {icon}
          </span>
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export function TableCell({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn('whitespace-nowrap px-3 py-3.5 align-middle text-ink-muted', className)} {...props} />;
}
