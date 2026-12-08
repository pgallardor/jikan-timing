/* eslint-disable @next/next/no-img-element -- Direct requests preserve access to private photos. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { photoManualFinish, reviewPhoto } from "./actions";
import DeletePhotoButton from "./delete-photo-button";

export default async function PhotosPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string; reading_bib?: string; assignment?: string; ok?: string; error?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const page = Math.max(1, Math.min(100000, Number.parseInt(query.page ?? "1", 10) || 1));
  const supabase = await createClient();
  const bibFilter = (query.reading_bib ?? "").trim();
  const assignmentFilter = ["unassigned", "reading", "bib"].includes(query.assignment ?? "") ? query.assignment as "unassigned" | "reading" | "bib" : "all";
  let photoQuery = supabase.from("photo_evidence").select("id,captured_at,received_at,device_id,capture_id,participant_id,rfid_audit_id,published,reviewed_at").eq("event_id", id);
  if (assignmentFilter === "unassigned") photoQuery = photoQuery.is("participant_id", null);
  if (assignmentFilter === "reading") photoQuery = photoQuery.not("rfid_audit_id", "is", null);
  if (assignmentFilter === "bib") photoQuery = photoQuery.not("participant_id", "is", null).is("rfid_audit_id", null);
  photoQuery = photoQuery.order("received_at", { ascending: false }).order("id", { ascending: false }).range((page - 1) * 25, page * 25);
  const [eventResult, photoResult, peopleResult] = await Promise.all([
    supabase.from("events").select("id,name,timezone,local_operation_status").eq("id", id).maybeSingle(),
    photoQuery,
    supabase.from("event_participants").select("id,bib,first_name,last_name").eq("event_id", id).range(0, 4999),
  ]);
  const event = eventResult.data;
  if (!event) notFound();
  const photos = photoResult.data ?? [];
  const people = new Map((peopleResult.data ?? []).map((p) => [p.id, p]));
  const matchingPerson = bibFilter ? (peopleResult.data ?? []).find((person) => person.bib === bibFilter) : null;
  const linkedReadingIds = photos.flatMap((photo) => photo.rfid_audit_id === null ? [] : [photo.rfid_audit_id]);
  const [readingResult, linkedReadingsResult] = await Promise.all([
    bibFilter && matchingPerson
      ? supabase.from("timing_entry_audit").select("id,participant_id,after_entry,created_at").eq("event_id", id).eq("participant_id", matchingPerson.id).eq("stage", "finish").eq("action", "rfid_accepted").order("created_at", { ascending: false }).limit(100)
      : Promise.resolve({ data: [], error: null }),
    linkedReadingIds.length
      ? supabase.from("timing_entry_audit").select("id,participant_id,after_entry,created_at").eq("event_id", id).in("id", linkedReadingIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const readings = readingResult.data ?? [];
  const linkedReadings = linkedReadingsResult.data ?? [];
  const name = (participantId: string | null) => {
    const person = participantId ? people.get(participantId) : null;
    return person ? `${person.bib ?? "Sin dorsal"} · ${person.first_name} ${person.last_name ?? ""}` : "Sin asociación";
  };
  const readingLabel = (reading: (typeof linkedReadings)[number]) => {
    const person = people.get(reading.participant_id);
    const bib = person?.bib ? `#${person.bib}` : "Sin dorsal";
    const participantName = person ? `${person.first_name} ${person.last_name ?? ""}`.trim() : "Corredor desconocido";
    return `${bib} · ${participantName} · ${formatDateTime(reading.after_entry?.captured_at ?? reading.created_at, event.timezone)}`;
  };
  const locked = ["prepared", "active"].includes(event.local_operation_status);
  const photoPageHref = (nextPage: number) => {
    const params = new URLSearchParams({ page: String(nextPage) });
    if (bibFilter) params.set("reading_bib", bibFilter);
    if (assignmentFilter !== "all") params.set("assignment", assignmentFilter);
    return `?${params.toString()}`;
  };
  return <>
    <Link className="back-link" href={`/admin/events/${id}`}>← Volver al evento</Link>
    <div className="event-title-row"><div><p className="eyebrow">EVIDENCIA FOTOGRÁFICA</p><h1>{event.name}</h1><p>Revisa cada captura y selecciona la evidencia que puede mostrarse en el podio.</p></div></div>
    {query.ok && <p className="notice" role="status">{query.ok}</p>}
    {query.error && <p className="notice error" role="alert">{query.error}</p>}
    {locked && <p className="notice">La operación local conserva la autoridad sobre este evento; la revisión está bloqueada.</p>}
    {(photoResult.error || peopleResult.error || readingResult.error || linkedReadingsResult.error) && <p className="notice error">No se pudieron cargar las fotografías o los datos de revisión. Comprueba que la migración esté aplicada.</p>}
    <form method="get" className="row-actions photo-reading-search">
      <label>Buscar lecturas de llegada por dorsal <input name="reading_bib" defaultValue={bibFilter} placeholder="Escribe el dorsal exacto" /></label>
      <label>Capturas
        <select name="assignment" defaultValue={assignmentFilter}>
          <option value="all">Todas</option>
          <option value="unassigned">Sin asignar</option>
          <option value="reading">Con lectura RFID</option>
          <option value="bib">Asignadas por dorsal</option>
        </select>
      </label>
      <button className="button button-quiet button-small">Buscar</button>
      {(bibFilter || assignmentFilter !== "all") && <Link href="?">Limpiar filtros</Link>}
    </form>
    {bibFilter && (!matchingPerson || readings.length === 0) && <p className="muted">No hay lecturas de llegada aceptadas para ese dorsal.</p>}
    {!photos.length && !photoResult.error && <p className="notice">{assignmentFilter === "all" && !bibFilter ? "No hay capturas en esta página." : "No hay capturas que coincidan con estos filtros."}</p>}
    {photos.slice(0, 25).map((photo) => {
      const currentReading = linkedReadings.find((reading) => reading.id === photo.rfid_audit_id);
      const existingBib = photo.participant_id ? people.get(photo.participant_id)?.bib ?? "" : "";
      return <section className="panel photo-review" key={photo.id}>
        <div className="photo-review-image"><a href={`/api/photo-evidence/${photo.id}`} target="_blank" rel="noreferrer"><img src={`/api/photo-evidence/${photo.id}`} alt="Captura de llegada" loading="lazy" /></a></div>
        <div className="photo-review-details">
          <div className="photo-review-summary">
            <p><strong>Capturada:</strong> {formatDateTime(photo.captured_at, event.timezone)}</p>
            <p><strong>Corredor:</strong> {name(photo.participant_id)}</p>
            <p><strong>Estado:</strong> {photo.published ? "Publicada en el podio" : "Pendiente de publicación"}</p>
            <a className="download-link" href={`/api/photo-evidence/${photo.id}/original`}>Descargar original</a>
          </div>
          <details className="photo-review-metadata">
            <summary>Detalles técnicos</summary>
            <p><strong>Recibida:</strong> {formatDateTime(photo.received_at, event.timezone)}<br /><strong>Dispositivo:</strong> {photo.device_id}<br /><strong>ID de captura:</strong> {photo.capture_id}<br /><strong>ID de foto:</strong> {photo.id}</p>
          </details>
          <form action={reviewPhoto} className="photo-review-form">
            <input type="hidden" name="event_id" value={id} /><input type="hidden" name="photo_id" value={photo.id} />
            <label>Lectura de llegada
              <select name="reading_id" defaultValue={photo.rfid_audit_id ? String(photo.rfid_audit_id) : ""} disabled={locked}>
                <option value="">Sin lectura (asignar por dorsal)</option>
                {currentReading && !readings.some((reading) => reading.id === currentReading.id) && <option value={String(currentReading.id)}>{readingLabel(currentReading)} · actual</option>}
                {readings.map((reading) => <option key={reading.id} value={String(reading.id)}>{readingLabel(reading)}</option>)}
              </select>
            </label>
            <label>O asignar por dorsal <input name="bib" defaultValue={photo.rfid_audit_id ? "" : existingBib} disabled={locked} placeholder="Dorsal exacto" /></label>
            <label><input type="checkbox" name="publish" defaultChecked={photo.published} disabled={locked} /> Mostrar en el podio</label>
            <small>Busca arriba por dorsal para ver sus lecturas. Si completas ambos campos, deben corresponder al mismo corredor. Para quitar la asociación, deja ambos vacíos y desmarca la publicación.</small>
            <button className="button button-dark button-small" disabled={locked}>Guardar revisión</button>
          </form>
          {photo.participant_id && <form action={photoManualFinish} className="photo-review-form">
            <input type="hidden" name="event_id" value={id} /><input type="hidden" name="photo_id" value={photo.id} />
            <label>Motivo de llegada manual <input name="reason" minLength={3} maxLength={200} required disabled={locked} /></label>
            <small>Usa la hora de captura y reemplaza la llegada vigente, si existe.</small>
            <button className="button button-quiet button-small" disabled={locked}>Registrar llegada con esta foto</button>
          </form>}
          <DeletePhotoButton eventId={id} photoId={photo.id} disabled={locked} />
        </div>
      </section>;
    })}
    <nav className="row-actions" aria-label="Páginas de fotografías">{page > 1 && <Link href={photoPageHref(page - 1)}>← Anterior</Link>}<span>Página {page}</span>{photos.length > 25 && <Link href={photoPageHref(page + 1)}>Siguiente →</Link>}</nav>
  </>;
}
