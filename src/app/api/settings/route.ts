import { NextRequest, NextResponse } from "next/server";
import { getSettings, saveSettings } from "@/lib/jarvis/orchestrator";
import { AVAILABLE_VOICES } from "@/lib/jarvis/types";
import { DEEPGRAM_VOICES, isDeepgramConfigured } from "@/lib/jarvis/deepgram";
import { FISH_VOICES, isFishAudioConfigured } from "@/lib/jarvis/fish-audio";

/** GET /api/settings — current application settings + selectable voices */
export async function GET() {
  try {
    const settings = await getSettings();
    const deepgram = isDeepgramConfigured();
    const fish = isFishAudioConfigured();
    const voices = [
      ...(fish
        ? FISH_VOICES.map((v) => ({ id: v.id, label: v.label, provider: "fish" as const }))
        : []),
      ...(deepgram
        ? DEEPGRAM_VOICES.map((v) => ({
            id: v.id,
            label: fish ? `Fallback: ${v.label}` : v.label,
            provider: "deepgram" as const,
          }))
        : []),
      // Z.ai built-ins, excluding ids already offered above.
      ...AVAILABLE_VOICES.filter((v) => !(fish && FISH_VOICES.some((f) => f.id === v.id))).map((v) => ({
        id: v.id,
        label: fish || deepgram ? `Fallback: ${v.label}` : v.label,
        provider: "zai" as const,
      })),
    ];
    return NextResponse.json({ settings, voices, deepgramConfigured: deepgram, fishConfigured: fish });
  } catch (error) {
    console.error("[/api/settings GET]", error);
    return NextResponse.json({ error: "Failed to load settings" }, { status: 500 });
  }
}

/** PUT /api/settings — persist allowlisted settings keys */
export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const values = body?.settings;
    if (typeof values !== "object" || values === null) {
      return NextResponse.json({ error: "settings object is required" }, { status: 400 });
    }
    // Validate the voice against all provider lists if provided.
    if (typeof values.voice === "string") {
      const valid =
        (isFishAudioConfigured() && FISH_VOICES.some((v) => v.id === values.voice)) ||
        DEEPGRAM_VOICES.some((v) => v.id === values.voice) ||
        AVAILABLE_VOICES.some((v) => v.id === values.voice);
      if (!valid) {
        return NextResponse.json({ error: "Unknown voice id" }, { status: 400 });
      }
    }
    await saveSettings(values);
    const settings = await getSettings();
    return NextResponse.json({ settings });
  } catch (error) {
    console.error("[/api/settings PUT]", error);
    return NextResponse.json({ error: "Failed to save settings" }, { status: 500 });
  }
}
