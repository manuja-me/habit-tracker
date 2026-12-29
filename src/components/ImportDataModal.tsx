'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FileUp,
  Loader2,
  Upload,
} from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import { useLiveAnnouncer } from './ui/LiveAnnouncer';
import { useHabitStore } from '../lib/store';
import { bulkImportDataAction, exportFullHistoryAction } from '../lib/server/actions';
import type { Habit, HabitLog } from '../lib/types';
import {
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_LOG_ROWS,
  classifyImportOutcome,
  detectCsvColumnMapping,
  parseCsv,
  previewCsvImport,
  previewJsonImport,
  type BulkImportStatus,
  type CsvColumnMapping,
  type ImportDuplicateMode,
  type ImportPreviewResult,
} from '../lib/utils/export-import';

export interface ImportDataModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type ImportStep = 'upload' | 'mapping' | 'preview' | 'done';

interface ImportOutcome {
  status: BulkImportStatus;
  habitsCreated: number;
  habitsUpdated: number;
  logsImported: number;
  logsSkipped: number;
  dayNotesImported: number;
  pausePeriodsImported: number;
  batchErrors: string[];
}

interface CsvMappingFieldConfig {
  field: keyof CsvColumnMapping;
  label: string;
  emptyLabel: string;
  required?: boolean;
}

const PRIMARY_CSV_MAPPING_FIELDS: readonly CsvMappingFieldConfig[] = [
  {
    field: 'title',
    label: 'Habit title',
    emptyLabel: '-- Select column --',
    required: true,
  },
  {
    field: 'date',
    label: 'Date (YYYY-MM-DD)',
    emptyLabel: '-- Select column --',
    required: true,
  },
  {
    field: 'completed',
    label: 'Completed status (optional)',
    emptyLabel: 'Auto (from value or logged row)',
  },
  {
    field: 'value',
    label: 'Numeric value (optional)',
    emptyLabel: 'Default (1 if completed, 0 otherwise)',
  },
];

const OPTIONAL_CSV_MAPPING_FIELDS: readonly CsvMappingFieldConfig[] = [
  { field: 'note', label: 'Check-in note', emptyLabel: 'Not mapped' },
  { field: 'category', label: 'Category', emptyLabel: 'Not mapped' },
  { field: 'frequency', label: 'Frequency', emptyLabel: 'Not mapped' },
  { field: 'weeklyTarget', label: 'Weekly target (1–7)', emptyLabel: 'Not mapped' },
  { field: 'status', label: 'Log status', emptyLabel: 'Not mapped' },
  { field: 'type', label: 'Tracking type', emptyLabel: 'Not mapped' },
  { field: 'nature', label: 'Nature (do / dont)', emptyLabel: 'Not mapped' },
  { field: 'targetValue', label: 'Target value', emptyLabel: 'Not mapped' },
  { field: 'targetUnit', label: 'Target unit', emptyLabel: 'Not mapped' },
  { field: 'archived', label: 'Archived', emptyLabel: 'Not mapped' },
  { field: 'habitId', label: 'Habit ID', emptyLabel: 'Not mapped' },
];

interface CsvColumnSelectProps {
  config: CsvMappingFieldConfig;
  value: string | null;
  headers: string[];
  onChange: (field: keyof CsvColumnMapping, value: string) => void;
}

