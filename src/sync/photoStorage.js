import { getLocalPhoto } from './photoCache.js';

const PHOTO_BUCKET = 'postcard-photos';
export const PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'];

export const cloudNotebook = (destinations) => destinations.map((destination) => ({
  ...destination,
  photos: (destination.photos || []).filter((photo) => !photo.localOnly).map(({ url, dataUrl, localPhotoId, ...photo }) => photo)
}));

export function retainLocalPhotoCache(local, remote) {
  const localPhotos = new Map((local || []).flatMap((destination) => (destination.photos || []).map((photo) => [photo.id, photo])));
  const localOnlyByDestination = new Map((local || []).map((destination) => [
    destination.id,
    (destination.photos || []).filter((photo) => photo.localOnly)
  ]));
  return remote.map((destination) => ({
    ...destination,
    photos: [
      ...(destination.photos || []).map((photo) => {
        const cached = localPhotos.get(photo.id);
        return cached?.localPhotoId
          ? { ...photo, localPhotoId: cached.localPhotoId, url: cached.url || photo.url }
          : photo;
      }),
      ...(localOnlyByDestination.get(destination.id) || [])
    ]
  }));
}

function dataUrlToBlob(dataUrl) {
  const [header, encoded] = dataUrl.split(',', 2);
  const mimeType = header.match(/^data:([^;]+);base64$/)?.[1];
  if (!mimeType || !encoded) throw new Error('A selected photo has an invalid local image format.');
  const binary = atob(encoded);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: mimeType });
}

function storageKeySegment(value) {
  return Array.from(new TextEncoder().encode(value), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function uploadNotebookPhotos(client, userId, destinations) {
  let localOnlyCount = 0;
  const next = await Promise.all(destinations.map(async (destination) => ({
    ...destination,
    photos: await Promise.all((destination.photos || []).map(async (photo) => {
      if (photo.storagePath) return { ...photo };
      const file = photo.localPhotoId ? await getLocalPhoto(photo.localPhotoId) : null;
      const source = photo.dataUrl || photo.url;
      const blob = file || (typeof source === 'string' && source.startsWith('data:') ? dataUrlToBlob(source) : null);
      if (!blob) {
        localOnlyCount += 1;
        return { ...photo, localOnly: true };
      }
      if (!PHOTO_MIME_TYPES.includes(blob.type.toLowerCase())) {
        throw new Error(`“${photo.name || 'A photo'}” uses an image format that cloud sync does not support. Use JPEG, PNG, WebP, GIF, HEIC, or HEIF.`);
      }
      const storagePath = `${userId}/${storageKeySegment(destination.id)}/${storageKeySegment(photo.id)}`;
      const { error } = await client.storage.from(PHOTO_BUCKET).upload(storagePath, blob, {
        contentType: blob.type || 'application/octet-stream',
        upsert: true
      });
      if (error) throw error;
      return { ...photo, storagePath };
    }))
  })));
  return { destinations: next, localOnlyCount };
}

export async function hydrateNotebookPhotos(client, destinations) {
  return Promise.all(destinations.map(async (destination) => ({
    ...destination,
    photos: await Promise.all((destination.photos || []).map(async (photo) => {
      if (!photo.storagePath || photo.localPhotoId || photo.dataUrl) return photo;
      const { data, error } = await client.storage.from(PHOTO_BUCKET).createSignedUrl(photo.storagePath, 60 * 60 * 24 * 7);
      if (error) throw error;
      return { ...photo, url: data.signedUrl };
    }))
  })));
}

export async function deleteUnreferencedNotebookPhotos(client, userId, destinations) {
  const keep = new Set(destinations.flatMap((destination) => (destination.photos || []).map((photo) => photo.storagePath).filter(Boolean)));
  const folders = await client.storage.from(PHOTO_BUCKET).list(userId, { limit: 1000 });
  if (folders.error) throw folders.error;
  const paths = [];
  for (const destinationFolder of folders.data || []) {
    const destinationId = destinationFolder.name;
    const photos = await client.storage.from(PHOTO_BUCKET).list(`${userId}/${destinationId}`, { limit: 1000 });
    if (photos.error) throw photos.error;
    for (const photo of photos.data || []) {
      const path = `${userId}/${destinationId}/${photo.name}`;
      if (!keep.has(path)) paths.push(path);
    }
  }
  if (paths.length) {
    const { error } = await client.storage.from(PHOTO_BUCKET).remove(paths);
    if (error) throw error;
  }
}
