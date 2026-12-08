"use client";

import * as XLSX from "xlsx";
import { CaseState, DocketRowOption, EvidenceExhibit } from "./types";

export interface UploadIntakeResponse {
  ok: boolean;
  casePatch: Partial<CaseState>;
  exhibits: EvidenceExhibit[];
  docketRows: DocketRowOption[];
  updatedFields: string[];
  engine: string;
  error?: string;
}

/**
 * Strips EXIF metadata and shrinks photos to a <=480px JPEG data URL so
 * thumbnails render fast in chat and embed cleanly inside @react-pdf/renderer.
 */
export async function createExifStrippedThumbnail(file: File): Promise<string | undefined> {
  if (!file.type.startsWith("image/") && !/\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
    return undefined;
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      try {
        const maxDim = 480;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round((img.width || 320) * scale));
        const height = Math.max(1, Math.round((img.height || 240) * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(undefined);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(undefined);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(undefined);
    };
    img.src = objectUrl;
  });
}

/**
 * Uploads one or more case files (Excel/CSV, PDF, unit photos, JSON/TXT) to
 * `/api/intake-upload` and returns the PII-scrubbed case patch + exhibits.
 */
export async function uploadCaseFilesToApi(
  files: File[],
  existingCount: number
): Promise<UploadIntakeResponse> {
  const formData = new FormData();
  const thumbnails: Record<string, string> = {};

  await Promise.all(
    files.map(async (f) => {
      formData.append("files", f);
      const thumb = await createExifStrippedThumbnail(f);
      if (thumb) thumbnails[f.name] = thumb;
    })
  );

  formData.append("thumbnails", JSON.stringify(thumbnails));
  formData.append("existingCount", String(existingCount));

  const res = await fetch("/api/intake-upload", {
    method: "POST",
    body: formData,
  });

  const json = (await res.json()) as UploadIntakeResponse;
  if (!res.ok || !json.ok) {
    throw new Error(json.error || "Upload extraction failed");
  }
  return json;
}

/**
 * Generates and downloads a ready-to-fill 2-sheet Excel intake & rent ledger template.
 */
export function downloadIntakeTemplateXlsx(): void {
  const wb = XLSX.utils.book_new();

  const intakeRows = [
    {
      Case_ID: "Household #408",
      Block_Address: "418 E 148th St Apt 4B, Bronx, NY",
      Census_Tract_GEOID: "36005006900",
      Hearing_Date: "2026-12-14",
      Household_Size: 3,
      Annual_Income: 38500,
      Monthly_Rent: 1925,
      Arrears_Amount: 5775,
      Hazards: "No heat / cold radiators; Ceiling leak near breaker box; Mold",
    },
    {
      Case_ID: "Household #412",
      Block_Address: "312 E 138th St, Bronx, NY",
      Census_Tract_GEOID: "36005003900",
      Hearing_Date: "2026-12-16",
      Household_Size: 4,
      Annual_Income: 64000,
      Monthly_Rent: 2250,
      Arrears_Amount: 4500,
      Hazards: "Sewage backup; Hot water outage",
    },
  ];

  const ledgerRows = [
    { Month: "2026-10", Charge: 1925, Paid: 0, Balance: 1925 },
    { Month: "2026-11", Charge: 1925, Paid: 0, Balance: 1925 },
    { Month: "2026-12", Charge: 1925, Paid: 0, Balance: 1925 },
  ];

  const wsIntake = XLSX.utils.json_to_sheet(intakeRows);
  const wsLedger = XLSX.utils.json_to_sheet(ledgerRows);
  XLSX.utils.book_append_sheet(wb, wsIntake, "Case_Intake");
  XLSX.utils.book_append_sheet(wb, wsLedger, "Rent_Ledger");
  XLSX.writeFile(wb, "Tenant_Intake_Template.xlsx");
}

async function renderDemoPhotoFile(
  fileName: string,
  title: string,
  subtitle: string,
  accentColor: string
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 300;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, 480, 300);
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, 0, 480, 44);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 18px sans-serif";
    ctx.fillText(title, 18, 29);
    ctx.fillStyle = "#e2e8f0";
    ctx.font = "bold 24px monospace";
    ctx.fillText(subtitle, 18, 130);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "14px sans-serif";
    ctx.fillText("Unit Exhibit · Timestamped · EXIF Stripped", 18, 268);
  }
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/jpeg", 0.85)
  );
  return new File([blob || new Blob()], fileName, { type: "image/jpeg" });
}

