import React, {useState} from 'react';
import {CheckCircle2, Loader2, RefreshCw, Sparkles} from 'lucide-react';
import {toast} from 'sonner';
import {trpc} from '../../lib/trpc';
import {Button} from '@/components/ui/button';

interface CollectionSummaryRow {
  label: string;
  scanned: number;
  legacyFound: number;
  healed: number;
}

interface AuditReportState {
  dryRun: boolean;
  allClean: boolean;
  checkedAtIso: string;
  rows: CollectionSummaryRow[];
  totalLegacyFound: number;
}

export function LegacySchemaAuditCard() {
  const [report, setReport] = useState<AuditReportState | null>(null);
  const [pendingMode, setPendingMode] = useState<'scan' | 'sweep' | null>(null);

  const auditMutation = trpc.user.auditLegacySchema.useMutation();

  const handleRunAudit = async (dryRun: boolean) => {
    setPendingMode(dryRun ? 'scan' : 'sweep');
    try {
      const res = await auditMutation.mutateAsync({dryRun});
      const rows: CollectionSummaryRow[] = [
        {label: 'Libraries', ...res.collections.libraries},
        {label: 'Books', ...res.collections.books},
        {label: 'Book Details', ...res.collections.bookDetails},
        {label: 'Reader Profiles', ...res.collections.users},
        {label: 'Reading States', ...res.collections.readingStates},
      ];
      const totalLegacyFound = rows.reduce(
        (sum, row) =>
          sum + (dryRun ? row.legacyFound : row.legacyFound - row.healed),
        0,
      );
      setReport({
        dryRun: res.dryRun,
        allClean: res.allClean,
        checkedAtIso: res.checkedAtIso,
        rows,
        totalLegacyFound,
      });

      if (res.allClean) {
        toast.success(
          dryRun
            ? 'All collections match canonical schema with zero legacy fields'
            : 'Cleaned residual fields — all collections are now canonical',
        );
      } else {
        toast.info(
          `Found ${totalLegacyFound} items with pre-migration fields ready to clean`,
        );
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to audit catalog schema';
      toast.error(message);
    } finally {
      setPendingMode(null);
    }
  };

  return (
    <div className="bg-surface-container-lowest rounded-2xl p-8 border border-outline-variant/30 architectural-shadow">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-outline-variant/30">
        <div>
          <h2 className="section-heading">Schema Cleanliness Audit</h2>
          <p className="text-xs text-on-surface-variant mt-1">
            Verify that every shelf, book, and reading-history entry uses the
            current canonical format before retiring quarantined legacy
            adapters.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <Button
            type="button"
            variant="outline"
            disabled={pendingMode !== null}
            onClick={() => handleRunAudit(true)}
            className="h-10 px-4 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            {pendingMode === 'scan' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>
              {pendingMode === 'scan' ? 'Scanning...' : 'Scan Database'}
            </span>
          </Button>
          {report && !report.allClean && (
            <Button
              type="button"
              disabled={pendingMode !== null}
              onClick={() => handleRunAudit(false)}
              className="h-10 px-4 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-2"
            >
              {pendingMode === 'sweep' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {pendingMode === 'sweep'
                  ? 'Cleaning...'
                  : 'Clean Residual Fields'}
              </span>
            </Button>
          )}
        </div>
      </div>

      {report ? (
        <div className="mt-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-variant">
            <div className="flex items-center gap-2 font-medium text-on-surface">
              {report.allClean && (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
              <span>
                {report.allClean
                  ? 'Verified clean — zero pre-migration fields detected'
                  : `${report.totalLegacyFound} items still carry pre-migration fields`}
              </span>
            </div>
            <span className="font-mono tabular-nums">
              Checked {new Date(report.checkedAtIso).toLocaleTimeString()}
            </span>
          </div>

          <div className="divide-y divide-outline-variant/25 border-t border-b border-outline-variant/25">
            {report.rows.map(row => (
              <div
                key={row.label}
                className="py-2.5 flex items-center justify-between gap-4 text-xs"
              >
                <span className="font-medium text-on-surface">{row.label}</span>
                <div className="flex items-center gap-2 text-on-surface-variant font-mono tabular-nums">
                  <span>{row.scanned} scanned</span>
                  <span aria-hidden="true">·</span>
                  <span>{row.legacyFound} legacy</span>
                  {!report.dryRun && row.healed > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-700 dark:text-emerald-300">
                        {row.healed} cleaned
                      </span>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p className="mt-5 text-xs text-on-surface-variant">
          Run a read-only scan to confirm whether any unvisited shelves or
          reading entries still hold older field names.
        </p>
      )}
    </div>
  );
}
