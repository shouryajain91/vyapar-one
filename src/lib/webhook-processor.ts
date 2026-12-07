import { supabaseAdmin } from "@/lib/supabase-server";
import { STATUS_RANK } from "@/lib/wa-errors";
import { classifyOptMessage } from "@/lib/optout";
import { maybeAutoReply } from "@/lib/bot-reply";
import { raiseAlert, resolveAlert } from "@/lib/alerts";
import { decrypt } from "@/lib/crypto";
import { registerPhoneNumber } from "@/lib/whatsapp-register";
import { emitEvent, deliverWebhooks } from "@/lib/outbound-webhooks";

export async function processPayload(payload: WhatsAppWebhookPayload) {
  const db = supabaseAdmin();

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;

      // Template approval / rejection updates arrive per WABA (entry.id),
      // not per phone number.
      if (change.field === "message_template_status_update") {
        await handleTemplateStatus(db, entry.id, value);
        continue;
      }

      // Meta finished reviewing a display-name change (per WABA).
      if (change.field === "phone_number_name_update") {
        await handleNameUpdate(db, entry.id, value);
        continue;
      }

      const phoneNumberId = value?.metadata?.phone_number_id;
      if (!phoneNumberId) continue;

      // Find which client this number belongs to.
      const { data: account } = await db
        .from("whatsapp_accounts")
        .select("client_id")
        .eq("phone_number_id", phoneNumberId)
        .single();

      if (!account) {
        console.warn(
          `Webhook for unknown phone_number_id: ${phoneNumberId}`
        );
        continue;
      }
      const clientId = account.client_id;

      // Incoming messages
      // Customer profile names arrive in value.contacts, keyed by wa_id.
      const names = new Map<string, string>();
      for (const c of value.contacts ?? []) {
        if (c.wa_id && c.profile?.name) names.set(c.wa_id, c.profile.name.slice(0, 120));
      }

      for (const msg of value.messages ?? []) {
        // Meta re-delivers webhooks; ignore a message we already stored.
        const { data: seen } = await db.from("messages").select("id").eq("wa_message_id", msg.id).eq("client_id", clientId).maybeSingle();
        if (seen) continue;
        const { data: stored } = await db.from("messages").insert({
          client_id: clientId,
          wa_message_id: msg.id,
          direction: "inbound",
          from_number: msg.from,
          to_number: phoneNumberId,
          phone_number_id: phoneNumberId,
          contact_name: names.get(msg.from) ?? null,
          message_type: msg.type,
          body: extractBody(msg),
          reply_to_wa_id: msg.context?.id ?? null,
          button_payload: msg.button?.payload ?? msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id ?? null,
          status: "received",
          raw_payload: msg,
        }).select("id").single();

        await emitEvent(clientId, phoneNumberId, "message.received", {
          message_id: stored?.id ?? null,
          wa_message_id: msg.id,
          from: msg.from,
          name: names.get(msg.from) ?? null,
          type: msg.type,
          text: extractBody(msg),
          button_payload: msg.button?.payload ?? msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id ?? null,
          reply_to_wa_id: msg.context?.id ?? null,
          timestamp: msg.timestamp ? new Date(Number(msg.timestamp) * 1000).toISOString() : new Date().toISOString(),
        });

        // STOP / unsubscribe: remember it so this customer is excluded from sends.
        const optAction = classifyOptMessage(extractBody(msg));
        if (optAction === "out") {
          await db.from("opt_outs").upsert(
            {
              client_id: clientId,
              phone: msg.from,
              contact_name: names.get(msg.from) ?? null,
              status: "opted_out",
              source: "keyword",
              reason_text: (extractBody(msg) ?? "").slice(0, 200),
              opted_out_at: new Date().toISOString(),
              opted_in_at: null,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "client_id,phone" }
          );
        } else if (optAction === "in") {
          // Only matters if they were opted out before.
          await db
            .from("opt_outs")
            .update({ status: "opted_in", opted_in_at: new Date().toISOString(), updated_at: new Date().toISOString() })
            .eq("client_id", clientId)
            .eq("phone", msg.from)
            .eq("status", "opted_out");
        }

        // Keyword bot: reply automatically (not to STOP / START messages).
        if (!optAction) {
          await maybeAutoReply({
            clientId,
            phoneNumberId,
            customer: msg.from,
            customerName: names.get(msg.from) ?? null,
            text: extractBody(msg),
          });
        }
      }

      // Status updates for messages we sent (sent/delivered/read/failed)
      for (const status of value.statuses ?? []) {
        const { data: row } = await db
          .from("messages")
          .select("id, status, reference, to_number, template_name")
          .eq("wa_message_id", status.id)
          .eq("client_id", clientId)
          .maybeSingle();
        if (!row) continue;

        const incoming = status.status;
        const at = status.timestamp ? new Date(Number(status.timestamp) * 1000).toISOString() : new Date().toISOString();
        const update: Record<string, unknown> = {};

        if (incoming === "failed") {
          const err = status.errors?.[0];
          update.status = "failed";
          update.error_code = err?.code != null ? String(err.code) : null;
          update.error_message =
            [err?.error_data?.details ?? err?.message ?? err?.title].filter(Boolean).join("") || null;
          if (String(err?.code) === "131042") {
            await raiseAlert({
              clientId,
              phoneNumberId,
              kind: "payment",
              severity: "critical",
              title: "Messages failing because of a payment problem",
              detail: "Add funds or fix the payment method in WhatsApp Manager, then try again.",
              key: `payment:${phoneNumberId}`,
            });
          }
        } else {
          // Webhooks can arrive out of order: never move a message backwards.
          const cur = STATUS_RANK[row.status ?? ""] ?? 0;
          const next = STATUS_RANK[incoming] ?? 0;
          if (row.status !== "failed" && next > cur) update.status = incoming;
          if (incoming === "delivered") update.delivered_at = at;
          if (incoming === "read") {
            update.read_at = at;
            update.delivered_at = update.delivered_at ?? at;
          }
        }
        if (Object.keys(update).length) await db.from("messages").update(update).eq("id", row.id);
        if (update.status) {
          await emitEvent(clientId, phoneNumberId, "message.status", {
            message_id: row.id,
            wa_message_id: status.id,
            customer: row.to_number ?? status.recipient_id ?? null,
            status: update.status,
            reference: row.reference ?? null,
            template: row.template_name ?? null,
            error: update.status === "failed" ? { code: update.error_code ?? null, message: update.error_message ?? null } : null,
            timestamp: at,
          });
        }
      }
    }
  }
}

