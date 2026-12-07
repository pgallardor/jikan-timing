import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return new Response(null, { status: 404 });
  const supabase = await createClient();
  const { data: photo, error } = await supabase.from("photo_evidence").select("original_path").eq("id", id).maybeSingle();
  if (error || !photo) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const { data: file, error: storageError } = await supabase.storage.from("photo-evidence").download(photo.original_path);
  if (storageError || !file) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(file, { headers: { "Content-Type": file.type || "application/octet-stream", "Content-Disposition": "attachment; filename=original", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}
