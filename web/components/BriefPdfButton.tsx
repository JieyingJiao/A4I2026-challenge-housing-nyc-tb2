"use client";

import React, { useState } from "react";
import {
  Document,
  Image as PdfImage,
  Page,
  StyleSheet,
  Text,
  View,
  pdf,
} from "@react-pdf/renderer";
import { Download, FileCheck2, Loader2 } from "lucide-react";
import { CaseState, DraftMemoResult } from "@/lib/types";

const pdfStyles = StyleSheet.create({
  page: {
    padding: 36,
    fontSize: 10,
    fontFamily: "Helvetica",
    color: "#0f172a",
    lineHeight: 1.45,
  },
  headerBox: {
    borderBottomWidth: 2,
    borderBottomColor: "#0f172a",
    paddingBottom: 10,
    marginBottom: 14,
  },
  superTitle: {
    fontSize: 8,
    textTransform: "uppercase",
    letterSpacing: 1.2,
    color: "#0d9488",
    fontFamily: "Helvetica-Bold",
    marginBottom: 4,
  },
  title: {
    fontSize: 16,
    fontFamily: "Helvetica-Bold",
    color: "#0f172a",
  },
  metaRow: {
    marginTop: 6,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 8.5,
    color: "#475569",
  },
  section: {
    marginBottom: 11,
  },
  sectionHeading: {
    fontSize: 10.5,
    fontFamily: "Helvetica-Bold",
    backgroundColor: "#f1f5f9",
    paddingVertical: 4,
    paddingHorizontal: 6,
    marginBottom: 5,
    color: "#0f172a",
  },
  callout: {
    backgroundColor: "#fffbeb",
    borderLeftWidth: 3,
    borderLeftColor: "#d97706",
    padding: 8,
    marginBottom: 11,
  },
  calloutTitle: {
    fontSize: 9.5,
    fontFamily: "Helvetica-Bold",
    color: "#92400e",
    marginBottom: 3,
  },
  bodyText: {
    fontSize: 9.5,
    color: "#1e293b",
  },
  exhibitCard: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 4,
    padding: 6,
    marginBottom: 6,
    flexDirection: "row",
    gap: 8,
  },
  exhibitThumb: {
    width: 72,
    height: 54,
    objectFit: "cover",
    borderRadius: 3,
  },
  exhibitInfo: {
    flex: 1,
  },
  exhibitTitle: {
    fontSize: 9,
    fontFamily: "Helvetica-Bold",
    color: "#0f172a",
    marginBottom: 2,
  },
  footer: {
    position: "absolute",
    bottom: 24,
    left: 36,
    right: 36,
    borderTopWidth: 1,
    borderTopColor: "#cbd5e1",
    paddingTop: 6,
    fontSize: 7.5,
    color: "#64748b",
    textAlign: "center",
  },
});

