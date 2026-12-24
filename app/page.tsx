'use client';

import React, { useEffect, useMemo, useState } from 'react';

type IssueType =
  | 'Duplicate'
  | 'Missing Field'
  | 'Balance Mismatch'
  | 'Trial Balance Imbalance';
type ReviewStatus = 'Needs Correction' | 'Reviewed';
type StatusFilter = 'All' | ReviewStatus;
type IssueFilter = 'All' | IssueType;

type ReconcileCategory =
  | 'Exact Match'
  | 'Missing in Xero'
  | 'Missing in QuickBooks'
  | 'Amount Mismatch'
  | 'Account Mismatch'
  | 'Date Mismatch'
  | 'Duplicate Record'
  | 'Ambiguous Match';

type ReconcileFilter = 'All' | ReconcileCategory;
type ApprovalDecision = 'Pending' | 'Approved' | 'Rejected';

type CanonicalField =
  | 'date'
  | 'accountCode'
  | 'accountName'
  | 'reference'
  | 'debit'
  | 'credit';

type MappingConfidence = 'High' | 'Medium' | 'Low';

interface CanonicalFieldMeta {
  key: CanonicalField;
  label: string;
  required: boolean;
  aliases: string[];
}

interface ColumnMappingSuggestion {
  field: CanonicalField;
  label: string;
  required: boolean;
  selectedHeader: string;
  confidence: MappingConfidence;
  reason: string;
  sampleValues: string[];
  typeWarning: string;
}

interface SchemaProfile {
  headers: string[];
  rawRows: string[][];
  mappings: Record<CanonicalField, ColumnMappingSuggestion>;
  unmappedHeaders: string[];
  approved: boolean;
}

interface SavedMappingTemplate {
  id: string;
  name: string;
  qbMap: Record<CanonicalField, string>;
  xeroMap: Record<CanonicalField, string>;
}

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
  rawText: string;
  rows: LedgerRow[];
  totalDebit: number;
  totalCredit: number;
  difference: number;
  isMatched: boolean;
  error: string;
}

interface ReconcileItem {
  id: string;
  category: ReconcileCategory;
  matchKey: string;
  qbRow?: LedgerRow;
  xeroRow?: LedgerRow;
  differences: string[];
  reason: string;
  requiresManualReview: boolean;
  reviewStatus: ReviewStatus;
  canApproveCorrection: boolean;
  beforeSummary: string;
  afterSummary: string;
}

interface ReconciliationSummary {
  totalSourceRecords: number;
  totalTargetRecords: number;
  matchedRecords: number;
  unmatchedRecords: number;
  duplicateRecords: number;
  ambiguousRecords: number;
  debitDiff: number;
  creditDiff: number;
  items: ReconcileItem[];
}

interface AuditLogEntry {
  id: string;
  createdAtMs: number;
  timestamp: string;
  proposalId: string;
  category: ReconcileCategory;
  matchKey: string;
  decision: 'Approved' | 'Rejected';
  beforeSummary: string;
  afterSummary: string;
}

type MigrationRunStatus = 'Completed' | 'Issues Found' | 'In Review';

interface MigrationRunRecord {
  runId: string;
  savedAt: string;
  qbFileName: string;
  xeroFileName: string;
  singleFileName: string;
  totalQbRecords: number;
  totalXeroRecords: number;
  matchedRecords: number;
  unmatchedRecords: number;
  duplicateRecords: number;
  ambiguousRecords: number;
  debitDiff: number;
  creditDiff: number;
  approvedProposals: number;
  rejectedProposals: number;
  pendingProposals: number;
  auditEventCount: number;
  status: MigrationRunStatus;
  auditSnapshot: AuditLogEntry[];
}

const CANONICAL_FIELDS: CanonicalFieldMeta[] = [
  {
    key: 'date',
    label: 'Transaction Date',
    required: true,
    aliases: ['date', 'txn date', 'transaction date', 'posting date', 'entry date', 'journal date'],
  },
  {
    key: 'accountCode',
    label: 'Account Code',
    required: true,
    aliases: ['account code', 'acct code', 'account no', 'account number', 'acct #', 'code', 'gl code', 'nominal code'],
  },
  {
    key: 'accountName',
    label: 'Account Name',
    required: true,
    aliases: ['account name', 'account', 'acct name', 'description', 'desc', 'ledger account', 'name'],
  },
  {
    key: 'reference',
    label: 'Reference',
    required: true,
    aliases: ['reference', 'ref', 'ref #', 'ref no', 'doc num', 'journal no', 'invoice', 'memo', 'number'],
  },
  {
    key: 'debit',
    label: 'Debit Amount',
    required: true,
    aliases: ['debit', 'dr', 'debit amount', 'dr amount', 'dr amt', 'debits'],
  },
  {
    key: 'credit',
    label: 'Credit Amount',
    required: true,
    aliases: ['credit', 'cr', 'credit amount', 'cr amount', 'cr amt', 'credits'],
  },
];

const SCHEMA_TEMPLATE_STORAGE_KEY = 'ledgerly_schema_templates_v1';
const MIGRATION_HISTORY_STORAGE_KEY = 'ledgerly_migration_runs_v1';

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
  rawText: '',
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

function normalizeText(value: string): string {
  return (value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeDate(value: string): string {
  const raw = (value || '').trim();
  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }
  const dmyOrMdy = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyOrMdy) {
    const p1 = Number(dmyOrMdy[1]);
    const p2 = Number(dmyOrMdy[2]);
    const year = dmyOrMdy[3];
    if (p1 > 12) {
      return `${year}-${String(p2).padStart(2, '0')}-${String(p1).padStart(2, '0')}`;
    }
    return `${year}-${String(p1).padStart(2, '0')}-${String(p2).padStart(2, '0')}`;
  }
  return normalizeText(raw);
}

function looksLikeDate(value: string): boolean {
  const v = (value || '').trim();
  return (
    /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(v) ||
    /^\d{1,2}[-/]\d{1,2}[-/](\d{4})$/.test(v)
  );
}

function evaluateFieldTypeWarning(
  field: CanonicalField,
  samples: string[]
): string {
  const nonEmpty = samples.filter((s) => s.trim() !== '');
  if (nonEmpty.length === 0) return '';

  if (field === 'debit' || field === 'credit') {
    const numericCount = nonEmpty.filter((s) => parseStrictNumber(s) !== null).length;
    if (numericCount < nonEmpty.length) {
      return 'Incompatible type: expected numeric currency values.';
    }
  }
  if (field === 'date') {
    const dateCount = nonEmpty.filter((s) => looksLikeDate(s)).length;
    if (dateCount < Math.ceil(nonEmpty.length / 2)) {
      return 'Format warning: sample values do not look like standard dates.';
    }
  }
  return '';
}

