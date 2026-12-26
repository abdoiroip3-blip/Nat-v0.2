import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyVideoEditOperations,
  buildActiveEditsList,
  buildAssSubtitleFile,
  buildCssFilterPreview,
  buildFfmpegRenderPlan,
  buildSrtFromCues,
  buildSubtitlesFromTranscriptJson,
  buildVideoAnalysisContextForModel,
  canUseFastStreamCopy,
  createDefaultEditState,
  extractFormatFromPrompt,
  formatSecondsToTimecode,
  getActiveSegments,
  getEditedDurationSeconds,
  parseSrtToCues,
  parseTimecodeToSeconds,
  sanitizeVideoEditOperationsForPrompt,
  shouldRestartVideoFromOriginal,
  type VideoSourceAsset,
} from './videoEditor';
import { isVideoFile } from './videoUpload';

const sample3HourSource: VideoSourceAsset = {
  id: 'src-1',
  originalName: 'lecture.mp4',
  filename: 'src-1.mp4',
  mimeType: 'video/mp4',
  sizeBytes: 2_500_000_000,
  duration: 10800, // 3 hours exactly
  width: 1920,
  height: 1080,
  fps: 30,
  hasAudio: true,
  codec: 'h264',
};

test('parseTimecodeToSeconds and formatSecondsToTimecode support 3+ hour videos and Arabic numerals', () => {
  assert.equal(parseTimecodeToSeconds('03:15:42'), 11742);
  assert.equal(parseTimecodeToSeconds('٠٣:٠٠:٠٥.٥'), 10805.5);
  assert.equal(parseTimecodeToSeconds('12:30'), 750);
  assert.equal(parseTimecodeToSeconds(45), 45);
  assert.equal(parseTimecodeToSeconds('invalid'), null);
  assert.equal(formatSecondsToTimecode(10800), '03:00:00');
  assert.equal(formatSecondsToTimecode(11742.4, true), '03:15:42.4');
});

test('applyVideoEditOperations handles cutting, trimming, splitting, restoring, and removing silences on 3-hour video', () => {
  const initial = createDefaultEditState(sample3HourSource);
  assert.equal(getEditedDurationSeconds(initial), 10800);

  const cutResult = applyVideoEditOperations(initial, [
    { type: 'cut_range', startTime: '01:00:00', endTime: '01:10:00', reason: 'استراحة' },
  ]);
  assert.equal(getActiveSegments(cutResult.state).length, 2);
  assert.equal(Math.round(getEditedDurationSeconds(cutResult.state)), 10200);

  const deletedSeg = cutResult.state.segments.find((s) => s.deleted);
  assert.ok(deletedSeg);
  const restored = applyVideoEditOperations(cutResult.state, [
    { type: 'restore_segment', segmentId: deletedSeg.id },
  ]);
  assert.equal(Math.round(getEditedDurationSeconds(restored.state)), 10800);

  const silenceCut = applyVideoEditOperations(
    initial,
    [{ type: 'remove_silences', minDuration: 1.5 }],
    {
      analyzedAt: Date.now(),
      summary: 'تحليل',
      duration: 10800,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true,
      codec: 'h264',
      scenes: [],
      silences: [
        { startTime: 60, endTime: 70, duration: 10 },
        { startTime: 500, endTime: 500.8, duration: 0.8 },
      ],
      keyframes: [],
    }
  );
  assert.equal(getActiveSegments(silenceCut.state).length, 2);
  assert.ok(getEditedDurationSeconds(silenceCut.state) < 10791);
});

test('applyVideoEditOperations applies filters, color, effects, Arabic text overlays, subtitles, audio, and SFX', () => {
  const initial = createDefaultEditState(sample3HourSource);
  const res = applyVideoEditOperations(initial, [
    { type: 'set_filter', preset: 'cinematic' },
    { type: 'adjust_color', patch: { brightness: 0.1, contrast: 1.2, vignette: 0.4, flipH: true, rotate: 90 } },
    { type: 'set_effects', patch: { speed: 1.5, fadeIn: 1, fadeOut: 2, aspectRatio: '9:16', letterbox: true } },
    { type: 'add_text', overlay: { text: 'مرحباً بكم في الشرح', startTime: '00:00:01', endTime: '00:00:06', fontFamily: 'kufi' } },
    { type: 'add_subtitle', cue: { startTime: 0, endTime: 4, text: 'أول جملة في الفيديو' } },
    { type: 'add_sfx', sfx: { type: 'whoosh', startTime: 2, duration: 0.6, volume: 0.8 } },
    { type: 'set_audio', patch: { normalize: true, denoise: true, bass: 3, volume: 1.2 } },
  ]);

  assert.equal(res.state.filterPreset, 'cinematic');
  assert.equal(res.state.color.flipH, true);
  assert.equal(res.state.color.rotate, 90);
  assert.equal(res.state.effects.speed, 1.5);
  assert.equal(res.state.effects.aspectRatio, '9:16');
  assert.equal(Math.round(getEditedDurationSeconds(res.state)), 7200);
  assert.equal(res.state.textOverlays.length, 1);
  assert.equal(res.state.subtitles.length, 1);
  assert.equal(res.state.sfxEvents.length, 1);
  assert.equal(res.state.audio.normalize, true);
  assert.ok(buildCssFilterPreview(res.state).includes('contrast'));
});

