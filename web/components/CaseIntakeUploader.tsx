"use client";

import React, { useRef, useState } from "react";
import {
  Camera,
  Download,
  FileSpreadsheet,
  FileText,
  FolderUp,
  Loader2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { CaseState, DocketRowOption, EvidenceExhibit } from "@/lib/types";
import {
  createSampleMorningDocketFile,
  createSamplePacketFiles,
  downloadIntakeTemplateXlsx,
  uploadCaseFilesToApi,
} from "@/lib/upload-client";

export function CaseIntakeUploader({
  exhibits,
  docketRows,
  activeDocketId,
  onUploadExtracted,
  onSelectDocketRow,
  onRemoveExhibit,
}: {
  exhibits: EvidenceExhibit[];
  docketRows: DocketRowOption[];
  activeDocketId: string | null;
  onUploadExtracted: (
    patch: Partial<CaseState>,
    newExhibits: EvidenceExhibit[],
    docketRows: DocketRowOption[],
    sourceLabel: string
  ) => void;
  onSelectDocketRow: (row: DocketRowOption) => void;
  onRemoveExhibit: (id: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  const processFiles = async (fileList: FileList | File[], sourceLabel?: string) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setIsUploading(true);
    try {
      const res = await uploadCaseFilesToApi(files, exhibits.length);
      onUploadExtracted(
        res.casePatch,
        res.exhibits,
        res.docketRows,
        sourceLabel || `${files.length} file(s)`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not parse uploaded file(s)");
    } finally {
      setIsUploading(false);
    }
  };

  const handleLoadSamplePacket = async () => {
    const files = await createSamplePacketFiles();
    await processFiles(files, "Sample Case Packet (Excel + Summons + 2 Photos)");
  };

  const handleLoadSampleDocket = async () => {
    const file = createSampleMorningDocketFile();
    await processFiles([file], "Morning Court Docket (.xlsx · 4 Cases)");
  };

  const renderCategoryIcon = (cat: EvidenceExhibit["category"]) => {
    if (cat === "photo") return <Camera className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />;
    if (cat === "spreadsheet")
      return <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
    return <FileText className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />;
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
            Zero-Typing Intake
          </span>
          <h3 className="text-xs font-bold text-[var(--text-primary)]">
            Upload Case Files, Excel, PDF & Photos
          </h3>
        </div>
        <button
          type="button"
          onClick={downloadIntakeTemplateXlsx}
          title="Download blank 2-sheet Excel intake & rent ledger template"
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
        >
          <Download className="h-3 w-3" />
          .xlsx Template
        </button>
      </div>

      {/* Drag & Drop Zone */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          void processFiles(e.dataTransfer.files);
        }}
        className={`cursor-pointer rounded-xl border-2 border-dashed p-3 text-center transition ${
          isDragging
            ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]"
            : "border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-[var(--accent-primary)]"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".xlsx,.xls,.csv,.pdf,image/*,.json,.txt,.md"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void processFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {isUploading ? (
          <div className="flex items-center justify-center gap-2 py-1 text-xs font-semibold text-[var(--accent-primary)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Extracting & scrubbing PII to 100-block...
          </div>
        ) : (
          <div className="space-y-1">
            <FolderUp className="mx-auto h-5 w-5 text-[var(--accent-primary)]" />
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              Drop Excel, PDF notice, or unit photos here
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Auto-fills fields below · Strips unit # & PII · Attaches to PDF
            </p>
          </div>
        )}
      </div>

      {/* 1-Click Sample Demos */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={isUploading}
          onClick={() => void handleLoadSamplePacket()}
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-primary)] hover:opacity-90 disabled:opacity-50"
        >
          <Sparkles className="h-3 w-3" />
          Try Sample Packet
        </button>
        <button
          type="button"
          disabled={isUploading}
          onClick={() => void handleLoadSampleDocket()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:border-[var(--accent-primary)] disabled:opacity-50"
        >
          <Users className="h-3 w-3" />
          Sample Docket (.xlsx)
        </button>
      </div>

      {/* Morning Docket Row Switcher (when multi-row spreadsheet uploaded) */}
      {docketRows.length > 1 && (
        <div className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] p-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
            Docket Queue ({docketRows.length} Households Loaded)
          </p>
          <div className="flex flex-wrap gap-1.5">
            {docketRows.map((row) => {
              const active = row.id === activeDocketId;
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => onSelectDocketRow(row)}
                  title={row.summary}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold transition border ${
                    active
                      ? "border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white"
                      : "border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]"
                  }`}
                >
                  {row.label.replace(/\s*\(Redacted.*\)/i, "")}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Evidence Vault */}
      {exhibits.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)]">
            <span>Evidence Vault ({exhibits.length})</span>
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-3 w-3" />
              PII Scrubbed
            </span>
          </div>
          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
            {exhibits.map((ex) => (
              <div
                key={ex.id}
                className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] p-2 text-xs"
              >
                {ex.previewDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={ex.previewDataUrl}
                    alt={`Exhibit ${ex.id}: ${ex.fileName}`}
                    className="h-10 w-12 shrink-0 rounded object-cover border border-[var(--border-subtle)]"
                  />
                ) : (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-[var(--surface-muted)]">
                    {renderCategoryIcon(ex.category)}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-semibold text-[var(--text-primary)]">
                      <span className="font-mono text-[var(--accent-primary)] mr-1">{ex.id}</span>
                      {ex.fileName}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove exhibit ${ex.fileName}`}
                      onClick={() => onRemoveExhibit(ex.id)}
                      className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-muted)]">
                    {ex.extractedSummary}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