function CsvColumnSelect({ config, value, headers, onChange }: CsvColumnSelectProps) {
  const { field, label, emptyLabel, required } = config;
  const selectId = `map-${field}`;

  return (
    <div>
      <label htmlFor={selectId} className="mb-1 block text-xs font-medium text-sub">
        {label}
        {required ? (
          <>
            {' '}
            <span className="text-destructive" aria-hidden="true">
              *
            </span>
          </>
        ) : null}
      </label>
      <select
        id={selectId}
        value={value ?? ''}
        onChange={(e) => onChange(field, e.target.value)}
        required={Boolean(required)}
        aria-required={required ? 'true' : undefined}
        className="input-editorial"
      >
        <option value="">{emptyLabel}</option>
        {headers.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ImportDataModal(props: ImportDataModalProps) {
  if (!props.isOpen) return null;
  return <ImportDataModalDialog {...props} />;
}

function ImportDataModalDialog({ isOpen, onClose }: ImportDataModalProps) {
  const { allHabits, logs, currentUser, isCloudReady, syncWithCloud, applyImportedData } =
    useHabitStore();
  const { announcePolite } = useLiveAnnouncer();

  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<ImportStep>('upload');
  const [fileName, setFileName] = useState<string>('');
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Full baseline data used for accurate dry-run duplicate & habit matching
  const [baselineHabits, setBaselineHabits] = useState<Habit[]>(allHabits);
  const [baselineLogs, setBaselineLogs] = useState<Record<string, HabitLog>>(logs);

  // CSV state
  const [parsedCsv, setParsedCsv] = useState<{ headers: string[]; rows: string[][] } | null>(null);
  const [csvMapping, setCsvMapping] = useState<CsvColumnMapping | null>(null);
  const [showAdvancedMapping, setShowAdvancedMapping] = useState(false);

  // Dry-run preview state
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [duplicateMode, setDuplicateMode] = useState<ImportDuplicateMode>('skip');
  const [showInvalidDetails, setShowInvalidDetails] = useState(false);

  // Final result
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);

  useEffect(() => {
    if (
      step !== 'done' ||
      !outcome ||
      outcome.status !== 'completed' ||
      outcome.batchErrors.length > 0
    ) {
      return;
    }
    announcePolite(
      `Import complete. ${outcome.habitsCreated} ${outcome.habitsCreated === 1 ? 'habit' : 'habits'} created, ${outcome.habitsUpdated} updated, ${outcome.logsImported} ${outcome.logsImported === 1 ? 'log' : 'logs'} imported, ${outcome.logsSkipped} skipped.`
    );
  }, [step, outcome, announcePolite]);

  const resetAll = () => {
    setStep('upload');
    setFileName('');
    setErrorMsg(null);
    setParsedCsv(null);
    setCsvMapping(null);
    setShowAdvancedMapping(false);
    setPreview(null);
    setDuplicateMode('skip');
    setShowInvalidDetails(false);
    setOutcome(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const loadBaselineForPreview = async (): Promise<{
    habits: Habit[];
    logsMap: Record<string, HabitLog>;
  }> => {
    if (isCloudReady && currentUser?.id) {
      try {
        const res = await exportFullHistoryAction(currentUser.id);
        if (res.success && res.habits && res.logs) {
          const logsMap: Record<string, HabitLog> = {};
          for (const l of res.logs) {
            logsMap[`${l.habit_id}_${l.date}`] = l;
          }
          setBaselineHabits(res.habits);
          setBaselineLogs(logsMap);
          return { habits: res.habits, logsMap };
        }
      } catch {
        // Fall back to local store data if cloud fetch fails
      }
    }
    setBaselineHabits(allHabits);
    setBaselineLogs(logs);
    return { habits: allHabits, logsMap: logs };
  };

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setErrorMsg(null);

    if (file.size === 0) {
      setErrorMsg('The selected file is empty.');
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setErrorMsg('File exceeds the 10 MB upload limit.');
      return;
    }

    const lowerName = file.name.toLowerCase();
    const isJson = lowerName.endsWith('.json') || file.type === 'application/json';
    const isCsv =
      lowerName.endsWith('.csv') ||
      file.type === 'text/csv' ||
      file.type === 'application/vnd.ms-excel';

    if (!isJson && !isCsv) {
      setErrorMsg('Please select a .json backup or .csv file.');
      return;
    }

    setIsLoadingFile(true);
    setFileName(file.name);
    try {
      const [text, baseline] = await Promise.all([file.text(), loadBaselineForPreview()]);

      if (isJson || text.trimStart().startsWith('{')) {
        const res = previewJsonImport(text, baseline.habits, baseline.logsMap);
        if (!res.ok) {
          setErrorMsg(res.error);
          return;
        }
        setParsedCsv(null);
        setCsvMapping(null);
        setPreview(res.preview);
        setStep('preview');
      } else {
        const parsed = parseCsv(text);
        if (parsed.headers.length === 0 || parsed.rows.length === 0) {
          setErrorMsg('CSV file must include a header row and at least one data row.');
          return;
        }
        if (parsed.rows.length > MAX_IMPORT_LOG_ROWS) {
          setErrorMsg(
            `CSV exceeds the maximum limit of ${MAX_IMPORT_LOG_ROWS.toLocaleString()} rows.`
          );
          return;
        }
        const detected = detectCsvColumnMapping(parsed.headers);
        setParsedCsv(parsed);
        setCsvMapping(detected);
        setStep('mapping');
      }
    } catch {
      setErrorMsg('Could not read the selected file.');
    } finally {
      setIsLoadingFile(false);
    }
  };

  const handleContinueFromMapping = () => {
    if (!parsedCsv || !csvMapping) return;
    setErrorMsg(null);
    const res = previewCsvImport(parsedCsv, csvMapping, baselineHabits, baselineLogs);
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    setPreview(res.preview);
    setStep('preview');
  };

  const handleConfirmImport = async () => {
    if (!preview || isImporting) return;
    setIsImporting(true);
    setErrorMsg(null);

    try {
      if (isCloudReady && currentUser?.id) {
        const res = await bulkImportDataAction(
          {
            habits: preview.habitsToImport,
            logs: preview.logsToImport,
            dayNotes: preview.dayNotesToImport,
            pausePeriods: preview.pausePeriodsToImport,
            duplicateMode,
          },
          currentUser.id
        );
        if (!res.success && res.batchErrors.length === 0) {
          setErrorMsg(res.error || 'Import failed. No changes were committed.');
          return;
        }
        const totalWritten =
          res.habitsCreated + res.habitsUpdated + res.logsImported + res.dayNotesImported;
        if (totalWritten > 0) {
          // Refresh store from server, update localStorage, and broadcast to open tabs
          await syncWithCloud(false);
        }
        const classified = classifyImportOutcome(
          {
            habitsCreated: res.habitsCreated,
            habitsUpdated: res.habitsUpdated,
            logsImported: res.logsImported,
            dayNotesImported: res.dayNotesImported,
          },
          res.batchErrors
        );
        setOutcome({
          status: res.status ?? classified.status,
          habitsCreated: res.habitsCreated,
          habitsUpdated: res.habitsUpdated,
          logsImported: res.logsImported,
          logsSkipped: res.logsSkipped,
          dayNotesImported: res.dayNotesImported,
          pausePeriodsImported: res.pausePeriodsImported ?? 0,
          batchErrors: res.batchErrors,
        });
        setStep('done');
      } else {
        const localRes = applyImportedData({
          habits: preview.habitsToImport,
          logs: preview.logsToImport,
          dayNotes: preview.dayNotesToImport,
          pausePeriods: preview.pausePeriodsToImport,
          duplicateMode,
        });
        setOutcome({
          status: 'completed',
          ...localRes,
          batchErrors: [],
        });
        setStep('done');
      }
    } catch {
      setErrorMsg('An unexpected error occurred while importing data.');
    } finally {
      setIsImporting(false);
    }
  };

  const updateMappingField = (field: keyof CsvColumnMapping, value: string) => {
    setCsvMapping((prev) => (prev ? { ...prev, [field]: value || null } : prev));
    if (errorMsg) setErrorMsg(null);
  };

  const canCommitPreview = Boolean(
    preview &&
    (preview.validLogCount > 0 ||
      preview.newHabits.length > 0 ||
      preview.habitsToImport.length > 0 ||
      preview.dayNotesCount > 0 ||
      preview.pausePeriodsCount > 0)
  );

  const stepDescription =
    step === 'upload'
      ? 'Upload a Zenith JSON backup or a CSV export from Streaks, Loop Habit Tracker, or another tracker.'
      : step === 'mapping'
        ? `Match columns from ${fileName} to Zenith fields.`
        : step === 'preview'
          ? 'Review what will be created, matched, or skipped before saving.'
          : outcome?.status === 'failed'
            ? 'The import failed and no changes were saved.'
            : outcome?.status === 'partial'
              ? 'Import finished with errors. Review the details below.'
              : 'Your habit history has been imported.';

  const renderFooter = () => {
    if (step === 'upload') {
      return (
        <button type="button" onClick={onClose} className="btn-secondary min-h-[44px]">
          Cancel
        </button>
      );
    }
    if (step === 'mapping') {
      return (
        <div className="flex w-full items-center justify-between gap-2">
          <button type="button" onClick={resetAll} className="btn-secondary min-h-[44px]">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back</span>
          </button>
          <button
            type="button"
            onClick={handleContinueFromMapping}
            disabled={!csvMapping?.title || !csvMapping?.date}
            className="btn-primary min-h-[44px]"
          >
            Preview import
          </button>
        </div>
      );
    }
    if (step === 'preview') {
      return (
        <div className="flex w-full items-center justify-between gap-2">
          <button
            type="button"
            disabled={isImporting}
            onClick={() => {
              setErrorMsg(null);
              setStep(parsedCsv ? 'mapping' : 'upload');
            }}
            className="btn-secondary min-h-[44px]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back</span>
          </button>
          <button
            type="button"
            disabled={isImporting || !canCommitPreview}
            onClick={handleConfirmImport}
            className="btn-primary min-h-[44px]"
          >
            {isImporting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Importing...</span>
              </>
            ) : (
              <>
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>Confirm import</span>
              </>
            )}
          </button>
        </div>
      );
    }
    return (
      <div className="flex w-full items-center justify-between gap-2">
        <button type="button" onClick={resetAll} className="btn-secondary min-h-[44px]">
          Import another file
        </button>
        <button type="button" onClick={onClose} className="btn-primary min-h-[44px]">
          Done
        </button>
      </div>
    );
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={isImporting ? () => {} : onClose}
      maxWidth="xl"
      title="Import habit data"
      description={stepDescription}
      footer={renderFooter()}
      focusTransitionKey={step}
    >
      <div className="space-y-4">
        {errorMsg ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-[8px] border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-xs text-destructive"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        ) : null}

        {/* STEP 1: UPLOAD */}
        {step === 'upload' ? (
          <div className="space-y-4">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const dropped = e.dataTransfer.files?.[0] ?? null;
                void handleFileSelected(dropped);
              }}
              className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-strong bg-main/50 px-6 py-10 text-center transition-colors hover:border-accent"
            >
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-[8px] border border-subtle bg-card text-accent">
                {isLoadingFile ? (
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                ) : (
                  <FileUp className="h-5 w-5" aria-hidden="true" />
                )}
              </div>
              <h3
                tabIndex={-1}
                data-modal-focus-target=""
                className="text-sm font-medium text-main focus:outline-none"
              >
                {isLoadingFile ? 'Reading file...' : 'Choose a JSON backup or CSV file'}
              </h3>
              <p className="mt-1 max-w-sm text-xs text-sub">
                Drag and drop here, or browse your device. Maximum 10 MB and 50,000 log rows.
              </p>
              <input
                ref={fileInputRef}
                id="import-file-input"
                type="file"
                accept=".json,.csv,application/json,text/csv"
                className="hidden"
                tabIndex={-1}
                aria-hidden="true"
                disabled={isLoadingFile}
                onChange={(e) => {
                  const selected = e.target.files?.[0] ?? null;
                  void handleFileSelected(selected);
                }}
              />
              <button
                type="button"
                disabled={isLoadingFile}
                onClick={() => fileInputRef.current?.click()}
                className="btn-secondary mt-4 min-h-[44px]"
              >
                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                <span>Select file</span>
              </button>
            </div>

            <div className="rounded-[8px] border border-subtle bg-main/40 p-3.5 text-xs text-sub space-y-1.5">
              <div className="font-medium text-main">Supported formats</div>
              <ul className="list-disc pl-4 space-y-1">
                <li>
                  <strong className="font-medium text-main">Zenith JSON backup</strong>: Restores
                  active &amp; archived habits, quit-habit settings, multi-year logs, active planner
                  notes, and vacation pause periods.
                </li>
                <li>
                  <strong className="font-medium text-main">CSV exports</strong>: Auto-detects
                  headers from Zenith, Streaks, Loop Habit Tracker (uhabits), or custom spreadsheets
                  with a column-mapping step.
                </li>
              </ul>
            </div>
          </div>
        ) : null}

        {/* STEP 2: CSV COLUMN MAPPING */}
        {step === 'mapping' && parsedCsv && csvMapping ? (
          <div className="space-y-4">
            <h3 tabIndex={-1} data-modal-focus-target="" className="sr-only">
              Map CSV columns
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {PRIMARY_CSV_MAPPING_FIELDS.map((config) => (
                <CsvColumnSelect
                  key={config.field}
                  config={config}
                  value={csvMapping[config.field]}
                  headers={parsedCsv.headers}
                  onChange={updateMappingField}
                />
              ))}
            </div>

            <div>
              <button
                type="button"
                aria-expanded={showAdvancedMapping}
                aria-controls="import-advanced-mapping"
                onClick={() => setShowAdvancedMapping((v) => !v)}
                className="btn-ghost px-0 text-xs text-sub hover:bg-transparent hover:text-main"
              >
                {showAdvancedMapping ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Optional metadata columns</span>
              </button>

              {showAdvancedMapping ? (
                <div
                  id="import-advanced-mapping"
                  className="mt-2 grid grid-cols-1 gap-3 rounded-[8px] border border-subtle bg-main/40 p-3 sm:grid-cols-2"
                >
                  {OPTIONAL_CSV_MAPPING_FIELDS.map((config) => (
                    <CsvColumnSelect
                      key={config.field}
                      config={config}
                      value={csvMapping[config.field]}
                      headers={parsedCsv.headers}
                      onChange={updateMappingField}
                    />
                  ))}
                </div>
              ) : null}
            </div>

            {/* Sample rows table */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-sub">
                <span id="import-csv-sample-label">Sample rows from CSV</span>
                <span className="font-mono tabular-nums">
                  {parsedCsv.rows.length.toLocaleString()} total row
                  {parsedCsv.rows.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="overflow-x-auto rounded-[8px] border border-subtle bg-main/40">
                <table
                  aria-labelledby="import-csv-sample-label"
                  className="w-full border-collapse text-left text-xs"
                >
                  <thead>
                    <tr className="border-b border-subtle bg-subtle/60 text-sub">
                      {parsedCsv.headers.map((h, idx) => (
                        <th
                          key={`${h}-${idx}`}
                          scope="col"
                          className="whitespace-nowrap px-3 py-2 font-medium"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-(--border-subtle)">
                    {parsedCsv.rows.slice(0, 3).map((r, rIdx) => (
                      <tr key={rIdx}>
                        {parsedCsv.headers.map((_, cIdx) => (
                          <td
                            key={cIdx}
                            className="max-w-[180px] truncate whitespace-nowrap px-3 py-2 font-mono text-[11px] text-main"
                          >
                            {r[cIdx] ?? ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* STEP 3: DRY-RUN PREVIEW */}
        {step === 'preview' && preview ? (
          <div className="space-y-4">
            <h3 tabIndex={-1} data-modal-focus-target="" className="sr-only">
              Preview import
            </h3>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-[8px] border border-subtle bg-main/60 p-3">
                <div className="text-xs text-sub">Valid logs</div>
                <div className="mt-1 font-mono text-lg font-semibold text-main tabular-nums">
                  {preview.validLogCount.toLocaleString()}
                </div>
              </div>
              <div className="rounded-[8px] border border-subtle bg-main/60 p-3">
                <div className="text-xs text-sub">New habits</div>
                <div className="mt-1 font-mono text-lg font-semibold text-positive tabular-nums">
                  {preview.newHabits.length.toLocaleString()}
                </div>
              </div>
              <div className="rounded-[8px] border border-subtle bg-main/60 p-3">
                <div className="text-xs text-sub">Matched habits</div>
                <div className="mt-1 font-mono text-lg font-semibold text-main tabular-nums">
                  {preview.matchedHabits.length.toLocaleString()}
                </div>
              </div>
              <div className="rounded-[8px] border border-subtle bg-main/60 p-3">
                <div className="text-xs text-sub">Existing duplicates</div>
                <div className="mt-1 font-mono text-lg font-semibold text-accent tabular-nums">
                  {preview.duplicateLogCount.toLocaleString()}
                </div>
              </div>
            </div>

            {preview.dayNotesCount > 0 ||
            preview.pausePeriodsCount > 0 ||
            preview.intraFileDuplicateCount > 0 ? (
              <div className="flex flex-wrap gap-3 text-xs text-sub">
                {preview.dayNotesCount > 0 ? (
                  <span className="font-mono tabular-nums">
                    Active planner notes: {preview.dayNotesCount}
                  </span>
                ) : null}
                {preview.pausePeriodsCount > 0 ? (
                  <span className="font-mono tabular-nums">
                    Vacation pause periods: {preview.pausePeriodsCount}
                  </span>
                ) : null}
                {preview.intraFileDuplicateCount > 0 ? (
                  <span className="font-mono tabular-nums">
                    Duplicate rows merged within file: {preview.intraFileDuplicateCount}
                  </span>
                ) : null}
              </div>
            ) : null}

            {preview.newHabits.length > 0 ? (
              <div className="rounded-[8px] border border-subtle bg-main/40 p-3 space-y-2">
                <div className="text-xs font-medium text-main">
                  New habits to create ({preview.newHabits.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {preview.newHabits.slice(0, 8).map((h) => (
                    <span
                      key={h.id}
                      className="inline-flex items-center rounded-[4px] border border-subtle bg-card px-2 py-0.5 text-xs text-main"
                    >
                      {h.title}
                      {h.archived ? ' (archived)' : ''}
                    </span>
                  ))}
                  {preview.newHabits.length > 8 ? (
                    <span className="inline-flex items-center px-1.5 py-0.5 text-xs text-sub">
                      +{preview.newHabits.length - 8} more
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}

            {preview.invalidRows.length > 0 ? (
              <div className="rounded-[8px] border border-destructive/30 bg-destructive-soft p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-destructive">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {preview.invalidRows.length.toLocaleString()} invalid row
                      {preview.invalidRows.length === 1 ? '' : 's'} will be skipped
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-expanded={showInvalidDetails}
                    aria-controls="import-invalid-rows"
                    onClick={() => setShowInvalidDetails((v) => !v)}
                    className="text-xs font-medium text-destructive underline underline-offset-2"
                  >
                    {showInvalidDetails ? 'Hide details' : 'Show details'}
                  </button>
                </div>
                {showInvalidDetails ? (
                  <ul
                    id="import-invalid-rows"
                    className="max-h-36 overflow-y-auto space-y-1 border-t border-destructive/20 pt-2 font-mono text-[11px] text-destructive"
                  >
                    {preview.invalidRows.slice(0, 25).map((err, idx) => (
                      <li key={idx}>
                        Row {err.row}: {err.message}
                      </li>
                    ))}
                    {preview.invalidRows.length > 25 ? (
                      <li>...and {preview.invalidRows.length - 25} more invalid rows</li>
                    ) : null}
                  </ul>
                ) : null}
              </div>
            ) : null}

            {/* Duplicate resolution choice */}
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-sub">
                When habits or logs already exist
              </legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  aria-pressed={duplicateMode === 'skip'}
                  onClick={() => setDuplicateMode('skip')}
                  className={`flex min-h-[56px] flex-col justify-center rounded-[8px] border px-3.5 py-2.5 text-left transition-colors ${
                    duplicateMode === 'skip'
                      ? 'border-accent bg-accent-soft text-main'
                      : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                  }`}
                >
                  <span className="text-sm font-medium text-main">Skip existing data</span>
                  <span className="text-xs text-sub">
                    Keep current logs and matched habit settings untouched
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={duplicateMode === 'overwrite'}
                  onClick={() => setDuplicateMode('overwrite')}
                  className={`flex min-h-[56px] flex-col justify-center rounded-[8px] border px-3.5 py-2.5 text-left transition-colors ${
                    duplicateMode === 'overwrite'
                      ? 'border-accent bg-accent-soft text-main'
                      : 'border-control bg-input text-sub hover:border-strong hover:text-main'
                  }`}
                >
                  <span className="text-sm font-medium text-main">Overwrite existing data</span>
                  <span className="text-xs text-sub">
                    {preview.format === 'json'
                      ? 'Update matched habit settings and replace matching log dates'
                      : 'Replace matching log dates while keeping habit settings intact'}
                  </span>
                </button>
              </div>
            </fieldset>

            <p className="text-xs text-muted">
              Existing habits will never be deleted during import.
            </p>
          </div>
        ) : null}

        {/* STEP 4: COMPLETE */}
        {step === 'done' && outcome ? (
          <div className="space-y-4">
            {outcome.status === 'completed' && outcome.batchErrors.length === 0 ? (
              <div className="flex items-start gap-3 rounded-[8px] border border-subtle bg-positive-soft p-4">
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-positive"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h3
                    tabIndex={-1}
                    data-modal-focus-target=""
                    className="text-sm font-medium text-main focus:outline-none"
                  >
                    Import complete
                  </h3>
                  <p className="text-xs text-sub">
                    {isCloudReady
                      ? 'Your habits and logs have been synced to your account and refreshed across open tabs.'
                      : 'Your habits and logs have been saved to this device.'}
                  </p>
                </div>
              </div>
            ) : outcome.status === 'partial' ? (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-[8px] border border-amber-500/35 bg-amber-500/12 p-4"
              >
                <AlertTriangle
                  className="mt-0.5 h-5 w-5 shrink-0 text-amber-500"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h3
                    tabIndex={-1}
                    data-modal-focus-target=""
                    className="text-sm font-medium text-main focus:outline-none"
                  >
                    Import completed with errors
                  </h3>
                  <p className="text-xs text-sub">
                    Some items were saved and synced, but one or more batches failed. Review the
                    errors below before retrying.
                  </p>
                </div>
              </div>
            ) : (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-[8px] border border-destructive/30 bg-destructive-soft p-4"
              >
                <AlertTriangle
                  className="mt-0.5 h-5 w-5 shrink-0 text-destructive"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h3
                    tabIndex={-1}
                    data-modal-focus-target=""
                    className="text-sm font-medium text-destructive focus:outline-none"
                  >
                    Import failed
                  </h3>
                  <p className="text-xs text-destructive/90">
                    None of the requested changes could be saved. Review the errors below and try
                    again.
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-[8px] border border-subtle bg-main/60 p-3">
                <div className="text-xs text-sub">Habits created</div>
                <div className="mt-1 font-mono text-lg font-semibold text-main tabular-nums">
                  {outcome.habitsCreated.toLocaleString()}
                </div>
              </div>
              <div className="rounded-[8px] border border-subtle bg-main/60 p-3">
                <div className="text-xs text-sub">Habits updated</div>
                <div className="mt-1 font-mono text-lg font-semibold text-main tabular-nums">
                  {outcome.habitsUpdated.toLocaleString()}
                </div>
              </div>
              <div className="rounded-[8px] border border-subtle bg-main/60 p-3">
                <div className="text-xs text-sub">Logs imported</div>
                <div className="mt-1 font-mono text-lg font-semibold text-positive tabular-nums">
                  {outcome.logsImported.toLocaleString()}
                </div>
              </div>
              <div className="rounded-[8px] border border-subtle bg-main/60 p-3">
                <div className="text-xs text-sub">Logs skipped</div>
                <div className="mt-1 font-mono text-lg font-semibold text-sub tabular-nums">
                  {outcome.logsSkipped.toLocaleString()}
                </div>
              </div>
            </div>

            {outcome.dayNotesImported > 0 ? (
              <p className="font-mono text-xs text-sub tabular-nums">
                Active planner notes imported: {outcome.dayNotesImported}
              </p>
            ) : null}

            {outcome.pausePeriodsImported > 0 ? (
              <p className="font-mono text-xs text-sub tabular-nums">
                Vacation pause periods imported: {outcome.pausePeriodsImported}
              </p>
            ) : null}

            {outcome.batchErrors.length > 0 ? (
              <div
                role="alert"
                className="rounded-[8px] border border-destructive/30 bg-destructive-soft p-3 space-y-1.5 text-xs text-destructive"
              >
                <div className="font-medium">Some items reported warnings:</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {outcome.batchErrors.slice(0, 10).map((err, idx) => (
                    <li key={idx}>{err}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </ModalShell>
  );
}