test('SRT roundtrip and ASS Arabic RTL subtitle generation preserve timestamps and text', () => {
  const srt = buildSrtFromCues([
    { id: '1', startTime: 1.5, endTime: 4.2, text: 'مقدمة الفيديو' },
    { id: '2', startTime: 3661, endTime: 3665, text: 'الجزء الثاني' },
  ]);
  const parsed = parseSrtToCues(srt);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].text, 'مقدمة الفيديو');
  assert.ok(Math.abs(parsed[1].startTime - 3661) < 0.01);

  const ass = buildAssSubtitleFile(
    [
      {
        id: 't1',
        text: 'عنوان عربي',
        startTime: 0,
        endTime: 5,
        x: 50,
        y: 20,
        fontSize: 60,
        color: '#ffffff',
        backgroundColor: '#000000',
        backgroundOpacity: 0.6,
        fontFamily: 'kufi',
        bold: true,
        shadow: true,
        animation: 'fade',
      },
    ],
    parsed,
    1280,
    720
  );
  assert.ok(ass.includes('Noto Kufi Arabic'));
  assert.ok(ass.includes('عنوان عربي'));
  assert.ok(ass.includes('مقدمة الفيديو'));
  assert.ok(ass.includes('\u200F'));
});

test('buildFfmpegRenderPlan uses fast stream copy for lossless trim on 3-hour video and full filter_complex for rich edits', () => {
  const initial = createDefaultEditState(sample3HourSource);
  const trimmed = applyVideoEditOperations(initial, [
    { type: 'trim', startTime: '00:10:00', endTime: '02:30:00' },
  ]).state;

  assert.equal(canUseFastStreamCopy(trimmed, 'mp4', 1), true);
  const fastPlan = buildFfmpegRenderPlan(
    { sources: [sample3HourSource], edit: trimmed },
    {
      inputPathsBySourceId: { 'src-1': '/tmp/src-1.mp4' },
      outputPath: '/tmp/out.mp4',
      outputFormat: 'mp4',
    }
  );
  assert.equal(fastPlan.usedFastCopy, true);
  assert.ok(fastPlan.args.includes('-c'));
  assert.ok(fastPlan.args.includes('copy'));
  assert.equal(fastPlan.expectedDuration, 8400);

  const richEdit = applyVideoEditOperations(trimmed, [
    { type: 'set_filter', preset: 'vintage' },
    { type: 'add_text', overlay: { text: 'تجربة', startTime: 0, endTime: 5 } },
    { type: 'add_sfx', sfx: { type: 'chime', startTime: 1 } },
    { type: 'set_audio', patch: { denoise: true, normalize: true } },
  ]).state;

  assert.equal(canUseFastStreamCopy(richEdit, 'mp4', 1), false);
  const richPlan = buildFfmpegRenderPlan(
    { sources: [sample3HourSource], edit: richEdit },
    {
      inputPathsBySourceId: { 'src-1': '/tmp/src-1.mp4' },
      assFilePath: '/tmp/subs.ass',
      outputPath: '/tmp/out.mp4',
      outputFormat: 'mp4',
    }
  );
  assert.equal(richPlan.usedFastCopy, false);
  const fcIdx = richPlan.args.indexOf('-filter_complex');
  assert.ok(fcIdx >= 0);
  const fc = richPlan.args[fcIdx + 1];
  assert.ok(fc.includes('ass='));
  assert.ok(fc.includes('afftdn'));
  assert.ok(fc.includes('loudnorm'));
  assert.ok(fc.includes('amix'));
  assert.ok(fc.includes('colorbalance'));

  const mp3Plan = buildFfmpegRenderPlan(
    { sources: [sample3HourSource], edit: richEdit },
    {
      inputPathsBySourceId: { 'src-1': '/tmp/src-1.mp4' },
      outputPath: '/tmp/out.mp3',
      outputFormat: 'mp3',
    }
  );
  assert.ok(mp3Plan.args.includes('libmp3lame'));
  assert.ok(mp3Plan.args.includes('-vn'));
});

test('buildVideoAnalysisContextForModel includes transcript and honest fallback status', () => {
  const ctx = buildVideoAnalysisContextForModel({
    id: 'vid_demo1',
    title: 'محاضرة نواة',
    createdAt: 1,
    updatedAt: 2,
    sources: [sample3HourSource],
    edit: createDefaultEditState(sample3HourSource),
    analysis: {
      analyzedAt: 2,
      summary: 'شرح عملي لتعديل الفيديو الطويل',
      duration: 10800,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true,
      codec: 'h264',
      transcript: 'مرحباً بكم في هذا الشرح',
      analysisSource: 'fallback_frames',
      analysisError: 'timeout',
      scenes: [
        { id: 'sc1', startTime: 0, endTime: 120, label: 'المقدمة', description: 'عرض الشريحة الأولى' },
      ],
      silences: [{ startTime: 10, endTime: 14, duration: 4 }],
      keyframes: [],
    },
  });
  assert.ok(ctx.includes('مرحباً بكم في هذا الشرح'));
  assert.ok(ctx.includes('تعذر التحليل البصري'));
  assert.ok(ctx.includes('timeout'));
  assert.equal(isVideoFile({ name: 'clip.MP4', type: '' }), true);
  assert.equal(isVideoFile({ name: 'movie.mkv', type: '' }), true);
  assert.equal(isVideoFile({ name: 'photo.jpg', type: 'image/jpeg' }), false);
});

