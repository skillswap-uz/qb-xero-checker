'use client';

import React, { useMemo, useState } from 'react';

type IssueType =
  | 'Duplicate'
  | 'Missing Field'
  | 'Balance Mismatch'
  | 'Trial Balance Imbalance';
type ReviewStatus = 'Needs Correction' | 'Reviewed';
type StatusFilter = 'All' | ReviewStatus;
type IssueFilter = 'All' | IssueType;

interface LedgerRow {
  rowNumber: number;
  date: string;
  accountCode: string;
  accountName: string;
  reference: string;
  debit: number;
  credit: number;
}

interface ExceptionItem {
  id: string;
  rowNumber: number;
  issueType: IssueType;
  accountOrRef: string;
  reason: string;
  status: ReviewStatus;
}

interface CsvAnalysisResult {
  error?: string;
  rows: LedgerRow[];
  totalDebit: number;
  totalCredit: number;
  difference: number;
  isMatched: boolean;
  exceptions: ExceptionItem[];
}

interface SourceFileState {
  fileName: string;
  rows: LedgerRow[];
  totalDebit: number;
  totalCredit: number;
  difference: number;
  isMatched: boolean;
  error: string;
}

const TEMPLATE_CSV = `Date,Account Code,Account Name,Reference,Debit,Credit
2026-01-05,1000,Business Checking,DEP-101,15000.00,0.00`;

const SAMPLE_QB_CSV = `Date,Account Code,Account Name,Reference,Debit,Credit
2026-01-05,1000,Business Checking,DEP-101,15000.00,0.00
2026-01-06,2000,Accounts Payable,BILL-201,0.00,15000.00
2026-01-08,4000,Consulting Income,INV-301,0.00,25000.00
2026-01-08,1000,Business Checking,INV-301,25000.00,0.00
2026-01-10,6100,Software & Subscriptions,INV-8841,1250.00,0.00
2026-01-10,1000,Business Checking,INV-8841,0.00,1250.00
2026-01-10,6100,Software & Subscriptions,INV-8841,1250.00,0.00
2026-01-12,1500,Office Equipment,JE-2026-09,3420.00,0.00
2026-01-12,1000,Business Checking,JE-2026-09,0.00,3240.00
2026-01-14,,Office Supplies,EXP-4012,450.00,0.00
2026-01-14,1000,Business Checking,EXP-4012,0.00,450.00`;

const SAMPLE_XERO_CSV = `Date,Account Code,Account Name,Reference,Debit,Credit
2026-01-05,1000,Business Checking,DEP-101,15000.00,0.00
2026-01-06,2000,Accounts Payable,BILL-201,0.00,15000.00
2026-01-08,4000,Consulting Income,INV-301,0.00,25000.00
2026-01-08,1000,Business Checking,INV-301,25000.00,0.00
2026-01-10,6100,Software & Subscriptions,INV-8841,1250.00,0.00
2026-01-10,1000,Business Checking,INV-8841,0.00,1250.00
2026-01-12,1500,Office Equipment,JE-2026-09,3420.00,0.00
2026-01-12,1000,Business Checking,JE-2026-09,0.00,3420.00
2026-01-14,6200,Office Supplies,EXP-4012,450.00,0.00
2026-01-14,1000,Business Checking,EXP-4012,0.00,450.00`;

const EMPTY_SOURCE_STATE: SourceFileState = {
  fileName: 'No file loaded',
  rows: [],
  totalDebit: 0,
  totalCredit: 0,
  difference: 0,
  isMatched: false,
  error: '',
};

const EMPTY_RESULT: CsvAnalysisResult = {
  rows: [],
  totalDebit: 0,
  totalCredit: 0,
  difference: 0,
  isMatched: false,
  exceptions: [],
};

