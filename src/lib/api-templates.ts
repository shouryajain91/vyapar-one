import { SAMPLE_RULES, validateTemplate, type ButtonInput, type HeaderInput, type TemplateInput } from "@/lib/template-validate";

/** Decoded size cap for a header sample; the JSON body must stay under Vercel's ~4.5 MB limit. */
export const API_SAMPLE_MAX_BYTES = 3_000_000;
export const API_BODY_MAX_CHARS = 4_400_000;

export interface ParsedSample {
  format: "IMAGE" | "VIDEO" | "DOCUMENT";
  bytes: Buffer;
  mime: string;
  fileName: string;
}
export type Parsed =
  | { ok: true; input: TemplateInput; sample: ParsedSample | null }
  | { ok: false; field?: string; message: string };

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

function sniff(bytes: Buffer, mime: string): boolean {
  switch (mime) {
    case "image/png": return bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    case "image/jpeg": return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    case "application/pdf": return bytes.subarray(0, 4).toString("latin1") === "%PDF";
    case "video/mp4": return bytes.subarray(4, 8).toString("latin1") === "ftyp";
    default: return false;
  }
}

/** Turns the public API's request body into the internal template input, checking everything Meta checks. */
export function parseApiTemplate(b: Record<string, unknown>): Parsed {
  if (b.examples !== undefined && !Array.isArray(b.examples)) return { ok: false, field: "examples", message: "examples must be an array of strings." };
  if (b.buttons !== undefined && !Array.isArray(b.buttons)) return { ok: false, field: "buttons", message: "buttons must be an array." };

  // Header
  let header: HeaderInput | undefined;
  let sample: ParsedSample | null = null;
  if (b.header !== undefined && b.header !== null) {
    const h = b.header as Record<string, unknown>;
    if (typeof h !== "object" || Array.isArray(h)) return { ok: false, field: "header", message: "header must be an object." };
    const format = str(h.format).toUpperCase() as HeaderInput["format"];
    if (!["TEXT", "IMAGE", "VIDEO", "DOCUMENT"].includes(format)) {
      return { ok: false, field: "header.format", message: "header.format must be text, image, video or document." };
    }
    if (format === "TEXT") {
      header = { format, text: str(h.text), example: h.example === undefined ? undefined : str(h.example) };
    } else if (format === "NONE") {
      return { ok: false, field: "header.format", message: "header.format must be text, image, video or document." };
    } else {
      const s = h.sample as Record<string, unknown> | undefined;
      const rule = SAMPLE_RULES[format];
      if (!s || typeof s !== "object" || typeof s.content_base64 !== "string") {
        return { ok: false, field: "header.sample", message: `Send header.sample with content_base64 and mime_type (${rule.label}). It's only what Meta's reviewers see.` };
      }
      const mime = str(s.mime_type).toLowerCase();
      if (!rule.types.includes(mime)) return { ok: false, field: "header.sample.mime_type", message: `For a ${format.toLowerCase()} header the sample must be ${rule.label} (${rule.types.join(", ")}).` };
      const b64 = s.content_base64.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
      if (b64.length > Math.ceil((API_SAMPLE_MAX_BYTES * 4) / 3) + 8) {
        return { ok: false, field: "header.sample", message: "The sample file must be under 3 MB. A small sample is fine; you choose the real file when sending." };
      }
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { ok: false, field: "header.sample.content_base64", message: "content_base64 isn't valid base64." };
      const bytes = Buffer.from(b64, "base64");
      if (!bytes.length || bytes.length > API_SAMPLE_MAX_BYTES) return { ok: false, field: "header.sample", message: "The sample file must be between 1 byte and 3 MB." };
      if (!sniff(bytes, mime)) return { ok: false, field: "header.sample", message: `The file contents don't look like ${mime}.` };
      const ext = mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : mime === "video/mp4" ? "mp4" : "pdf";
      const fileName = (str(s.file_name).replace(/[^\w.\- ]/g, "").slice(0, 80)) || `sample.${ext}`;
      sample = { format, bytes, mime, fileName };
      header = { format, mediaHandle: "pending" }; // replaced by the real handle after upload
    }
  }

  // Buttons
  const buttons: ButtonInput[] = [];
  for (const [i, raw] of ((b.buttons as unknown[]) ?? []).entries()) {
    const x = raw as Record<string, unknown>;
    if (!x || typeof x !== "object") return { ok: false, field: `buttons[${i}]`, message: "Each button must be an object." };
    const type = str(x.type).toLowerCase();
    const text = str(x.text);
    if (type === "quick_reply") buttons.push({ type: "QUICK_REPLY", text });
    else if (type === "url") buttons.push({ type: "URL", text, url: str(x.url), example: x.example === undefined ? undefined : str(x.example) });
    else if (type === "phone_number") buttons.push({ type: "PHONE_NUMBER", text, phone: str(x.phone_number) });
    else return { ok: false, field: `buttons[${i}].type`, message: "Button type must be quick_reply, url or phone_number." };
  }

  const input: TemplateInput = {
    name: str(b.name).trim(),
    category: str(b.category).toUpperCase(),
    language: str(b.language),
    body: str(b.body),
    examples: ((b.examples as unknown[]) ?? []).map(str),
    header,
    footer: b.footer ? str(b.footer) : undefined,
    buttons,
  };
  const problem = validateTemplate(input);
  if (problem) return { ok: false, message: problem };
  return { ok: true, input, sample };
}

interface Row {
  name: string; language: string; category: string | null; status: string; body: string;
  header_format: string | null; header_text: string | null; footer: string | null;
  buttons: ButtonInput[] | null; rejected_reason: string | null; synced_at: string | null;
}
export const TEMPLATE_COLUMNS = "name, language, category, status, body, header_format, header_text, footer, buttons, rejected_reason, synced_at";

/** The public shape of a template (lowercase enums, no internal columns). */
export function toApiTemplate(r: Row) {
  return {
    name: r.name,
    language: r.language,
    category: r.category ? r.category.toLowerCase() : null,
    status: r.status.toLowerCase(),
    rejected_reason: r.rejected_reason,
    body: r.body,
    header: r.header_format ? { format: r.header_format.toLowerCase(), ...(r.header_text ? { text: r.header_text } : {}) } : null,
    footer: r.footer,
    buttons: (r.buttons ?? []).map((b) =>
      b.type === "QUICK_REPLY" ? { type: "quick_reply", text: b.text }
      : b.type === "URL" ? { type: "url", text: b.text, url: b.url }
      : { type: "phone_number", text: b.text, phone_number: b.phone }),
    updated_at: r.synced_at,
  };
}
