import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Package,
  RefreshCw,
  Upload,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { SheetModal } from '../components/SheetModal';
import { EmptyState, ErrorBanner, LoadingRows, SuccessBanner } from '../components/StateViews';
import { useAuth } from '../lib/auth';
import {
  buildCsvDownload,
  DISHES_RECIPES_CSV_COLUMNS,
  DISHES_RECIPES_SAMPLE_ROWS,
  INGREDIENTS_CSV_COLUMNS,
  INGREDIENTS_SAMPLE_ROWS,
  parseCsvForImport,
  resolveImportColumnLabel,
  type CsvColumnMapping,
} from '../lib/csv';
import { toFriendlyCommitImportError, toFriendlyError } from '../lib/errors';
import { formatTimestamp } from '../lib/format';
import { notifyApprovalsUpdated } from '../lib/recipeStatus';
import { getSupabaseClient } from '../lib/supabase';
import type {
  CommitImportResponse,
  DishesImportSummary,
  ImportJobRow,
  ImportJobStatus,
  ImportType,
  ImportValidationError,
  IngredientsImportSummary,
  ValidateImportResponse,
} from '../lib/types';

const MAX_IMPORT_ROWS = 2000;

interface DisplayErrorRow {
  row: number;
  fileLine: number | null;
  columnLabel: string;
  message: string;
  yourValue: string;
}

function isDishesSummary(
  summary: ValidateImportResponse['summary'],
): summary is DishesImportSummary {
  return Boolean(summary && 'dishes' in summary);
}

function isIngredientsSummary(
  summary: ValidateImportResponse['summary'],
): summary is IngredientsImportSummary {
  return Boolean(summary && 'ingredients' in summary);
}

function formatValidationSummaryMessage(
  type: ImportType,
  summary: ValidateImportResponse['summary'],
): string {
  if (type === 'ingredients' && isIngredientsSummary(summary)) {
    const ing = summary.ingredients ?? 0;
    const packs = summary.pack_sizes ?? 0;
    return `${ing} ${ing === 1 ? 'ingredient' : 'ingredients'} and ${packs} ${packs === 1 ? 'pack size' : 'pack sizes'} will be created`;
  }

  if (type === 'dishes_recipes' && isDishesSummary(summary)) {
    const dishes = summary.dishes ?? 0;
    const lines = summary.recipe_lines ?? 0;
    const base = `${dishes} ${dishes === 1 ? 'dish' : 'dishes'}, ${lines} ${lines === 1 ? 'recipe line' : 'recipe lines'} will be created`;
    const newCats = Array.isArray(summary.new_categories) ? summary.new_categories : [];
    if (newCats.length > 0) {
      return `${base}, new categories: ${newCats.join(', ')}`;
    }
    return base;
  }

  return 'File checked with no problems found.';
}

function formatCommitResultMessage(
  type: ImportType,
  res: CommitImportResponse | null,
): string {
  if (!res) {
    return type === 'dishes_recipes'
      ? 'Import complete. Dishes and draft recipes have been added.'
      : 'Import complete. Ingredients have been added.';
  }

  if (type === 'ingredients') {
    const ing = res.ingredients ?? 0;
    const packs = res.pack_sizes ?? 0;
    return `Imported ${ing} ${ing === 1 ? 'ingredient' : 'ingredients'} and ${packs} ${packs === 1 ? 'pack size' : 'pack sizes'}.`;
  }

  const dishes = res.dishes ?? 0;
  const lines = res.recipe_lines ?? 0;
  const newCats = Array.isArray(res.new_categories)
    ? res.new_categories.length
    : (res.new_categories ?? 0);
  const parts = [
    `${dishes} ${dishes === 1 ? 'dish' : 'dishes'}`,
    `${lines} ${lines === 1 ? 'recipe line' : 'recipe lines'}`,
  ];
  if (newCats > 0) {
    parts.push(`${newCats} new ${newCats === 1 ? 'category' : 'categories'}`);
  }
  return `Imported ${parts.join(', ')}.`;
}

