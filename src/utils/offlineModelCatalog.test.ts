import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateDownloadProgress,
  buildHuggingFaceFileUrl,
  compressTextToGzipBlob,
  findOfflineModelOption,
  formatBytesArabic,
  getRecommendedModelId,
  OFFLINE_MODEL_CATALOG,
  resolveModelDtype,
  stripThinkTags,
} from './offlineModelCatalog';

test('offline model catalog includes compressed tiers up to multi-GB', () => {
  assert.ok(OFFLINE_MODEL_CATALOG.length >= 4);
  const topModel = OFFLINE_MODEL_CATALOG[0];
  assert.equal(topModel.id, 'onnx-community/Qwen3-4B-ONNX');
  assert.ok(topModel.approxBytes > 2 * 1024 * 1024 * 1024);
  assert.ok(findOfflineModelOption('onnx-community/Qwen2.5-0.5B-Instruct'));
});

test('getRecommendedModelId adapts to WebGPU support', () => {
  assert.equal(getRecommendedModelId(true), 'onnx-community/Qwen2.5-1.5B-Instruct');
  assert.equal(getRecommendedModelId(false), 'onnx-community/Qwen2.5-0.5B-Instruct');
});

test('resolveModelDtype selects int8/q4 when WebGPU is absent and q4f16 when present', () => {
  const small = findOfflineModelOption('onnx-community/Qwen2.5-0.5B-Instruct')!;
  const medium = findOfflineModelOption('onnx-community/Qwen2.5-1.5B-Instruct')!;
  assert.equal(resolveModelDtype(small, true), 'q4f16');
  assert.equal(resolveModelDtype(small, false), 'int8');
  assert.equal(resolveModelDtype(medium, false), 'q4');
});

test('buildHuggingFaceFileUrl generates exact transformers-cache resolve URL', () => {
  assert.equal(
    buildHuggingFaceFileUrl('onnx-community/Qwen3-4B-ONNX', 'onnx/model_q4f16.onnx'),
    'https://huggingface.co/onnx-community/Qwen3-4B-ONNX/resolve/main/onnx/model_q4f16.onnx'
  );
});

test('aggregateDownloadProgress computes total loaded bytes and percentage across shards', () => {
  const progress = aggregateDownloadProgress(
    {
      'onnx/model_q4f16.onnx': { loaded: 500, total: 1000 },
      'onnx/model_q4f16.onnx_data': { loaded: 1500, total: 3000 },
    },
    4000,
    'onnx/model_q4f16.onnx_data'
  );
  assert.equal(progress.loadedBytes, 2000);
  assert.equal(progress.totalBytes, 4000);
  assert.equal(progress.percent, 50);
  assert.equal(progress.activeFile, 'onnx/model_q4f16.onnx_data');
});

test('stripThinkTags removes hidden reasoning blocks cleanly', () => {
  const raw = '<think>تحليل داخلي\nخطوة 1</think>\nمرحباً بك! كيف أساعدك اليوم؟';
  assert.equal(stripThinkTags(raw), 'مرحباً بك! كيف أساعدك اليوم؟');
});

test('formatBytesArabic formats KB, MB and GB readably', () => {
  assert.equal(formatBytesArabic(5120), '5 ك.ب');
  assert.equal(formatBytesArabic(461 * 1024 * 1024), '461 م.ب');
  assert.match(formatBytesArabic(2.7 * 1024 * 1024 * 1024), /ج\.ب/);
});

test('compressTextToGzipBlob produces smaller gzipped output when CompressionStream exists', async () => {
  const sample = 'نواة المساعد الذكي المحلي '.repeat(80);
  const { blob, isGzipped } = await compressTextToGzipBlob(sample);
  assert.equal(isGzipped, true);
  assert.ok(blob.size < new TextEncoder().encode(sample).length);
});
