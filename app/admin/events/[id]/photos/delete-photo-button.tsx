"use client";

import { deletePhoto } from "./actions";

export default function DeletePhotoButton({ eventId, photoId, disabled }: { eventId: string; photoId: string; disabled: boolean }) {
  return <form
    action={deletePhoto}
    className="photo-delete-form"
    onSubmit={(event) => {
      if (!window.confirm("¿Eliminar esta captura y sus archivos? Esta acción no se puede deshacer.")) event.preventDefault();
    }}
  >
    <input type="hidden" name="event_id" value={eventId} />
    <input type="hidden" name="photo_id" value={photoId} />
    <button type="submit" className="button button-small photo-delete-button" disabled={disabled}>Eliminar captura</button>
  </form>;
}
