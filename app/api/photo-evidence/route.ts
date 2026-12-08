import { createHash } from "node:crypto";
import sharp from "sharp";
import { bearerToken, createBearerClient } from "@/lib/supabase/bearer";

export const runtime = "nodejs";
const MAX_BYTES = 20 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const reply = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const token = bearerToken(request);
  if (!token) return reply(401, "Se necesita una sesión del propietario del evento.");
  const supabase = createBearerClient(token);
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  if (authError || !user) return reply(401, "Sesión inválida o vencida.");
  const length = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length <= 0) return reply(411, "Se requiere Content-Length.");
  if (length > MAX_BYTES + 65536) return reply(413, "La imagen supera 20 MiB.");
  let form: FormData;
  try { form = await request.formData(); } catch { return reply(400, "Se requiere multipart/form-data."); }
  const eventId = String(form.get("event_id") ?? "").trim().toLowerCase();
  const deviceId = String(form.get("device_id") ?? "").trim();
  const captureId = String(form.get("capture_id") ?? "").trim();
  const captured = String(form.get("captured_at_utc") ?? "").trim();
  const file = form.get("image_file");
  if (!UUID.test(eventId) || !deviceId || deviceId.length > 200 || !captureId || captureId.length > 200 ||
      !UTC.test(captured) || Number.isNaN(Date.parse(captured)) || !(file instanceof File) || !file.size || file.size > MAX_BYTES) {
    return reply(400, "Campos inválidos: revisa evento, dispositivo, captura, hora UTC e imagen (máximo 20 MiB).");
  }
  const { data: event, error: eventError } = await supabase.from("events").select("id,status,local_operation_status").eq("id", eventId).maybeSingle();
  if (eventError) return reply(503, "No se pudo consultar el evento.");
  if (!event) return reply(404, "Evento no encontrado o sin permiso.");
  const canonicalCapture = captured.replace(/(?:\.(\d{1,3}))?Z$/, (_match, fraction: string | undefined) => `.${(fraction ?? "").padEnd(3, "0")}Z`);
  if (new Date(captured).toISOString() !== canonicalCapture) return reply(400, "La fecha de captura UTC no existe.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const contentHash = sha256(bytes);
  const capturedAt = new Date(captured).toISOString();
  const { data: existing, error: lookupError } = await supabase.from("photo_evidence")
    .select("id,captured_at,content_sha256").eq("event_id", eventId).eq("device_id", deviceId).eq("capture_id", captureId).maybeSingle();
  if (lookupError) return reply(503, "No se pudo consultar la captura.");
  if (existing) {
    if (existing.content_sha256 !== contentHash || new Date(existing.captured_at).toISOString() !== capturedAt) return reply(409, "La captura ya existe con datos diferentes.");
    return Response.json({ id: existing.id, status: "already_received" }, { headers: { "Cache-Control": "no-store" } });
  }
  if (event.status !== "open" || ["prepared", "active"].includes(event.local_operation_status)) return reply(409, "El evento no permite recibir fotografías.");
  let normalized: Buffer;
  let mime: string;
  try {
    const image = sharp(bytes, { limitInputPixels: 40_000_000, animated: false });
    const metadata = await image.metadata();
    const supported: Record<string, string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
    mime = supported[metadata.format ?? ""];
    if (!mime || (metadata.pages ?? 1) !== 1) return reply(415, "Usa una imagen JPEG, PNG o WebP sin animación.");
    normalized = await image.rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  } catch { return reply(415, "La imagen no es válida o es demasiado grande."); }
  const identity = sha256(JSON.stringify([eventId, deviceId, captureId]));
  const originalPath = `${eventId}/${identity}/original`;
  const displayPath = `${eventId}/${identity}/display.jpg`;
  const bucket = supabase.storage.from("photo-evidence");
  const originalUpload = await bucket.upload(originalPath, bytes, { contentType: mime, upsert: false });
  if (originalUpload.error) {
    const existingFile = await bucket.download(originalPath);
    if (existingFile.error || !existingFile.data) return reply(503, "No se pudo guardar el original.");
    if (sha256(Buffer.from(await existingFile.data.arrayBuffer())) !== contentHash) return reply(409, "La captura ya tiene otra imagen.");
  }
  const displayUpload = await bucket.upload(displayPath, normalized, { contentType: "image/jpeg", upsert: false });
  if (displayUpload.error) {
    const existingFile = await bucket.download(displayPath);
    if (existingFile.error || !existingFile.data) return reply(503, "No se pudo guardar la copia de visualización.");
  }
  const { data: id, error } = await supabase.rpc("register_photo_evidence", {
    p_event_id: eventId, p_device_id: deviceId, p_capture_id: captureId, p_captured_at: capturedAt,
    p_original_path: originalPath, p_display_path: displayPath, p_sha256: contentHash,
  });
  if (error) return reply(error.code === "23505" ? 409 : 503, error.message);
  return Response.json({ id, status: "received" }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
