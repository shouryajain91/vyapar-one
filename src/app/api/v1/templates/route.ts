import { NextResponse } from "next/server";
import { api, fail, readJson } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase-server";
import { decrypt } from "@/lib/crypto";
import { isTokenError, markTokenInvalid } from "@/lib/alerts";
import { describeInputs, type SendableTemplate } from "@/lib/template-send";
import { createTemplate } from "@/lib/template-create";
import { uploadTemplateSample } from "@/lib/template-sample";
import { API_BODY_MAX_CHARS, TEMPLATE_COLUMNS, parseApiTemplate, toApiTemplate } from "@/lib/api-templates";

const STATUSES = ["pending", "approved", "rejected", "paused", "disabled", "flagged", "in_appeal", "reinstated", "all"];
const CREATES_PER_HOUR = 30;

/** Templates and, for approved ones, exactly what each needs when sending. Defaults to approved only. */
export const GET = api("templates", async (req, key) => {
  const url = new URL(req.url);
  const status = (url.searchParams.get("status") ?? "approved").toLowerCase();
  if (!STATUSES.includes(status)) return fail(400, "invalid_request", `status must be one of: ${STATUSES.join(", ")}.`, { field: "status" });
  const language = url.searchParams.get("language");

  let q = supabaseAdmin().from("templates").select(TEMPLATE_COLUMNS).eq("client_id", key.clientId);
  if (status !== "all") q = q.eq("status", status.toUpperCase());
  if (language) q = q.eq("language", language);
  const { data } = await q.order("name").limit(500);

  return NextResponse.json({
    data: (data ?? []).map((t) => {
      const base = toApiTemplate(t as never);
      if (t.status !== "APPROVED") return base;
      const need = describeInputs(t as unknown as SendableTemplate);
      return {
        ...base,
        needs: {
          body_variables: need.bodyVars.length,
          header_text: need.headerVar,
          header_media: need.headerMedia, // IMAGE | VIDEO | DOCUMENT | null
          url_buttons: need.urlButtons.map((b) => ({ index: b.index, label: b.label })),
        },
      };
    }),
  });
});

/** Submits a new template to WhatsApp for review. Approval is asynchronous (usually minutes). */
export const POST = api("templates:write", async (req, key) => {
  if (key.tokenStatus === "invalid") return fail(409, "token_expired", "The WhatsApp connection has expired. Reconnect it from the dashboard.");
  if (!key.accessTokenEncrypted) return fail(409, "not_connected", "This number isn't connected to WhatsApp.");

  const parsed = await readJson(req, API_BODY_MAX_CHARS);
  if (!parsed.ok) return parsed.res;
  const t = parseApiTemplate(parsed.body);
  if (!t.ok) return fail(400, "invalid_template", t.message, t.field ? { field: t.field } : undefined);

  const db = supabaseAdmin();
  const { data: existing } = await db
    .from("templates").select("status")
    .eq("client_id", key.clientId).eq("name", t.input.name).eq("language", t.input.language).maybeSingle();
  if (existing) {
    return fail(409, "template_exists", `A template named "${t.input.name}" in ${t.input.language} already exists (status: ${String(existing.status).toLowerCase()}). Delete it first, or use a new name.`);
  }

  const since = new Date(Date.now() - 3_600_000).toISOString();
  const { count } = await db.from("api_request_log").select("id", { count: "exact", head: true })
    .eq("client_id", key.clientId).eq("method", "POST").eq("path", "/api/v1/templates").lt("status", 400).gte("created_at", since);
  if ((count ?? 0) >= CREATES_PER_HOUR) {
    return fail(429, "rate_limited", `You can submit up to ${CREATES_PER_HOUR} templates per hour. Try again later.`);
  }

  const { data: account } = await db
    .from("whatsapp_accounts").select("waba_id")
    .eq("client_id", key.clientId).eq("phone_number_id", key.phoneNumberId).maybeSingle();
  if (!account?.waba_id) return fail(409, "not_connected", "This number isn't connected to WhatsApp.");

  const accessToken = decrypt(key.accessTokenEncrypted);
  const c = { clientId: key.clientId, wabaId: account.waba_id as string, accessToken };

  if (t.sample) {
    const up = await uploadTemplateSample(accessToken, t.sample.bytes, t.sample.fileName, t.sample.mime);
    if (!up.ok) return fail(502, "whatsapp_error", `Couldn't upload the header sample: ${up.error}`);
    t.input.header = { format: t.sample.format, mediaHandle: up.handle };
  }

  const r = await createTemplate(c, t.input);
  if (!r.ok) {
    const e = r.data?.error;
    if (isTokenError(e?.code, r.httpStatus)) {
      await markTokenInvalid(key.clientId, key.phoneNumberId, e?.message);
      return fail(409, "token_expired", "The WhatsApp connection has expired. Reconnect it from the dashboard.");
    }
    if (e?.error_subcode === 2388023 || e?.error_subcode === 2388024) return fail(409, "template_exists", r.message);
    if (e?.code === 100 || r.httpStatus === 400) return fail(422, "template_rejected", r.message);
    if (e?.code === 4 || e?.code === 80008) return fail(429, "rate_limited", r.message);
    return fail(502, "whatsapp_error", r.message);
  }

  const { data: row } = await db.from("templates").select(TEMPLATE_COLUMNS)
    .eq("client_id", key.clientId).eq("name", t.input.name).eq("language", t.input.language).maybeSingle();
  return NextResponse.json(row ? toApiTemplate(row as never) : { name: t.input.name, language: t.input.language, status: r.status.toLowerCase() }, { status: 201 });
});
