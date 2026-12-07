// The invitation's own images (owner, 7 Dec 2026): sponsors' and suppliers' logos for the "בתודה ל…" row, and extra
// photographs, kept in the public Storage bucket `marketing` (migration 20261106003200_marketing_bucket.sql). Only
// admins and coordinators list and upload; the files are public by path because the invitation is published anyway.
//
// Every image drawn on the canvas is fetched as a blob first and drawn from a blob: URL. A cross-origin <img> would
// "taint" the canvas and the PNG download would fail; a blob from fetch() (allowed by connect-src) does not, and the
// CSP's img-src already allows blob:. People's photos (bucket `people`) are loaded the same way.
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { supabase, personPhotoUrl } from '@/lib/supabase';

export const MARKETING_BUCKET = 'marketing';
export type MarketingKind = 'logos' | 'photos';
export type MarketingFile = { path: string; kind: MarketingKind; created_at: string };

const publicUrl = (path: string) => supabase.storage.from(MARKETING_BUCKET).getPublicUrl(path).data.publicUrl;

/** An image as a blob: URL (revoke when done), so the canvas it is drawn on stays exportable. */
export async function blobUrl(url: string): Promise<string> {
  const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!r.ok) throw new Error(`image ${r.status}`);
  return URL.createObjectURL(await r.blob());
}
export const marketingImageUrl = (path: string) => blobUrl(publicUrl(path));
export const personImageUrl = (photoPath: string) => blobUrl(personPhotoUrl(photoPath));

/** The library: every logo and photograph, newest first. */
export const useMarketingFiles = () =>
  useQuery({
    queryKey: ['marketing-files'],
    queryFn: async (): Promise<MarketingFile[]> => {
      const out: MarketingFile[] = [];
      for (const kind of ['logos', 'photos'] as MarketingKind[]) {
        const { data, error } = await supabase.storage.from(MARKETING_BUCKET).list(kind, { limit: 200, sortBy: { column: 'created_at', order: 'desc' } });
        if (error) throw error;
        for (const f of data ?? []) if (f.name && !f.name.startsWith('.')) out.push({ path: `${kind}/${f.name}`, kind, created_at: f.created_at ?? '' });
      }
      return out;
    },
    staleTime: 60_000,
  });

export class ImageError extends Error {}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * Logos: trimmed to at most 800px wide (kept as PNG, transparency included). Photographs: at most 1600px on the long
 * side, WebP where the browser writes it, else JPEG. Nothing larger than 5 MB is sent.
 */
export async function prepareImage(file: File, kind: MarketingKind): Promise<{ blob: Blob; ext: 'png' | 'webp' | 'jpg' }> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new ImageError('צריך קובץ תמונה מסוג JPG, PNG או WebP.');
  let img: ImageBitmap;
  try {
    img = await createImageBitmap(file);
  } catch {
    throw new ImageError('לא הצלחנו לקרוא את הקובץ.');
  }
  const max = kind === 'logos' ? 800 : 1600;
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ImageError('הדפדפן לא הצליח לעבד את התמונה.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  let blob: Blob | null;
  let ext: 'png' | 'webp' | 'jpg';
  if (kind === 'logos') {
    blob = await toBlob(canvas, 'image/png');
    ext = 'png';
  } else {
    blob = await toBlob(canvas, 'image/webp', 0.86);
    ext = 'webp';
    if (!blob || blob.type !== 'image/webp') { blob = await toBlob(canvas, 'image/jpeg', 0.86); ext = 'jpg'; }
  }
  if (!blob) throw new ImageError('הדפדפן לא הצליח לשמור את התמונה.');
  if (blob.size > 5 * 1024 * 1024) throw new ImageError('התמונה גדולה מדי גם אחרי כיווץ. אפשר לנסות קובץ קטן יותר.');
  return { blob, ext };
}

export function useUploadMarketing() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, kind }: { file: File; kind: MarketingKind }) => {
      const { blob, ext } = await prepareImage(file, kind);
      const path = `${kind}/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from(MARKETING_BUCKET).upload(path, blob, {
        contentType: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg',
        cacheControl: '31536000',
        upsert: false,
      });
      if (error) throw error;
      return path;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['marketing-files'] }),
  });
}

export function useDeleteMarketing() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (path: string) => {
      const { error } = await supabase.storage.from(MARKETING_BUCKET).remove([path]);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['marketing-files'] }),
  });
}
