/* eslint-disable @next/next/no-img-element -- Direct requests preserve access to private photos. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { photoManualFinish, reviewPhoto } from "./actions";

export default async function PhotosPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string; reading_bib?: string; ok?: string; error?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const page = Math.max(1, Math.min(100000, Number.parseInt(query.page ?? "1", 10) || 1));
  const supabase = await createClient();
  const bibFilter = (query.reading_bib ?? "").trim();
  const [eventResult, photoResult, peopleResult] = await Promise.all([
    supabase.from("events").select("id,name,timezone,local_operation_status").eq("id", id).maybeSingle(),
    supabase.from("photo_evidence").select("id,captured_at,received_at,device_id,capture_id,participant_id,rfid_audit_id,published,reviewed_at").eq("event_id", id).order("received_at", { ascending: false }).order("id", { ascending: false }).range((page - 1) * 25, page * 25),
    supabase.from("event_participants").select("id,bib,first_name,last_name").eq("event_id", id).range(0, 4999),
  ]);
  const event = eventResult.data;
  if (!event) notFound();
  const matchingPerson = bibFilter ? (peopleResult.data ?? []).find((person) => person.bib === bibFilter) : null;
  let readings = supabase.from("timing_entry_audit").select("id,participant_id,after_entry,created_at").eq("event_id", id).eq("stage", "finish").eq("action", "rfid_accepted").order("created_at", { ascending: false }).range(0, 4999);
  if (bibFilter) readings = readings.eq("participant_id", matchingPerson?.id ?? "00000000-0000-0000-0000-000000000000");
  const readingResult = await readings;
  const photos = photoResult.data ?? [];
  const people = new Map((peopleResult.data ?? []).map((p) => [p.id, p]));
  const name = (participantId: string | null) => {
    const person = participantId ? people.get(participantId) : null;
    return person ? `${person.bib ?? "Sin dorsal"} · ${person.first_name} ${person.last_name ?? ""}` : "Sin asociación";
  };
  const locked = ["prepared", "active"].includes(event.local_operation_status);
  return <>
    <Link className="back-link" href={`/admin/events/${id}`}>← Volver al evento</Link>
    <div className="event-title-row"><div><p className="eyebrow">EVIDENCIA FOTOGRÁFICA</p><h1>{event.name}</h1><p>Revisa cada captura y selecciona la evidencia que puede mostrarse en el podio.</p></div></div>
    {query.ok && <p className="notice" role="status">{query.ok}</p>}
    {query.error && <p className="notice error" role="alert">{query.error}</p>}
    {locked && <p className="notice">La operación local conserva la autoridad sobre este evento; la revisión está bloqueada.</p>}
    {(photoResult.error || peopleResult.error || readingResult.error) && <p className="notice error">No se pudieron cargar las fotografías o los datos de revisión. Comprueba que la migración esté aplicada.</p>}
    <form method="get" className="row-actions"><label>Filtrar lecturas RFID por dorsal <input name="reading_bib" defaultValue={bibFilter} placeholder="Dorsal exacto" /></label><button className="button button-quiet button-small">Buscar lecturas</button></form>
    <p className="muted">Se muestran hasta 5000 lecturas aceptadas. Filtra por dorsal para buscar en el historial de un corredor.</p>
    <datalist id="photo-readings">{(readingResult.data ?? []).map((reading) => <option key={reading.id} value={String(reading.id)} label={`${name(reading.participant_id)} · ${formatDateTime(reading.after_entry?.captured_at ?? reading.created_at, event.timezone)}`} />)}</datalist>
    {!photos.length && !photoResult.error && <p className="notice">No hay capturas en esta página.</p>}
    {photos.slice(0, 25).map((photo) => <section className="panel photo-review" key={photo.id}>
      <div className="photo-review-image"><a href={`/api/photo-evidence/${photo.id}`} target="_blank" rel="noreferrer"><img src={`/api/photo-evidence/${photo.id}`} alt="Captura de llegada" loading="lazy" /></a></div>
      <div className="photo-review-details">
        <a className="download-link" href={`/api/photo-evidence/${photo.id}/original`}>Descargar original</a>
        <p><strong>Captura:</strong> {formatDateTime(photo.captured_at, event.timezone)}<br /><strong>Recibida:</strong> {formatDateTime(photo.received_at, event.timezone)}<br /><strong>Dispositivo:</strong> {photo.device_id}<br /><strong>ID de captura:</strong> {photo.capture_id}<br /><strong>Corredor:</strong> {name(photo.participant_id)}</p>
        <form action={reviewPhoto} className="photo-review-form">
          <input type="hidden" name="event_id" value={id} /><input type="hidden" name="photo_id" value={photo.id} />
          <label>Lectura RFID de llegada <input name="reading_id" list="photo-readings" defaultValue={photo.rfid_audit_id ?? ""} disabled={locked} placeholder="Selecciona o busca una lectura" /></label>
          <label>O dorsal del corredor <input name="bib" defaultValue={photo.rfid_audit_id ? "" : (photo.participant_id ? people.get(photo.participant_id)?.bib ?? "" : "")} disabled={locked} placeholder="Dorsal exacto" /></label>
          <label><input type="checkbox" name="publish" defaultChecked={photo.published} disabled={locked} /> Seleccionar para mostrar en el podio</label>
          <small>Para quitar la asociación, deja vacíos la lectura y el dorsal y desmarca la publicación.</small>
          <button className="button button-dark button-small" disabled={locked}>Guardar revisión</button>
        </form>
        {photo.participant_id && <form action={photoManualFinish} className="photo-review-form">
          <input type="hidden" name="event_id" value={id} /><input type="hidden" name="photo_id" value={photo.id} />
          <label>Motivo de llegada manual <input name="reason" minLength={3} maxLength={200} required disabled={locked} /></label>
          <small>Usa la hora de captura y reemplaza la llegada vigente, si existe.</small>
          <button className="button button-quiet button-small" disabled={locked}>Registrar llegada con esta foto</button>
        </form>}
      </div>
    </section>)}
    <nav className="row-actions" aria-label="Páginas de fotografías">{page > 1 && <Link href={`?page=${page - 1}&reading_bib=${encodeURIComponent(bibFilter)}`}>← Anterior</Link>}<span>Página {page}</span>{photos.length > 25 && <Link href={`?page=${page + 1}&reading_bib=${encodeURIComponent(bibFilter)}`}>Siguiente →</Link>}</nav>
  </>;
}
