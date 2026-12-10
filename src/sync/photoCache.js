const DATABASE = 'postcard-photo-cache';
const STORE = 'photos';

function openPhotoDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local photo storage.'));
  });
}

async function withStore(mode, operation) {
  const database = await openPhotoDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, mode);
    const request = operation(transaction.objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not access a locally saved photo.'));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Local photo storage failed.'));
    };
  });
}

export const saveLocalPhoto = (id, file) => withStore('readwrite', (store) => store.put(file, id));
export const getLocalPhoto = (id) => withStore('readonly', (store) => store.get(id));
export const removeLocalPhoto = (id) => withStore('readwrite', (store) => store.delete(id));

export async function restoreLocalPhotoUrls(destinations) {
  return Promise.all(destinations.map(async (destination) => ({
    ...destination,
    photos: await Promise.all((destination.photos || []).map(async (photo) => {
      if (!photo.localPhotoId) return photo;
      const file = await getLocalPhoto(photo.localPhotoId);
      return file ? { ...photo, url: URL.createObjectURL(file) } : photo;
    }))
  })));
}
