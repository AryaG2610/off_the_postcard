import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudNotebook, deleteUnreferencedNotebookPhotos, hydrateNotebookPhotos, retainLocalPhotoCache, uploadNotebookPhotos } from './photoStorage.js';

test('cloud notebook metadata excludes browser URLs and unrecoverable legacy photos', () => {
  const destinations = [{
    id: 'place-1',
    photos: [
      { id: 'synced', url: 'blob:local', localPhotoId: 'cache-1', storagePath: 'user/place/photo' },
      { id: 'legacy', url: 'blob:expired', localOnly: true }
    ]
  }];

  assert.deepEqual(cloudNotebook(destinations), [{
    id: 'place-1',
    photos: [{ id: 'synced', storagePath: 'user/place/photo' }]
  }]);
});

test('photo upload stores files under the authenticated user and flags unrecoverable photos locally', async () => {
  const uploaded = [];
  const client = {
    storage: {
      from(bucket) {
        assert.equal(bucket, 'postcard-photos');
        return {
          async upload(path, blob, options) {
            uploaded.push({ path, blob, options });
            return { error: null };
          }
        };
      }
    }
  };
  const dataUrl = `data:image/png;base64,${Buffer.from('test-image').toString('base64')}`;
  const input = [{
    id: 'place/one',
    photos: [
      { id: 'photo one', dataUrl, url: dataUrl },
      { id: 'old-photo', url: 'blob:expired' }
    ]
  }];
  const result = await uploadNotebookPhotos(client, 'account-1', input);

  assert.deepEqual(uploaded.map(({ path }) => path), ['account-1/706c6163652f6f6e65/70686f746f206f6e65']);
  assert.equal(uploaded[0].options.contentType, 'image/png');
  assert.equal(result.destinations[0].photos[0].storagePath, uploaded[0].path);
  assert.equal(result.destinations[0].photos[1].localOnly, true);
  assert.equal(result.localOnlyCount, 1);
  assert.equal(input[0].photos[1].localOnly, undefined);
});

test('signed photo URLs are refreshed from private storage metadata', async () => {
  const client = {
    storage: {
      from(bucket) {
        assert.equal(bucket, 'postcard-photos');
        return {
          async createSignedUrl(path, expiresIn) {
            assert.equal(path, 'account-1/place-1/photo-1');
            assert.equal(expiresIn, 60 * 60 * 24 * 7);
            return { data: { signedUrl: 'https://storage.example/photo?token=fresh' }, error: null };
          }
        };
      }
    }
  };

  const hydrated = await hydrateNotebookPhotos(client, [{
    id: 'place-1',
    photos: [{ id: 'photo-1', storagePath: 'account-1/place-1/photo-1' }]
  }]);

  assert.equal(hydrated[0].photos[0].url, 'https://storage.example/photo?token=fresh');
});

test('refreshing cloud photos preserves local caches and unrecoverable legacy metadata', () => {
  const local = [{
    id: 'place-1',
    photos: [
      { id: 'cached', localPhotoId: 'cache-1', url: 'blob:local' },
      { id: 'legacy', localOnly: true, url: 'blob:expired', name: 'old.jpg' }
    ]
  }];
  const remote = [{
    id: 'place-1',
    photos: [
      { id: 'cached', storagePath: 'account/place/cached', url: 'https://storage.example/fresh' },
      { id: 'remote', storagePath: 'account/place/remote', url: 'https://storage.example/remote' }
    ]
  }];

  assert.deepEqual(retainLocalPhotoCache(local, remote)[0].photos, [
    { id: 'cached', storagePath: 'account/place/cached', url: 'blob:local', localPhotoId: 'cache-1' },
    { id: 'remote', storagePath: 'account/place/remote', url: 'https://storage.example/remote' },
    { id: 'legacy', localOnly: true, url: 'blob:expired', name: 'old.jpg' }
  ]);
});

test('photo deletion removes only objects no longer referenced by the saved notebook', async () => {
  const removed = [];
  const client = {
    storage: {
      from(bucket) {
        assert.equal(bucket, 'postcard-photos');
        return {
          async list(path) {
            return { data: path === 'account-1' ? [{ name: 'destination' }] : [{ name: 'kept.jpg' }, { name: 'removed.jpg' }], error: null };
          },
          async remove(paths) {
            removed.push(paths);
            return { data: paths, error: null };
          }
        };
      }
    }
  };

  await deleteUnreferencedNotebookPhotos(client, 'account-1', [{
    id: 'destination',
    photos: [{ id: 'kept', storagePath: 'account-1/destination/kept.jpg' }]
  }]);

  assert.deepEqual(removed, [['account-1/destination/removed.jpg']]);
});

test('photo upload errors are surfaced without returning a successful result', async () => {
  const client = {
    storage: {
      from() {
        return { upload: async () => ({ error: new Error('Storage unavailable.') }) };
      }
    }
  };

  await assert.rejects(
    uploadNotebookPhotos(client, 'account-1', [{
      id: 'place-1',
      photos: [{ id: 'photo-1', dataUrl: `data:image/png;base64,${Buffer.from('image').toString('base64')}` }]
    }]),
    /Storage unavailable/
  );
});

test('unsupported photo formats are rejected before reaching private storage', async () => {
  const client = {
    storage: {
      from() {
        return { upload: async () => assert.fail('Unsupported content must not upload.') };
      }
    }
  };

  await assert.rejects(
    uploadNotebookPhotos(client, 'account-1', [{
      id: 'place-1',
      photos: [{ id: 'photo-1', dataUrl: `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}` }]
    }]),
    /image format that cloud sync does not support/
  );
});
