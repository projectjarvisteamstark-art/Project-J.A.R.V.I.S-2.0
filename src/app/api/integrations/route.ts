import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getServiceSpec, getServiceStatuses, testService } from "@/lib/jarvis/integrations";

/**
 * GET /api/integrations — public status of every linked service
 * (no credential values are ever returned).
 *
 * POST /api/integrations — { service, credentials?: {field: value}, label? }
 * Connects (or reconnects) a service. Keyless services (word, vscode) connect
 * without credentials. Runs a live verification when possible; the row is
 * still saved on failure so the user can retry.
 *
 * DELETE /api/integrations?service=... — disconnect a service and wipe its
 * stored credentials.
 *
 * PUT /api/integrations — { service } re-runs the live connection test.
 */
export async function GET() {
  try {
    const services = await getServiceStatuses();
    return Response.json({ services });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "failed to list integrations";
    return Response.json({ error: detail }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  let service = "";
  let credentials: Record<string, string> = {};
  let label: string | null = null;
  try {
    const body = await req.json();
    service = typeof body?.service === "string" ? body.service.trim() : "";
    credentials =
      body?.credentials && typeof body.credentials === "object" && !Array.isArray(body.credentials)
        ? Object.fromEntries(
            Object.entries(body.credentials as Record<string, unknown>)
              .filter(([, v]) => typeof v === "string" && v.trim())
              .map(([k, v]) => [k, String(v).trim()])
          )
        : {};
    label = typeof body?.label === "string" && body.label.trim() ? body.label.trim() : null;
  } catch {
    return Response.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const spec = getServiceSpec(service);
  if (!spec) return Response.json({ error: `unknown service: ${service}` }, { status: 400 });

  const missing = spec.fields.filter((f) => !credentials[f.key]);
  if (missing.length > 0) {
    return Response.json(
      { error: `missing fields: ${missing.map((m) => m.label).join(", ")}` },
      { status: 400 }
    );
  }

  // Only store fields defined by the service spec.
  const stored: Record<string, string> = {};
  for (const field of spec.fields) stored[field.key] = credentials[field.key];

  try {
    await db.integration.upsert({
      where: { service },
      update: { connected: true, credentials: JSON.stringify(stored), label },
      create: { service, connected: true, credentials: JSON.stringify(stored), label },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "failed to save integration";
    return Response.json({ error: detail }, { status: 500 });
  }

  // Live verification. On failure the credentials are kept so the user only
  // has to paste corrected values, but the row is flipped back to
  // connected: false so the UI never shows a false "connected" badge.
  let verification: { ok: boolean; detail: string };
  try {
    await testService(service);
    verification = { ok: true, detail: `${spec.name} is linked and verified.` };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "verification failed";
    verification = { ok: false, detail: `Saved, but live verification failed — ${detail}` };
    try {
      await db.integration.update({ where: { service }, data: { connected: false } });
    } catch {
      // keep the saved row even if the flag update fails
    }
  }

  return Response.json({ connected: verification.ok, service, verification });
}

export async function DELETE(req: NextRequest) {
  const service = req.nextUrl.searchParams.get("service")?.trim();
  if (!service) return Response.json({ error: "missing service parameter" }, { status: 400 });
  const spec = getServiceSpec(service);
  if (!spec) return Response.json({ error: `unknown service: ${service}` }, { status: 400 });

  try {
    await db.integration.upsert({
      where: { service },
      update: { connected: false, credentials: "{}", label: null },
      create: { service, connected: false, credentials: "{}", label: null },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "failed to disconnect";
    return Response.json({ error: detail }, { status: 500 });
  }

  return Response.json({ connected: false, service });
}

export async function PUT(req: NextRequest) {
  let service = "";
  try {
    const body = await req.json();
    service = typeof body?.service === "string" ? body.service.trim() : "";
  } catch {
    return Response.json({ error: "invalid JSON body" }, { status: 400 });
  }
  const spec = getServiceSpec(service);
  if (!spec) return Response.json({ error: `unknown service: ${service}` }, { status: 400 });

  try {
    await testService(service);
    await db.integration.update({ where: { service }, data: { connected: true } }).catch(() => undefined);
    return Response.json({ service, ok: true, detail: `${spec.name} is linked and verified.` });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "verification failed";
    await db.integration.update({ where: { service }, data: { connected: false } }).catch(() => undefined);
    return Response.json({ service, ok: false, detail }, { status: 200 });
  }
}