async function handleTemplateStatus(
  db: ReturnType<typeof supabaseAdmin>,
  wabaId: string | undefined,
  value: WhatsAppChangeValue
) {
  const name = value.message_template_name;
  const event = value.event;
  if (!wabaId || !name || !event) return;

  const { data: account } = await db
    .from("whatsapp_accounts")
    .select("client_id")
    .eq("waba_id", wabaId)
    .maybeSingle();
  if (!account) return;

  let q = db
    .from("templates")
    .update({
      status: event,
      rejected_reason: value.reason && value.reason !== "NONE" ? value.reason : null,
      synced_at: new Date().toISOString(),
    })
    .eq("client_id", account.client_id)
    .eq("name", name);
  if (value.message_template_language) {
    q = q.eq("language", value.message_template_language);
  }
  await q;

  // Tell the client's server too (API users create templates and wait for the verdict).
  await emitEvent(account.client_id, null, "template.status", {
    name,
    language: value.message_template_language ?? null,
    status: event.toLowerCase(),
    reason: value.reason && value.reason !== "NONE" ? value.reason : null,
  });

  // Tell the business when a template stops working, and clear it when it's back.
  const lang = value.message_template_language ?? "";
  const bad = ["PAUSED", "DISABLED", "FLAGGED", "REJECTED"];
  const key = (e: string) => `tpl:${name}:${lang}:${e}`;
  if (bad.includes(event)) {
    const why: Record<string, string> = {
      PAUSED: "WhatsApp paused it because customers reported or ignored it. It can't be sent until it is reinstated.",
      DISABLED: "WhatsApp disabled it after repeated low quality. Create a new, clearer template.",
      FLAGGED: "WhatsApp flagged it for low quality. If it keeps happening it will be paused.",
      REJECTED: "WhatsApp rejected it" + (value.reason && value.reason !== "NONE" ? ` (${value.reason})` : "") + ". Edit it and submit again.",
    };
    await raiseAlert({
      clientId: account.client_id,
      kind: "template",
      severity: event === "FLAGGED" ? "warning" : "critical",
      title: `Template "${name}" is ${event.toLowerCase()}`,
      detail: why[event],
      key: key(event),
    });
  } else if (event === "APPROVED" || event === "REINSTATED") {
    for (const e of ["PAUSED", "DISABLED", "FLAGGED", "REJECTED"]) await resolveAlert(account.client_id, key(e));
  }
}

function extractBody(msg: WhatsAppInboundMessage): string | null {
  if (msg.type === "text") return msg.text?.body ?? null;
  if (msg.type === "button") return msg.button?.text ?? null;
  if (msg.type === "interactive") {
    return (
      msg.interactive?.button_reply?.title ??
      msg.interactive?.list_reply?.title ??
      null
    );
  }
  // media messages (image/audio/video/document) — store caption if present
  return (
    msg.image?.caption ??
    msg.video?.caption ??
    msg.document?.caption ??
    null
  );
}

// --- Minimal types for the parts of Meta's webhook payload we use ---

export interface WhatsAppChangeValue {
  metadata?: { phone_number_id?: string };
  messages?: WhatsAppInboundMessage[];
  contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
  statuses?: Array<{
    id: string;
    status: string;
    timestamp?: string;
    recipient_id?: string;
    errors?: Array<{ code?: number; title?: string; message?: string; error_data?: { details?: string } }>;
  }>;
  // message_template_status_update fields
  event?: string;
  message_template_name?: string;
  message_template_language?: string;
  reason?: string;
}

