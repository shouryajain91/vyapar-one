import { NextRequest, NextResponse } from "next/server";
import { getWaContext } from "@/lib/wa-context";
import { uploadTemplateSample } from "@/lib/template-sample";
import { SAMPLE_MAX_BYTES, SAMPLE_RULES } from "@/lib/template-validate";

/**
 * Uploads a SAMPLE file for a template's image/video/PDF header to Meta's
 * Resumable Upload API and returns the handle Meta wants in the template.
 * The sample is only what Meta's reviewers see; the real file is supplied
 * when the template is sent.
 */
export async function POST(req: NextRequest) {
  const ctx = await getWaContext();
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const format = String(form?.get("format") ?? "") as keyof typeof SAMPLE_RULES;
  if (!(file instanceof File) || !SAMPLE_RULES[format]) {
    return NextResponse.json({ error: "Choose a file and header type" }, { status: 400 });
  }
  const rule = SAMPLE_RULES[format];
  if (!rule.types.includes(file.type)) {
    return NextResponse.json({ error: `For this header, upload a ${rule.label} file.` }, { status: 400 });
  }
  if (file.size > SAMPLE_MAX_BYTES) {
    return NextResponse.json(
      { error: "Sample file must be under 4 MB. A small sample is fine, you choose the real file when sending." },
      { status: 400 }
    );
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const r = await uploadTemplateSample(ctx.accessToken, bytes, file.name, file.type);
  if (r.ok) return NextResponse.json({ handle: r.handle, name: file.name });
  return NextResponse.json({ error: r.error }, { status: 502 });
}