function parseStrictNumber(val: string): number | null {
  const trimmed = (val || '').trim();
  if (!trimmed) return 0;
  const cleaned = trimmed.replace(/[$,\s]/g, '');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(cleaned)) {
    return null;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function cleanAccountDisplay(code: string, name: string): string {
  const c = code.trim();
  const n = name.trim();
  if (!c && !n) return 'Unnamed Account';
  if (!c) return n;
  if (!n) return c;
  if (n.toLowerCase().includes(c.toLowerCase())) return n;
  if (c.toLowerCase() === n.toLowerCase()) return c;
  return `${c} (${n})`;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  return `"${str.replace(/"/g, '""')}"`;
}

function analyzeCsv(csvText: string): CsvAnalysisResult {
  if (!csvText || !csvText.trim()) {
    return {
      ...EMPTY_RESULT,
      error: 'Uploaded file is empty. Please provide a valid trial balance CSV.',
    };
  }

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      ...EMPTY_RESULT,
      error:
        'CSV must include a header row and at least one data row. Required columns: Date, Account Code, Account Name, Reference, Debit, Credit.',
    };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const findCol = (names: string[]) =>
    headers.findIndex((h) => names.some((n) => h.includes(n)));

  const dateIdx = findCol(['date']);
  const codeIdx = findCol(['code', 'acct']);
  const nameIdx = findCol(['account', 'name', 'desc']);
  const refIdx = findCol(['ref', 'num', 'memo']);
  const debitIdx = findCol(['debit', 'dr']);
  const creditIdx = findCol(['credit', 'cr']);

  const missingCols: string[] = [];
  if (dateIdx < 0) missingCols.push('Date');
  if (codeIdx < 0) missingCols.push('Account Code');
  if (nameIdx < 0) missingCols.push('Account Name');
  if (refIdx < 0) missingCols.push('Reference');
  if (debitIdx < 0) missingCols.push('Debit');
  if (creditIdx < 0) missingCols.push('Credit');

  if (missingCols.length > 0) {
    return {
      ...EMPTY_RESULT,
      error: `Missing required CSV column(s): ${missingCols.join(', ')}. Expected: Date, Account Code, Account Name, Reference, Debit, Credit.`,
    };
  }

  const rows: LedgerRow[] = [];
  let totalDebit = 0;
  let totalCredit = 0;

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const debit = parseStrictNumber(cols[debitIdx] ?? '');
    const credit = parseStrictNumber(cols[creditIdx] ?? '');

    if (debit === null || credit === null) {
      return {
        ...EMPTY_RESULT,
        error: `Row ${i + 1} has a non-numeric Debit or Credit value. Amounts must be numeric (e.g., 1500.00 or 0.00).`,
      };
    }

    const row: LedgerRow = {
      rowNumber: i + 1,
      date: cols[dateIdx] ?? '',
      accountCode: cols[codeIdx] ?? '',
      accountName: cols[nameIdx] ?? '',
      reference: cols[refIdx] ?? '',
      debit,
      credit,
    };
    rows.push(row);
    totalDebit += debit;
    totalCredit += credit;
  }

  totalDebit = Number(totalDebit.toFixed(2));
  totalCredit = Number(totalCredit.toFixed(2));
  const difference = Number((totalDebit - totalCredit).toFixed(2));
  const isMatched = Math.abs(difference) < 0.01;

  const exceptions: ExceptionItem[] = [];
  const seenSignatures = new Map<string, number>();
  const duplicateRowNumbers = new Set<number>();
  const byRef = new Map<string, LedgerRow[]>();

  for (const r of rows) {
    const missing: string[] = [];
    if (!r.date) missing.push('Date');
    if (!r.accountCode) missing.push('Account Code');
    if (!r.accountName) missing.push('Account Name');
    if (r.debit === 0 && r.credit === 0) missing.push('Debit/Credit Amount');

    if (missing.length > 0) {
      exceptions.push({
        id: `missing-${r.rowNumber}`,
        rowNumber: r.rowNumber,
        issueType: 'Missing Field',
        accountOrRef: `${r.accountName || 'Unnamed Account'} (Ref: ${r.reference || 'N/A'})`,
        reason: `Missing required field(s): ${missing.join(', ')}.`,
        status: 'Needs Correction',
      });
    }

    const sig = `${r.date}|${r.accountCode}|${r.reference}|${r.debit}|${r.credit}`;
    const prevRow = seenSignatures.get(sig);
    if (prevRow) {
      duplicateRowNumbers.add(r.rowNumber);
      exceptions.push({
        id: `dup-${r.rowNumber}`,
        rowNumber: r.rowNumber,
        issueType: 'Duplicate',
        accountOrRef: `${cleanAccountDisplay(r.accountCode, r.accountName)} (Ref: ${r.reference || 'N/A'})`,
        reason: `Exact duplicate of Row ${prevRow} ($${(r.debit || r.credit).toFixed(2)}).`,
        status: 'Needs Correction',
      });
    } else {
      seenSignatures.set(sig, r.rowNumber);
    }

    if (r.reference) {
      const list = byRef.get(r.reference) ?? [];
      list.push(r);
      byRef.set(r.reference, list);
    }
  }

  byRef.forEach((group, ref) => {
    if (group.length > 1) {
      const dr = group.reduce((s, x) => s + x.debit, 0);
      const cr = group.reduce((s, x) => s + x.credit, 0);
      const diff = Number((dr - cr).toFixed(2));
      if (Math.abs(diff) >= 0.01) {
        const rowNums = group.map((x) => x.rowNumber).join(', ');
        const uniqueAccts = Array.from(
          new Set(group.map((x) => cleanAccountDisplay(x.accountCode, x.accountName)))
        );
        const accts = uniqueAccts.join(' vs ');
        const hasDupInGroup = group.some((x) => duplicateRowNumbers.has(x.rowNumber));
        const overlapNote = hasDupInGroup
          ? ' Note: Includes a flagged duplicate row affecting group totals.'
          : '';

        exceptions.push({
          id: `mismatch-${ref}`,
          rowNumber: group[0].rowNumber,
          issueType: 'Balance Mismatch',
          accountOrRef: `${accts} (Ref: ${ref})`,
          reason: `Rows ${rowNums} have Debit $${dr.toFixed(2)} vs Credit $${cr.toFixed(2)} (variance: $${Math.abs(diff).toFixed(2)}).${overlapNote}`,
          status: 'Needs Correction',
        });
      }
    }
  });

  if (!isMatched) {
    exceptions.push({
      id: 'trial-balance-imbalance',
      rowNumber: rows[0]?.rowNumber ?? 1,
      issueType: 'Trial Balance Imbalance',
      accountOrRef: `All Ledger Rows (${rows.length} rows)`,
      reason: `Total Debit $${totalDebit.toFixed(2)} vs Total Credit $${totalCredit.toFixed(2)} (difference: $${Math.abs(difference).toFixed(2)}).`,
      status: 'Needs Correction',
    });
  }

  exceptions.sort((a, b) => a.rowNumber - b.rowNumber);

  return { rows, totalDebit, totalCredit, difference, isMatched, exceptions };
}

