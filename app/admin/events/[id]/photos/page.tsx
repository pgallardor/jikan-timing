/* eslint-disable @next/next/no-img-element -- Direct requests preserve access to private photos. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { photoManualFinish, reviewPhoto } from "./actions";
import DeletePhotoButton from "./delete-photo-button";

export default async function PhotosPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string; assignment?: string; ok?: string; error?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const page = Math.max(1, Math.min(100000, Number.parseInt(query.page ?? "1", 10) || 1));
  const supabase = await createClient();
  const assignmentFilter = ["unassigned", "assigned"].includes(query.assignment ?? "") ? query.assignment as "unassigned" | "assigned" : "all";
  let photoQuery = supabase.from("photo_evidence").select("id,captured_at,received_at,device_id,capture_id,participant_id").eq("event_id", id);
  if (assignmentFilter === "unassigned") photoQuery = photoQuery.is("participant_id", null);
  if (assignmentFilter === "assigned") photoQuery = photoQuery.not("participant_id", "is", null);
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
  const participantIds = [...new Set(photos.flatMap((photo) => photo.participant_id ? [photo.participant_id] : []))];
  const finishesResult = participantIds.length
    ? await supabase.from("timing_entries").select("participant_id,captured_at,origin").eq("event_id", id).eq("stage", "finish").in("participant_id", participantIds)
    : { data: [], error: null };
  const finishes = new Map((finishesResult.data ?? []).map((finish) => [finish.participant_id, finish]));
  const name = (participantId: string | null) => {
    const person = participantId ? people.get(participantId) : null;
    return person ? `${person.bib ?? "Sin dorsal"} · ${person.first_name} ${person.last_name ?? ""}` : "Sin asociación";
  };
  const locked = ["prepared", "active"].includes(event.local_operation_status);
  const photoPageHref = (nextPage: number) => {
    const params = new URLSearchParams({ page: String(nextPage) });
    if (assignmentFilter !== "all") params.set("assignment", assignmentFilter);
    return `?${params.toString()}`;
  };
  return <>
    <Link className="back-link" href={`/admin/events/${id}`}>← Volver al evento</Link>
    <div className="event-title-row"><div><p className="eyebrow">EVIDENCIA FOTOGRÁFICA</p><h1>{event.name}</h1><p>Asocia cada captura a un dorsal. Si queda entre los tres primeros de la general o de su categoría, la foto aparecerá automáticamente en ese podio.</p></div></div>
    {query.ok && <p className="notice" role="status">{query.ok}</p>}
    {query.error && <p className="notice error" role="alert">{query.error}</p>}
    {locked && <p className="notice">La operación local conserva la autoridad sobre este evento; la revisión está bloqueada.</p>}
    {(photoResult.error || peopleResult.error || finishesResult.error) && <p className="notice error">No se pudieron cargar las fotografías o los datos de revisión. Comprueba que la migración esté aplicada.</p>}
    <form method="get" className="row-actions photo-assignment-filter">
      <label>Capturas
        <select name="assignment" defaultValue={assignmentFilter}>
          <option value="all">Todas</option>
          <option value="unassigned">Sin dorsal asignado</option>
          <option value="assigned">Con dorsal asignado</option>
        </select>
      </label>
      <button className="button button-quiet button-small">Buscar</button>
      {assignmentFilter !== "all" && <Link href="?">Limpiar filtro</Link>}
    </form>
    {!photos.length && !photoResult.error && <p className="notice">{assignmentFilter === "all" ? "No hay capturas en esta página." : "No hay capturas que coincidan con este filtro."}</p>}
    {photos.slice(0, 25).map((photo) => {
      const existingBib = photo.participant_id ? people.get(photo.participant_id)?.bib ?? "" : "";
      const currentFinish = photo.participant_id ? finishes.get(photo.participant_id) : undefined;
      return <section className="panel photo-review" key={photo.id}>
        <div className="photo-review-image"><a href={`/api/photo-evidence/${photo.id}`} target="_blank" rel="noreferrer"><img src={`/api/photo-evidence/${photo.id}`} alt="Captura de llegada" loading="lazy" /></a></div>
        <div className="photo-review-details">
          <div className="photo-review-summary">
            <p><strong>Capturada:</strong> {formatDateTime(photo.captured_at, event.timezone)}</p>
            <p><strong>Corredor:</strong> {name(photo.participant_id)}</p>
            {currentFinish && <p><strong>Llegada:</strong> {currentFinish.origin === "manual" ? "Manual (final)" : "RFID"} · {formatDateTime(currentFinish.captured_at, event.timezone)}</p>}
            <p><strong>Podio:</strong> {photo.participant_id ? "Automático si queda entre los tres primeros de la general o su categoría" : "Asigna un dorsal para incluirla"}</p>
            <a className="download-link" href={`/api/photo-evidence/${photo.id}/original`}>Descargar original</a>
          </div>
          <details className="photo-review-metadata">
            <summary>Detalles técnicos</summary>
            <p><strong>Recibida:</strong> {formatDateTime(photo.received_at, event.timezone)}<br /><strong>Dispositivo:</strong> {photo.device_id}<br /><strong>ID de captura:</strong> {photo.capture_id}<br /><strong>ID de foto:</strong> {photo.id}</p>
          </details>
          <form action={reviewPhoto} className="photo-review-form">
            <input type="hidden" name="event_id" value={id} /><input type="hidden" name="photo_id" value={photo.id} />
            <label>Dorsal del corredor <input name="bib" defaultValue={existingBib} disabled={locked} placeholder="Dorsal exacto" /></label>
            <small>La foto queda habilitada automáticamente para ambos podios al guardar el dorsal. Para quitar la asociación, deja el dorsal vacío y guarda.</small>
            <button className="button button-dark button-small" disabled={locked}>Guardar revisión</button>
          </form>
          {photo.participant_id && !currentFinish && <p className="notice warning" role="status">Sin llegada registrada: este dorsal aún no tiene lectura RFID ni manual. Registra la llegada usando esta foto.</p>}
          {photo.participant_id && currentFinish?.origin === "manual" && <p className="notice">La llegada manual es final y tiene prioridad. Para corregirla, usa la edición manual de tiempos.</p>}
          {photo.participant_id && <form action={photoManualFinish} className="photo-review-form">
            <input type="hidden" name="event_id" value={id} /><input type="hidden" name="photo_id" value={photo.id} />
            <label>Motivo de llegada manual <input name="reason" minLength={3} maxLength={200} required disabled={locked} /></label>
            <small>{currentFinish?.origin === "manual" ? "La llegada manual vigente no se puede reemplazar desde esta captura." : "Usa la hora de captura; puede corregir una llegada RFID vigente."}</small>
            <button className="button button-quiet button-small" disabled={locked || currentFinish?.origin === "manual"}>Registrar llegada con esta foto</button>
          </form>}
          <DeletePhotoButton eventId={id} photoId={photo.id} disabled={locked} />
        </div>
      </section>;
    })}
    <nav className="row-actions" aria-label="Páginas de fotografías">{page > 1 && <Link href={photoPageHref(page - 1)}>← Anterior</Link>}<span>Página {page}</span>{photos.length > 25 && <Link href={photoPageHref(page + 1)}>Siguiente →</Link>}</nav>
  </>;
}