/**
 * Builds a realistic multi-file sample packet (Excel rent ledger + court notice summary + 2 unit photos)
 * so paralegals and judges can test automated extraction in 1 click.
 */
export async function createSamplePacketFiles(): Promise<File[]> {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet([
    { Month: "2026-10", Charge: 2050, Paid: 0, Balance: 2050 },
    { Month: "2026-11", Charge: 2050, Paid: 500, Balance: 1550 },
    { Month: "2026-12", Charge: 2050, Paid: 0, Balance: 2050 },
  ]);
  XLSX.utils.book_append_sheet(wb, ws, "Rent_Ledger");
  const xlsxBytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  const ledgerFile = new File([xlsxBytes], "Bronx_Rent_Ledger_Dec2026.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  const noticeText = [
    "CIVIL COURT HOUSING PART - NONPAYMENT PETITION SUMMARY",
    "Case #LT-314820-26",
    "Premises: 422 E 148th St Apt 3C, Bronx, NY",
    "Census Tract GEOID: 36005006900",
    "Hearing Date: 2026-12-14",
    "Household Size: 4",
    "Annual Income: $39,200",
    "Reported Conditions: No heat (radiators cold 10 days), ceiling water leak near kitchen breaker box, black mold.",
  ].join("\n");
  const noticeFile = new File([noticeText], "Court_Summons_LT314820.txt", {
    type: "text/plain",
  });

  const thermoPhoto = await renderDemoPhotoFile(
    "unit_thermometer_53F_no_heat.jpg",
    "INDOOR THERMOMETER EXHIBIT",
    "AMBIENT TEMP: 53.2°F (HEAT OFF)",
    "#d97706"
  );
  const leakPhoto = await renderDemoPhotoFile(
    "kitchen_breaker_box_water_leak_mold.jpg",
    "ELECTRICAL / MOLD HAZARD EXHIBIT",
    "ACTIVE DRIP AT KITCHEN FUSE PANEL",
    "#dc2626"
  );

  return [ledgerFile, noticeFile, thermoPhoto, leakPhoto];
}

/**
 * Builds a 4-household morning housing court docket Excel spreadsheet.
 */
export function createSampleMorningDocketFile(): File {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet([
    {
      Case_ID: "Household #501 (Bronx LT-1102)",
      Block_Address: "418 E 148th St Apt 2A, Bronx, NY",
      Census_Tract_GEOID: "36005006900",
      Hearing_Date: "2026-12-14",
      Household_Size: 3,
      Annual_Income: 38400,
      Monthly_Rent: 1950,
      Arrears_Amount: 3900,
      Hazards: "No heat / stone-cold radiators; Ceiling leak near breaker box",
    },
    {
      Case_ID: "Household #502 (Bronx LT-1109)",
      Block_Address: "325 E 138th St Apt 5D, Bronx, NY",
      Census_Tract_GEOID: "36005003900",
      Hearing_Date: "2026-12-15",
      Household_Size: 4,
      Annual_Income: 78000,
      Monthly_Rent: 2300,
      Arrears_Amount: 4600,
      Hazards: "Mold; Sewage / plumbing backup",
    },
    {
      Case_ID: "Household #503 (Concourse LT-1114)",
      Block_Address: "742 Grand Concourse Apt 6B, Bronx, NY",
      Census_Tract_GEOID: "36005006500",
      Hearing_Date: "2026-12-17",
      Household_Size: 2,
      Annual_Income: 29500,
      Monthly_Rent: 1750,
      Arrears_Amount: 5250,
      Hazards: "Hot water outage; Rodent / pest infestation",
    },
    {
      Case_ID: "Household #504 (Harlem LT-1121)",
      Block_Address: "214 E 125th St Apt 1F, New York, NY",
      Census_Tract_GEOID: "36061019600",
      Hearing_Date: "2026-12-18",
      Household_Size: 1,
      Annual_Income: 52000,
      Monthly_Rent: 2100,
      Arrears_Amount: 2100,
      Hazards: "Water leak / ceiling intrusion",
    },
  ]);
  XLSX.utils.book_append_sheet(wb, ws, "Morning_Docket");
  const xlsxBytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new File([xlsxBytes], "NYC_Morning_Court_Docket.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