function StabilizationBriefPDF({
  memo,
  caseState,
  customMarkdown,
}: {
  memo: DraftMemoResult;
  caseState: CaseState;
  customMarkdown?: string;
}) {
  return (
    <Document>
      <Page size="LETTER" style={pdfStyles.page}>
        <View style={pdfStyles.headerBox}>
          <Text style={pdfStyles.superTitle}>
            Tenant Stabilization Navigator · Legal-Aid Intake Packet
          </Text>
          <Text style={pdfStyles.title}>{memo.memo_title}</Text>
          <View style={pdfStyles.metaRow}>
            <Text>Alias: {caseState.tenant_alias}</Text>
            <Text>Block: {caseState.address}</Text>
            <Text>Hearing Date: {caseState.hearing_date}</Text>
          </View>
        </View>

        <View style={pdfStyles.section}>
          <Text style={pdfStyles.sectionHeading}>1. Household & Docket Snapshot</Text>
          <Text style={pdfStyles.bodyText}>{memo.sections.case_overview}</Text>
        </View>

        <View style={pdfStyles.section}>
          <Text style={pdfStyles.sectionHeading}>
            2. Corroborated 100-Block 311 Habitability Records (Vector Search + Guardrails)
          </Text>
          <Text style={pdfStyles.bodyText}>{memo.sections.corroborated_hazards}</Text>
        </View>

        <View style={pdfStyles.section}>
          <Text style={pdfStyles.sectionHeading}>3. Applicable Statutory Protections</Text>
          <Text style={pdfStyles.bodyText}>{memo.sections.statutory_defenses}</Text>
        </View>

        <View style={pdfStyles.section}>
          <Text style={pdfStyles.sectionHeading}>4. Emergency Stabilization Fund Eligibility</Text>
          <Text style={pdfStyles.bodyText}>{memo.sections.relief_program_fit}</Text>
        </View>

        <View style={pdfStyles.callout}>
          <Text style={pdfStyles.calloutTitle}>
            5. What the Public Record Cannot Prove Alone (Evidentiary & Provenance Caveat)
          </Text>
          <Text style={pdfStyles.bodyText}>{memo.sections.equity_and_evidentiary_caveats}</Text>
        </View>

        <View style={pdfStyles.section}>
          <Text style={pdfStyles.sectionHeading}>6. Paralegal & Attorney Action Plan</Text>
          <Text style={pdfStyles.bodyText}>{memo.sections.recommended_next_steps}</Text>
        </View>

        {customMarkdown && customMarkdown !== memo.full_markdown ? (
          <View style={pdfStyles.section}>
            <Text style={pdfStyles.sectionHeading}>Paralegal Edited Notes</Text>
            <Text style={pdfStyles.bodyText}>{customMarkdown.slice(0, 900)}</Text>
          </View>
        ) : null}

        {caseState.evidence_files && caseState.evidence_files.length > 0 ? (
          <View style={pdfStyles.section}>
            <Text style={pdfStyles.sectionHeading}>
              7. Attached Unit-Level Evidence Exhibits ({caseState.evidence_files.length})
            </Text>
            {caseState.evidence_files.map((ex) => (
              <View key={ex.id} style={pdfStyles.exhibitCard} wrap={false}>
                {ex.previewDataUrl ? (
                  <PdfImage src={ex.previewDataUrl} style={pdfStyles.exhibitThumb} />
                ) : null}
                <View style={pdfStyles.exhibitInfo}>
                  <Text style={pdfStyles.exhibitTitle}>
                    {ex.id} · {ex.fileName} ({ex.category.toUpperCase()})
                  </Text>
                  <Text style={pdfStyles.bodyText}>{ex.extractedSummary}</Text>
                </View>
              </View>
            ))}
          </View>
        ) : null}

        <Text style={pdfStyles.footer}>
          Generated for Legal-Aid Intake Review Only · 100-block redacted public 311 records &
          modeled quarterly tract baselines · Verify unit-level evidence before court filing.
        </Text>
      </Page>
    </Document>
  );
}

export function DownloadBriefButton({
  memo,
  caseState,
  editedMarkdown,
  variant = "primary",
}: {
  memo: DraftMemoResult | null;
  caseState: CaseState;
  editedMarkdown?: string;
  variant?: "primary" | "compact";
}) {
  const [generating, setGenerating] = useState(false);

  const handleDownload = async () => {
    if (!memo) return;
    setGenerating(true);
    try {
      const blob = await pdf(
        <StabilizationBriefPDF
          memo={memo}
          caseState={caseState}
          customMarkdown={editedMarkdown}
        />
      ).toBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Tenant-Stabilization-Brief-${caseState.census_tract_geoid}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setGenerating(false);
    }
  };

  if (variant === "compact") {
    return (
      <button
        type="button"
        disabled={!memo || generating}
        onClick={handleDownload}
        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-45"
      >
        {generating ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Download className="h-3.5 w-3.5" />
        )}
        Download PDF
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={!memo || generating}
      onClick={handleDownload}
      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent-primary)] px-4 py-3 text-sm font-semibold text-white shadow-md transition hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40"
    >
      {generating ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          Rendering Court Packet PDF...
        </>
      ) : memo ? (
        <>
          <FileCheck2 className="h-4 w-4" />
          Download Brief (PDF)
        </>
      ) : (
        <>
          <Download className="h-4 w-4" />
          Download Brief (PDF) — Run Memo First
        </>
      )}
    </button>
  );
}
