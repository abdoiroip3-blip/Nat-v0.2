import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectMimeFromMagicBytes,
  getMediaKind,
  isGeminiNativeImageMime,
  isSupportedMediaMime,
  normalizeServerCompatibleMime,
  pollUploadedMediaUntilActive,
  resolveMediaMimeType,
} from './mediaUtils.ts';

test('mediaUtils validates image and video MIME types accurately', () => {
  assert.equal(getMediaKind('image/png'), 'image');
  assert.equal(getMediaKind('image/jpeg'), 'image');
  assert.equal(getMediaKind('video/mp4'), 'video');
  assert.equal(getMediaKind('video/webm'), 'video');
  assert.equal(getMediaKind('application/pdf'), null);
  assert.equal(getMediaKind('image/*'), null);

  assert.equal(isSupportedMediaMime('image/webp'), true);
  assert.equal(isSupportedMediaMime('video/quicktime'), true);
  assert.equal(isSupportedMediaMime('text/plain'), false);
  assert.equal(normalizeServerCompatibleMime('video/x-m4v; codecs=avc1'), 'video/mp4');

  assert.equal(isGeminiNativeImageMime('image/jpeg'), true);
  assert.equal(isGeminiNativeImageMime('image/heic'), true);
  assert.equal(isGeminiNativeImageMime('image/bmp'), false);
  assert.equal(isGeminiNativeImageMime('image/svg+xml'), false);
});

test('resolveMediaMimeType infers MIME from mobile extensions and empty/octet-stream types', () => {
  assert.equal(
    resolveMediaMimeType({ name: 'IMG_2026.HEIC', type: '' }),
    'image/heic'
  );
  assert.equal(
    resolveMediaMimeType({ name: 'VID_2026.MOV', type: 'application/octet-stream' }),
    'video/quicktime'
  );
  assert.equal(
    resolveMediaMimeType({ name: 'clip.3gp', type: '' }),
    'video/3gpp'
  );
  assert.equal(
    resolveMediaMimeType({ name: 'photo.jpg', type: 'image/jpg' }),
    'image/jpeg'
  );
  assert.equal(
    resolveMediaMimeType({ name: 'unknown', type: 'video/*' }),
    'video/mp4'
  );
});

test('detectMimeFromMagicBytes identifies JPEG, PNG, WebM, MKV, AVIF, and MP4/HEIC headers without file extensions', () => {
  assert.equal(
    detectMimeFromMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])),
    'image/jpeg'
  );
  assert.equal(
    detectMimeFromMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])),
    'image/png'
  );
  assert.equal(
    detectMimeFromMagicBytes(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f])),
    'video/webm'
  );
  // ftyp + isom -> video/mp4
  const mp4Header = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
  ]);
  assert.equal(
    resolveMediaMimeType({ name: 'content_100023', type: '' }, mp4Header),
    'video/mp4'
  );
  // ftyp + heic -> image/heic
  const heicHeader = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
  ]);
  assert.equal(
    resolveMediaMimeType({ name: 'content_100024', type: '' }, heicHeader),
    'image/heic'
  );
  // ftyp + avif -> image/avif
  const avifHeader = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66,
  ]);
  assert.equal(
    resolveMediaMimeType({ name: 'photo_avif', type: '' }, avifHeader),
    'image/avif'
  );

  // OggS -> video/ogg
  assert.equal(
    detectMimeFromMagicBytes(new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00])),
    'video/ogg'
  );

  // Offset ftyp inside first 32 bytes -> video/mp4
  const offsetMp4 = new Uint8Array([
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32,
  ]);
  assert.equal(detectMimeFromMagicBytes(offsetMp4), 'video/mp4');

  // Mobile MIME aliases
  assert.equal(normalizeServerCompatibleMime('image/x-ms-bmp'), 'image/bmp');
  assert.equal(normalizeServerCompatibleMime('video/3gp'), 'video/3gpp');
});

test('pollUploadedMediaUntilActive polls PROCESSING videos until ACTIVE and handles immediate/failed states', async () => {
  const immediate = await pollUploadedMediaUntilActive({
    fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/abc',
    mimeType: 'image/jpeg',
    geminiFileName: 'files/abc',
    state: 'ACTIVE',
  });
  assert.equal(immediate.fileUri, 'https://generativelanguage.googleapis.com/v1beta/files/abc');

  let calls = 0;
  const mockFetch = (async () => {
    calls += 1;
    return new Response(
      JSON.stringify(
        calls < 2
          ? { state: 'PROCESSING', fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/vid1' }
          : {
              state: 'ACTIVE',
              fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/vid1',
              mimeType: 'video/mp4',
            }
      ),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const polled = await pollUploadedMediaUntilActive(
    {
      fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/vid1',
      mimeType: 'video/mp4',
      geminiFileName: 'files/vid1',
      state: 'PROCESSING',
    },
    mockFetch,
    0,
    5
  );
  assert.equal(calls, 2);
  assert.equal(polled.mimeType, 'video/mp4');

  await assert.rejects(
    () =>
      pollUploadedMediaUntilActive({
        fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/bad',
        mimeType: 'video/mp4',
        geminiFileName: 'files/bad',
        state: 'FAILED',
      }),
    /فشلت/
  );
});

