"use client";

/* eslint-disable @next/next/no-img-element -- The image route enforces current publication permissions. */

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatDuration, formatDurationWithMilliseconds } from "@/lib/format";
import { normalizeDistance } from "@/lib/participant-category";

type PublicStandingRow = {
  participant_name: string | null;
  photo_id: string | null;
  bib: string | null;
  category: string | null;
  category_key: string | null;
  distance: string | null;
  sex: string | null;
  result_status: string | null;
  elapsed_seconds: number | null;
  overall_place: number | null;
  category_place: number | null;
};

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es-CL");
}

const UNCATEGORIZED = "__uncategorized__";
const NO_DISTANCE = "Sin distancia";
const SEX_ORDER = ["F", "M", "otro", "no_informado", ""];

function sexLabel(value: string | null) {
  if (value === "F") return "Damas";
  if (value === "M") return "Varones";
  if (value === "otro") return "Otro";
  if (value === "no_informado") return "No informado";
  return "Sin sexo";
}

function raceGroupKey(distance: string | null, sex: string | null) {
  return JSON.stringify([distance ?? "", sex ?? ""]);
}

type PreviewPosition = { left: number; top: number };

const PREVIEW_WIDTH = 112;
const PREVIEW_HEIGHT = 84;

function getPreviewPosition(rect: DOMRect): PreviewPosition {
  const gap = 10;
  const margin = 8;
  const right = rect.right + gap;
  const left = right + PREVIEW_WIDTH <= window.innerWidth - margin
    ? right
    : Math.max(margin, rect.left - PREVIEW_WIDTH - gap);
  const maxTop = Math.max(margin, window.innerHeight - PREVIEW_HEIGHT - margin);
  const top = Math.min(Math.max(margin, rect.top + (rect.height - PREVIEW_HEIGHT) / 2), maxTop);
  return { left, top };
}

