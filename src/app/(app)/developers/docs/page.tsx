export const instant = false;

import type { ReactNode } from "react";
import { PageContainer, PageHeader, Card } from "@/components/ui";
import { DevTabs } from "@/components/DevTabs";
import { SITE_URL } from "@/lib/site-url";

function Code({ children }: { children: string }) {
  return <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 text-xs leading-relaxed text-slate-100"><code>{children}</code></pre>;
}
function H({ children }: { children: ReactNode }) {
  return <h3 className="mb-2 mt-6 text-sm font-semibold text-slate-900 first:mt-0">{children}</h3>;
}
const P = ({ children }: { children: ReactNode }) => <p className="mb-3 text-sm leading-relaxed text-slate-600">{children}</p>;

const BASE = `${SITE_URL}/api/v1`;

export default function DocsPage() {
  return (
    <PageContainer>
      <PageHeader title="Developers" description="Everything you need to send WhatsApp messages from your own software." />
      <DevTabs active="/developers/docs" />

      <Card title="Getting started" className="mb-6">
        <P>1. Create an API key on the <strong>Keys &amp; webhooks</strong> tab. 2. Send it in the <code>Authorization</code> header. 3. Make sure the template you want to use is <strong>approved</strong> (see Templates).</P>
        <Code>{`curl ${BASE}/me \\
  -H "Authorization: Bearer vp_live_YOUR_KEY"`}</Code>
        <P>Base address: <code>{BASE}</code>. All requests and answers are JSON. Each key can only act on its own WhatsApp number.</P>
      </Card>

      <Card title="Send a template message" description="POST /messages" className="mb-6">
        <Code>{`curl -X POST ${BASE}/messages \\
  -H "Authorization: Bearer vp_live_YOUR_KEY" \\
  -H "Idempotency-Key: order-1234-confirmation" \\
  -H "Content-Type: application/json" \\
  -d '{
    "to": "919876543210",
    "type": "template",
    "template": {
      "name": "order_update",
      "language": "en_US",
      "body": ["Asha", "#1234"]
    },
    "reference": "order-1234"
  }'`}</Code>
        <H>Template fields</H>
        <P><code>body</code>: values for {"{{1}}"}, {"{{2}}"}… in order. <code>header_text</code>: value for a header variable. <code>header_media_link</code>: https link for an image, video or document header (<code>header_filename</code> for documents). <code>buttons</code>: <code>{`{"0": "order-1234"}`}</code> for a link button with a variable (key = button position starting at 0). <code>GET /templates</code> tells you exactly what each template needs.</P>
        <H>Answer (HTTP 200)</H>
        <Code>{`{
  "id": "5b1c…",            // use this to look the message up later
  "direction": "outbound",
  "customer": "919876543210",
  "type": "template",
  "status": "sent",         // sent → delivered → read, or failed
  "template": "order_update",
  "text": "Hi Asha, your order #1234 …",
  "reference": "order-1234",
  "wa_message_id": "wamid.…",
  "error": null,
  "created_at": "2026-11-15T12:00:00Z"
}`}</Code>
        <H>Free text, images, reply buttons and list menus (chatbots)</H>
        <P>All of these are allowed only within 24 hours of the customer&apos;s last message to you; otherwise you get <code>outside_window</code> and must send a template.</P>
        <Code>{`{ "to": "919876543210", "type": "text", "text": "Thanks! Your order has shipped." }

{ "to": "919876543210", "type": "interactive",
  "interactive": {
    "header": "Choose a course",         // optional, up to 60 characters
    "body": "Which would you like to explore?",   // required, up to 1024
    "footer": "Reply anytime",           // optional, up to 60
    "buttons": [                         // 1 to 3; id up to 256, title up to 20 characters
      { "id": "course_mba",  "title": "MBA" },
      { "id": "course_btech", "title": "B.Tech" }
    ]
  },
  "reference": "chat-77-turn-3" }`}</Code>
        <P>When the customer taps a button you receive a <code>message.received</code> webhook with <code>type: &quot;interactive&quot;</code>, <code>text</code> = the button title and <code>button_payload</code> = the button <code>id</code>, plus <code>reply_to_wa_id</code> = the <code>wa_message_id</code> of the message that carried the buttons.</P>
        <P>An image is sent as <code>type: &quot;image&quot;</code>, from a public <strong>https</strong> link to a JPG or PNG up to 5 MB. WhatsApp fetches the file itself, so the link must open without a login. The caption is optional, up to 1024 characters. Same 24-hour rule.</P>
        <Code>{`{ "to": "919876543210", "type": "image",
  "image": { "link": "https://cdn.example.com/iit-delhi.jpg", "caption": "IIT Delhi, B.Tech CSE" },
  "reference": "chat-77-turn-4" }`}</Code>
        <P>A list menu is an <code>interactive</code> message with <code>sections</code> instead of <code>buttons</code> (or set <code>&quot;type&quot;: &quot;list&quot;</code>). The customer taps <code>button</code> to open it and picks one row. Up to <strong>10 rows in total</strong>; a row <code>id</code> is up to 200 characters and must be different, a row <code>title</code> up to 24, a <code>description</code> up to 72 (optional). With more than one section, each section needs a <code>title</code> (up to 24). The list <code>header</code> is text only, and <code>button</code> (1 to 20 characters) defaults to &ldquo;Choose&rdquo;.</P>
        <Code>{`{ "to": "919876543210", "type": "interactive",
  "interactive": {
    "type": "list",
    "header": "Colleges for you",         // optional, up to 60
    "body": "Pick one to see details",    // required, up to 1024
    "footer": "Based on your JEE rank",   // optional, up to 60
    "button": "View colleges",            // up to 20
    "sections": [
      { "title": "Dream",                 // required when there is more than one section
        "rows": [
          { "id": "col_iitd", "title": "IIT Delhi",  "description": "B.Tech CSE · Delhi" },
          { "id": "col_iitb", "title": "IIT Bombay" }
        ] },
      { "title": "Safe",
        "rows": [ { "id": "col_dtu", "title": "DTU", "description": "B.Tech CSE · Delhi" } ] }
    ]
  },
  "reference": "chat-77-turn-5" }`}</Code>
        <P>When the customer picks a row you receive <code>message.received</code> with <code>type: &quot;interactive&quot;</code>, <code>text</code> = the row title and <code>button_payload</code> = the row <code>id</code>, plus <code>reply_to_wa_id</code>. The answer to a send is the same as for text: <code>{`{"id": "…", "status": "sent", "type": "image" | "interactive", …}`}</code>. If the image link can't be fetched, WhatsApp refuses it and you get <code>whatsapp_error</code> with the reason.</P>
        <H>Mark a customer&apos;s message as read</H>
        <P><code>POST /messages/{"{id}"}/read</code>, where <code>id</code> is the <code>message_id</code> from the <code>message.received</code> webhook. Needs the <code>send</code> permission. Answer: <code>{`{"id": "…", "read": true}`}</code>.</P>
        <H>Safe retries</H>
        <P>Add an <code>Idempotency-Key</code> header (up to 100 characters, kept for 24 hours). If your request times out, send it again with the same key: you&apos;ll get the original answer and the customer will not get a duplicate. Using the same key with a different body returns <code>idempotency_mismatch</code>. A <code>reference</code> (your order or invoice number) is stored with the message and returned everywhere.</P>
      </Card>

      <Card title="Send to many customers" description="POST /messages/batch · GET /batches/{id}" className="mb-6">
        <Code>{`curl -X POST ${BASE}/messages/batch \\
  -H "Authorization: Bearer vp_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Diwali offer",
    "template": { "name": "diwali_offer", "language": "en_US" },
    "recipients": [
      { "to": "919876543210", "body": ["Asha"], "reference": "cust-1" },
      { "to": "919812345678", "body": ["Ravi"], "reference": "cust-2" }
    ]
  }'
# → 202 { "batch_id": "…", "accepted": 2, "rejected_count": 0, "rejected": [] }`}</Code>
        <P>Up to 1,000 recipients per call. Sending continues in the background (it also appears under Campaigns). Check progress with <code>GET /batches/{"{batch_id}"}</code> (<code>counts</code>: pending, sent, delivered, read, failed, skipped) or list the messages with <code>GET /messages?batch_id=…</code>. Customers who opted out are skipped automatically. Rows we couldn&apos;t accept are listed in <code>rejected</code> with their position and reason.</P>
      </Card>

      <Card title="Check status and list messages" description="GET /messages/{id} · GET /messages" className="mb-6">
        <Code>{`curl "${BASE}/messages?status=failed&since=2026-11-01T00:00:00Z&limit=50" \\
  -H "Authorization: Bearer vp_live_YOUR_KEY"`}</Code>
        <P>Filters: <code>status</code> (sent, delivered, read, failed, received), <code>customer</code>, <code>reference</code>, <code>batch_id</code>, <code>since</code>, <code>until</code>, <code>direction</code> (outbound default, or inbound), <code>limit</code> (max 100). The answer has <code>data</code> and <code>next_cursor</code>; pass it back as <code>cursor</code> for the next page.</P>
      </Card>

      <Card title="Templates" description="GET /templates · POST /templates · GET /templates/{name} · DELETE /templates/{name}" className="mb-6">
        <P><code>GET /templates</code> lists your <strong>approved</strong> templates and what each needs when sending: <code>body_variables</code> (how many), <code>header_text</code>, <code>header_media</code> and <code>url_buttons</code>. Add <code>?status=all</code> (or <code>pending</code>, <code>rejected</code>, <code>paused</code>…) to see others, and <code>?language=hi</code> to filter. <code>GET /me</code> shows the key&apos;s permissions, rate limit, and the number&apos;s connection, quality and sending-limit tier.</P>
        <H>Create a template</H>
        <P>Needs the <strong>Create and delete templates</strong> permission on the key. The template goes to WhatsApp for review, which usually takes minutes but can take up to 24 hours. It starts as <code>pending</code>; you can send it only once it&apos;s <code>approved</code>. Names use lowercase letters, numbers and underscores, and each name and language can exist once. Up to 30 submissions per hour.</P>
        <Code>{`curl -X POST ${BASE}/templates \\
  -H "Authorization: Bearer vp_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "order_update",
    "language": "en_US",
    "category": "utility",
    "header": { "format": "text", "text": "Order {{1}}", "example": "#1234" },
    "body": "Hi {{1}}, your order {{2}} is on its way.",
    "examples": ["Asha", "#1234"],
    "footer": "Thanks for shopping with us",
    "buttons": [
      { "type": "quick_reply", "text": "Track order" },
      { "type": "url", "text": "View order", "url": "https://shop.example.com/orders/{{1}}", "example": "https://shop.example.com/orders/1234" },
      { "type": "phone_number", "text": "Call us", "phone_number": "+919876543210" }
    ]
  }'

// 201
{ "name": "order_update", "language": "en_US", "category": "utility", "status": "pending",
  "rejected_reason": null, "body": "Hi {{1}}, …", "header": { "format": "text", "text": "Order {{1}}" },
  "footer": "…", "buttons": [ … ], "updated_at": "…" }`}</Code>
        <P><code>category</code>: <code>utility</code> or <code>marketing</code> (WhatsApp may change it; check the answer). <code>language</code>: en_US, en_GB, hi, mr, gu, ta, te, bn, kn, ml or pa. <code>examples</code>: one sample value for each {"{{n}}"} in the body, in order. Variables must be numbered {"{{1}}, {{2}}…"} without gaps, and the text can&apos;t start or end with one. Body up to 1024 characters; header text up to 60 (one variable at most); footer up to 60, no variables. Buttons: up to 10 in total, 2 link buttons, 1 call button; labels up to 25 characters; a link may end with one {"{{1}}"}.</P>
        <H>Choice menu (up to 10 buttons)</H>
        <P>For a &ldquo;pick one&rdquo; menu that you can send to customers who haven&apos;t written to you, use a template with up to 10 <code>quick_reply</code> buttons (labels up to 25 characters, all different). WhatsApp shows the first ones as buttons and the rest under &ldquo;See all options&rdquo;. It&apos;s reviewed like any template. When the customer taps one we send <code>message.received</code> with <code>type: &quot;button&quot;</code> and the button label in both <code>text</code> and <code>button_payload</code>. For a real list menu with sections, use an interactive message inside the 24-hour window instead.</P>
        <Code>{`"buttons": [
  { "type": "quick_reply", "text": "Admissions" },
  { "type": "quick_reply", "text": "Fees" },
  { "type": "quick_reply", "text": "Scholarships" },
  { "type": "quick_reply", "text": "Hostel" },
  { "type": "quick_reply", "text": "Talk to a counsellor" }
]`}</Code>
        <H>Image, video or PDF header</H>
        <P>Send a small sample, which is only what WhatsApp&apos;s reviewers see (you pick the real file when sending). JPG or PNG for image, MP4 for video, PDF for document; under 3 MB.</P>
        <Code>{`"header": { "format": "image",
            "sample": { "content_base64": "iVBORw0KGgo…", "mime_type": "image/png", "file_name": "banner.png" } }`}</Code>
        <H>Check the result</H>
        <P><code>GET /templates/order_update</code> returns every language with its <code>status</code> (<code>pending</code>, <code>approved</code>, <code>rejected</code>, <code>paused</code>, <code>disabled</code>) and, if rejected, <code>rejected_reason</code>. Or subscribe your webhook to <strong>Template approved or rejected</strong> and we send you <code>template.status</code> as soon as WhatsApp decides. <code>DELETE /templates/order_update</code> removes it, in every language.</P>
      </Card>

      <Card title="Webhooks" description="Delivery updates and replies, sent to your server" className="mb-6">
        <P>Add your https address on the <strong>Keys &amp; webhooks</strong> tab. We don&apos;t send a verification challenge (unlike Meta&apos;s own webhooks): the address is saved as is, and <strong>Send test</strong> posts a <code>webhook.test</code> event to try it. We POST JSON, and your server should answer with any 2xx within 8 seconds. If it doesn&apos;t, we retry after 1, 5, 30 and 120 minutes, then stop and show an alert. Events can arrive more than once or out of order: use <code>id</code> to ignore repeats.</P>
        <Code>{`// message.status  (delivered, read or failed; the “sent” status is already in the send answer)
{
  "id": "evt_8841",
  "type": "message.status",
  "created_at": "2026-11-15T12:00:05Z",
  "data": {
    "message_id": "5b1c…", "wa_message_id": "wamid.…", "customer": "919876543210",
    "status": "delivered", "reference": "order-1234", "template": "order_update",
    "error": null, "timestamp": "2026-11-15T12:00:04Z"
  }
}

// template.status  (WhatsApp approved, rejected or paused one of your templates)
{
  "id": "evt_8850", "type": "template.status", "created_at": "…",
  "data": { "name": "order_update", "language": "en_US", "status": "rejected", "reason": "INVALID_FORMAT" }
}

// message.received  (customer replies and button taps)
{
  "id": "evt_8842", "type": "message.received", "created_at": "…",
  "data": { "message_id": "…", "from": "919876543210", "name": "Asha", "type": "text",
            "text": "Yes please", "button_payload": null, "reply_to_wa_id": null, "timestamp": "…" }
}`}</Code>
        <H>Verify the signature</H>
        <P>Every request has <code>X-VyaparOne-Signature: t=&lt;unix time&gt;,v1=&lt;hex&gt;</code>. Compute HMAC-SHA256 of <code>{"`${t}.${rawBody}`"}</code> with your webhook secret and compare. Reject requests older than 5 minutes.</P>
        <Code>{`import crypto from "node:crypto";

function verify(rawBody, header, secret) {
  const { t, v1 } = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const expected = crypto.createHmac("sha256", secret).update(t + "." + rawBody).digest("hex");
  return expected.length === v1.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
}`}</Code>
      </Card>

      <Card title="Errors and limits" className="mb-6">
        <P>Errors look like <code>{`{"error": {"code": "opted_out", "message": "…"}}`}</code>. Program against <code>code</code>.</P>
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-full text-left text-sm">
            <tbody className="divide-y divide-slate-100">
              {[
                ["401 unauthorized", "Missing, wrong or revoked key."],
                ["403 forbidden / ip_not_allowed", "The key lacks the permission, or the request came from an address not on its list."],
                ["400 invalid_number / invalid_request / invalid_json", "Fix the request and try again."],
                ["400 invalid_template", "The template breaks a WhatsApp rule. The message says which, and field names the input."],
                ["409 template_exists", "That name and language already exist. Delete it first, or pick a new name."],
                ["422 template_rejected", "WhatsApp refused the template when it was submitted. The message says why."],
                ["404 template_not_found · 422 template_not_approved", "The template doesn't exist in that language, or isn't approved yet."],
                ["422 invalid_variables", "A required variable, header media or button value is missing."],
                ["422 opted_out", "The customer replied STOP. Not sent."],
                ["422 outside_window", "Free text only works within 24 hours of the customer's last message."],
                ["409 token_expired · number_not_connected · number_not_registered", "Reconnect or finish registering the number in the dashboard."],
                ["402 payment_issue", "WhatsApp can't charge your payment method. Fix it in WhatsApp Manager."],
                ["429 rate_limited", "Too many requests. Wait for Retry-After (1 second). Default: 20 per second per key."],
                ["502 whatsapp_error", "WhatsApp rejected the message. The message says why; whatsapp_code has the original code."],
                ["504 delivery_unknown", "WhatsApp didn't answer. Check GET /messages?reference=… before retrying."],
              ].map(([a, b]) => (
                <tr key={a}><td className="whitespace-nowrap px-4 py-2 font-mono text-xs text-slate-900">{a}</td><td className="px-4 py-2 text-slate-600">{b}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <P>&nbsp;</P>
        <P>WhatsApp&apos;s own rules still apply: marketing templates need the customer&apos;s consent, and your number&apos;s daily sending limit depends on its quality rating (see <code>GET /me</code>). WhatsApp charges for template conversations to your payment method, as it does for messages sent from the dashboard.</P>
      </Card>
    </PageContainer>
  );
}
