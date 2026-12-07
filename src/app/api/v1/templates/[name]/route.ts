import { NextResponse } from "next/server";
import { api, fail } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase-server";
import { decrypt } from "@/lib/crypto";
import { isTokenError, markTokenInvalid } from "@/lib/alerts";
import { deleteTemplate } from "@/lib/template-create";
import { TEMPLATE_COLUMNS, toApiTemplate } from "@/lib/api-templates";

const NAME = /^[a-z0-9_]{1,512}$/;

/** One template by name: every language, with its review status and the rejection reason if any. */
export const GET = api<{ name: string }>("templates", async (req, key, { name }) => {
  if (!NAME.test(name)) return fail(404, "not_found", "Template not found.");
  let q = supabaseAdmin().from("templates").select(TEMPLATE_COLUMNS).eq("client_id", key.clientId).eq("name", name);
  const language = new URL(req.url).searchParams.get("language");
  if (language) q = q.eq("language", language);
  const { data } = await q.order("language");
  if (!data?.length) return fail(404, "not_found", "Template not found.");
  return NextResponse.json({ data: data.map((t) => toApiTemplate(t as never)) });
});

/** Deletes the template (every language of that name) from WhatsApp. */
export const DELETE = api<{ name: string }>("templates:write", async (_req, key, { name }) => {
  if (!NAME.test(name)) return fail(404, "not_found", "Template not found.");
  if (key.tokenStatus === "invalid") return fail(409, "token_expired", "The WhatsApp connection has expired. Reconnect it from the dashboard.");
  if (!key.accessTokenEncrypted) return fail(409, "not_connected", "This number isn't connected to WhatsApp.");

  const db = supabaseAdmin();
  const { data: rows } = await db.from("templates").select("language").eq("client_id", key.clientId).eq("name", name);
  if (!rows?.length) return fail(404, "not_found", "Template not found.");
  const { data: account } = await db
    .from("whatsapp_accounts").select("waba_id")
    .eq("client_id", key.clientId).eq("phone_number_id", key.phoneNumberId).maybeSingle();
  if (!account?.waba_id) return fail(409, "not_connected", "This number isn't connected to WhatsApp.");

  const r = await deleteTemplate({ clientId: key.clientId, wabaId: account.waba_id as string, accessToken: decrypt(key.accessTokenEncrypted) }, name);
  if (!r.ok) {
    const e = r.data?.error;
    if (isTokenError(e?.code, r.httpStatus)) {
      await markTokenInvalid(key.clientId, key.phoneNumberId, e?.message);
      return fail(409, "token_expired", "The WhatsApp connection has expired. Reconnect it from the dashboard.");
    }
    return fail(502, "whatsapp_error", r.message);
  }
  return NextResponse.json({ name, deleted: true, languages: rows.map((x) => x.language) });
});
