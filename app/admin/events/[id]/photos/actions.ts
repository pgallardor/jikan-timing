"use server";

import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { publicResultsCacheTag } from "@/lib/public-results";

function back(eventId: string, kind: "ok" | "error", message: string): never {
  redirect(`/admin/events/${encodeURIComponent(eventId)}/photos?${kind}=${encodeURIComponent(message)}`);
}

export async function reviewPhoto(form: FormData) {
  const eventId = String(form.get("event_id") ?? "");
  const photoId = String(form.get("photo_id") ?? "");
  const bib = String(form.get("bib") ?? "").trim();
  const readingId = String(form.get("reading_id") ?? "").trim();
  const publish = form.get("publish") === "on";
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (bib && readingId) back(eventId, "error", "Elige una lectura RFID o un dorsal.");
  let participantId: string | null = null;
  if (readingId) {
    const { data, error } = await supabase.from("timing_entry_audit").select("id,participant_id").eq("event_id", eventId).eq("id", readingId).eq("stage", "finish").eq("action", "rfid_accepted").maybeSingle();
    if (error || !data) back(eventId, "error", "La lectura RFID ya no está disponible.");
    participantId = data.participant_id;
  } else if (bib) {
    const { data, error } = await supabase.from("event_participants").select("id").eq("event_id", eventId).eq("bib", bib).maybeSingle();
    if (error || !data) back(eventId, "error", "El dorsal no pertenece al evento.");
    participantId = data.id;
  }
  if (publish && !participantId) back(eventId, "error", "Asocia un corredor antes de seleccionar la foto para publicación.");
  const { error } = await supabase.rpc("review_photo_evidence", { p_event_id: eventId, p_photo_id: photoId, p_participant_id: participantId, p_rfid_audit_id: readingId || null, p_publish: publish });
  if (error) back(eventId, "error", error.code === "23505" ? "El corredor ya tiene otra fotografía asociada." : error.message);
  const { data: event } = await supabase.from("events").select("slug").eq("id", eventId).maybeSingle();
  if (event) updateTag(publicResultsCacheTag(event.slug));
  back(eventId, "ok", "Revisión guardada.");
}

export async function photoManualFinish(form: FormData) {
  const eventId = String(form.get("event_id") ?? "");
  const photoId = String(form.get("photo_id") ?? "");
  const reason = String(form.get("reason") ?? "").trim();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { error } = await supabase.rpc("record_photo_manual_finish", { p_event_id: eventId, p_photo_id: photoId, p_reason: reason });
  if (error) back(eventId, "error", error.message);
  const { data: event } = await supabase.from("events").select("slug").eq("id", eventId).maybeSingle();
  if (event) updateTag(publicResultsCacheTag(event.slug));
  back(eventId, "ok", "Llegada manual registrada y vinculada a la fotografía.");
}