function buildSchemaProfile(
  csvText: string,
  overrideMap?: Partial<Record<CanonicalField, string>>,
  approved = false
): SchemaProfile | null {
  const lines = (csvText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return null;

  const headers = splitCsvLine(lines[0]);
  const rawRows = lines.slice(1).map((l) => splitCsvLine(l));
  const usedHeaders = new Set<string>();
  const mappings = {} as Record<CanonicalField, ColumnMappingSuggestion>;

  for (const meta of CANONICAL_FIELDS) {
    let bestHeader = '';
    let bestConfidence: MappingConfidence = 'Low';
    let reason = 'No automatic header match found.';

    const requested = overrideMap?.[meta.key];
    if (requested && headers.includes(requested)) {
      bestHeader = requested;
      bestConfidence = 'High';
      reason = 'Manually selected or loaded from template.';
    } else {
      const lowerHeaders = headers.map((h) => normalizeText(h));
      for (const alias of meta.aliases) {
        const exactIdx = lowerHeaders.findIndex((h) => h === alias);
        if (exactIdx >= 0 && !usedHeaders.has(headers[exactIdx])) {
          bestHeader = headers[exactIdx];
          bestConfidence = 'High';
          reason = `Exact alias match ("${alias}").`;
          break;
        }
      }
      if (!bestHeader) {
        for (const alias of meta.aliases) {
          const partialIdx = lowerHeaders.findIndex(
            (h) => h.includes(alias) && !usedHeaders.has(headers[lowerHeaders.indexOf(h)])
          );
          if (partialIdx >= 0) {
            bestHeader = headers[partialIdx];
            bestConfidence = 'Medium';
            reason = `Partial alias match ("${alias}").`;
            break;
          }
        }
      }
      if (!bestHeader && (meta.key === 'debit' || meta.key === 'credit')) {
        const numIdx = headers.findIndex((h, idx) => {
          if (usedHeaders.has(h)) return false;
          const vals = rawRows.slice(0, 5).map((r) => r[idx] ?? '');
          return vals.some((v) => parseStrictNumber(v) !== null && parseStrictNumber(v)! > 0);
        });
        if (numIdx >= 0) {
          bestHeader = headers[numIdx];
          bestConfidence = 'Low';
          reason = 'Inferred from numeric sample values; verify manually.';
        }
      }
    }

    if (bestHeader) usedHeaders.add(bestHeader);
    const colIdx = bestHeader ? headers.indexOf(bestHeader) : -1;
    const sampleValues =
      colIdx >= 0
        ? rawRows.slice(0, 3).map((r) => r[colIdx] ?? '').filter((v) => v !== '')
        : [];
    const typeWarning = bestHeader
      ? evaluateFieldTypeWarning(meta.key, sampleValues)
      : '';

    mappings[meta.key] = {
      field: meta.key,
      label: meta.label,
      required: meta.required,
      selectedHeader: bestHeader,
      confidence: bestConfidence,
      reason,
      sampleValues,
      typeWarning,
    };
  }

  const unmappedHeaders = headers.filter((h) => !usedHeaders.has(h));
  return { headers, rawRows, mappings, unmappedHeaders, approved };
}

function analyzeCsvWithMapping(
  csvText: string,
  customMap?: Partial<Record<CanonicalField, string>>
): CsvAnalysisResult {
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

  const rawHeaders = splitCsvLine(lines[0]);
  const headers = rawHeaders.map((h) => h.toLowerCase());
  const findCol = (names: string[]) =>
    headers.findIndex((h) => names.some((n) => h.includes(n)));

  const resolveIdx = (field: CanonicalField, fallbackNames: string[]) => {
    const mappedHeader = customMap?.[field];
    if (mappedHeader) {
      const idx = rawHeaders.indexOf(mappedHeader);
      if (idx >= 0) return idx;
    }
    return findCol(fallbackNames);
  };

  const dateIdx = resolveIdx('date', ['date']);
  const codeIdx = resolveIdx('accountCode', ['code', 'acct']);
  const nameIdx = resolveIdx('accountName', ['account', 'name', 'desc']);
  const refIdx = resolveIdx('reference', ['ref', 'num', 'memo']);
  const debitIdx = resolveIdx('debit', ['debit', 'dr']);
  const creditIdx = resolveIdx('credit', ['credit', 'cr']);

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

function validateSourceText(
  text: string,
  label: string,
  customMap?: Partial<Record<CanonicalField, string>>
): SourceFileState {
  const result = analyzeCsvWithMapping(text, customMap);
  if (result.error) {
    return {
      ...EMPTY_SOURCE_STATE,
      fileName: label,
      rawText: text,
      error: result.error,
    };
  }
  return {
    fileName: label,
    rawText: text,
    rows: result.rows,
    totalDebit: result.totalDebit,
    totalCredit: result.totalCredit,
    difference: result.difference,
    isMatched: result.isMatched,
    error: '',
  };
}

function rowSignature(r: LedgerRow): string {
  return [
    normalizeDate(r.date),
    normalizeText(r.accountCode),
    normalizeText(r.reference),
    r.debit.toFixed(2),
    r.credit.toFixed(2),
  ].join('|');
}

function rowRefKey(r: LedgerRow): string {
  const ref = normalizeText(r.reference);
  if (ref) return `${ref}|${r.debit > 0 ? 'DR' : 'CR'}`;
  return `NO_REF|${normalizeDate(r.date)}|${normalizeText(r.accountCode)}|${r.debit.toFixed(2)}|${r.credit.toFixed(2)}`;
}

function runReconciliationEngine(
  qbRows: LedgerRow[],
  xeroRows: LedgerRow[]
): ReconciliationSummary {
  const items: ReconcileItem[] = [];
  const qbDupRows = new Set<number>();
  const xeroDupRows = new Set<number>();

  const seenQbSig = new Map<string, LedgerRow>();
  const uniqueQbRows: LedgerRow[] = [];
  for (const r of qbRows) {
    const sig = rowSignature(r);
    const first = seenQbSig.get(sig);
    if (first) {
      qbDupRows.add(r.rowNumber);
      items.push({
        id: `qb-dup-${r.rowNumber}`,
        category: 'Duplicate Record',
        matchKey: r.reference || `Row ${r.rowNumber}`,
        qbRow: r,
        differences: ['Duplicate entry in QuickBooks source'],
        reason: `Exact duplicate of QB Row ${first.rowNumber} — excluded from auto-matching.`,
        requiresManualReview: true,
        reviewStatus: 'Needs Correction',
        canApproveCorrection: false,
        beforeSummary: `QB Row #${r.rowNumber}: DR $${r.debit.toFixed(2)} / CR $${r.credit.toFixed(2)}`,
        afterSummary: 'Manual Hold (No auto-delete; accountant review required)',
      });
    } else {
      seenQbSig.set(sig, r);
      uniqueQbRows.push(r);
    }
  }

  const seenXeroSig = new Map<string, LedgerRow>();
  const uniqueXeroRows: LedgerRow[] = [];
  for (const r of xeroRows) {
    const sig = rowSignature(r);
    const first = seenXeroSig.get(sig);
    if (first) {
      xeroDupRows.add(r.rowNumber);
      items.push({
        id: `xero-dup-${r.rowNumber}`,
        category: 'Duplicate Record',
        matchKey: r.reference || `Row ${r.rowNumber}`,
        xeroRow: r,
        differences: ['Duplicate entry in Xero target'],
        reason: `Exact duplicate of Xero Row ${first.rowNumber} — excluded from auto-matching.`,
        requiresManualReview: true,
        reviewStatus: 'Needs Correction',
        canApproveCorrection: false,
        beforeSummary: `Xero Row #${r.rowNumber}: DR $${r.debit.toFixed(2)} / CR $${r.credit.toFixed(2)}`,
        afterSummary: 'Manual Hold (No auto-delete; accountant review required)',
      });
    } else {
      seenXeroSig.set(sig, r);
      uniqueXeroRows.push(r);
    }
  }

  const qbByKey = new Map<string, LedgerRow[]>();
  const xeroByKey = new Map<string, LedgerRow[]>();
  for (const r of uniqueQbRows) {
    const k = rowRefKey(r);
    qbByKey.set(k, [...(qbByKey.get(k) ?? []), r]);
  }
  for (const r of uniqueXeroRows) {
    const k = rowRefKey(r);
    xeroByKey.set(k, [...(xeroByKey.get(k) ?? []), r]);
  }

  const allKeys = new Set<string>([...qbByKey.keys(), ...xeroByKey.keys()]);
  let matchedRecords = 0;
  let unmatchedRecords = 0;
  let ambiguousRecords = 0;

  allKeys.forEach((key) => {
    const qGroup = qbByKey.get(key) ?? [];
    const xGroup = xeroByKey.get(key) ?? [];

    if (qGroup.length > 0 && xGroup.length === 0) {
      for (const q of qGroup) {
        unmatchedRecords += 1;
        items.push({
          id: `missing-xero-${q.rowNumber}`,
          category: 'Missing in Xero',
          matchKey: q.reference || `Row ${q.rowNumber}`,
          qbRow: q,
          differences: ['Present in QuickBooks, missing in Xero'],
          reason: `No corresponding record found in Xero (QB Row ${q.rowNumber}).`,
          requiresManualReview: true,
          reviewStatus: 'Needs Correction',
          canApproveCorrection: true,
          beforeSummary: `Missing in Xero (QB DR $${q.debit.toFixed(2)} / CR $${q.credit.toFixed(2)})`,
          afterSummary: `Proposed Xero Import: ${cleanAccountDisplay(q.accountCode, q.accountName)} DR $${q.debit.toFixed(2)} / CR $${q.credit.toFixed(2)}`,
        });
      }
      return;
    }

    if (xGroup.length > 0 && qGroup.length === 0) {
      for (const x of xGroup) {
        unmatchedRecords += 1;
        items.push({
          id: `missing-qb-${x.rowNumber}`,
          category: 'Missing in QuickBooks',
          matchKey: x.reference || `Row ${x.rowNumber}`,
          xeroRow: x,
          differences: ['Present in Xero, missing in QuickBooks'],
          reason: `No corresponding record found in QuickBooks (Xero Row ${x.rowNumber}).`,
          requiresManualReview: true,
          reviewStatus: 'Needs Correction',
          canApproveCorrection: false,
          beforeSummary: `Xero Row #${x.rowNumber}: DR $${x.debit.toFixed(2)} / CR $${x.credit.toFixed(2)}`,
          afterSummary: 'Manual Review Required (Verify source export)',
        });
      }
      return;
    }

    if (qGroup.length > 1 || xGroup.length > 1) {
      ambiguousRecords += Math.max(qGroup.length, xGroup.length);
      items.push({
        id: `ambiguous-${key}`,
        category: 'Ambiguous Match',
        matchKey: qGroup[0]?.reference || xGroup[0]?.reference || key,
        qbRow: qGroup[0],
        xeroRow: xGroup[0],
        differences: [
          `Cardinality: QB ${qGroup.length} row(s) vs Xero ${xGroup.length} row(s)`,
        ],
        reason: `One-to-many or many-to-one reference group (QB rows: ${qGroup.map((r) => r.rowNumber).join(', ')}; Xero rows: ${xGroup.map((r) => r.rowNumber).join(', ')}) requires manual review.`,
        requiresManualReview: true,
        reviewStatus: 'Needs Correction',
        canApproveCorrection: false,
        beforeSummary: `QB ${qGroup.length} row(s) vs Xero ${xGroup.length} row(s)`,
        afterSummary: 'Manual Hold (Ambiguous cardinality)',
      });
      return;
    }

    const q = qGroup[0];
    const x = xGroup[0];
    const diffs: string[] = [];

    const amountDiff =
      Math.abs(q.debit - x.debit) >= 0.01 || Math.abs(q.credit - x.credit) >= 0.01;
    const codeDiff = normalizeText(q.accountCode) !== normalizeText(x.accountCode);
    const nameDiff = normalizeText(q.accountName) !== normalizeText(x.accountName);
    const dateDiff = normalizeDate(q.date) !== normalizeDate(x.date);

    if (amountDiff) {
      diffs.push(
        `Amount: QB DR $${q.debit.toFixed(2)}/CR $${q.credit.toFixed(2)} vs Xero DR $${x.debit.toFixed(2)}/CR $${x.credit.toFixed(2)}`
      );
    }
    if (codeDiff || nameDiff) {
      diffs.push(
        `Account: QB ${cleanAccountDisplay(q.accountCode, q.accountName)} vs Xero ${cleanAccountDisplay(x.accountCode, x.accountName)}`
      );
    }
    if (dateDiff) {
      diffs.push(`Date: QB ${q.date} vs Xero ${x.date}`);
    }

    if (diffs.length === 0) {
      matchedRecords += 1;
      items.push({
        id: `exact-${q.rowNumber}-${x.rowNumber}`,
        category: 'Exact Match',
        matchKey: q.reference || `Row ${q.rowNumber}`,
        qbRow: q,
        xeroRow: x,
        differences: [],
        reason: `Exact match across Date, Account, Reference, Debit, and Credit (QB Row ${q.rowNumber} ↔ Xero Row ${x.rowNumber}).`,
        requiresManualReview: false,
        reviewStatus: 'Reviewed',
        canApproveCorrection: false,
        beforeSummary: `DR $${q.debit.toFixed(2)} / CR $${q.credit.toFixed(2)}`,
        afterSummary: 'No change required',
      });
    } else {
      unmatchedRecords += 1;
      let category: ReconcileCategory = 'Amount Mismatch';
      let beforeSummary = `Xero DR $${x.debit.toFixed(2)} / CR $${x.credit.toFixed(2)}`;
      let afterSummary = `Proposed DR $${q.debit.toFixed(2)} / CR $${q.credit.toFixed(2)}`;

      if (amountDiff) {
        category = 'Amount Mismatch';
        beforeSummary = `Xero DR $${x.debit.toFixed(2)} / CR $${x.credit.toFixed(2)}`;
        afterSummary = `Proposed DR $${q.debit.toFixed(2)} / CR $${q.credit.toFixed(2)} (from QB Row #${q.rowNumber})`;
      } else if (codeDiff || nameDiff) {
        category = 'Account Mismatch';
        beforeSummary = `Xero Account: ${cleanAccountDisplay(x.accountCode, x.accountName)}`;
        afterSummary = `Proposed Account: ${cleanAccountDisplay(q.accountCode, q.accountName)} (from QB Row #${q.rowNumber})`;
      } else if (dateDiff) {
        category = 'Date Mismatch';
        beforeSummary = `Xero Date: ${x.date}`;
        afterSummary = `Proposed Date: ${normalizeDate(q.date)} (from QB Row #${q.rowNumber})`;
      }

      items.push({
        id: `diff-${q.rowNumber}-${x.rowNumber}`,
        category,
        matchKey: q.reference || `Row ${q.rowNumber}`,
        qbRow: q,
        xeroRow: x,
        differences: diffs,
        reason: diffs.join(' • '),
        requiresManualReview: true,
        reviewStatus: 'Needs Correction',
        canApproveCorrection: true,
        beforeSummary,
        afterSummary,
      });
    }
  });

  const qbDr = qbRows.reduce((s, r) => s + r.debit, 0);
  const qbCr = qbRows.reduce((s, r) => s + r.credit, 0);
  const xDr = xeroRows.reduce((s, r) => s + r.debit, 0);
  const xCr = xeroRows.reduce((s, r) => s + r.credit, 0);

  return {
    totalSourceRecords: qbRows.length,
    totalTargetRecords: xeroRows.length,
    matchedRecords,
    unmatchedRecords,
    duplicateRecords: qbDupRows.size + xeroDupRows.size,
    ambiguousRecords,
    debitDiff: Number((qbDr - xDr).toFixed(2)),
    creditDiff: Number((qbCr - xCr).toFixed(2)),
    items,
  };
}

function triggerCsvDownload(filename: string, lines: string[]) {
  const csvContent = lines.join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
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

  const [qbSource, setQbSource] = useState<SourceFileState>(EMPTY_SOURCE_STATE);
  const [xeroTarget, setXeroTarget] = useState<SourceFileState>(EMPTY_SOURCE_STATE);

  const [qbSchema, setQbSchema] = useState<SchemaProfile | null>(null);
  const [xeroSchema, setXeroSchema] = useState<SchemaProfile | null>(null);
  const [templateName, setTemplateName] = useState<string>('');
  const [savedTemplates, setSavedTemplates] = useState<SavedMappingTemplate[]>([]);

  const [reconcileFilter, setReconcileFilter] = useState<ReconcileFilter>('All');
  const [reconcileSearch, setReconcileSearch] = useState<string>('');
  const [reviewOverrides, setReviewOverrides] = useState<Record<string, ReviewStatus>>({});

  const [approvalDecisions, setApprovalDecisions] = useState<Record<string, ApprovalDecision>>({});
  const [auditLog, setAuditLog] = useState<AuditLogEntry[]>([]);

  // Browser-local Migration History & Run Management (metadata + summary only; no raw CSV persisted)
  const [migrationRuns, setMigrationRuns] = useState<MigrationRunRecord[]>([]);
  const [historySearch, setHistorySearch] = useState<string>('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'All' | MigrationRunStatus>('All');
  const [selectedRun, setSelectedRun] = useState<MigrationRunRecord | null>(null);
  const [historyNotice, setHistoryNotice] = useState<string>('');

  useEffect(() => {
    try {
      const rawTemplates = window.localStorage.getItem(SCHEMA_TEMPLATE_STORAGE_KEY);
      if (rawTemplates) {
        const parsed = JSON.parse(rawTemplates) as SavedMappingTemplate[];
        if (Array.isArray(parsed)) setSavedTemplates(parsed);
      }
      const rawRuns = window.localStorage.getItem(MIGRATION_HISTORY_STORAGE_KEY);
      if (rawRuns) {
        const parsedRuns = JSON.parse(rawRuns) as MigrationRunRecord[];
        if (Array.isArray(parsedRuns)) setMigrationRuns(parsedRuns);
      }
    } catch {
      // Ignore storage read errors in restricted environments
    }
  }, []);

  const persistTemplates = (next: SavedMappingTemplate[]) => {
    setSavedTemplates(next);
    try {
      window.localStorage.setItem(SCHEMA_TEMPLATE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage write errors
    }
  };

  const persistRuns = (next: MigrationRunRecord[]) => {
    setMigrationRuns(next);
    try {
      window.localStorage.setItem(MIGRATION_HISTORY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage write errors
    }
  };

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
    const result = analyzeCsvWithMapping(text);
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
    setQbSchema(null);
    setXeroSchema(null);
    setReconcileFilter('All');
    setReconcileSearch('');
    setReviewOverrides({});
    setApprovalDecisions({});
    setAuditLog([]);
    setSelectedRun(null);
    setHistoryNotice('');
  };

  const downloadTemplateCsv = () => {
    triggerCsvDownload('qb-to-xero-trial-balance-template.csv', [TEMPLATE_CSV]);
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
    const isCsv =
      file.name.toLowerCase().endsWith('.csv') ||
      file.type === 'text/csv' ||
      file.type === '';

    if (!isCsv) {
      const errState: SourceFileState = {
        ...EMPTY_SOURCE_STATE,
        fileName: file.name,
        error: `Invalid file type for "${file.name}". Please upload a .csv file.`,
      };
      if (target === 'qb') {
        setQbSource(errState);
        setQbSchema(null);
      } else {
        setXeroTarget(errState);
        setXeroSchema(null);
      }
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const content = String(e.target?.result ?? '');
      const profile = buildSchemaProfile(content, undefined, false);
      if (target === 'qb') {
        setQbSchema(profile);
        setQbSource(validateSourceText(content, file.name));
      } else {
        setXeroSchema(profile);
        setXeroTarget(validateSourceText(content, file.name));
      }
    };
    reader.readAsText(file);
  };

  const loadBothSamples = () => {
    setQbSchema(buildSchemaProfile(SAMPLE_QB_CSV, undefined, false));
    setXeroSchema(buildSchemaProfile(SAMPLE_XERO_CSV, undefined, false));
    setQbSource(validateSourceText(SAMPLE_QB_CSV, 'sample-qb-source.csv'));
    setXeroTarget(validateSourceText(SAMPLE_XERO_CSV, 'sample-xero-target.csv'));
  };

  const updateSchemaField = (
    target: 'qb' | 'xero',
    field: CanonicalField,
    header: string
  ) => {
    const current = target === 'qb' ? qbSchema : xeroSchema;
    const sourceState = target === 'qb' ? qbSource : xeroTarget;
    if (!current || !sourceState.rawText) return;

    const nextMap: Partial<Record<CanonicalField, string>> = {};
    for (const meta of CANONICAL_FIELDS) {
      nextMap[meta.key] =
        meta.key === field ? header : current.mappings[meta.key]?.selectedHeader ?? '';
    }
    const rebuilt = buildSchemaProfile(sourceState.rawText, nextMap, false);
    if (target === 'qb') setQbSchema(rebuilt);
    else setXeroSchema(rebuilt);
  };

  const approveAndApplySchemas = () => {
    if (qbSchema && qbSource.rawText) {
      const qbMap = {} as Record<CanonicalField, string>;
      for (const m of CANONICAL_FIELDS) {
        qbMap[m.key] = qbSchema.mappings[m.key].selectedHeader;
      }
      setQbSchema({ ...qbSchema, approved: true });
      setQbSource(validateSourceText(qbSource.rawText, qbSource.fileName, qbMap));
    }
    if (xeroSchema && xeroTarget.rawText) {
      const xeroMap = {} as Record<CanonicalField, string>;
      for (const m of CANONICAL_FIELDS) {
        xeroMap[m.key] = xeroSchema.mappings[m.key].selectedHeader;
      }
      setXeroSchema({ ...xeroSchema, approved: true });
      setXeroTarget(validateSourceText(xeroTarget.rawText, xeroTarget.fileName, xeroMap));
    }
  };

  const saveCurrentMappingTemplate = () => {
    const trimmed = templateName.trim();
    if (!trimmed || !qbSchema || !xeroSchema) return;
    const qbMap = {} as Record<CanonicalField, string>;
    const xeroMap = {} as Record<CanonicalField, string>;
    for (const m of CANONICAL_FIELDS) {
      qbMap[m.key] = qbSchema.mappings[m.key].selectedHeader;
      xeroMap[m.key] = xeroSchema.mappings[m.key].selectedHeader;
    }
    const next: SavedMappingTemplate[] = [
      { id: `${Date.now()}`, name: trimmed, qbMap, xeroMap },
      ...savedTemplates.filter((t) => t.name !== trimmed),
    ];
    persistTemplates(next);
    setTemplateName('');
  };

  const applySavedTemplate = (tpl: SavedMappingTemplate) => {
    if (qbSource.rawText) {
      const nextQb = buildSchemaProfile(qbSource.rawText, tpl.qbMap, false);
      setQbSchema(nextQb);
    }
    if (xeroTarget.rawText) {
      const nextXero = buildSchemaProfile(xeroTarget.rawText, tpl.xeroMap, false);
      setXeroSchema(nextXero);
    }
  };

  const deleteSavedTemplate = (id: string) => {
    persistTemplates(savedTemplates.filter((t) => t.id !== id));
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

  const canReconcile =
    qbSource.rows.length > 0 &&
    !qbSource.error &&
    xeroTarget.rows.length > 0 &&
    !xeroTarget.error;

  const reconciliation = useMemo(() => {
    if (!canReconcile) return null;
    return runReconciliationEngine(qbSource.rows, xeroTarget.rows);
  }, [canReconcile, qbSource.rows, xeroTarget.rows]);

  const proposalItems = useMemo(() => {
    if (!reconciliation) return [];
    return reconciliation.items.filter((item) => item.requiresManualReview);
  }, [reconciliation]);

  const approvalCounts = useMemo(() => {
    let approved = 0;
    let rejected = 0;
    let pending = 0;
    for (const item of proposalItems) {
      const dec = approvalDecisions[item.id] ?? 'Pending';
      if (dec === 'Approved') approved += 1;
      else if (dec === 'Rejected') rejected += 1;
      else pending += 1;
    }
    return { approved, rejected, pending };
  }, [proposalItems, approvalDecisions]);

  const recordDecision = (item: ReconcileItem, decision: 'Approved' | 'Rejected') => {
    const nowMs = Date.now();
    const latest = auditLog[0];
    if (
      latest &&
      latest.proposalId === item.id &&
      latest.decision === decision &&
      nowMs - latest.createdAtMs < 2000
    ) {
      return;
    }

    setApprovalDecisions((prev) => ({ ...prev, [item.id]: decision }));
    setReviewOverrides((prev) => ({ ...prev, [item.id]: 'Reviewed' }));
    const entry: AuditLogEntry = {
      id: `evt-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
      createdAtMs: nowMs,
      timestamp: new Date(nowMs).toISOString().replace('T', ' ').slice(0, 19),
      proposalId: item.id,
      category: item.category,
      matchKey: item.matchKey,
      decision,
      beforeSummary: item.beforeSummary,
      afterSummary: item.afterSummary,
    };
    setAuditLog((prev) => [entry, ...prev]);
  };

  const filteredReconcileItems = useMemo(() => {
    if (!reconciliation) return [];
    const q = reconcileSearch.trim().toLowerCase();
    return reconciliation.items.filter((item) => {
      const matchesCat =
        reconcileFilter === 'All' || item.category === reconcileFilter;
      const qbText = item.qbRow
        ? `${item.qbRow.rowNumber} ${item.qbRow.accountCode} ${item.qbRow.accountName} ${item.qbRow.reference} ${item.qbRow.date}`
        : '';
      const xeroText = item.xeroRow
        ? `${item.xeroRow.rowNumber} ${item.xeroRow.accountCode} ${item.xeroRow.accountName} ${item.xeroRow.reference} ${item.xeroRow.date}`
        : '';
      const matchesQuery =
        !q ||
        item.matchKey.toLowerCase().includes(q) ||
        item.reason.toLowerCase().includes(q) ||
        qbText.toLowerCase().includes(q) ||
        xeroText.toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    });
  }, [reconciliation, reconcileFilter, reconcileSearch]);

  const toggleReconcileReview = (id: string, current: ReviewStatus) => {
    const next: ReviewStatus =
      current === 'Reviewed' ? 'Needs Correction' : 'Reviewed';
    setReviewOverrides((prev) => ({ ...prev, [id]: next }));
  };

  const saveCurrentMigrationRun = () => {
    if (!reconciliation && !hasLoadedData) {
      setHistoryNotice('Load a reconciliation comparison or trial balance CSV before saving a run.');
      return;
    }

    const now = new Date();
    const runId = `RUN-${now.toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}-${Math.random()
      .toString(36)
      .slice(2, 5)
      .toUpperCase()}`;

    const hasExceptions = reconciliation
      ? reconciliation.unmatchedRecords +
          reconciliation.duplicateRecords +
          reconciliation.ambiguousRecords >
        0
      : exceptions.length > 0;

    let status: MigrationRunStatus = 'Completed';
    if (approvalCounts.pending > 0 || needsCorrectionCount > 0) {
      status = 'In Review';
    } else if (hasExceptions) {
      status = 'Issues Found';
    }

    const record: MigrationRunRecord = {
      runId,
      savedAt: now.toISOString().replace('T', ' ').slice(0, 19),
      qbFileName: qbSource.fileName,
      xeroFileName: xeroTarget.fileName,
      singleFileName: fileName,
      totalQbRecords: reconciliation ? reconciliation.totalSourceRecords : rows.length,
      totalXeroRecords: reconciliation ? reconciliation.totalTargetRecords : 0,
      matchedRecords: reconciliation ? reconciliation.matchedRecords : 0,
      unmatchedRecords: reconciliation ? reconciliation.unmatchedRecords : exceptions.length,
      duplicateRecords: reconciliation ? reconciliation.duplicateRecords : 0,
      ambiguousRecords: reconciliation ? reconciliation.ambiguousRecords : 0,
      debitDiff: reconciliation ? reconciliation.debitDiff : difference,
      creditDiff: reconciliation ? reconciliation.creditDiff : 0,
      approvedProposals: approvalCounts.approved,
      rejectedProposals: approvalCounts.rejected,
      pendingProposals: approvalCounts.pending,
      auditEventCount: auditLog.length,
      status,
      auditSnapshot: auditLog.slice(0, 50),
    };

    const next = [record, ...migrationRuns];
    persistRuns(next);
    setSelectedRun(record);
    setHistoryNotice(`Saved ${runId} locally in this browser.`);
  };

  const downloadRunReport = (run: MigrationRunRecord) => {
    const header = [
      'Section',
      'Timestamp / Row #',
      'Category / Issue Type',
      'Account / Reference',
      'Decision / Status',
      'Details / Reason',
    ]
      .map(escapeCsvCell)
      .join(',');

    const summaryEntries: Array<[string, string]> = [
      ['Run ID', run.runId],
      ['Saved At (UTC)', run.savedAt],
      ['Run Status', run.status],
      ['QB Source File', run.qbFileName],
      ['Xero Target File', run.xeroFileName],
      ['Single-File Checker', run.singleFileName],
      ['QB Records', String(run.totalQbRecords)],
      ['Xero Records', String(run.totalXeroRecords)],
      ['Exact Matches', String(run.matchedRecords)],
      ['Unmatched Records', String(run.unmatchedRecords)],
      ['Duplicates', String(run.duplicateRecords)],
      ['Ambiguous', String(run.ambiguousRecords)],
      ['Debit Diff', run.debitDiff.toFixed(2)],
      ['Credit Diff', run.creditDiff.toFixed(2)],
      ['Approved Proposals', String(run.approvedProposals)],
      ['Rejected Proposals', String(run.rejectedProposals)],
      ['Pending Proposals', String(run.pendingProposals)],
      ['Audit Log Events', String(run.auditEventCount)],
    ];

    const summaryLines = summaryEntries.map(([metric, val]) =>
      ['Historical Run Summary', run.savedAt, 'Metric', metric, run.status, val]
        .map(escapeCsvCell)
        .join(',')
    );

    const auditLines = (run.auditSnapshot || []).map((entry) =>
      [
        'Historical Audit Snapshot',
        entry.timestamp,
        entry.category,
        entry.matchKey,
        entry.decision,
        `[${entry.id} | ${run.runId}] ${entry.beforeSummary} -> ${entry.afterSummary}`,
      ]
        .map(escapeCsvCell)
        .join(',')
    );

    triggerCsvDownload(`ledgerly-${run.runId.toLowerCase()}-report.csv`, [
      header,
      ...summaryLines,
      ...auditLines,
    ]);
  };

  const deleteRunWithConfirmation = (runId: string) => {
    const ok = window.confirm(
      `Delete migration history record ${runId} from this browser? This cannot be undone.`
    );
    if (!ok) return;
    const next = migrationRuns.filter((r) => r.runId !== runId);
    persistRuns(next);
    if (selectedRun?.runId === runId) setSelectedRun(null);
    setHistoryNotice(`Deleted ${runId} from local history.`);
  };

  const filteredRuns = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return migrationRuns.filter((run) => {
      const matchesStatus =
        historyStatusFilter === 'All' || run.status === historyStatusFilter;
      const matchesQuery =
        !q ||
        run.runId.toLowerCase().includes(q) ||
        run.qbFileName.toLowerCase().includes(q) ||
        run.xeroFileName.toLowerCase().includes(q) ||
        run.singleFileName.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [migrationRuns, historySearch, historyStatusFilter]);

  const downloadReport = () => {
    const currentNeedsCorrection = exceptions.filter(
      (e) => e.status === 'Needs Correction'
    ).length;
    const currentReviewed = exceptions.filter(
      (e) => e.status === 'Reviewed'
    ).length;

    const hasDualSession = Boolean(reconciliation);
    const sessionScopeLabel = hasLoadedData
      ? 'Current Single-File Session'
      : hasDualSession
      ? 'Dual-File Session (Single-File Checker Empty)'
      : 'No Active Session File (Historical/Recorded Log Only)';

    const today = new Date().toISOString().slice(0, 10);
    const header = [
      'Section',
      'Timestamp / Row #',
      'Category / Issue Type',
      'Account / Reference',
      'Decision / Status',
      'Details / Reason',
    ]
      .map(escapeCsvCell)
      .join(',');

    const summaryEntries: Array<[string, string]> = [
      ['Session Scope', sessionScopeLabel],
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
      ['Proposals Approved (Session)', String(approvalCounts.approved)],
      ['Proposals Rejected (Session)', String(approvalCounts.rejected)],
      ['Audit Log Events (Total)', String(auditLog.length)],
      [
        'Audit Log Rejected Events',
        String(auditLog.filter((e) => e.decision === 'Rejected').length),
      ],
    ];

    const summaryLines = summaryEntries.map(([metric, val]) =>
      ['Session Summary', '', 'Metric', metric, hasLoadedData ? 'Active' : 'Empty', val]
        .map(escapeCsvCell)
        .join(',')
    );

    const exceptionLines = exceptions.map((ex) =>
      [
        'Session Exception',
        `Row ${ex.rowNumber}`,
        ex.issueType,
        ex.accountOrRef,
        ex.status,
        ex.reason,
      ]
        .map(escapeCsvCell)
        .join(',')
    );

    const auditLines = auditLog.map((entry) =>
      [
        'Recorded Audit Log',
        entry.timestamp,
        entry.category,
        entry.matchKey,
        entry.decision,
        `[${entry.id} | ${hasLoadedData || hasDualSession ? 'Current Session' : 'Historical/Unloaded File'}] ${entry.beforeSummary} -> ${entry.afterSummary}`,
      ]
        .map(escapeCsvCell)
        .join(',')
    );

    triggerCsvDownload(`qb-to-xero-summary-report-${today}.csv`, [
      header,
      ...summaryLines,
      ...exceptionLines,
      ...auditLines,
    ]);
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

  const confidenceBadgeClass = (c: MappingConfidence) => {
    if (c === 'High') return 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
    if (c === 'Medium') return 'bg-amber-500/15 text-amber-300 border border-amber-500/30';
    return 'bg-rose-500/15 text-rose-300 border border-rose-500/30';
  };

  const categoryBadgeClass = (cat: ReconcileCategory) => {
    switch (cat) {
      case 'Exact Match':
        return 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
      case 'Duplicate Record':
      case 'Ambiguous Match':
        return 'bg-amber-500/15 text-amber-300 border border-amber-500/30';
      default:
        return 'bg-rose-500/15 text-rose-300 border border-rose-500/30';
    }
  };

  const runStatusBadgeClass = (status: MigrationRunStatus) => {
    switch (status) {
      case 'Completed':
        return 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
      case 'In Review':
        return 'bg-amber-500/15 text-amber-300 border border-amber-500/30';
      default:
        return 'bg-rose-500/15 text-rose-300 border border-rose-500/30';
    }
  };

  const renderSchemaColumn = (
    label: string,
    target: 'qb' | 'xero',
    profile: SchemaProfile | null
  ) => {
    if (!profile) {
      return (
        <div className="rounded-lg bg-slate-950 border border-slate-800 p-4 text-xs text-slate-500">
          Load a {label} CSV to detect headers and suggest mappings.
        </div>
      );
    }

    return (
      <div className="rounded-lg bg-slate-950 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-white">{label} Schema</div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              profile.approved
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
            }`}
          >
            {profile.approved ? 'Approved' : 'Pending Approval'}
          </span>
        </div>

        <div className="space-y-2.5">
          {CANONICAL_FIELDS.map((meta) => {
            const sug = profile.mappings[meta.key];
            return (
              <div
                key={`${target}-${meta.key}`}
                className="rounded-md bg-slate-900/80 border border-slate-800 p-2.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-200">
                    {meta.label}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${confidenceBadgeClass(
                      sug.confidence
                    )}`}
                  >
                    {sug.confidence}
                  </span>
                </div>
                <select
                  value={sug.selectedHeader}
                  onChange={(e) => updateSchemaField(target, meta.key, e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="">-- Unmapped (Missing Required) --</option>
                  {profile.headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
                <div className="text-[11px] text-slate-400">
                  {sug.reason}
                  {sug.sampleValues.length > 0 && (
                    <span className="text-slate-300">
                      {' '}
                      Samples: {sug.sampleValues.join(', ')}
                    </span>
                  )}
                </div>
                {!sug.selectedHeader && meta.required && (
                  <div className="text-[11px] text-rose-300">
                    Warning: Required field is unmapped.
                  </div>
                )}
                {sug.typeWarning && (
                  <div className="text-[11px] text-amber-300">{sug.typeWarning}</div>
                )}
              </div>
            );
          })}
        </div>

        <div className="text-[11px] text-slate-400 pt-1 border-t border-slate-800">
          Unmapped columns preserved (never silently discarded):{' '}
          <strong className="text-slate-200">
            {profile.unmappedHeaders.length > 0
              ? profile.unmappedHeaders.join(', ')
              : 'None'}
          </strong>
        </div>
      </div>
    );
  };

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-6 md:p-10">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-800 pb-5">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-3 py-1 text-xs font-medium text-emerald-300 mb-2">
              <span>Local Browser Processing</span>
              <span>• Client-Side CSV & LocalStorage</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-white">
              QuickBooks Desktop to Xero Migration Checker
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Map CSV schemas locally, validate trial balances, reconcile ledgers, review proposed corrections, and export audit summaries.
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

        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-white">
                Dual-File Import Module (Source vs. Target)
              </h2>
              <p className="text-xs text-slate-400">
                Upload and validate QuickBooks Desktop (Source) and Xero (Target) CSVs independently before reconciliation.
              </p>
            </div>
            <button
              type="button"
              onClick={loadBothSamples}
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
              () => {
                setQbSchema(buildSchemaProfile(SAMPLE_QB_CSV, undefined, false));
                setQbSource(validateSourceText(SAMPLE_QB_CSV, 'sample-qb-source.csv'));
              },
              'Load QB Sample'
            )}
            {renderDualSlot(
              'Xero (Target Data)',
              'New system trial balance CSV',
              xeroTarget,
              (f) => handleDualFile('xero', f),
              () => {
                setXeroSchema(buildSchemaProfile(SAMPLE_XERO_CSV, undefined, false));
                setXeroTarget(validateSourceText(SAMPLE_XERO_CSV, 'sample-xero-target.csv'));
              },
              'Load Xero Sample'
            )}
          </div>
        </section>

        <section className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h2 className="text-lg font-semibold text-white">
                Rule-Based Schema Mapper (Column Detection & Templates)
              </h2>
              <p className="text-xs text-slate-400">
                Heuristic header + sample-value matcher (no external AI model integrated). Review confidence, edit mappings, and approve before applying.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={approveAndApplySchemas}
                disabled={!qbSchema && !xeroSchema}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Approve & Apply Mappings
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {renderSchemaColumn('QuickBooks Desktop', 'qb', qbSchema)}
            {renderSchemaColumn('Xero', 'xero', xeroSchema)}
          </div>

          <div className="rounded-lg bg-slate-950 border border-slate-800 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                Saved Mapping Templates (Browser LocalStorage)
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="Template name (e.g. Client A QB-Xero)"
                  className="rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
                />
                <button
                  type="button"
                  onClick={saveCurrentMappingTemplate}
                  disabled={!qbSchema || !xeroSchema || !templateName.trim()}
                  className="rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                >
                  Save Template
                </button>
              </div>
            </div>
            {savedTemplates.length === 0 ? (
              <p className="text-xs text-slate-500">No saved mapping templates yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {savedTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => applySavedTemplate(tpl)}
                      className="text-indigo-300 hover:text-indigo-200 font-medium cursor-pointer"
                    >
                      Apply: {tpl.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteSavedTemplate(tpl.id)}
                      className="text-rose-400 hover:text-rose-300 cursor-pointer"
                      aria-label={`Delete template ${tpl.name}`}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden space-y-5 p-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h2 className="text-lg font-semibold text-white">
                Reconciliation Engine (QuickBooks vs. Xero)
              </h2>
              <p className="text-xs text-slate-400">
                Advisory comparison only — does not guarantee accounting accuracy or auto-modify records. Human review required for exceptions.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={saveCurrentMigrationRun}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                Save Run to Local History
              </button>
              <span className="rounded-full bg-slate-800 border border-slate-700 px-3 py-1 text-xs font-medium text-slate-300 w-fit">
                {reconciliation ? 'Comparison Ready' : 'Awaiting Both Valid Files'}
              </span>
            </div>
          </div>

          {!reconciliation ? (
            <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-6 text-center text-sm text-slate-400">
              Load or upload valid CSV files in both <strong>QuickBooks Desktop (Source)</strong> and <strong>Xero (Target)</strong> slots above to run reconciliation.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
                <div className="rounded-lg bg-slate-950 border border-slate-800 p-3">
                  <div className="text-[11px] text-slate-400">QB Records</div>
                  <div className="text-base font-bold text-white">{reconciliation.totalSourceRecords}</div>
                </div>
                <div className="rounded-lg bg-slate-950 border border-slate-800 p-3">
                  <div className="text-[11px] text-slate-400">Xero Records</div>
                  <div className="text-base font-bold text-white">{reconciliation.totalTargetRecords}</div>
                </div>
                <div className="rounded-lg bg-slate-950 border border-slate-800 p-3">
                  <div className="text-[11px] text-slate-400">Exact Matches</div>
                  <div className="text-base font-bold text-emerald-300">{reconciliation.matchedRecords}</div>
                </div>
                <div className="rounded-lg bg-slate-950 border border-slate-800 p-3">
                  <div className="text-[11px] text-slate-400">Unmatched</div>
                  <div className="text-base font-bold text-rose-300">{reconciliation.unmatchedRecords}</div>
                </div>
                <div className="rounded-lg bg-slate-950 border border-slate-800 p-3">
                  <div className="text-[11px] text-slate-400">Duplicates</div>
                  <div className="text-base font-bold text-amber-300">{reconciliation.duplicateRecords}</div>
                </div>
                <div className="rounded-lg bg-slate-950 border border-slate-800 p-3">
                  <div className="text-[11px] text-slate-400">Ambiguous</div>
                  <div className="text-base font-bold text-amber-300">{reconciliation.ambiguousRecords}</div>
                </div>
                <div className="rounded-lg bg-slate-950 border border-slate-800 p-3">
                  <div className="text-[11px] text-slate-400">Debit Diff</div>
                  <div className="text-base font-bold text-white">${reconciliation.debitDiff.toFixed(2)}</div>
                </div>
                <div className="rounded-lg bg-slate-950 border border-slate-800 p-3">
                  <div className="text-[11px] text-slate-400">Credit Diff</div>
                  <div className="text-base font-bold text-white">${reconciliation.creditDiff.toFixed(2)}</div>
                </div>
              </div>

              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      'All',
                      'Exact Match',
                      'Missing in Xero',
                      'Missing in QuickBooks',
                      'Amount Mismatch',
                      'Account Mismatch',
                      'Date Mismatch',
                      'Duplicate Record',
                      'Ambiguous Match',
                    ] as ReconcileFilter[]
                  ).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setReconcileFilter(cat)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                        reconcileFilter === cat
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={reconcileSearch}
                  onChange={(e) => setReconcileSearch(e.target.value)}
                  placeholder="Search ref, row #, account..."
                  className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                />
              </div>

              <div className="overflow-x-auto border border-slate-800 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 text-slate-400 uppercase">
                    <tr>
                      <th className="py-3 px-3">Category</th>
                      <th className="py-3 px-3">QuickBooks (Source)</th>
                      <th className="py-3 px-3">Xero (Target)</th>
                      <th className="py-3 px-3">Differences & Audit Notes</th>
                      <th className="py-3 px-3">Human Review</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {filteredReconcileItems.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 px-4 text-center text-slate-400">
                          No reconciliation items match the active filter or search.
                        </td>
                      </tr>
                    ) : (
                      filteredReconcileItems.map((item) => {
                        const effectiveStatus: ReviewStatus =
                          reviewOverrides[item.id] ?? item.reviewStatus;
                        return (
                          <tr key={item.id} className="hover:bg-slate-800/40 align-top">
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span
                                className={`inline-block rounded-full px-2.5 py-1 text-[11px] font-semibold ${categoryBadgeClass(
                                  item.category
                                )}`}
                              >
                                {item.category}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-mono text-slate-200">
                              {item.qbRow ? (
                                <div>
                                  <div className="text-white font-semibold">
                                    Row #{item.qbRow.rowNumber} • {item.qbRow.reference || 'N/A'}
                                  </div>
                                  <div className="text-slate-400">
                                    {cleanAccountDisplay(item.qbRow.accountCode, item.qbRow.accountName)}
                                  </div>
                                  <div className="text-slate-300">
                                    {item.qbRow.date} | DR ${item.qbRow.debit.toFixed(2)} / CR ${item.qbRow.credit.toFixed(2)}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-500">—</span>
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono text-slate-200">
                              {item.xeroRow ? (
                                <div>
                                  <div className="text-white font-semibold">
                                    Row #{item.xeroRow.rowNumber} • {item.xeroRow.reference || 'N/A'}
                                  </div>
                                  <div className="text-slate-400">
                                    {cleanAccountDisplay(item.xeroRow.accountCode, item.xeroRow.accountName)}
                                  </div>
                                  <div className="text-slate-300">
                                    {item.xeroRow.date} | DR ${item.xeroRow.debit.toFixed(2)} / CR ${item.xeroRow.credit.toFixed(2)}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-500">—</span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-slate-300 max-w-sm">
                              {item.differences.length > 0 ? (
                                <ul className="list-disc list-inside space-y-0.5 text-amber-200">
                                  {item.differences.map((d, idx) => (
                                    <li key={idx}>{d}</li>
                                  ))}
                                </ul>
                              ) : (
                                <span className="text-emerald-300">{item.reason}</span>
                              )}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => toggleReconcileReview(item.id, effectiveStatus)}
                                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition cursor-pointer ${
                                  effectiveStatus === 'Reviewed'
                                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                }`}
                              >
                                {effectiveStatus}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="pt-4 border-t border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-white">
                      Human-Approved Correction Proposals
                    </h3>
                    <p className="text-xs text-slate-400">
                      Original QuickBooks & Xero files are never mutated. Approve or reject proposed changes to record them in the Audit Log.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-slate-800 border border-slate-700 px-3 py-1 text-slate-200">
                      Pending: <strong>{approvalCounts.pending}</strong>
                    </span>
                    <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-emerald-300">
                      Approved: <strong>{approvalCounts.approved}</strong>
                    </span>
                    <span className="rounded-full bg-rose-500/15 border border-rose-500/30 px-3 py-1 text-rose-300">
                      Rejected: <strong>{approvalCounts.rejected}</strong>
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {proposalItems.map((item) => {
                    const decision = approvalDecisions[item.id] ?? 'Pending';
                    return (
                      <div
                        key={`prop-${item.id}`}
                        className="rounded-lg bg-slate-950 border border-slate-800 p-4 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${categoryBadgeClass(
                              item.category
                            )}`}
                          >
                            {item.category} • {item.matchKey}
                          </span>
                          <span
                            className={`text-[11px] font-semibold ${
                              decision === 'Approved'
                                ? 'text-emerald-300'
                                : decision === 'Rejected'
                                ? 'text-rose-300'
                                : 'text-amber-300'
                            }`}
                          >
                            {decision}
                          </span>
                        </div>
                        <div className="text-xs space-y-1 font-mono">
                          <div className="text-slate-400">
                            Before: <span className="text-slate-200">{item.beforeSummary}</span>
                          </div>
                          <div className="text-slate-400">
                            After: <span className="text-indigo-200">{item.afterSummary}</span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {item.canApproveCorrection && (
                            <button
                              type="button"
                              onClick={() => recordDecision(item, 'Approved')}
                              className="rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 px-3 py-1.5 text-xs font-medium text-emerald-200 cursor-pointer"
                            >
                              Approve Proposal
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => recordDecision(item, 'Rejected')}
                            className="rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 px-3 py-1.5 text-xs font-medium text-rose-200 cursor-pointer"
                          >
                            {item.canApproveCorrection ? 'Reject' : 'Flag / Reject Hold'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="rounded-lg bg-slate-950 border border-slate-800 p-4 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Correction Audit Log ({auditLog.length} actions)
                  </div>
                  {auditLog.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No approval or rejection actions recorded yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-800/80 text-xs font-mono">
                      {auditLog.map((entry) => (
                        <li key={entry.id} className="py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                          <span className="text-slate-300">
                            [{entry.timestamp}] <strong>{entry.decision}</strong> — {entry.category} ({entry.matchKey}): {entry.beforeSummary} → {entry.afterSummary}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}
        </section>

        {/* Browser-Local Migration History & Run Management */}
        <section className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h2 className="text-lg font-semibold text-white">
                Migration History & Run Management ({migrationRuns.length})
              </h2>
              <p className="text-xs text-slate-400">
                Saved locally in this browser only (no cloud sync; raw CSV contents are not persisted).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(['All', 'Completed', 'Issues Found', 'In Review'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setHistoryStatusFilter(st)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                    historyStatusFilter === st
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {st}
                </button>
              ))}
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search run ID or file..."
                className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
              />
              <button
                type="button"
                onClick={saveCurrentMigrationRun}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                Save Current Run
              </button>
            </div>
          </div>

          {historyNotice && (
            <div className="rounded-lg bg-indigo-500/10 border border-indigo-500/30 px-3.5 py-2 text-xs text-indigo-200">
              {historyNotice}
            </div>
          )}

          <div className="overflow-x-auto border border-slate-800 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400 uppercase">
                <tr>
                  <th className="py-3 px-3">Run ID & Time</th>
                  <th className="py-3 px-3">Files (QB / Xero)</th>
                  <th className="py-3 px-3">Records & Matches</th>
                  <th className="py-3 px-3">Approvals / Audit</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {filteredRuns.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 px-4 text-center text-slate-400">
                      No saved migration runs in this browser yet. Click &ldquo;Save Current Run&rdquo; after reconciling.
                    </td>
                  </tr>
                ) : (
                  filteredRuns.map((run) => (
                    <tr key={run.runId} className="hover:bg-slate-800/40 align-top">
                      <td className="py-3 px-3 font-mono">
                        <div className="text-white font-semibold">{run.runId}</div>
                        <div className="text-slate-400">{run.savedAt}</div>
                      </td>
                      <td className="py-3 px-3 text-slate-300">
                        <div>QB: {run.qbFileName}</div>
                        <div>Xero: {run.xeroFileName}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-300">
                        <div>
                          QB {run.totalQbRecords} / Xero {run.totalXeroRecords}
                        </div>
                        <div>
                          Match: {run.matchedRecords} • Diffs: {run.unmatchedRecords}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-300">
                        <div>
                          A: {run.approvedProposals} / R: {run.rejectedProposals} / P: {run.pendingProposals}
                        </div>
                        <div>Audit Events: {run.auditEventCount}</div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`inline-block rounded-full px-2.5 py-1 text-[11px] font-semibold ${runStatusBadgeClass(
                            run.status
                          )}`}
                        >
                          {run.status}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => setSelectedRun(run)}
                          className="rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2.5 py-1 text-[11px] text-white cursor-pointer"
                        >
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadRunReport(run)}
                          className="rounded bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-500/40 px-2.5 py-1 text-[11px] text-indigo-200 cursor-pointer"
                        >
                          CSV
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteRunWithConfirmation(run.runId)}
                          className="rounded bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 px-2.5 py-1 text-[11px] text-rose-200 cursor-pointer"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {selectedRun && (
            <div className="rounded-lg bg-slate-950 border border-slate-800 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold text-white">
                  Run Snapshot: {selectedRun.runId}{' '}
                  <span className="text-xs font-normal text-slate-400">
                    ({selectedRun.savedAt})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedRun(null)}
                  className="text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono text-slate-300">
                <div>Debit Diff: ${selectedRun.debitDiff.toFixed(2)}</div>
                <div>Credit Diff: ${selectedRun.creditDiff.toFixed(2)}</div>
                <div>Duplicates: {selectedRun.duplicateRecords}</div>
                <div>Ambiguous: {selectedRun.ambiguousRecords}</div>
              </div>
              {selectedRun.auditSnapshot.length > 0 && (
                <ul className="divide-y divide-slate-800/70 text-xs font-mono text-slate-300 pt-2 border-t border-slate-800">
                  {selectedRun.auditSnapshot.map((entry) => (
                    <li key={entry.id} className="py-1.5">
                      [{entry.timestamp}] <strong>{entry.decision}</strong> — {entry.category} ({entry.matchKey}): {entry.beforeSummary} → {entry.afterSummary}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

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
