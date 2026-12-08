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
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  let participantId: string | null = null;
  if (bib) {
    const { data, error } = await supabase.from("event_participants").select("id").eq("event_id", eventId).eq("bib", bib).maybeSingle();
    if (error || !data) back(eventId, "error", "El dorsal no pertenece al evento.");
    participantId = data.id;
  }
  const { error } = await supabase.rpc("review_photo_evidence", { p_event_id: eventId, p_photo_id: photoId, p_participant_id: participantId, p_rfid_audit_id: null, p_publish: Boolean(participantId) });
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
  const { data: photo, error: photoError } = await supabase.from("photo_evidence").select("participant_id").eq("event_id", eventId).eq("id", photoId).maybeSingle();
  if (photoError || !photo?.participant_id) back(eventId, "error", "Asocia la foto a un corredor antes de registrar la llegada.");
  const { data: currentFinish, error: finishError } = await supabase.from("timing_entries").select("origin").eq("event_id", eventId).eq("participant_id", photo.participant_id).eq("stage", "finish").maybeSingle();
  if (finishError) back(eventId, "error", "No se pudo comprobar la llegada vigente.");
  if (currentFinish?.origin === "manual") back(eventId, "error", "La llegada manual es final; corrígela desde la edición manual de tiempos.");
  const { error } = await supabase.rpc("record_photo_manual_finish", { p_event_id: eventId, p_photo_id: photoId, p_reason: reason });
  if (error) back(eventId, "error", error.message);
  const { data: event } = await supabase.from("events").select("slug").eq("id", eventId).maybeSingle();
  if (event) updateTag(publicResultsCacheTag(event.slug));
  back(eventId, "ok", "Llegada manual registrada y vinculada a la fotografía.");
}

export async function deletePhoto(form: FormData) {
  const eventId = String(form.get("event_id") ?? "");
  const photoId = String(form.get("photo_id") ?? "");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(eventId)) redirect("/admin/events");
  if (!uuid.test(photoId)) back(eventId, "error", "Captura inválida.");

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: event, error: eventError } = await supabase.from("events").select("slug,local_operation_status").eq("id", eventId).maybeSingle();
  if (eventError || !event) back(eventId, "error", "Evento no encontrado o sin permiso.");
  if (["prepared", "active"].includes(event.local_operation_status)) back(eventId, "error", "La operación local conserva la autoridad sobre el evento.");

  const { data: photo, error: photoError } = await supabase.from("photo_evidence").select("original_path,display_path").eq("event_id", eventId).eq("id", photoId).maybeSingle();
  if (photoError || !photo) back(eventId, "error", "Captura no encontrada o sin permiso.");

  const { error: storageError } = await supabase.storage.from("photo-evidence").remove([photo.original_path, photo.display_path]);
  if (storageError) back(eventId, "error", "No se pudieron eliminar los archivos de la captura.");

  const { error } = await supabase.rpc("delete_photo_evidence", { p_event_id: eventId, p_photo_id: photoId });
  if (error) back(eventId, "error", error.message);
  if (event.slug) updateTag(publicResultsCacheTag(event.slug));
  back(eventId, "ok", "Captura eliminada.");
}
