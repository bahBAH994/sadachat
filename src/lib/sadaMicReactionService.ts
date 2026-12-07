import { supabase } from './supabase';

export interface MicReaction {
  id: string;
  name: string;
  imageUrl: string;
  isActive: boolean;
  createdAt: string;
}

const STORE_ASSETS_BUCKET = 'store-assets';

function mapMicReaction(row: Record<string, unknown>): MicReaction {
  return {
    id: String(row.id),
    name: String(row.name),
    imageUrl: String(row.image_url),
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
  };
}

export async function getMicReactions(activeOnly = false): Promise<MicReaction[]> {
  let query = supabase
    .from('sada_mic_reactions')
    .select('id, name, image_url, is_active, created_at')
    .order('created_at', { ascending: false });
  if (activeOnly) query = query.eq('is_active', true);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data || []).map((row) => mapMicReaction(row as Record<string, unknown>));
}

export async function addMicReaction(name: string, file: File): Promise<MicReaction> {
  const supportedType = ['image/gif', 'image/webp', 'image/apng', 'image/png'].includes(
    file.type.toLowerCase()
  );
  const supportedExtension = /\.(gif|webp|apng|png)$/i.test(file.name);
  if (!supportedType && !supportedExtension) {
    throw new Error('اختر ملف GIF أو WebP متحركاً أو APNG.');
  }
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 100) {
    throw new Error('أدخل اسماً من حرف إلى 100 حرف.');
  }

  const id = crypto.randomUUID();
  const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `mic-reactions/${id}/${safeFileName}`;
  const storage = supabase.storage.from(STORE_ASSETS_BUCKET);
  const { error: uploadError } = await storage.upload(storagePath, file, {
    contentType: file.type || undefined,
    upsert: false,
  });
  if (uploadError) throw new Error(uploadError.message);

  const { data: publicUrl } = storage.getPublicUrl(storagePath);
  const { data, error } = await supabase
    .from('sada_mic_reactions')
    .insert({ id, name: cleanName, image_url: publicUrl.publicUrl })
    .select('id, name, image_url, is_active, created_at')
    .single();
  if (error) {
    const { error: cleanupError } = await storage.remove([storagePath]);
    if (cleanupError) {
      console.error('Unable to remove uploaded mic reaction after insert failed:', cleanupError);
    }
    throw new Error(error.message);
  }
  return mapMicReaction(data as Record<string, unknown>);
}

export async function setMicReactionActive(id: string, isActive: boolean): Promise<void> {
  const { data, error } = await supabase
    .from('sada_mic_reactions')
    .update({ is_active: isActive })
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('الإيموجي غير موجود أو لا تملك صلاحية إدارته.');
}

export async function deleteMicReaction(id: string): Promise<void> {
  const { data: reaction, error: loadError } = await supabase
    .from('sada_mic_reactions')
    .select('image_url')
    .eq('id', id)
    .maybeSingle();
  if (loadError) throw new Error(loadError.message);
  if (!reaction) throw new Error('الإيموجي التفاعلي غير موجود.');

  const { data: deletedReaction, error: deleteError } = await supabase
    .from('sada_mic_reactions')
    .delete()
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (deleteError) throw new Error(deleteError.message);
  if (!deletedReaction) throw new Error('لا تملك صلاحية حذف هذا الإيموجي.');

  const publicUrl = supabase.storage.from(STORE_ASSETS_BUCKET).getPublicUrl(
    `mic-reactions/${id}`
  ).data.publicUrl;
  const imageUrl = String(reaction.image_url);
  if (!imageUrl.startsWith(publicUrl)) return;

  const { data: files, error: listError } = await supabase.storage
    .from(STORE_ASSETS_BUCKET)
    .list(`mic-reactions/${id}`);
  if (listError) throw new Error(`حُذف الإيموجي، لكن تعذّر تحميل ملفاته: ${listError.message}`);
  const paths = (files || []).map((file) => `mic-reactions/${id}/${file.name}`);
  if (!paths.length) return;
  const { error: storageError } = await supabase.storage.from(STORE_ASSETS_BUCKET).remove(paths);
  if (storageError) throw new Error(`حُذف الإيموجي، لكن تعذّر حذف ملفه: ${storageError.message}`);
}
