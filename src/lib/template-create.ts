import { supabaseAdmin } from "@/lib/supabase-server";
import { GRAPH_VERSION, graphErrorMessage } from "@/lib/wa-context";
import { buildComponents, type TemplateInput } from "@/lib/template-validate";

const BUTTON_ORDER = { QUICK_REPLY: 0, URL: 1, PHONE_NUMBER: 2 } as const;

export type CreateResult =
  | { ok: true; status: string; category: string; metaId: string | null }
  | { ok: false; httpStatus: number; data: { error?: { code?: number; error_subcode?: number; message?: string } }; message: string };

/** Submits a template to Meta for review and saves it locally as pending. Input must already be validated. */
export async function createTemplate(
  c: { clientId: string; wabaId: string; accessToken: string },
  input: TemplateInput
): Promise<CreateResult> {
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${c.wabaId}/message_templates`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: input.name,
      language: input.language,
      category: input.category,
      components: buildComponents(input),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("Template create failed:", JSON.stringify(data));
    return { ok: false, httpStatus: res.status, data, message: graphErrorMessage(data) };
  }

  const status: string = data.status ?? "PENDING";
  const category: string = data.category ?? input.category;
  const buttons = input.buttons ?? [];
  const { error } = await supabaseAdmin()
    .from("templates")
    .upsert(
      {
        client_id: c.clientId,
        meta_template_id: data.id ?? null,
        name: input.name,
        language: input.language,
        category,
        status,
        body: input.body.trim(),
        header_format: input.header && input.header.format !== "NONE" ? input.header.format : null,
        header_text: input.header?.format === "TEXT" ? (input.header.text ?? "").trim() : null,
        footer: (input.footer ?? "").trim() || null,
        buttons: buttons.length ? [...buttons].sort((a, b) => BUTTON_ORDER[a.type] - BUTTON_ORDER[b.type]) : null,
        rejected_reason: null,
        synced_at: new Date().toISOString(),
      },
      { onConflict: "client_id,name,language" }
    );
  if (error) console.error("Template save failed:", error);
  return { ok: true, status, category, metaId: data.id ?? null };
}

/** Deletes every language of a template from the WABA and from our table. */
export async function deleteTemplate(
  c: { clientId: string; wabaId: string; accessToken: string },
  name: string
): Promise<{ ok: true } | { ok: false; httpStatus: number; data: { error?: { code?: number; error_subcode?: number; message?: string } }; message: string }> {
  const res = await fetch(
    `https://graph.facebook.com/${GRAPH_VERSION}/${c.wabaId}/message_templates?name=${encodeURIComponent(name)}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${c.accessToken}` } }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("Template delete failed:", JSON.stringify(data));
    return { ok: false, httpStatus: res.status, data, message: graphErrorMessage(data) };
  }
  await supabaseAdmin().from("templates").delete().eq("client_id", c.clientId).eq("name", name);
  return { ok: true };
}
