/**
 * Resolve the canonical item code prefix from lane, variant, and subtype.
 * Matches `.spec-pack/muse-content-os/05_seed_config.json`.
 */
export function resolveItemPrefix(
  laneCode: string,
  variant?: string | null,
  subtype?: string | null,
): string {
  const lane = laneCode.trim().toUpperCase();
  const normalizedVariant = variant?.trim().toUpperCase() ?? null;
  const normalizedSubtype = subtype?.trim().toUpperCase() ?? null;

  if (lane === "CD" && normalizedVariant === "B") {
    return "KK-";
  }

  if (lane === "MICROSTOCK") {
    return normalizedSubtype === "IMAGE" || normalizedSubtype === "MSI"
      ? "MSI-"
      : "MSV-";
  }

  const map: Record<string, string> = {
    MC: "MC-",
    CF: "CF-",
    CD: "CD-",
    "NC-CF": "NC-",
    "NC-CD": "NC-",
    SFE: "SFE-",
    TOON: "TE-",
  };

  const prefix = map[lane];
  if (!prefix) {
    throw new Error(`Prefix kode item tidak ditemukan untuk lane "${laneCode}".`);
  }
  return prefix;
}

/**
 * Extract Google Drive file/folder ID from common Drive URL formats.
 * Returns null if no ID pattern matches.
 */
export function extractDriveFileId(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  // /file/d/<id>/..., /document/d/<id>/..., /spreadsheets/d/<id>/..., /folders/<id>
  const pathMatch = parsed.pathname.match(
    /\/(?:file|document|spreadsheets|presentation)\/d\/([a-zA-Z0-9_-]+)/,
  );
  if (pathMatch?.[1]) return pathMatch[1];

  const folderMatch = parsed.pathname.match(/\/(?:drive\/)?folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch?.[1]) return folderMatch[1];

  // ?id=<id>
  const idParam = parsed.searchParams.get("id");
  if (idParam && /^[a-zA-Z0-9_-]+$/.test(idParam)) return idParam;

  return null;
}