function StandingPhotoPreview({ name, photoId }: { name: string; photoId: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewPosition, setPreviewPosition] = useState<PreviewPosition | null>(null);
  const imageUrl = `/api/photo-evidence/${photoId}`;

  function cancelPreviewClose() {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  function showPreview(button: HTMLButtonElement) {
    cancelPreviewClose();
    setPreviewPosition(getPreviewPosition(button.getBoundingClientRect()));
    setPreviewOpen(true);
  }

  function schedulePreviewClose() {
    cancelPreviewClose();
    closeTimerRef.current = window.setTimeout(() => {
      setPreviewOpen(false);
      setPreviewPosition(null);
      closeTimerRef.current = null;
    }, 140);
  }

  function openFullImage() {
    cancelPreviewClose();
    setPreviewOpen(false);
    setPreviewPosition(null);
    dialogRef.current?.showModal();
  }

  useEffect(() => {
    if (!previewOpen) return;
    const reposition = () => {
      if (buttonRef.current) setPreviewPosition(getPreviewPosition(buttonRef.current.getBoundingClientRect()));
    };
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [previewOpen]);

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
  }, []);

  const floatingPreview = previewOpen && previewPosition && typeof document !== "undefined"
    ? createPortal(
      <div
        className="standing-photo-thumbnail"
        style={previewPosition}
        aria-hidden="true"
        onPointerEnter={cancelPreviewClose}
        onPointerLeave={schedulePreviewClose}
        onClick={openFullImage}
      >
        <img src={imageUrl} alt="" loading="lazy" decoding="async" />
      </div>,
      document.body,
    )
    : null;

  return <>
    <button
      ref={buttonRef}
      type="button"
      className="standing-photo-name"
      aria-label={`Ver fotografía de llegada de ${name}`}
      aria-haspopup="dialog"
      onPointerEnter={(event) => showPreview(event.currentTarget)}
      onPointerLeave={schedulePreviewClose}
      onFocus={(event) => showPreview(event.currentTarget)}
      onBlur={schedulePreviewClose}
      onClick={openFullImage}
    >
      {name}
    </button>
    {floatingPreview}
    <dialog
      ref={dialogRef}
      className="standing-photo-lightbox"
      aria-label={`Fotografía de llegada de ${name}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      <button
        type="button"
        className="standing-photo-close"
        aria-label="Cerrar fotografía"
        onClick={() => dialogRef.current?.close()}
      >×</button>
      <img src={imageUrl} alt={`Fotografía de llegada de ${name}`} loading="lazy" decoding="async" />
    </dialog>
  </>;
}

export default function PublicStandingTable({ participants }: { participants: PublicStandingRow[] }) {
  const [query, setQuery] = useState("");
  const [selectedRaceGroup, setSelectedRaceGroup] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const raceGroups = useMemo(() => {
    const groups = new Map<string, { distance: string; sex: string; key: string }>();
    for (const person of participants) {
      const distance = normalizeDistance(person.distance ?? "") ?? "";
      const sex = person.sex ?? "";
      const key = raceGroupKey(distance, sex);
      groups.set(key, { distance, sex, key });
    }

    return [...groups.values()].sort((left, right) => {
      const distanceOrder = (left.distance || NO_DISTANCE).localeCompare(right.distance || NO_DISTANCE, "es-CL", { sensitivity: "base", numeric: true });
      return distanceOrder || SEX_ORDER.indexOf(left.sex) - SEX_ORDER.indexOf(right.sex);
    });
  }, [participants]);
  const selectedGroup = raceGroups.find((group) => group.key === selectedRaceGroup);
  const categoryParticipants = selectedGroup
    ? participants.filter((person) => raceGroupKey(normalizeDistance(person.distance ?? ""), person.sex) === selectedGroup.key)
    : participants;
  const categories = useMemo(() => [...new Map(categoryParticipants.filter((p) => p.category_key).map((p) => [p.category_key!, { key:p.category_key!, label:p.category ?? "Categoría" }])).values()].sort((a,b) => a.label.localeCompare(b.label,"es-CL")), [categoryParticipants]);
  const hasUncategorized = categoryParticipants.some((p) => !p.category_key);
  const filtered = useMemo(() => {
    const needle = normalize(query.trim());
    return participants.filter((person) => {
      if (selectedRaceGroup && raceGroupKey(normalizeDistance(person.distance ?? ""), person.sex) !== selectedRaceGroup) return false;
      if (selectedCategory === UNCATEGORIZED && person.category_key) return false;
      if (selectedCategory && selectedCategory !== UNCATEGORIZED && person.category_key !== selectedCategory) return false;
      if (!needle) return true;
      return normalize([
        person.participant_name,
        person.bib,
        person.category,
      ].filter(Boolean).join(" ")).includes(needle);
    });
  }, [participants, query, selectedRaceGroup, selectedCategory]);
  const hasActiveFilters = Boolean(query.trim() || selectedRaceGroup || selectedCategory);

  return <>
    <div className="standing-tools">
      <label className="standing-search">
        <span>Buscar por nombre o apellido</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Nombre o apellido, dorsal o categoría"
          aria-label="Buscar por nombre o apellido, dorsal o categoría"
        />
      </label>
      <label className="standing-distance-filter">
        <span>Filtrar distancia y sexo</span>
        <select value={selectedRaceGroup} onChange={(event) => { setSelectedRaceGroup(event.target.value); setSelectedCategory(""); }} aria-label="Filtrar por distancia y sexo">
          <option value="">Todas las distancias y sexos</option>
          {raceGroups.map((group) => <option key={group.key} value={group.key}>{group.distance || NO_DISTANCE} · {sexLabel(group.sex || null)}</option>)}
        </select>
      </label>
      <label className="standing-category-filter">
        <span>Filtrar subcategoría</span>
        <select value={selectedCategory} onChange={(event) => setSelectedCategory(event.target.value)} aria-label="Filtrar por subcategoría">
          <option value="">Todas las subcategorías</option>
          {categories.map((category) => <option key={category.key} value={category.key}>{category.label}</option>)}
          {hasUncategorized && <option value={UNCATEGORIZED}>Sin subcategoría</option>}
        </select>
      </label>
      <span className="standing-count" aria-live="polite">{filtered.length} de {participants.length} corredores</span>
    </div>

    {filtered.length ? <div className="table-wrap standing-table-wrap">
      <table className="data-table standing-table">
        <thead><tr><th>General</th><th>Dorsal</th><th>Corredor</th><th>Distancia</th><th>Sexo</th><th>Categoría</th><th>Estado</th><th>Tiempo</th></tr></thead>
        <tbody>{filtered.map((person, index) => <tr key={person.bib ?? `${person.participant_name ?? "corredor"}-${index}`}>
          <td className="bib-cell">{person.overall_place ?? "—"}{person.category && person.category_place ? <small>Cat. {person.category_place}</small> : null}</td>
          <td>{person.bib || "—"}</td>
          <td className="person-cell">{person.photo_id
            ? <StandingPhotoPreview name={person.participant_name || "Participante"} photoId={person.photo_id} />
            : <strong>{person.participant_name || "Participante"}</strong>}</td>
          <td>{normalizeDistance(person.distance ?? "") || "—"}</td>
          <td>{sexLabel(person.sex)}</td>
          <td>{person.category || "—"}</td>
          <td><span className={"result-tag " + (person.result_status === "FINALIZÓ" ? "result-finalizó" : person.result_status === "EN CARRERA" ? "result-en-carrera" : person.result_status === "DNF" ? "result-dnf" : "")}>{person.result_status}</span></td>
          <td className="bib-cell">{person.result_status === "DNF" || person.elapsed_seconds == null ? "—" : <span className="precise-time" title={`Tiempo preciso: ${formatDurationWithMilliseconds(person.elapsed_seconds)}`}>{formatDuration(person.elapsed_seconds)}</span>}</td>
        </tr>)}</tbody>
      </table>
    </div> : <div className="empty-state standing-empty">
      <span className="empty-icon">CR</span>
      <h3>{hasActiveFilters ? "No encontramos corredores" : "La nómina todavía no está cargada"}</h3>
      <p>{hasActiveFilters ? "Prueba con otra búsqueda o cambia los filtros de distancia, sexo y subcategoría." : "Pulsa Actualizar para consultar de nuevo cuando la organización añada corredores o marcas."}</p>
    </div>}
  </>;
}
