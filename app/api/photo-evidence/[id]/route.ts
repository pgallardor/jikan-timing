import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return new Response(null, { status: 404 });
  const supabase = await createClient();
  const { data: path, error } = await supabase.rpc("visible_photo_path", { p_photo_id: id });
  if (error || !path) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const { data: file, error: storageError } = await supabase.storage.from("photo-evidence").download(path);
  if (storageError || !file) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(file, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}
