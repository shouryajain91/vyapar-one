import { NextResponse } from "next/server";
import { api, fail } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase-server";
import { decrypt } from "@/lib/crypto";
import { GRAPH_VERSION } from "@/lib/wa-context";
import { isTokenError, markTokenInvalid } from "@/lib/alerts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Tell WhatsApp you've read a customer's message (shows the blue ticks on their phone). */
export const POST = api<{ id: string }>("send", async (_req, key, { id }) => {
  if (!UUID.test(id)) return fail(404, "not_found", "Message not found.");
  const { data: m } = await supabaseAdmin()
    .from("messages")
    .select("id, wa_message_id")
    .eq("id", id)
    .eq("client_id", key.clientId)
    .eq("phone_number_id", key.phoneNumberId)
    .eq("direction", "inbound")
    .maybeSingle();
  if (!m?.wa_message_id) return fail(404, "not_found", "Incoming message not found.");
  if (!key.accessTokenEncrypted) return fail(409, "number_not_connected", "This key's WhatsApp number is no longer connected.");
  if (key.tokenStatus === "invalid") return fail(409, "token_expired", "The WhatsApp connection has expired. Reconnect it from the dashboard.");

  let res: Response;
  let data: { error?: { code?: number; message?: string } } = {};
  try {
    res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${key.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${decrypt(key.accessTokenEncrypted)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: m.wa_message_id }),
      signal: AbortSignal.timeout(15_000),
    });
    data = await res.json().catch(() => ({}));
  } catch {
    return fail(504, "whatsapp_timeout", "WhatsApp didn't answer in time. You can retry.");
  }
  if (!res.ok) {
    if (isTokenError(data?.error?.code, res.status)) {
      await markTokenInvalid(key.clientId, key.phoneNumberId, data?.error?.message);
      return fail(409, "token_expired", "The WhatsApp connection has expired. Reconnect it from the dashboard.");
    }
    return fail(502, "whatsapp_error", data?.error?.message ?? "WhatsApp rejected the request.", { whatsapp_code: data?.error?.code ?? null });
  }
  return NextResponse.json({ id: m.id, read: true });
});