test('applyVideoEditOperations and buildFfmpegRenderPlan support fast-scroll distortion fix and 16+ new restoration/editing tools', () => {
  const initial = createDefaultEditState(sample3HourSource);
  const analysis = {
    analyzedAt: Date.now(),
    summary: 'فيديو مع تمرير سريع ولقطات سوداء ومتجمدة وحواف سوداء',
    duration: 10800,
    width: 1920,
    height: 1080,
    fps: 30,
    hasAudio: true,
    codec: 'h264',
    scenes: [],
    silences: [],
    keyframes: [],
    motionSpikes: [
      { startTime: 20, endTime: 22, duration: 2, peakScore: 0.78, kind: 'fast_scroll' as const },
      { startTime: 80, endTime: 81.2, duration: 1.2, peakScore: 0.42, kind: 'glitch' as const },
    ],
    freezeRanges: [{ startTime: 100, endTime: 103, duration: 3 }],
    blackRanges: [{ startTime: 200, endTime: 202, duration: 2 }],
    detectedCrop: { x: 0, y: 80, width: 1920, height: 920 },
  };

  const shortSrc: VideoSourceAsset = { ...sample3HourSource, duration: 60 };
  const fixedBalanced = applyVideoEditOperations(
    createDefaultEditState(shortSrc),
    [{ type: 'fix_fast_motion', mode: 'balanced' }],
    analysis
  );
  assert.equal(fixedBalanced.state.restoration?.fastMotionFix, 'balanced');
  assert.equal(canUseFastStreamCopy(fixedBalanced.state, 'mp4', 1), false);
  const balancedPlan = buildFfmpegRenderPlan(
    { sources: [shortSrc], edit: fixedBalanced.state },
    { inputPathsBySourceId: { 'src-1': '/tmp/s.mp4' }, outputPath: '/tmp/o.mp4', outputFormat: 'mp4' }
  );
  const bfc = balancedPlan.args[balancedPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(bfc.includes('deblock='));
  assert.ok(bfc.includes('hqdn3d='));
  assert.ok(bfc.includes('deflicker='));
  assert.ok(bfc.includes('deshake='));
  assert.ok(bfc.includes('cas='));

  const allNewTools = applyVideoEditOperations(
    createDefaultEditState(shortSrc),
    [
      { type: 'fix_fast_motion', mode: 'strong', cutExtremeGlitches: true, minSpikeScore: 0.6 },
      { type: 'remove_fast_motion_glitches', minDuration: 0.5, minSpikeScore: 0.35 },
      { type: 'remove_freeze_and_black', removeFreeze: true, removeBlack: true, minDuration: 0.5 },
      { type: 'auto_crop_borders' },
      { type: 'stabilize_video', strength: 0.8 },
      { type: 'denoise_video', strength: 0.5 },
      { type: 'deblock_video', strength: 0.6 },
      { type: 'deflicker_video', enabled: true },
      { type: 'deblur_clarity', strength: 0.7 },
      { type: 'set_film_grain', strength: 0.4 },
      { type: 'set_lens_correction', k1: -0.2, k2: 0.05 },
      { type: 'set_frame_rate', fps: 60, smoothMotion: true },
      { type: 'set_chroma_key', enabled: true, keyColor: '#00ff00', bgColor: '#112233', similarity: 0.3, blend: 0.1 },
      { type: 'add_privacy_region', region: { mode: 'blur', x: 10, y: 10, width: 20, height: 15, strength: 0.8, label: 'لوحة' } },
      { type: 'add_privacy_region', region: { mode: 'pixelate', x: 35, y: 10, width: 15, height: 15, strength: 0.7 } },
      { type: 'add_privacy_region', region: { mode: 'delogo', x: 70, y: 5, width: 20, height: 12 } },
      { type: 'add_privacy_region', region: { mode: 'blackout', x: 5, y: 70, width: 15, height: 10 } },
      { type: 'add_highlight_box', box: { x: 15, y: 40, width: 40, height: 20, color: '#0f766e', opacity: 0.7, thickness: 4 } },
      { type: 'set_audio_fx_pro', patch: { declick: true, compressor: true, echo: true, highpass: 120, lowpass: 8000, voicePreset: 'deep' } },
      { type: 'set_export_quality', quality: 'high' },
    ],
    analysis
  );

  assert.ok(allNewTools.state.cropRect);
  assert.equal(allNewTools.state.privacyRegions?.length, 4);
  assert.equal(allNewTools.state.highlightBoxes?.length, 1);
  assert.equal(allNewTools.state.restoration?.targetFps, 60);
  assert.equal(allNewTools.state.restoration?.smoothMotion, true);
  assert.equal(allNewTools.state.exportQuality, 'high');
  assert.ok(getActiveSegments(allNewTools.state).length >= 1);

  const plan = buildFfmpegRenderPlan(
    { sources: [shortSrc], edit: allNewTools.state },
    { inputPathsBySourceId: { 'src-1': '/tmp/s.mp4' }, outputPath: '/tmp/o.mp4', outputFormat: 'mp4' }
  );
  const fc = plan.args[plan.args.indexOf('-filter_complex') + 1];
  for (const token of [
    'atadenoise=',
    'tmix=',
    'crop=',
    'lenscorrection=',
    'noise=alls=',
    'framerate=fps=60',
    'delogo=',
    'boxblur=luma_radius=',
    'drawbox=',
    'colorkey=',
    ':r=60[vckbg]',
    'adeclick',
    'highpass=f=120',
    'lowpass=f=8000',
    'asetrate=44100*0.80',
    'acompressor=',
    'aecho=',
  ]) {
    assert.ok(fc.includes(token), `Expected filter_complex to include ${token}`);
  }
  assert.equal(plan.args[plan.args.indexOf('-crf') + 1], '19');

  // Verify tiny 2%x2% blur region clamps luma_radius & chroma_radius safely for FFmpeg
  const tinySource: VideoSourceAsset = { ...sample3HourSource, width: 640, height: 440, duration: 5 };
  const tinyBlur = applyVideoEditOperations(createDefaultEditState(tinySource), [
    { type: 'add_privacy_region', region: { mode: 'blur', x: 0.7, y: 0, width: 2, height: 2, strength: 1 } },
  ]);
  const tinyPlan = buildFfmpegRenderPlan(
    { sources: [tinySource], edit: tinyBlur.state },
    { inputPathsBySourceId: { 'src-1': '/tmp/s.mp4' }, outputPath: '/tmp/o.mp4', outputFormat: 'mp4' }
  );
  const tfc = tinyPlan.args[tinyPlan.args.indexOf('-filter_complex') + 1];
  const radiusMatch = tfc.match(/boxblur=luma_radius=(\d+):luma_power=2:chroma_radius=(\d+)/);
  assert.ok(radiusMatch, `Expected clamped boxblur in ${tfc}`);
  assert.ok(Number(radiusMatch[1]) <= 3, `Expected luma_radius <= 3 for 12x8 region, got ${radiusMatch[1]}`);
  assert.ok(Number(radiusMatch[2]) <= 1, `Expected chroma_radius <= 1 for 12x8 region, got ${radiusMatch[2]}`);

  // Verify small quality CRF 28 & manual crop override & reset_all
  const smallCrop = applyVideoEditOperations(allNewTools.state, [
    { type: 'set_manual_crop', x: 10, y: 10, width: 80, height: 80 },
    { type: 'set_export_quality', quality: 'small' },
  ]);
  const smallPlan = buildFfmpegRenderPlan(
    { sources: [sample3HourSource], edit: smallCrop.state },
    { inputPathsBySourceId: { 'src-1': '/tmp/s.mp4' }, outputPath: '/tmp/o.mp4', outputFormat: 'mp4' }
  );
  assert.equal(smallPlan.args[smallPlan.args.indexOf('-crf') + 1], '28');

  const reset = applyVideoEditOperations(smallCrop.state, [{ type: 'reset_all' }]);
  assert.equal(reset.state.restoration?.fastMotionFix, 'off');
  assert.equal(reset.state.cropRect, null);
  assert.equal(reset.state.privacyRegions?.length, 0);
  assert.equal(reset.state.highlightBoxes?.length, 0);
  assert.equal(reset.state.exportQuality, 'balanced');

  // Guard: removing an entire clip's freeze range must keep at least 1 active segment
  const shortClip: VideoSourceAsset = { ...sample3HourSource, duration: 5 };
  const shortState = createDefaultEditState(shortClip);
  const guarded = applyVideoEditOperations(
    shortState,
    [{ type: 'remove_freeze_and_black', removeFreeze: true, removeBlack: true, minDuration: 0.5 }],
    { ...analysis, duration: 5, freezeRanges: [{ startTime: 0, endTime: 5, duration: 5 }], blackRanges: [] }
  );
  assert.ok(getActiveSegments(guarded.state).length >= 1);

  // Model context surfaces detected motion spikes & crop info
  const ctx = buildVideoAnalysisContextForModel({
    id: 'vid_rest',
    title: 'تنظيف فيديو',
    createdAt: 1,
    updatedAt: 2,
    sources: [sample3HourSource],
    edit: fixedBalanced.state,
    analysis,
  });
  assert.ok(ctx.includes('لقطات التمرير السريع'));
  assert.ok(ctx.includes('اللقطات المتجمدة'));
  assert.ok(ctx.includes('الشاشات السوداء'));
  assert.ok(ctx.includes('حواف سوداء'));
});

test('sanitizeVideoEditOperationsForPrompt and fog preset prevent inverted Arabic video edits', () => {
  // 1. "ضيف فلتر لي ضباب" must drop deblur_clarity and replace wrong preset with fog
  const fogOps = sanitizeVideoEditOperationsForPrompt('ضيف فلتر لي ضباب', [
    { type: 'deblur_clarity', strength: 0.7 },
    { type: 'set_filter', preset: 'vintage' },
  ]);
  assert.equal(fogOps.some((o) => o.type === 'deblur_clarity'), false);
  assert.ok(fogOps.some((o) => o.type === 'set_filter' && o.preset === 'fog'));

  // 2. "أضف ضبابية على الفيديو كامل" must drop deblur_clarity and add positive blur
  const blurOps = sanitizeVideoEditOperationsForPrompt('أضف ضبابية على الفيديو كامل', [
    { type: 'deblur_clarity', strength: 0.6 },
  ]);
  assert.equal(blurOps.some((o) => o.type === 'deblur_clarity'), false);
  assert.ok(blurOps.some((o) => o.type === 'adjust_color' && (o.patch.blur ?? 0) > 0));

  // 3. "ضيف تشويش وحبيبات" must drop denoise_video and keep/add film grain
  const grainOps = sanitizeVideoEditOperationsForPrompt('ضيف تشويش وحبيبات على الفيديو', [
    { type: 'denoise_video', strength: 0.6 },
  ]);
  assert.equal(grainOps.some((o) => o.type === 'denoise_video'), false);
  assert.ok(grainOps.some((o) => o.type === 'set_film_grain' && (o.strength ?? 0) > 0));

  // 4. "خفض الإضاءة وظلّم الفيديو" flips accidental positive brightness to negative
  const darkOps = sanitizeVideoEditOperationsForPrompt('خفض الإضاءة وظلّم الفيديو', [
    { type: 'adjust_color', patch: { brightness: 0.5 } },
  ]);
  const darkPatch = darkOps.find((o) => o.type === 'adjust_color');
  assert.ok(darkPatch && darkPatch.type === 'adjust_color' && (darkPatch.patch.brightness ?? 0) < 0);

  // 5. "ارفع الإضاءة والسطوع" injects positive brightness even if model sent empty patch
  const brightOps = sanitizeVideoEditOperationsForPrompt('ارفع الإضاءة والسطوع', [
    { type: 'adjust_color', patch: {} },
  ]);
  assert.ok(brightOps.some((o) => o.type === 'adjust_color' && (o.patch.brightness ?? 0) > 0));

  // 6. "بطّئ الفيديو للنصف" flips speed > 1 to < 1; "سرّع الفيديو مرتين" flips speed < 1 to > 1
  const slowOps = sanitizeVideoEditOperationsForPrompt('بطّئ الفيديو للنصف', [
    { type: 'set_effects', patch: { speed: 2 } },
  ]);
  assert.ok(slowOps.some((o) => o.type === 'set_effects' && (o.patch.speed ?? 1) < 1));

  const fastOps = sanitizeVideoEditOperationsForPrompt('سرّع الفيديو مرتين', [
    { type: 'set_effects', patch: { speed: 0.5 } },
  ]);
  assert.ok(fastOps.some((o) => o.type === 'set_effects' && (o.patch.speed ?? 1) > 1));

  // 7. "اقلب الفيديو أفقياً" ensures flipH: true even if mistakenly sent via set_effects
  const flipOps = sanitizeVideoEditOperationsForPrompt('اقلب الفيديو أفقياً', [
    { type: 'set_effects', patch: {} },
  ]);
  assert.ok(flipOps.some((o) => o.type === 'adjust_color' && o.patch.flipH === true));

  // 8. "أزل الضبابية ووضّح الفيديو" clears fog/blur and ensures deblur_clarity
  const clarifyOps = sanitizeVideoEditOperationsForPrompt('أزل الضبابية ووضّح الفيديو', [
    { type: 'set_filter', preset: 'fog' },
    { type: 'adjust_color', patch: { blur: 5 } },
  ]);
  assert.equal(clarifyOps.some((o) => o.type === 'set_filter' && o.preset === 'fog'), false);
  assert.ok(clarifyOps.some((o) => o.type === 'deblur_clarity'));

  // 9. fog filter preset compiles to boxblur in FFmpeg plan and honest empty-patch summary
  const initial = createDefaultEditState(sample3HourSource);
  const appliedEmpty = applyVideoEditOperations(initial, [{ type: 'adjust_color', patch: {} }]);
  assert.equal(appliedEmpty.appliedSummaries.length, 0);

  const appliedFog = applyVideoEditOperations(initial, fogOps);
  assert.equal(appliedFog.state.filterPreset, 'fog');
  assert.ok(buildCssFilterPreview(appliedFog.state).includes('blur('));
  const fogPlan = buildFfmpegRenderPlan(
    { sources: [sample3HourSource], edit: appliedFog.state },
    { inputPathsBySourceId: { 'src-1': '/tmp/s.mp4' }, outputPath: '/tmp/o.mp4', outputFormat: 'mp4' }
  );
  const fc = fogPlan.args[fogPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(fc.includes('boxblur=3:1'));
});

test('new filter presets, watermark, border, mirror split, and active edits list work cleanly', () => {
  const initial = createDefaultEditState(sample3HourSource);
  for (const preset of ['dreamy', 'teal_orange', 'sunset', 'golden', 'night_vision', 'thermal'] as const) {
    const res = applyVideoEditOperations(initial, [{ type: 'set_filter', preset }]);
    assert.equal(res.state.filterPreset, preset);
    const css = buildCssFilterPreview(res.state);
    assert.ok(css.length > 0 && css !== 'none', `Expected CSS preview for ${preset}`);
  }

  const applied = applyVideoEditOperations(initial, [
    { type: 'set_filter', preset: 'teal_orange' },
    {
      type: 'adjust_color',
      patch: { temperature: 0.4, hue: 25, exposure: 0.25, autoLevels: true },
    },
    { type: 'set_mirror_split', mode: 'left' },
    { type: 'set_border', width: 14, color: '#0f172a' },
    { type: 'set_watermark', text: '@nawa_studio' },
  ]);

  const list = buildActiveEditsList(applied.state);
  assert.ok(list.some((item) => item.id === 'filter'));
  assert.ok(list.some((item) => item.id === 'temperature'));
  assert.ok(list.some((item) => item.id === 'hue'));
  assert.ok(list.some((item) => item.id === 'exposure'));
  assert.ok(list.some((item) => item.id === 'autoLevels'));
  assert.ok(list.some((item) => item.id === 'mirrorSplit'));
  assert.ok(list.some((item) => item.id === 'border'));
  assert.ok(list.some((item) => item.id === 'watermark'));

  const wmItem = list.find((item) => item.id === 'watermark');
  assert.ok(wmItem?.removeOp);
  const removed = applyVideoEditOperations(applied.state, [wmItem!.removeOp!]);
  assert.equal(removed.state.effects.watermarkText, '');

  const ass = buildAssSubtitleFile([], [], 1920, 1080, '@nawa_studio');
  assert.ok(ass.includes('Watermark'));
  assert.ok(ass.includes('@nawa_studio'));

  const plan = buildFfmpegRenderPlan(
    { sources: [sample3HourSource], edit: applied.state },
    { inputPathsBySourceId: { 'src-1': '/tmp/s.mp4' }, outputPath: '/tmp/o.mp4', outputFormat: 'mp4' }
  );
  const fc = plan.args[plan.args.indexOf('-filter_complex') + 1];
  assert.ok(fc.includes('pad='));
  assert.ok(fc.includes('hflip'));

  // Regression: watermark-only edit must not emit an empty filter between [vseg0] and [vpre]
  const wmOnly = applyVideoEditOperations(initial, [{ type: 'set_watermark', text: '@only' }]);
  const wmPlan = buildFfmpegRenderPlan(
    { sources: [sample3HourSource], edit: wmOnly.state },
    { inputPathsBySourceId: { 'src-1': '/tmp/s.mp4' }, assFilePath: '/tmp/wm.ass', outputPath: '/tmp/o.mp4', outputFormat: 'mp4' }
  );
  const wmFc = wmPlan.args[wmPlan.args.indexOf('-filter_complex') + 1];
  assert.equal(wmFc.includes('[vseg0][vpre]'), false);
  assert.ok(wmFc.includes("ass='/tmp/wm.ass'"));
});

test('shouldRestartVideoFromOriginal detects explicit restart vs incremental continuation', () => {
  assert.equal(shouldRestartVideoFromOriginal('أضف علامة مائية في الزاوية'), false);
  assert.equal(shouldRestartVideoFromOriginal('عدّل السطوع شوية أكثر'), false);
  assert.equal(shouldRestartVideoFromOriginal('ابدأ من الفيديو الأصلي من جديد'), true);
  assert.equal(shouldRestartVideoFromOriginal('أعد التعديل من الصفر'), true);
  assert.equal(shouldRestartVideoFromOriginal('start from original video'), true);
});

test('sanitizeVideoEditOperationsForPrompt enforces Arabic cut_range and keep/trim ranges', () => {
  const cutOps = sanitizeVideoEditOperationsForPrompt('قصي من 0:05 إلى 0:12', []);
  assert.equal(cutOps.length, 1);
  assert.deepEqual(cutOps[0], { type: 'cut_range', startTime: 5, endTime: 12 });

  const keepOps = sanitizeVideoEditOperationsForPrompt('خلي فقط من 0:10 إلى 0:25', []);
  assert.equal(keepOps.length, 1);
  assert.deepEqual(keepOps[0], { type: 'trim', startTime: 10, endTime: 25 });
});

test('regression: unblur/denoise Arabic requests never inject blur:4 or grain and never delete all segments', () => {
  // Exact real bug from vid_2eb73ee5d74d.json
  const unblur1 = sanitizeVideoEditOperationsForPrompt('إزالة الضبابية الكاملة وزيادة الحدة ورفع الإضاءة', [
    { type: 'adjust_color', patch: { brightness: 0.1, contrast: 1.2, blur: 0, sharpen: 1.5 } },
  ]);
  assert.equal(
    unblur1.some((o) => o.type === 'adjust_color' && (o.patch.blur ?? 0) > 0),
    false,
    `Must NEVER inject positive blur on unblur request! Got: ${JSON.stringify(unblur1)}`
  );

  for (const prompt of [
    'شيل الضبابية من الفيديو',
    'خلي الفيديو بدون ضبابية وبدون تشويش',
    'اعملي إزالة للضبابية',
    'خفف الضبابية ووضح الفيديو',
    'الغي التمويه وخليه صافي',
  ]) {
    const res = sanitizeVideoEditOperationsForPrompt(prompt, [
      { type: 'adjust_color', patch: { blur: 0, sharpen: 1.2 } },
    ]);
    assert.equal(
      res.some((o) => o.type === 'adjust_color' && (o.patch.blur ?? 0) > 0),
      false,
      `Prompt "${prompt}" must NOT add blur! Got: ${JSON.stringify(res)}`
    );
    assert.equal(
      res.some((o) => o.type === 'set_film_grain' && (o.strength ?? 0) > 0),
      false,
      `Prompt "${prompt}" must NOT add grain! Got: ${JSON.stringify(res)}`
    );
  }

  // Exact real bug from vid_b6cf625fc889.json: never leave 0 active segments
  const clip90: VideoSourceAsset = { ...sample3HourSource, duration: 90 };
  const s0 = createDefaultEditState(clip90);
  const badTrim = applyVideoEditOperations(s0, [{ type: 'trim', startTime: 300, endTime: 400 }]);
  assert.ok(getActiveSegments(badTrim.state).length >= 1, 'trim past end must keep active segment');
  const badCut = applyVideoEditOperations(s0, [{ type: 'cut_range', startTime: 0, endTime: 90 }]);
  assert.ok(getActiveSegments(badCut.state).length >= 1, 'full cut must keep active segment');

  // Stale inherited analysis (307s) on a baked 90s v1 must hide out-of-range scenes
  const staleCtx = buildVideoAnalysisContextForModel({
    id: 'vid_stale_test',
    title: 'baked',
    createdAt: 1,
    updatedAt: 1,
    sources: [clip90],
    edit: s0,
    analysis: {
      summary: 'test',
      duration: 307,
      analyzedAt: 1,
      width: 1080,
      height: 1920,
      fps: 30,
      hasAudio: true,
      codec: 'h264',
      scenes: [
        { id: 'sc1', startTime: 0, endTime: 30, label: 'داخل المدة', description: '' },
        { id: 'sc2', startTime: 120, endTime: 180, label: 'خارج المدة', description: '' },
      ],
      silences: [],
      keyframes: [],
    },
    versions: [],
  });
  assert.ok(staleCtx.includes('داخل المدة'));
  assert.equal(staleCtx.includes('خارج المدة'), false);
  assert.ok(staleCtx.includes('01:30'));
});

test('buildFfmpegRenderPlan hardens long-video exports with input seek, mux queue, threads=2, and safeMode fallbacks', () => {
  const longSrc: VideoSourceAsset = { ...sample3HourSource, duration: 600, width: 1080, height: 2220, hasAudio: true };
  let edit = createDefaultEditState(longSrc);
  edit = applyVideoEditOperations(edit, [
    { type: 'trim', startTime: 120, endTime: 300 },
    { type: 'adjust_color', patch: { contrast: 1.15 } },
    { type: 'set_effects', patch: { reverse: true } },
  ]).state;

  const normalPlan = buildFfmpegRenderPlan(
    { sources: [longSrc], edit },
    {
      inputPathsBySourceId: { [longSrc.id]: '/tmp/in.mp4' },
      outputPath: '/tmp/out.mp4',
      outputFormat: 'mp4',
    }
  );
  assert.ok(normalPlan.args.includes('-max_muxing_queue_size'));
  assert.ok(normalPlan.args.includes('2048'));
  const tIdx = normalPlan.args.indexOf('-threads');
  assert.ok(tIdx >= 0 && normalPlan.args[tIdx + 1] === '2');
  const fc = normalPlan.args[normalPlan.args.indexOf('-filter_complex') + 1];
  // reverse/areverse must be skipped on long (>90s) clips to prevent OOM
  assert.equal(fc.includes('reverse'), false);

  // Clean trimmed clip without overlays uses fast -ss input seek when re-encoding
  const trimOnly = applyVideoEditOperations(createDefaultEditState(longSrc), [
    { type: 'trim', startTime: 120, endTime: 180 },
    { type: 'adjust_color', patch: { contrast: 1.1 } },
  ]).state;
  const seekPlan = buildFfmpegRenderPlan(
    { sources: [longSrc], edit: trimOnly },
    {
      inputPathsBySourceId: { [longSrc.id]: '/tmp/in.mp4' },
      outputPath: '/tmp/out2.mp4',
      outputFormat: 'mp4',
      forceReencode: true,
    }
  );
  const ssIdx = seekPlan.args.indexOf('-ss');
  const inIdx = seekPlan.args.indexOf('-i');
  assert.ok(ssIdx >= 0 && inIdx > ssIdx, 'must pass -ss before -i for fast seek');

  // safeMode caps extreme resolution and skips audio when requested
  const safePlan = buildFfmpegRenderPlan(
    { sources: [longSrc], edit: trimOnly },
    {
      inputPathsBySourceId: { [longSrc.id]: '/tmp/in.mp4' },
      outputPath: '/tmp/out3.mp4',
      outputFormat: 'mp4',
      safeMode: true,
      skipAudio: true,
    }
  );
  const safeFc = safePlan.args[safePlan.args.indexOf('-filter_complex') + 1];
  assert.ok(safeFc.includes('anullsrc='), 'skipAudio must synthesize silent stream cleanly');
  assert.equal(safeFc.includes(':a]'), false);
});

test('sanitizeVideoEditOperationsForPrompt enforces speed, mute, grayscale, rotate, and colloquial Arabic first/last cuts', () => {
  const slowOps = sanitizeVideoEditOperationsForPrompt('بطّئ الفيديو', []);
  assert.ok(slowOps.some((o) => o.type === 'set_effects' && o.patch.speed === 0.5));

  const fastOps = sanitizeVideoEditOperationsForPrompt('سرّع الفيديو', []);
  assert.ok(fastOps.some((o) => o.type === 'set_effects' && o.patch.speed === 2));

  const muteOps = sanitizeVideoEditOperationsForPrompt('اكتم الصوت في الفيديو', []);
  assert.ok(muteOps.some((o) => o.type === 'set_audio' && o.patch.muted === true));

  const grayOps = sanitizeVideoEditOperationsForPrompt('خليه أبيض وأسود', []);
  assert.ok(grayOps.some((o) => o.type === 'set_filter' && o.preset === 'grayscale'));

  const rotOps = sanitizeVideoEditOperationsForPrompt('دور الفيديو 90', []);
  assert.ok(rotOps.some((o) => o.type === 'adjust_color' && o.patch.rotate === 90));

  const cutFirstOps = sanitizeVideoEditOperationsForPrompt('قصي أول 5 ثواني', [], 60);
  assert.deepEqual(cutFirstOps, [{ type: 'cut_range', startTime: 0, endTime: 5 }]);

  const cutLastOps = sanitizeVideoEditOperationsForPrompt('احذفي آخر 10 ثواني', [], 60);
  assert.deepEqual(cutLastOps, [{ type: 'cut_range', startTime: 50, endTime: 60 }]);

  const colloquialCutOps = sanitizeVideoEditOperationsForPrompt('قصي من 0:04 لين 0:11', [], 60);
  assert.deepEqual(colloquialCutOps, [{ type: 'cut_range', startTime: 4, endTime: 11 }]);
});

test('CapCut AI video guards: custom speed, filter clear, aspect ratios, reverse, zoom, keep-last, conflicts, captions, and format', () => {
  // Custom numeric speed overrides wrong model speed
  const s15 = sanitizeVideoEditOperationsForPrompt('سرع الفيديو 1.5x', [{ type: 'set_effects', patch: { speed: 0.5 } }]);
  assert.ok(s15.some((o) => o.type === 'set_effects' && o.patch.speed === 1.5));

  // Filter clear strips non-none filter
  const noFilter = sanitizeVideoEditOperationsForPrompt('شيل الفلتر وخليه بدون فلتر', [{ type: 'set_filter', preset: 'vintage' }]);
  assert.deepEqual(noFilter, [{ type: 'set_filter', preset: 'none' }]);

  // Quarter turn
  const rot90 = sanitizeVideoEditOperationsForPrompt('لف الفيديو ربع دورة', []);
  assert.ok(rot90.some((o) => o.type === 'adjust_color' && o.patch.rotate === 90));

  // Reverse playback distinct from horizontal flip
  const rev = sanitizeVideoEditOperationsForPrompt('اعكس تشغيل الفيديو بالعكس', []);
  assert.ok(rev.some((o) => o.type === 'set_effects' && o.patch.reverse === true));

  // Zoom factor
  const z14 = sanitizeVideoEditOperationsForPrompt('اعمل زوم 1.4', []);
  assert.ok(z14.some((o) => o.type === 'set_effects' && o.patch.zoom === 1.4));

  // Aspect ratios
  const reels = sanitizeVideoEditOperationsForPrompt('خليه مقاس تيك توك وريلز', []);
  assert.ok(reels.some((o) => o.type === 'set_effects' && o.patch.aspectRatio === '9:16'));
  const sq = sanitizeVideoEditOperationsForPrompt('خلي الفيديو مربع', []);
  assert.ok(sq.some((o) => o.type === 'set_effects' && o.patch.aspectRatio === '1:1'));

  // Silence, stabilize, audio denoise, freeze removal
  const clean = sanitizeVideoEditOperationsForPrompt('شيل السكوت وثبت الفيديو ونقي الصوت واحذف اللقطات المتجمدة', []);
  assert.ok(clean.some((o) => o.type === 'remove_silences'));
  assert.ok(clean.some((o) => o.type === 'stabilize_video'));
  assert.ok(clean.some((o) => o.type === 'set_audio' && o.patch.denoise === true));
  assert.ok(clean.some((o) => o.type === 'remove_freeze_and_black'));

  // Keep last N seconds
  const keepLast = sanitizeVideoEditOperationsForPrompt('خلي آخر 15 ثانية فقط', [], 60);
  assert.deepEqual(keepLast, [{ type: 'trim', startTime: 45, endTime: 60 }]);

  // Unit-aware Arabic range
  const unitCut = sanitizeVideoEditOperationsForPrompt('قصي من الثانية 5 لين الثانية 12', [], 60);
  assert.deepEqual(unitCut, [{ type: 'cut_range', startTime: 5, endTime: 12 }]);

  // Conflict guard: "خلي فقط من 0:05 إلى 0:12" must replace contradictory cut_range with trim
  const conflict = sanitizeVideoEditOperationsForPrompt('خلي فقط من 0:05 إلى 0:12', [
    { type: 'cut_range', startTime: 5, endTime: 12 },
  ], 60);
  assert.deepEqual(conflict, [{ type: 'trim', startTime: 5, endTime: 12 }]);

  // AI Auto-Captions cue normalization, chunk offset, dedupe, and sort
  const cues = buildSubtitlesFromTranscriptJson(
    [
      { startTime: 5, endTime: 7.5, text: 'أهلاً بكم' },
      { startTime: 0.2, endTime: 2.0, text: 'مرحباً' },
      { startTime: 0.3, endTime: 2.1, text: 'مرحباً' },
      { startTime: 89, endTime: 95, text: 'خارج المدة' },
    ],
    90,
    100
  );
  assert.equal(cues.length, 2);
  assert.equal(cues[0].startTime, 90.2);
  assert.equal(cues[0].text, 'مرحباً');
  assert.equal(cues[1].startTime, 95);
  assert.equal(cues[1].text, 'أهلاً بكم');

  // Output format detection
  assert.equal(extractFormatFromPrompt('استخرج الصوت من الفيديو'), 'mp3');
  assert.equal(extractFormatFromPrompt('حوله بصيغة webm'), 'webm');
  assert.equal(extractFormatFromPrompt('صدّره mp4'), 'mp4');
  assert.equal(extractFormatFromPrompt('خلي الفيديو أبيض وأسود'), null);
});