export interface WhatsAppWebhookPayload {
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value: WhatsAppChangeValue;
    }>;
  }>;
}

export interface WhatsAppInboundMessage {
  id: string;
  from: string;
  type: string;
  timestamp?: string;
  text?: { body: string };
  context?: { id?: string };
  button?: { text: string; payload?: string };
  interactive?: {
    button_reply?: { title: string; id?: string };
    list_reply?: { title: string; id?: string };
  };
  image?: { caption?: string };
  video?: { caption?: string };
  document?: { caption?: string };
}

/**
 * Processes queued webhook events. Failed events are retried with a growing
 * delay and parked as "failed" after 5 attempts. Processing is safe to repeat:
 * inbound messages are de-duplicated and status updates never move backwards.
 */
export async function processWebhookQueue(limit = 20) {
  const db = supabaseAdmin();
  let done = 0;
  let failed = 0;
  for (let round = 0; round < 5; round++) {
    const { data: events, error } = await db.rpc("claim_webhook_events", { p_limit: limit });
    if (error) {
      console.error("claim_webhook_events failed:", error.message);
      break;
    }
    if (!events?.length) break;
    for (const ev of events as { id: number; payload: WhatsAppWebhookPayload }[]) {
      try {
        await processPayload(ev.payload);
        await db.rpc("finish_webhook_event", { p_id: ev.id, p_error: null });
        done++;
      } catch (e) {
        failed++;
        console.error("webhook event failed:", ev.id, (e as Error).message);
        await db.rpc("finish_webhook_event", { p_id: ev.id, p_error: String((e as Error).message ?? e).slice(0, 500) });
      }
    }
    if (events.length < limit) break;
  }
  // Pass queued events on to clients' own servers.
  await deliverWebhooks(30).catch((e) => console.error("webhook delivery run failed", e));
  return { done, failed };
}

const GRAPH = "v21.0";

/**
 * Display-name review result. On approval the number must be registered again for the new
 * name to take effect, so we do that with the stored PIN; on rejection the client is alerted.
 */
async function handleNameUpdate(db: ReturnType<typeof supabaseAdmin>, wabaId: string | undefined, raw: unknown) {
  const value = raw as Record<string, unknown> | undefined;
  if (!wabaId || !value) return;
  const decision = String(value.decision ?? "").toUpperCase();
  const requested = typeof value.requested_verified_name === "string" ? value.requested_verified_name : null;
  const shown = String(value.display_phone_number ?? "").replace(/\D/g, "");

  const { data: accounts } = await db
    .from("whatsapp_accounts")
    .select("id, client_id, phone_number_id, access_token_encrypted, registration_pin_encrypted")
    .eq("waba_id", wabaId);
  if (!accounts?.length) return;

  // Which number is it? Only needed when the WABA has several.
  let account = accounts[0];
  if (accounts.length > 1 && shown) {
    for (const a of accounts) {
      try {
        const r = await fetch(`https://graph.facebook.com/${GRAPH}/${a.phone_number_id}?fields=display_phone_number`, {
          headers: { Authorization: `Bearer ${decrypt(a.access_token_encrypted)}` },
        });
        const d = await r.json();
        if (String(d.display_phone_number ?? "").replace(/\D/g, "") === shown) { account = a; break; }
      } catch {}
    }
  }
  const key = `display_name:${account.phone_number_id}`;

  if (decision === "REJECTED") {
    await raiseAlert({
      clientId: account.client_id,
      phoneNumberId: account.phone_number_id,
      kind: "display_name",
      severity: "warning",
      title: "WhatsApp display name was not approved",
      detail: `Meta didn't approve “${requested ?? "the new name"}”${value.rejection_reason ? ` (${String(value.rejection_reason)})` : ""}. Your previous name stays. Try a name that matches your business or website, from the dashboard.`,
      key,
    });
    return;
  }
  if (decision !== "APPROVED") return;

  // Approved: register again so the name goes live (the PIN is the one saved at connect time).
  if (!account.registration_pin_encrypted) {
    await raiseAlert({ clientId: account.client_id, phoneNumberId: account.phone_number_id, kind: "display_name", severity: "info", title: "Display name approved", detail: "Open the dashboard and press “Apply approved name” to make it live.", key });
    return;
  }
  const reg = await registerPhoneNumber(account.phone_number_id, decrypt(account.access_token_encrypted), decrypt(account.registration_pin_encrypted));
  if (reg.ok) {
    if (requested) await db.from("whatsapp_accounts").update({ display_name: requested }).eq("id", account.id);
    await resolveAlert(account.client_id, key);
  } else {
    await raiseAlert({ clientId: account.client_id, phoneNumberId: account.phone_number_id, kind: "display_name", severity: "info", title: "Display name approved", detail: "Open the dashboard and press “Apply approved name” to make it live. We couldn't do it automatically.", key });
  }
}