function validateSourceText(text: string, label: string): SourceFileState {
  const result = analyzeCsv(text);
  if (result.error) {
    return {
      ...EMPTY_SOURCE_STATE,
      fileName: label,
      error: result.error,
    };
  }
  return {
    fileName: label,
    rows: result.rows,
    totalDebit: result.totalDebit,
    totalCredit: result.totalCredit,
    difference: result.difference,
    isMatched: result.isMatched,
    error: '',
  };
}

export default function HomePage() {
  const [fileName, setFileName] = useState<string>('No file loaded');
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [totalDebit, setTotalDebit] = useState<number>(0);
  const [totalCredit, setTotalCredit] = useState<number>(0);
  const [difference, setDifference] = useState<number>(0);
  const [isMatched, setIsMatched] = useState<boolean>(false);
  const [exceptions, setExceptions] = useState<ExceptionItem[]>([]);
  const [validationError, setValidationError] = useState<string>('');
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [issueFilter, setIssueFilter] = useState<IssueFilter>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Dual-file import module state (Source: QuickBooks Desktop, Target: Xero)
  const [qbSource, setQbSource] = useState<SourceFileState>(EMPTY_SOURCE_STATE);
  const [xeroTarget, setXeroTarget] = useState<SourceFileState>(EMPTY_SOURCE_STATE);

  const clearReconciliationState = (nextFileName: string) => {
    setFileName(nextFileName);
    setRows([]);
    setTotalDebit(0);
    setTotalCredit(0);
    setDifference(0);
    setIsMatched(false);
    setExceptions([]);
    setStatusFilter('All');
    setIssueFilter('All');
    setSearchQuery('');
  };

  const loadCsvText = (text: string, label: string) => {
    const result = analyzeCsv(text);
    if (result.error) {
      clearReconciliationState(label);
      setValidationError(result.error);
      return;
    }

    setValidationError('');
    setFileName(label);
    setRows(result.rows);
    setTotalDebit(result.totalDebit);
    setTotalCredit(result.totalCredit);
    setDifference(result.difference);
    setIsMatched(result.isMatched);
    setExceptions(result.exceptions);
    setStatusFilter('All');
    setIssueFilter('All');
    setSearchQuery('');
  };

  const resetAll = () => {
    clearReconciliationState('No file loaded');
    setValidationError('');
    setQbSource(EMPTY_SOURCE_STATE);
    setXeroTarget(EMPTY_SOURCE_STATE);
  };

  const downloadTemplateCsv = () => {
    const blob = new Blob([TEMPLATE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'qb-to-xero-trial-balance-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFile = (file?: File) => {
    if (!file) return;
    const isCsv =
      file.name.toLowerCase().endsWith('.csv') ||
      file.type === 'text/csv' ||
      file.type === '';

    if (!isCsv) {
      clearReconciliationState(file.name);
      setValidationError(
        `Invalid file type for "${file.name}". Please upload a .csv file.`
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const content = String(e.target?.result ?? '');
      loadCsvText(content, file.name);
    };
    reader.readAsText(file);
  };

  const handleDualFile = (target: 'qb' | 'xero', file?: File) => {
    if (!file) return;
    const setter = target === 'qb' ? setQbSource : setXeroTarget;
    const isCsv =
      file.name.toLowerCase().endsWith('.csv') ||
      file.type === 'text/csv' ||
      file.type === '';

    if (!isCsv) {
      setter({
        ...EMPTY_SOURCE_STATE,
        fileName: file.name,
        error: `Invalid file type for "${file.name}". Please upload a .csv file.`,
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const content = String(e.target?.result ?? '');
      setter(validateSourceText(content, file.name));
    };
    reader.readAsText(file);
  };

  const toggleStatus = (id: string) => {
    setExceptions((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              status:
                item.status === 'Needs Correction' ? 'Reviewed' : 'Needs Correction',
            }
          : item
      )
    );
  };

  const needsCorrectionCount = useMemo(
    () => exceptions.filter((e) => e.status === 'Needs Correction').length,
    [exceptions]
  );
  const reviewedCount = useMemo(
    () => exceptions.filter((e) => e.status === 'Reviewed').length,
    [exceptions]
  );

  const filteredExceptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return exceptions.filter((item) => {
      const matchesStatus = statusFilter === 'All' || item.status === statusFilter;
      const matchesIssue = issueFilter === 'All' || item.issueType === issueFilter;
      const matchesQuery =
        !q ||
        item.accountOrRef.toLowerCase().includes(q) ||
        item.reason.toLowerCase().includes(q) ||
        String(item.rowNumber).includes(q);
      return matchesStatus && matchesIssue && matchesQuery;
    });
  }, [exceptions, statusFilter, issueFilter, searchQuery]);

  const hasLoadedData = rows.length > 0 && !validationError;

  const downloadReport = () => {
    const currentNeedsCorrection = exceptions.filter(
      (e) => e.status === 'Needs Correction'
    ).length;
    const currentReviewed = exceptions.filter(
      (e) => e.status === 'Reviewed'
    ).length;

    const today = new Date().toISOString().slice(0, 10);
    const header = [
      'Section',
      'Row #',
      'Issue Type',
      'Account / Reference',
      'Status',
      'Details / Reason',
    ]
      .map(escapeCsvCell)
      .join(',');

    const summaryEntries: Array<[string, string]> = [
      ['Source File', fileName],
      ['Total Records', String(rows.length)],
      ['Total Debit', totalDebit.toFixed(2)],
      ['Total Credit', totalCredit.toFixed(2)],
      ['Difference', difference.toFixed(2)],
      [
        'Trial Balance Status',
        hasLoadedData ? (isMatched ? 'Matched' : 'Unmatched') : 'No file loaded',
      ],
      ['Total Issues Found', String(exceptions.length)],
      ['Needs Correction', String(currentNeedsCorrection)],
      ['Reviewed', String(currentReviewed)],
    ];

    const summaryLines = summaryEntries.map(([metric, val]) =>
      ['Summary', '', 'Metric', metric, '', val].map(escapeCsvCell).join(',')
    );

    const exceptionLines = exceptions.map((ex) =>
      [
        'Exception',
        ex.rowNumber,
        ex.issueType,
        ex.accountOrRef,
        ex.status,
        ex.reason,
      ]
        .map(escapeCsvCell)
        .join(',')
    );

    const csvContent = [header, ...summaryLines, ...exceptionLines].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `qb-to-xero-summary-report-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderDualSlot = (
    title: string,
    subtitle: string,
    state: SourceFileState,
    onFileChange: (file?: File) => void,
    onLoadSample: () => void,
    sampleLabel: string
  ) => {
    const hasValidData = state.rows.length > 0 && !state.error;
    return (
      <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">{title}</h3>
            <p className="text-xs text-slate-400">{subtitle}</p>
          </div>
          {hasValidData ? (
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold w-fit ${
                state.isMatched
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
              }`}
            >
              {state.isMatched ? 'Balanced' : 'Imbalanced'}
            </span>
          ) : (
            <span className="rounded-full px-3 py-1 text-xs font-semibold bg-slate-800 text-slate-400 border border-slate-700 w-fit">
              {state.error ? 'Invalid File' : 'No file loaded'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3.5 py-2 text-xs font-medium text-white cursor-pointer">
            Choose CSV File
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => onFileChange(e.target.files?.[0])}
            />
          </label>
          <button
            type="button"
            onClick={onLoadSample}
            className="rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 cursor-pointer"
          >
            {sampleLabel}
          </button>
          <span className="text-xs text-slate-400 truncate">
            {state.fileName} ({state.rows.length} rows)
          </span>
        </div>

        {state.error && (
          <div
            role="alert"
            className="rounded-lg bg-rose-500/15 border border-rose-500/40 px-3.5 py-2.5 text-xs font-medium text-rose-200"
          >
            {state.error}
          </div>
        )}

        <div className="grid grid-cols-4 gap-2.5 pt-2 border-t border-slate-800/80">
          <div>
            <div className="text-[11px] text-slate-400">Records</div>
            <div className="text-sm font-bold text-white">
              {hasValidData ? state.rows.length : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Total Debit</div>
            <div className="text-sm font-bold text-white">
              {hasValidData ? `$${state.totalDebit.toFixed(2)}` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Total Credit</div>
            <div className="text-sm font-bold text-white">
              {hasValidData ? `$${state.totalCredit.toFixed(2)}` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Difference</div>
            <div className="text-sm font-bold text-amber-300">
              {hasValidData ? `$${state.difference.toFixed(2)}` : '—'}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-6 md:p-10">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-800 pb-5">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-3 py-1 text-xs font-medium text-emerald-300 mb-2">
              <span>Zero-Knowledge Local Processing</span>
              <span>• 100% In-Browser CSV</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-white">
              QuickBooks Desktop to Xero Migration Checker
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Validate trial balance CSVs, catch migration exceptions, and export audit summaries without uploading files.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => loadCsvText(SAMPLE_QB_CSV, 'sample-qb-to-xero-trial-balance.csv')}
              className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white transition cursor-pointer"
            >
              Load Sample QB-to-Xero CSV
            </button>
            <button
              type="button"
              onClick={downloadTemplateCsv}
              className="rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-100 transition cursor-pointer"
            >
              Download CSV Template
            </button>
            <button
              type="button"
              onClick={downloadReport}
              className="rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-100 transition cursor-pointer"
            >
              Download Summary Report
            </button>
            <button
              type="button"
              onClick={resetAll}
              className="rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 px-3.5 py-2.5 text-xs font-medium text-slate-300 transition cursor-pointer"
            >
              Reset
            </button>
          </div>
        </div>

        {/* Dual-File Import Module (Phase 2) */}
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-white">
                Dual-File Import Module (Source vs. Target)
              </h2>
              <p className="text-xs text-slate-400">
                Upload and validate QuickBooks Desktop (Source) and Xero (Target) CSVs independently before comparison.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setQbSource(validateSourceText(SAMPLE_QB_CSV, 'sample-qb-source.csv'));
                setXeroTarget(validateSourceText(SAMPLE_XERO_CSV, 'sample-xero-target.csv'));
              }}
              className="rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-200 cursor-pointer w-fit"
            >
              Load Both Sample Files
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {renderDualSlot(
              'QuickBooks Desktop (Source Data)',
              'Old system trial balance CSV',
              qbSource,
              (f) => handleDualFile('qb', f),
              () => setQbSource(validateSourceText(SAMPLE_QB_CSV, 'sample-qb-source.csv')),
              'Load QB Sample'
            )}
            {renderDualSlot(
              'Xero (Target Data)',
              'New system trial balance CSV',
              xeroTarget,
              (f) => handleDualFile('xero', f),
              () => setXeroTarget(validateSourceText(SAMPLE_XERO_CSV, 'sample-xero-target.csv')),
              'Load Xero Sample'
            )}
          </div>
        </section>

        {/* Single-File Upload Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFile(e.dataTransfer.files?.[0]);
          }}
          className={`rounded-xl border-2 border-dashed p-6 text-center transition ${
            isDragging
              ? 'border-indigo-400 bg-indigo-500/10'
              : 'border-slate-800 bg-slate-900/60'
          }`}
        >
          <p className="text-sm text-slate-300">
            Drag and drop a trial balance <span className="font-semibold text-white">.csv</span> file here, or choose a file locally:
          </p>
          <div className="mt-3 flex flex-col sm:flex-row items-center justify-center gap-3">
            <label className="rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 py-2 text-xs font-medium text-white cursor-pointer">
              Choose CSV File
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
            </label>
            <span className="text-xs text-slate-400">
              Active File: <strong className="text-slate-200">{fileName}</strong> ({rows.length} rows)
            </span>
          </div>

          {/* Required CSV Columns Guide */}
          <div className="mt-4 pt-4 border-t border-slate-800/80 text-left max-w-4xl mx-auto">
            <p className="text-xs font-semibold text-slate-300">
              Required CSV columns:{' '}
              <span className="font-mono text-indigo-300">
                Date, Account Code, Account Name, Reference, Debit, Credit
              </span>
            </p>
            <p className="text-xs text-slate-400 mt-1 font-mono break-all">
              Example row: 2026-01-05,1000,Business Checking,DEP-101,15000.00,0.00
            </p>
          </div>

          {validationError && (
            <div
              role="alert"
              className="mt-4 rounded-lg bg-rose-500/15 border border-rose-500/40 px-4 py-3 text-xs font-medium text-rose-200 text-left max-w-4xl mx-auto"
            >
              {validationError}
            </div>
          )}
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
                Trial Balance Summary
              </h2>
              {hasLoadedData ? (
                <span
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    isMatched
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                  }`}
                >
                  {isMatched ? 'Matched' : 'Unmatched'}
                </span>
              ) : (
                <span className="rounded-full px-3 py-1 text-xs font-semibold bg-slate-800 text-slate-400 border border-slate-700">
                  {validationError ? 'Invalid File' : 'No file loaded'}
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-3 pt-1">
              <div>
                <div className="text-xs text-slate-400">Total Debit</div>
                <div className="text-lg font-bold text-white">
                  {hasLoadedData ? `$${totalDebit.toFixed(2)}` : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Total Credit</div>
                <div className="text-lg font-bold text-white">
                  {hasLoadedData ? `$${totalCredit.toFixed(2)}` : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Difference</div>
                <div className="text-lg font-bold text-amber-300">
                  {hasLoadedData ? `$${difference.toFixed(2)}` : '—'}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
              Review Progress Counter
            </h2>
            <div className="grid grid-cols-3 gap-3 pt-1">
              <div>
                <div className="text-xs text-slate-400">Issues Found</div>
                <div className="text-lg font-bold text-white">
                  {hasLoadedData ? exceptions.length : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Needs Correction</div>
                <div className="text-lg font-bold text-amber-300">
                  {hasLoadedData ? needsCorrectionCount : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Reviewed</div>
                <div className="text-lg font-bold text-emerald-300">
                  {hasLoadedData ? reviewedCount : '—'}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Exceptions Table */}
        <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">
                Exception List ({filteredExceptions.length} of {exceptions.length})
              </h2>
              <p className="text-xs text-slate-400">
                Click status pill to toggle review state • Filter by status, issue type, or reference
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(['All', 'Needs Correction', 'Reviewed'] as StatusFilter[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                    statusFilter === st
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {st}
                </button>
              ))}
              <select
                value={issueFilter}
                onChange={(e) => setIssueFilter(e.target.value as IssueFilter)}
                aria-label="Filter by issue type"
                className="rounded-lg bg-slate-800 border border-slate-700 px-3 py-1.5 text-xs text-slate-200"
              >
                <option value="All">All Issues</option>
                <option value="Duplicate">Duplicate</option>
                <option value="Balance Mismatch">Balance Mismatch</option>
                <option value="Trial Balance Imbalance">Trial Balance Imbalance</option>
                <option value="Missing Field">Missing Field</option>
              </select>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ref, account, row..."
                className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-950/70 text-slate-400 text-xs uppercase">
                <tr>
                  <th className="py-3 px-4">Row #</th>
                  <th className="py-3 px-4">Issue Type</th>
                  <th className="py-3 px-4">Account / Reference</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {filteredExceptions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 px-4 text-center text-slate-400">
                      {validationError
                        ? 'Fix the CSV validation error above and upload a valid file.'
                        : exceptions.length === 0
                        ? 'No exceptions detected yet. Click “Load Sample QB-to-Xero CSV” or upload a CSV file.'
                        : 'No matching exceptions for the current filter/search.'}
                    </td>
                  </tr>
                ) : (
                  filteredExceptions.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-mono text-slate-300">{item.rowNumber}</td>
                      <td className="py-3 px-4 font-medium text-white">{item.issueType}</td>
                      <td className="py-3 px-4 text-slate-300">{item.accountOrRef}</td>
                      <td className="py-3 px-4 text-slate-300">{item.reason}</td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => toggleStatus(item.id)}
                          className={`rounded-full px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                            item.status === 'Reviewed'
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                          }`}
                        >
                          {item.status}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </main>
  );
}
