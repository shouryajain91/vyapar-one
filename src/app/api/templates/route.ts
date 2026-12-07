import { NextRequest, NextResponse } from "next/server";
import { getWaContext, noteGraphFailure } from "@/lib/wa-context";
import { createTemplate, deleteTemplate } from "@/lib/template-create";
import { validateTemplate, type TemplateInput } from "@/lib/template-validate";

// Create a message template on the client's WhatsApp account (goes to Meta for review).
export async function POST(req: NextRequest) {
  const ctx = await getWaContext();
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  let input: TemplateInput;
  try {
    input = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  input = {
    name: String(input.name ?? "").trim(),
    category: String(input.category ?? ""),
    language: String(input.language ?? ""),
    body: String(input.body ?? ""),
    examples: Array.isArray(input.examples) ? input.examples.map(String) : [],
    header: input.header,
    footer: input.footer ? String(input.footer) : undefined,
    buttons: Array.isArray(input.buttons) ? input.buttons : [],
  };

  const problem = validateTemplate(input);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  const r = await createTemplate(ctx, input);
  if (!r.ok) {
    await noteGraphFailure(ctx, r.data, r.httpStatus);
    return NextResponse.json({ error: r.message }, { status: 400 });
  }
  return NextResponse.json({ success: true, status: r.status });
}

// Delete a template (all languages of that name) from the client's WhatsApp account.
export async function DELETE(req: NextRequest) {
  const ctx = await getWaContext();
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  const name = new URL(req.url).searchParams.get("name") ?? "";
  if (!/^[a-z0-9_]{1,512}$/.test(name)) {
    return NextResponse.json({ error: "Invalid template name" }, { status: 400 });
  }

  const r = await deleteTemplate(ctx, name);
  if (!r.ok) {
    await noteGraphFailure(ctx, r.data, r.httpStatus);
    return NextResponse.json({ error: r.message }, { status: 400 });
  }
  return NextResponse.json({ success: true });
}