function HistoryStatusChip({ status }: { status: ImportJobStatus }) {
  if (status === 'committed') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-emerald-50 text-emerald-900 border border-emerald-200 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Imported</span>
      </span>
    );
  }
  if (status === 'validated') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200 whitespace-nowrap">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Checked</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-red-50 text-red-900 border border-red-200 whitespace-nowrap">
      <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>Failed</span>
    </span>
  );
}

export function ImportPage() {
  const { organizationId, orgSettings } = useAuth();
  const navigate = useNavigate();
  const timezone = orgSettings?.timezone;

  // Step 1: Import type
  const [importType, setImportType] = useState<ImportType>('ingredients');

  // Step 3: Parsed file state (never persisted in browser storage)
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [matchedColumns, setMatchedColumns] = useState<CsvColumnMapping[]>([]);
  const [ignoredHeaders, setIgnoredHeaders] = useState<string[]>([]);
  const [parsedRows, setParsedRows] = useState<Record<string, string>[]>([]);
  const [fileLineNumbers, setFileLineNumbers] = useState<number[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);

  // Step 4 & 5: Check & Import state
  const [validationResult, setValidationResult] = useState<ValidateImportResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [importLocked, setImportLocked] = useState(false);
  const [confirmImportOpen, setConfirmImportOpen] = useState(false);

  const [checkError, setCheckError] = useState<string | null>(null);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [commitSuccess, setCommitSuccess] = useState<{
    type: ImportType;
    message: string;
  } | null>(null);

  // Import history
  const [jobs, setJobs] = useState<ImportJobRow[]>([]);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [jobsError, setJobsError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const commitClickLockRef = useRef(false);

  const loadJobs = useCallback(async () => {
    if (!organizationId) {
      setJobsError('No active business membership found.');
      setJobsLoading(false);
      return;
    }

    setJobsLoading(true);
    setJobsError(null);

    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from('import_jobs')
        .select('id, import_type, status, row_count, error_count, created_at, committed_at')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: false })
        .limit(20);

      if (error) {
        setJobsError(toFriendlyError(error, 'Could not load import history.'));
        return;
      }

      setJobs((data ?? []) as ImportJobRow[]);
    } catch (err) {
      setJobsError(toFriendlyError(err, 'Could not load import history.'));
    } finally {
      setJobsLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const clearLoadedFile = () => {
    setSelectedFileName('');
    setMatchedColumns([]);
    setIgnoredHeaders([]);
    setParsedRows([]);
    setFileLineNumbers([]);
    setParseError(null);
    setValidationResult(null);
    setCheckError(null);
    setImportLocked(false);
    commitClickLockRef.current = false;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSelectType = (nextType: ImportType) => {
    if (nextType === importType) return;
    setImportType(nextType);
    setCommitError(null);
    setCommitSuccess(null);
    clearLoadedFile();
  };

  const handleDownloadTemplate = () => {
    const columns =
      importType === 'ingredients' ? INGREDIENTS_CSV_COLUMNS : DISHES_RECIPES_CSV_COLUMNS;
    const sampleRows =
      importType === 'ingredients' ? INGREDIENTS_SAMPLE_ROWS : DISHES_RECIPES_SAMPLE_ROWS;
    const headers = columns.map((c) => c.csvHeader);
    const csvContent = buildCsvDownload(headers, sampleRows);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download =
      importType === 'ingredients'
        ? 'ingredients-template.csv'
        : 'dishes-recipes-template.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setParseError(null);
    setCheckError(null);
    setCommitError(null);
    setCommitSuccess(null);
    setValidationResult(null);
    setImportLocked(false);
    commitClickLockRef.current = false;

    if (!file) {
      clearLoadedFile();
      return;
    }

    setSelectedFileName(file.name);

    try {
      const rawText = await file.text();
      const result = parseCsvForImport(rawText, importType);

      setMatchedColumns(result.matchedColumns);
      setIgnoredHeaders(result.ignoredHeaders);

      if (result.missingRequiredHeaders.length > 0) {
        setParsedRows([]);
        setFileLineNumbers([]);
        setParseError(
          `Missing required ${result.missingRequiredHeaders.length === 1 ? 'column' : 'columns'}: ${result.missingRequiredHeaders.join(', ')}. Fix the header row and upload again.`,
        );
        return;
      }

      if (result.matchedColumns.length === 0 || result.rows.length === 0) {
        setParsedRows([]);
        setFileLineNumbers([]);
        setParseError('This CSV file has no data rows. Add at least one row below the header.');
        return;
      }

      if (result.rows.length > MAX_IMPORT_ROWS) {
        setParsedRows([]);
        setFileLineNumbers([]);
        setParseError(
          `This file has ${result.rows.length} data rows. The maximum per import is ${MAX_IMPORT_ROWS} rows. Split the file and try again.`,
        );
        return;
      }

      setParsedRows(result.rows);
      setFileLineNumbers(result.fileLineNumbers);
    } catch (err) {
      setParsedRows([]);
      setFileLineNumbers([]);
      setParseError(toFriendlyError(err, 'Could not read that CSV file.'));
    }
  };

  const handleCheckFile = async () => {
    if (!organizationId) {
      setCheckError('No active business membership found.');
      return;
    }
    if (parsedRows.length === 0 || parsedRows.length > MAX_IMPORT_ROWS) return;

    setChecking(true);
    setCheckError(null);
    setCommitError(null);
    setCommitSuccess(null);
    setValidationResult(null);
    setImportLocked(false);
    commitClickLockRef.current = false;

    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.rpc('validate_import', {
        p_org: organizationId,
        p_type: importType,
        p_rows: parsedRows,
      });

      if (error) {
        setCheckError(toFriendlyError(error, 'Could not check this file.'));
        return;
      }

      if (!data || typeof data !== 'object') {
        setCheckError('Could not read validation result from the server.');
        return;
      }

      const typed = data as ValidateImportResponse;
      const sortedErrors: ImportValidationError[] = Array.isArray(typed.errors)
        ? [...typed.errors].sort((a, b) => a.row - b.row)
        : [];

      setValidationResult({
        ...typed,
        errors: sortedErrors,
      });

      await loadJobs();
    } catch (err) {
      setCheckError(toFriendlyError(err, 'Could not check this file.'));
    } finally {
      setChecking(false);
    }
  };

  const displayErrors: DisplayErrorRow[] = useMemo(() => {
    if (!validationResult || validationResult.errors.length === 0) return [];

    return [...validationResult.errors]
      .sort((a, b) => a.row - b.row)
      .map((err) => {
        const rowIndex = err.row - 1;
        const fileLine =
          rowIndex >= 0 && rowIndex < fileLineNumbers.length
            ? fileLineNumbers[rowIndex]
            : null;
        const { jsonKey, label } = resolveImportColumnLabel(err.column, importType);
        const rowData = rowIndex >= 0 && rowIndex < parsedRows.length ? parsedRows[rowIndex] : null;
        const yourValue = rowData ? (rowData[jsonKey] ?? '') : '';

        return {
          row: err.row,
          fileLine,
          columnLabel: label,
          message: err.message,
          yourValue,
        };
      });
  }, [fileLineNumbers, importType, parsedRows, validationResult]);

  const handleDownloadErrorReport = () => {
    if (displayErrors.length === 0) return;

    const headers = ['Row', 'File line', 'Column', 'Message', 'Your value'];
    const csvRows = displayErrors.map((err) => [
      String(err.row),
      err.fileLine !== null ? String(err.fileLine) : '',
      err.columnLabel,
      err.message,
      err.yourValue,
    ]);

    const csvContent = buildCsvDownload(headers, csvRows);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `import-errors-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCommitImport = async () => {
    if (!validationResult || validationResult.status !== 'validated') return;
    if (commitClickLockRef.current) return;

    commitClickLockRef.current = true;
    setImportLocked(true);
    setCommitting(true);
    setCommitError(null);

    const committedType = importType;
    const jobId = validationResult.job_id;

    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.rpc('commit_import', {
        p_import_job_id: jobId,
      });

      if (error) {
        setConfirmImportOpen(false);
        setCommitError(toFriendlyCommitImportError(error));
        return;
      }

      setConfirmImportOpen(false);
      setCommitSuccess({
        type: committedType,
        message: formatCommitResultMessage(
          committedType,
          (data as CommitImportResponse | null) ?? null,
        ),
      });

      // Clear loaded file and notify app listeners / reload history
      clearLoadedFile();
      notifyApprovalsUpdated();
      await loadJobs();
    } catch (err) {
      setConfirmImportOpen(false);
      setCommitError(toFriendlyCommitImportError(err));
    } finally {
      setCommitting(false);
    }
  };

  const previewRows = parsedRows.slice(0, 10);
  const isValidatedSuccess =
    validationResult !== null &&
    validationResult.status === 'validated' &&
    validationResult.error_count === 0;
  const isFailedCheck =
    validationResult !== null &&
    (validationResult.status === 'failed' || validationResult.error_count > 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-stone-900">Import</h1>
        <p className="text-sm text-stone-500 mt-0.5">
          Step-by-step CSV import for ingredients and dishes with recipes.
        </p>
      </div>

      {commitError && <ErrorBanner message={commitError} />}

      {commitSuccess && (
        <div className="space-y-3">
          <SuccessBanner message={commitSuccess.message} />
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-white border border-stone-200">
            <div className="text-xs sm:text-sm text-stone-700">
              {commitSuccess.type === 'dishes_recipes'
                ? 'Imported recipes are drafts. Open each dish and submit it for approval.'
                : 'Your ingredients and pack sizes are now live.'}
            </div>
            {commitSuccess.type === 'ingredients' ? (
              <button
                type="button"
                onClick={() => navigate('/ingredients')}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-emerald-800 text-white text-sm font-semibold hover:bg-emerald-900 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                <span>View ingredients</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/menu')}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-emerald-800 text-white text-sm font-semibold hover:bg-emerald-900 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                <span>View menu</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Step 1: Choose what to import */}
      <section className="bg-white border border-stone-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <h2 className="text-base font-semibold text-stone-900">
            1. Choose what to import
          </h2>
          <p className="text-xs sm:text-sm text-stone-600 font-medium">
            Import ingredients first, then dishes.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => handleSelectType('ingredients')}
            className={`text-left p-4 rounded-xl border transition-colors flex items-start gap-3 ${
              importType === 'ingredients'
                ? 'border-emerald-800 bg-emerald-50/50 ring-1 ring-emerald-800'
                : 'border-stone-200 bg-white hover:bg-stone-50'
            }`}
          >
            <Package
              className={`w-5 h-5 mt-0.5 shrink-0 ${
                importType === 'ingredients' ? 'text-emerald-800' : 'text-stone-500'
              }`}
              aria-hidden="true"
            />
            <div>
              <div className="text-sm font-semibold text-stone-900">Ingredients</div>
              <p className="text-xs text-stone-600 mt-0.5">
                Import ingredients, categories, base units, yield %, suppliers, and pack sizes.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSelectType('dishes_recipes')}
            className={`text-left p-4 rounded-xl border transition-colors flex items-start gap-3 ${
              importType === 'dishes_recipes'
                ? 'border-emerald-800 bg-emerald-50/50 ring-1 ring-emerald-800'
                : 'border-stone-200 bg-white hover:bg-stone-50'
            }`}
          >
            <UtensilsCrossed
              className={`w-5 h-5 mt-0.5 shrink-0 ${
                importType === 'dishes_recipes' ? 'text-emerald-800' : 'text-stone-500'
              }`}
              aria-hidden="true"
            />
            <div>
              <div className="text-sm font-semibold text-stone-900">Dishes with recipes</div>
              <p className="text-xs text-stone-600 mt-0.5">
                Import menu dishes, prices, allergens, and draft recipe lines.
              </p>
            </div>
          </button>
        </div>
      </section>

      {/* Step 2: Download template */}
      <section className="bg-white border border-stone-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-stone-900">
              2. Download template
            </h2>
            <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
              In Excel choose Save As → CSV UTF-8.
            </p>
          </div>

          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="min-h-[44px] px-4 py-2 rounded-lg border border-stone-300 bg-white text-stone-800 text-sm font-medium hover:bg-stone-50 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Download template</span>
          </button>
        </div>

        <div className="text-xs text-stone-700 space-y-2 pt-1">
          <div className="font-medium text-stone-900">
            Columns:{' '}
            <span className="font-mono text-stone-700">
              {(importType === 'ingredients' ? INGREDIENTS_CSV_COLUMNS : DISHES_RECIPES_CSV_COLUMNS)
                .map((c) => c.csvHeader)
                .join(', ')}
            </span>
          </div>

          {importType === 'ingredients' ? (
            <ul className="list-disc pl-5 space-y-1 text-stone-600 leading-relaxed">
              <li>One row per ingredient.</li>
              <li>
                <strong>Category</strong> must be one of: Meat, Poultry, Fish, Vegetables, Fruit,
                Dairy &amp; Eggs, Grains &amp; Flour, Oils, Spices &amp; Sauces, Other.
              </li>
              <li>
                <strong>Base unit</strong> is <span className="font-mono">g</span>,{' '}
                <span className="font-mono">ml</span> or <span className="font-mono">pcs</span>.
              </li>
              <li>
                <strong>Yield %</strong> 1–100 (empty = 100).
              </li>
              <li>
                A pack size needs both a <strong>Pack name</strong> and a{' '}
                <strong>Pack size (in base units)</strong>.
              </li>
              <li>Use a dot for decimals and no thousands separators.</li>
            </ul>
          ) : (
            <ul className="list-disc pl-5 space-y-1 text-stone-600 leading-relaxed">
              <li>One row per recipe line.</li>
              <li>
                Repeat the <strong>Dish</strong> name on every row.
              </li>
              <li>
                Put <strong>Category</strong>, <strong>Portion</strong>, <strong>POS code</strong>,{' '}
                <strong>Price</strong> and <strong>Allergens</strong> on the first row of a dish
                (later rows leave them empty).
              </li>
              <li>
                Separate several allergens with <span className="font-mono">;</span>.
              </li>
              <li>
                <strong>Unit</strong> is <span className="font-mono">g</span>,{' '}
                <span className="font-mono">kg</span>, <span className="font-mono">ml</span>,{' '}
                <span className="font-mono">l</span> or <span className="font-mono">pcs</span> and
                must match the ingredient (weight for g items, liquid for ml items, pcs for counted
                items; kg and l are converted automatically).
              </li>
              <li>Ingredients must already exist, so import ingredients first.</li>
              <li>A dish row with no ingredient creates a dish without a recipe.</li>
              <li>Existing dish names and POS codes are errors (import never overwrites).</li>
            </ul>
          )}
        </div>
      </section>

      {/* Step 3 & Step 4: Upload & Check File */}
      <section className="bg-white border border-stone-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div>
          <h2 className="text-base font-semibold text-stone-900">
            3. Upload file & check
          </h2>
          <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
            Supports UTF-8 CSV files with comma or semicolon column separators (max 2,000 data rows).
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <input
            ref={fileInputRef}
            id="csv-import-file"
            type="file"
            accept=".csv,text/csv"
            onClick={(e) => {
              e.currentTarget.value = '';
            }}
            onChange={(e) => void handleFileChange(e)}
            className="sr-only"
          />
          <label
            htmlFor="csv-import-file"
            className="min-h-[44px] px-4 py-2.5 rounded-lg border border-stone-300 bg-stone-50 hover:bg-stone-100 text-stone-800 text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" aria-hidden="true" />
            <span>{selectedFileName ? 'Choose another file' : 'Choose CSV file'}</span>
          </label>

          {selectedFileName && (
            <div className="flex items-center gap-2 text-xs sm:text-sm text-stone-700 min-w-0">
              <FileSpreadsheet className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
              <span className="font-medium truncate">{selectedFileName}</span>
              {parsedRows.length > 0 && (
                <>
                  <span className="text-stone-400" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono tabular-nums text-stone-600 whitespace-nowrap">
                    {parsedRows.length} {parsedRows.length === 1 ? 'data row' : 'data rows'}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        {parseError && <ErrorBanner message={parseError} />}

        {ignoredHeaders.length > 0 && !parseError && (
          <div className="px-3.5 py-2.5 rounded-lg bg-stone-50 border border-stone-200 text-xs text-stone-700">
            <span className="font-medium text-stone-900">Extra columns ignored: </span>
            <span>{ignoredHeaders.join(', ')}</span>
          </div>
        )}

        {/* Preview of first 10 rows */}
        {parsedRows.length > 0 && (
          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-stone-900">
                Preview (first {previewRows.length} of {parsedRows.length} rows)
              </h3>
              <button
                type="button"
                onClick={clearLoadedFile}
                disabled={checking || committing}
                className="text-xs font-medium text-stone-500 hover:text-stone-800 whitespace-nowrap"
              >
                Clear file
              </button>
            </div>

            <div className="overflow-x-auto border border-stone-200 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50/70 text-stone-600 font-medium">
                    <th className="py-2 px-3 font-mono tabular-nums whitespace-nowrap">Row</th>
                    <th className="py-2 px-3 font-mono tabular-nums whitespace-nowrap">File line</th>
                    {matchedColumns.map((col) => (
                      <th key={col.jsonKey} className="py-2 px-3 whitespace-nowrap">
                        {col.csvHeader}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {previewRows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-stone-50/60">
                      <td className="py-2 px-3 font-mono tabular-nums text-stone-500">
                        {idx + 1}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-stone-400">
                        {fileLineNumbers[idx] ?? '—'}
                      </td>
                      {matchedColumns.map((col) => (
                        <td
                          key={col.jsonKey}
                          className="py-2 px-3 text-stone-800 whitespace-nowrap max-w-[200px] truncate"
                          title={row[col.jsonKey] || ''}
                        >
                          {row[col.jsonKey] || '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => void handleCheckFile()}
                disabled={checking || committing || parsedRows.length === 0}
                className="min-h-[44px] px-5 py-2.5 rounded-lg bg-emerald-800 text-white text-sm font-semibold hover:bg-emerald-900 disabled:opacity-60 inline-flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                {checking ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                )}
                <span>{checking ? 'Checking file...' : 'Check file'}</span>
              </button>
            </div>
          </div>
        )}

        {checkError && <ErrorBanner message={checkError} />}

        {/* Failed Validation Result */}
        {isFailedCheck && validationResult && (
          <div className="space-y-4 pt-3 border-t border-stone-100">
            <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-sm text-red-900">
                <XCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold">
                    {validationResult.error_count}{' '}
                    {validationResult.error_count === 1 ? 'problem' : 'problems'} found. Nothing was
                    imported.
                  </div>
                  {validationResult.truncated && (
                    <div className="text-xs text-red-800 mt-0.5">
                      Showing the first 1000 problems.
                    </div>
                  )}
                </div>
              </div>

              {displayErrors.length > 0 && (
                <button
                  type="button"
                  onClick={handleDownloadErrorReport}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-red-300 bg-white text-red-900 text-xs sm:text-sm font-medium hover:bg-red-50 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>Download error report (CSV)</span>
                </button>
              )}
            </div>

            {displayErrors.length > 0 && (
              <>
                {/* Desktop table */}
                <div className="hidden sm:block overflow-x-auto max-h-96 border border-red-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-red-50">
                      <tr className="border-b border-red-200 text-red-900 font-medium">
                        <th className="py-2 px-3 whitespace-nowrap">Row</th>
                        <th className="py-2 px-3 whitespace-nowrap">File line</th>
                        <th className="py-2 px-3 whitespace-nowrap">Column</th>
                        <th className="py-2 px-3">Message</th>
                        <th className="py-2 px-3 whitespace-nowrap">Your value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-red-100">
                      {displayErrors.map((err, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-3 font-mono tabular-nums text-red-900 whitespace-nowrap">
                            {err.row}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-stone-600 whitespace-nowrap">
                            {err.fileLine ?? '—'}
                          </td>
                          <td className="py-2 px-3 font-medium text-stone-800 whitespace-nowrap">
                            {err.columnLabel}
                          </td>
                          <td className="py-2 px-3 text-stone-900">{err.message}</td>
                          <td className="py-2 px-3 font-mono text-stone-700 max-w-[180px] truncate" title={err.yourValue}>
                            {err.yourValue || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile card list */}
                <ul className="sm:hidden divide-y divide-red-100 border border-red-200 rounded-lg">
                  {displayErrors.map((err, idx) => (
                    <li key={idx} className="p-3 space-y-1 text-xs">
                      <div className="font-mono font-semibold text-red-900">
                        Row {err.row}
                        {err.fileLine !== null ? ` (file line ${err.fileLine})` : ''} · {err.columnLabel}
                      </div>
                      <div className="text-stone-900">{err.message}</div>
                      {err.yourValue && (
                        <div className="text-stone-600 font-mono truncate">
                          Value: {err.yourValue}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}

        {/* Validated Success Summary + Import now */}
        {isValidatedSuccess && validationResult && (
          <div className="space-y-4 pt-3 border-t border-stone-100">
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-sm text-emerald-950">
                <CheckCircle2
                  className="w-4 h-4 text-emerald-800 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="font-medium">
                  {formatValidationSummaryMessage(importType, validationResult.summary)}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setConfirmImportOpen(true)}
                disabled={committing || importLocked}
                className="min-h-[44px] px-5 py-2.5 rounded-lg bg-emerald-800 text-white text-sm font-semibold hover:bg-emerald-900 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {committing ? 'Importing...' : 'Import now'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Import History */}
      <section className="bg-white border border-stone-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-stone-900">Import history</h2>
            <p className="text-xs text-stone-500 mt-0.5">
              Recent CSV checks and completed imports.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadJobs()}
            disabled={jobsLoading}
            className="min-h-[40px] px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-700 text-xs font-medium hover:bg-stone-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${jobsLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>

        {jobsLoading ? (
          <div className="p-5">
            <LoadingRows rows={3} />
          </div>
        ) : jobsError ? (
          <div className="p-5">
            <ErrorBanner message={jobsError} onRetry={() => void loadJobs()} />
          </div>
        ) : jobs.length === 0 ? (
          <EmptyState
            title="No imports yet"
            description="Upload a CSV file and click Check file to start your first import."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-stone-200 bg-stone-50/70 text-xs font-medium text-stone-500">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Rows</th>
                  <th className="py-2.5 px-4 text-right">Problems</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-stone-50/60">
                    <td className="py-2.5 px-4 font-mono text-xs text-stone-600 whitespace-nowrap">
                      {formatTimestamp(job.created_at, timezone)}
                    </td>
                    <td className="py-2.5 px-4 text-stone-900 font-medium whitespace-nowrap">
                      {job.import_type === 'ingredients' ? 'Ingredients' : 'Dishes with recipes'}
                    </td>
                    <td className="py-2.5 px-4">
                      <HistoryStatusChip status={job.status} />
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-stone-800">
                      {job.row_count}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-stone-800">
                      {job.error_count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Confirm Import Modal */}
      <SheetModal
        open={confirmImportOpen && isValidatedSuccess}
        onClose={() => {
          if (!committing) setConfirmImportOpen(false);
        }}
        title="Import now?"
      >
        <div className="space-y-4">
          <p className="text-sm text-stone-700 leading-relaxed">
            This adds the data to your live system. You cannot undo an import in bulk.
          </p>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setConfirmImportOpen(false)}
              disabled={committing}
              className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleCommitImport()}
              disabled={committing || importLocked}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-60 inline-flex items-center justify-center gap-2"
            >
              {committing && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              <span>{committing ? 'Importing...' : 'Import now'}</span>
            </button>
          </div>
        </div>
      </SheetModal>
    </div>
  );
}
