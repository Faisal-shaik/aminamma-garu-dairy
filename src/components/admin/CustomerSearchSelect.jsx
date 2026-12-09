import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Search, X, AlertCircle, Loader2, Check } from 'lucide-react';
import {
  getCustomerById,
  isDeletedCustomerProfile,
  searchCustomers,
} from '../../services/financeService';
import {
  dedupeCustomers,
  filterCustomersByQuery,
  formatCustomerOptionLabel,
} from '../../utils/customerSearch';
import { formatDbError } from '../../utils/formatters';

/**
 * Reusable searchable customer selector for Admin Portal forms, filters, and ledgers.
 * Uses server-side search + pagination by default (never fetches the entire customer table),
 * and supports local arrays when pre-supplied.
 */
export function CustomerSearchSelect({
  value = '',
  selectedCustomer = null,
  onChange,
  customers = null,
  label,
  required = false,
  disabled = false,
  placeholder = 'Search by name, mobile, email, or customer ID...',
  onlySelectable = false,
  includeDeleted = false,
  allowAll = false,
  allValue = 'all',
  allLabel = 'All Customers',
  autoSelectFirst = false,
  pageSize = 20,
  className = '',
}) {
  const inputId = useId();
  const listboxId = useId();
  const containerRef = useRef(null);
  const autoSelectedRef = useRef(false);
  const requestIdRef = useRef(0);

  const [open, setOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [resolvedSelected, setResolvedSelected] = useState(selectedCustomer || null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const isLocalMode = Array.isArray(customers);
  const hasAllSelected = allowAll && value === allValue;
  const hasSelection = Boolean(value) && !hasAllSelected;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchText);
      setPage(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  // Sync resolved selected object from prop or local list or one-off lookup by ID
  useEffect(() => {
    if (!value || hasAllSelected) {
      setResolvedSelected(null);
      return;
    }
    if (selectedCustomer && selectedCustomer.id === value) {
      setResolvedSelected(selectedCustomer);
      return;
    }
    const foundInRows = rows.find((c) => c.id === value);
    if (foundInRows) {
      setResolvedSelected(foundInRows);
      return;
    }
    if (isLocalMode) {
      const foundLocal = customers.find((c) => c.id === value) || null;
      setResolvedSelected(foundLocal);
      return;
    }
    let active = true;
    getCustomerById(value)
      .then((c) => {
        if (active && c) setResolvedSelected(c);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [value, hasAllSelected, selectedCustomer, rows, isLocalMode, customers]);

  const loadCustomers = async ({ targetPage = page, query = debouncedSearch } = {}) => {
    if (isLocalMode) {
      const base = onlySelectable
        ? customers.filter((c) => c && c.is_active !== false && !isDeletedCustomerProfile(c))
        : includeDeleted
          ? customers
          : customers.filter((c) => !isDeletedCustomerProfile(c));
      const matched = filterCustomersByQuery(base, query, { includeVillage: true });
      const start = (targetPage - 1) * pageSize;
      setRows(matched.slice(start, start + pageSize));
      setTotalCount(matched.length);
      setTotalPages(Math.max(1, Math.ceil(matched.length / pageSize)));
      setErrorMsg('');
      setLoading(false);
      return;
    }

    const reqId = ++requestIdRef.current;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await searchCustomers({
        search: query,
        onlySelectable,
        includeDeleted,
        page: targetPage,
        pageSize,
      });
      if (reqId !== requestIdRef.current) return;
      const safeRows = dedupeCustomers(res.rows);
      setRows(safeRows);
      setTotalCount(res.totalCount);
      setTotalPages(res.totalPages);

      if (autoSelectFirst && !autoSelectedRef.current && !value && safeRows.length > 0) {
        autoSelectedRef.current = true;
        onChange?.(safeRows[0].id, safeRows[0]);
      }
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      setErrorMsg(formatDbError(err, 'Could not load matching customers.'));
      setRows([]);
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!open && !(autoSelectFirst && !value && !autoSelectedRef.current)) return;
    loadCustomers({ targetPage: page, query: debouncedSearch });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, debouncedSearch, page, onlySelectable, includeDeleted, customers]);

  const handleSelectCustomer = (customer) => {
    setResolvedSelected(customer);
    setOpen(false);
    setSearchText('');
    onChange?.(customer.id, customer);
  };

  const handleClearSelection = (e) => {
    if (e) e.stopPropagation();
    setResolvedSelected(null);
    setSearchText('');
    setPage(1);
    onChange?.(allowAll ? allValue : '', null);
  };

  const handleKeyDown = (e) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      setOpen(true);
      return;
    }
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (rows.length === 0 ? -1 : (prev + 1) % rows.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (rows.length === 0 ? -1 : (prev - 1 + rows.length) % rows.length));
    } else if (e.key === 'Enter' && activeIndex >= 0 && rows[activeIndex]) {
      e.preventDefault();
      handleSelectCustomer(rows[activeIndex]);
    }
  };

  const displaySummary = hasAllSelected
    ? allLabel
    : resolvedSelected
      ? formatCustomerOptionLabel(resolvedSelected)
      : hasSelection
        ? `Customer (${value.slice(0, 8)}...)`
        : '';

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label htmlFor={inputId} className="block text-xs font-semibold mb-1 text-[#102B24]">
          {label}
          {required ? ' *' : ''}
        </label>
      )}

      <div
        className={`flex items-center justify-between gap-2 rounded-xl border bg-white px-3 py-2 text-sm transition ${
          open ? 'border-[#173D32] ring-2 ring-[#173D32]/15' : 'border-gray-200'
        } ${disabled ? 'opacity-60 pointer-events-none bg-gray-50' : 'cursor-pointer'}`}
        onClick={() => {
          if (!disabled) setOpen((v) => !v);
        }}
      >
        <div className="flex-1 min-w-0">
          {displaySummary ? (
            <div className="flex items-center gap-2 min-w-0">
              <span className="truncate font-semibold text-[#102B24]">{displaySummary}</span>
              {resolvedSelected?.email && (
                <span className="hidden sm:inline truncate text-xs text-[#4A554E]">
                  ({resolvedSelected.email})
                </span>
              )}
            </div>
          ) : (
            <span className="text-gray-400 truncate block">{placeholder}</span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {(hasSelection || (allowAll && value !== allValue)) && (
            <button
              type="button"
              onClick={handleClearSelection}
              aria-label="Clear selected customer"
              title="Clear selection"
              className="p-1 rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-800 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <ChevronDown className={`h-4 w-4 text-[#4A554E] transition ${open ? 'rotate-180' : ''}`} />
        </div>
      </div>

      {/* Native validation guard when required */}
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={hasSelection ? value : ''}
          onChange={() => {}}
          className="sr-only"
        />
      )}

      {open && (
        <div
          className="absolute left-0 right-0 sm:min-w-72 z-40 mt-1.5 rounded-2xl border border-[#173D32]/20 bg-white shadow-xl overflow-hidden"
          onKeyDown={handleKeyDown}
        >
          <div className="p-2.5 border-b border-gray-100 bg-[#F8F5EC]/70 flex items-center gap-2">
            <Search className="h-4 w-4 text-[#4A554E] shrink-0" />
            <input
              id={inputId}
              type="text"
              autoFocus
              role="combobox"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-autocomplete="list"
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                setActiveIndex(-1);
              }}
              placeholder={placeholder}
              className="w-full min-w-0 bg-transparent text-base sm:text-sm text-[#102B24] focus:outline-none"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => {
                  setSearchText('');
                  setPage(1);
                }}
                aria-label="Clear search query"
                className="p-1 rounded text-gray-400 hover:text-gray-700 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div id={listboxId} role="listbox" className="max-h-64 overflow-y-auto divide-y divide-gray-100">
            {allowAll && !searchText.trim() && (
              <button
                type="button"
                role="option"
                aria-selected={hasAllSelected}
                onClick={() => {
                  setResolvedSelected(null);
                  setOpen(false);
                  setSearchText('');
                  onChange?.(allValue, null);
                }}
                className={`w-full text-left px-3.5 py-2.5 text-xs font-bold flex items-center justify-between hover:bg-[#F8F5EC] cursor-pointer ${
                  hasAllSelected ? 'bg-[#DCE7D9] text-[#102B24]' : 'text-[#4A554E]'
                }`}
              >
                <span>{allLabel}</span>
                {hasAllSelected && <Check className="h-3.5 w-3.5 text-[#173D32]" />}
              </button>
            )}

            {loading ? (
              <div className="px-4 py-5 flex items-center justify-center gap-2 text-xs text-[#4A554E]">
                <Loader2 className="h-4 w-4 animate-spin text-[#173D32]" />
                <span>Loading customers...</span>
              </div>
            ) : errorMsg ? (
              <div className="px-4 py-4 text-xs text-red-700 bg-red-50 flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0 break-words">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{errorMsg}</span>
                </span>
                <button
                  type="button"
                  onClick={() => loadCustomers({ targetPage: page, query: debouncedSearch })}
                  className="rounded-lg border border-red-200 bg-white px-2.5 py-1 font-bold text-red-700 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : rows.length === 0 ? (
              <div className="px-4 py-5 text-center text-xs text-[#4A554E]">No customers found</div>
            ) : (
              rows.map((c, idx) => {
                const isSelected = c.id === value;
                const isDeleted = isDeletedCustomerProfile(c);
                const isInactive = c.is_active === false;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelectCustomer(c)}
                    className={`w-full text-left px-3.5 py-2.5 transition flex items-start justify-between gap-2 cursor-pointer ${
                      isSelected
                        ? 'bg-[#DCE7D9]'
                        : idx === activeIndex
                          ? 'bg-[#F8F5EC]'
                          : 'hover:bg-[#F8F5EC]'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-xs sm:text-sm text-[#102B24] truncate">
                          {c.full_name}
                        </span>
                        {c.customer_code && (
                          <span className="font-mono text-[10px] font-bold text-[#173D32] bg-[#DCE7D9] px-1.5 py-0.5 rounded">
                            {c.customer_code}
                          </span>
                        )}
                        {isDeleted ? (
                          <span className="text-[10px] font-bold text-red-700 bg-red-50 px-1.5 py-0.5 rounded">
                            Deleted
                          </span>
                        ) : isInactive ? (
                          <span className="text-[10px] font-bold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded">
                            Inactive
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-[#4A554E] truncate">
                        {c.mobile}
                        {c.email ? ` · ${c.email}` : ''}
                      </p>
                    </div>
                    {isSelected && <Check className="h-4 w-4 text-[#173D32] shrink-0 mt-0.5" />}
                  </button>
                );
              })
            )}
          </div>

          {!loading && !errorMsg && totalCount > pageSize && (
            <div className="px-3 py-2 border-t border-gray-100 bg-[#F8F5EC]/70 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4A554E]">
              <span>
                Page {page} of {totalPages} ({totalCount} customers)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-gray-200 bg-white px-2 py-0.5 font-semibold disabled:opacity-50 cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-lg border border-gray-200 bg-white px-2 py-0.5 font-semibold disabled:opacity-50 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
