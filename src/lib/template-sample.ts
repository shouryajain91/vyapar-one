import { GRAPH_VERSION, graphErrorMessage } from "@/lib/wa-context";

/**
 * Uploads a SAMPLE file for a template's image/video/PDF header to Meta's
 * Resumable Upload API and returns the handle Meta wants in the template.
 */
export async function uploadTemplateSample(
  accessToken: string,
  bytes: Buffer,
  fileName: string,
  mimeType: string
): Promise<{ ok: true; handle: string } | { ok: false; error: string }> {
  const appId = process.env.META_APP_ID!;
  // Try the client's token first, then the app token.
  const tokens = [accessToken, `${appId}|${process.env.META_APP_SECRET}`];
  let lastError = "Upload failed";

  for (const token of tokens) {
    try {
      const startUrl =
        `https://graph.facebook.com/${GRAPH_VERSION}/${appId}/uploads` +
        `?file_name=${encodeURIComponent(fileName)}&file_length=${bytes.length}` +
        `&file_type=${encodeURIComponent(mimeType)}`;
      const startRes = await fetch(startUrl, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const start = await startRes.json().catch(() => ({}));
      if (!startRes.ok || !start.id) {
        lastError = graphErrorMessage(start);
        console.error("Upload session failed:", JSON.stringify(start));
        continue;
      }

      const upRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${start.id}`, {
        method: "POST",
        headers: { Authorization: `OAuth ${token}`, file_offset: "0" },
        body: new Uint8Array(bytes),
      });
      const up = await upRes.json().catch(() => ({}));
      if (upRes.ok && up.h) return { ok: true, handle: up.h };
      lastError = graphErrorMessage(up);
      console.error("Upload failed:", JSON.stringify(up));
    } catch (err) {
      console.error("Upload threw:", err);
    }
  }
  return { ok: false, error: lastError };
}
