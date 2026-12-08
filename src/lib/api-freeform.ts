/** Builders for in-window image and list-menu messages. Pure: they check the input and return Meta's payload. */
export type Built = { ok: true; msg: Record<string, unknown>; stored: string } | { ok: false; message: string };

const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max + 1) : "");
const bad = (message: string): Built => ({ ok: false, message });

export function buildImage(raw: unknown): Built {
  const i = (raw ?? {}) as Record<string, unknown>;
  const link = s(i.link, 2000);
  if (!link || link.length > 2000 || /\s/.test(link)) return bad("`image.link` is required: a public https:// link to a JPG or PNG (up to 5 MB).");
  let u: URL;
  try { u = new URL(link); } catch { return bad("`image.link` isn't a valid URL."); }
  if (u.protocol !== "https:") return bad("`image.link` must start with https://.");
  const caption = i.caption === undefined || i.caption === null ? "" : s(i.caption, 1024);
  if (caption.length > 1024) return bad("`image.caption` can be up to 1024 characters.");
  return { ok: true, msg: { type: "image", image: { link, ...(caption ? { caption } : {}) } }, stored: caption ? `[Image] ${caption}` : "[Image]" };
}

export function buildList(i: Record<string, unknown>): Built {
  const bodyText = s(i.body, 1024);
  if (!bodyText) return bad("`interactive.body` is required (up to 1024 characters).");
  if (bodyText.length > 1024) return bad("`interactive.body` can be up to 1024 characters.");
  const header = i.header === undefined ? "" : s(i.header, 60);
  const footer = i.footer === undefined ? "" : s(i.footer, 60);
  if (header.length > 60 || footer.length > 60) return bad("`interactive.header` and `interactive.footer` can be up to 60 characters.");
  const button = i.button === undefined ? "Choose" : s(i.button, 20);
  if (!button || button.length > 20) return bad("`interactive.button` is the label that opens the list: 1 to 20 characters.");

  const rawSections = Array.isArray(i.sections) ? (i.sections as Record<string, unknown>[]) : [];
  if (rawSections.length < 1 || rawSections.length > 10) return bad("`interactive.sections` needs 1 to 10 sections.");
  const sections: { title?: string; rows: { id: string; title: string; description?: string }[] }[] = [];
  const ids = new Set<string>();
  let total = 0;
  for (const [n, sec] of rawSections.entries()) {
    const title = sec?.title === undefined ? "" : s(sec.title, 24);
    if (title.length > 24) return bad("A section `title` can be up to 24 characters.");
    if (rawSections.length > 1 && !title) return bad("When there's more than one section, each needs a `title`.");
    const rawRows = Array.isArray(sec?.rows) ? (sec.rows as Record<string, unknown>[]) : [];
    if (rawRows.length < 1) return bad(`Section ${n + 1} needs at least one row.`);
    const rows: { id: string; title: string; description?: string }[] = [];
    for (const r of rawRows) {
      const id = typeof r?.id === "string" ? r.id.trim() : "";
      const rt = typeof r?.title === "string" ? r.title.trim() : "";
      const desc = r?.description === undefined || r.description === null ? "" : typeof r.description === "string" ? r.description.trim() : "?";
      if (!id || id.length > 200) return bad("Each row needs an `id` of up to 200 characters.");
      if (!rt || rt.length > 24) return bad("Each row `title` must be 1 to 24 characters.");
      if (desc.length > 72) return bad("A row `description` can be up to 72 characters.");
      if (desc === "?") return bad("A row `description` must be text.");
      if (ids.has(id)) return bad(`Row ids must be different ("${id}" is used twice).`);
      ids.add(id);
      rows.push({ id, title: rt, ...(desc ? { description: desc } : {}) });
    }
    total += rows.length;
    sections.push({ ...(title ? { title } : {}), rows });
  }
  if (total > 10) return bad("A list can hold up to 10 rows in total, across all sections.");

  return {
    ok: true,
    msg: {
      type: "interactive",
      interactive: {
        type: "list",
        ...(header ? { header: { type: "text", text: header } } : {}),
        body: { text: bodyText },
        ...(footer ? { footer: { text: footer } } : {}),
        action: { button, sections },
      },
    },
    stored: [header, bodyText, footer].filter(Boolean).join("\n") + `\n[${button}: ` + sections.flatMap((x) => x.rows.map((r) => r.title)).join(" | ") + "]",
  };
}
