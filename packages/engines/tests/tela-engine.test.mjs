import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  AGENT_BUNDLE_FILES,
  AgentClient,
  ComfyClient,
  GpuJobScheduler,
  TelaEngineAdapter,
  buildInstallTelaCommand,
  buildTelaImageRequest,
  buildTelaShotVideoRequest,
  computeComfyBetaKnots,
  computeTelaWorkflowShape,
  inspectWorkstationResources,
  isStylePromptOnlyAsset,
  packAgentBundle,
  pickTelaCheckpoint,
  pickTelaImageCheckpoint,
  resolveAgentAssetsDir,
  resolveComfyBundleDir,
  snapH3Frames,
  syncWorkstationResources,
} from '../dist/index.js';

describe('Tela H3 frame grid, checkpoint selection & request builder', () => {
  it('snaps durations UP onto MiniMax-H3 17k+5 frame grid (V78/V80 parity)', () => {
    assert.equal(snapH3Frames(3), 73);
    assert.equal(snapH3Frames(5), 124);
    assert.equal(snapH3Frames(6), 158);
    assert.equal(snapH3Frames(8), 192);
    assert.equal(snapH3Frames(10), 243);
    assert.equal(snapH3Frames(15), 362);
    // Clamped bounds
    assert.equal(snapH3Frames(1), 73);
    assert.equal(snapH3Frames(99), 362);
  });

  it('selects best Ref2VA or FL2VA checkpoint and builds deterministic tela: workflowShape', () => {
    const installed = [
      'minimax_h3_fl2va_pruned_int8_convrot.safetensors',
      'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
    ];
    assert.equal(
      pickTelaCheckpoint('ingredients', installed),
      'minimax_h3_ref2va_pruned_int8_convrot.safetensors'
    );
    assert.equal(
      pickTelaCheckpoint('frames', installed),
      'minimax_h3_fl2va_pruned_int8_convrot.safetensors'
    );
    assert.equal(
      pickTelaCheckpoint('ingredients', ['custom_my_ref2va_v3.safetensors']),
      'custom_my_ref2va_v3.safetensors'
    );

    const shape1 = computeTelaWorkflowShape('h3.safetensors', ['b.safetensors:1.0', 'a.safetensors:0.8']);
    const shape2 = computeTelaWorkflowShape('h3.safetensors', ['a.safetensors:0.8', 'b.safetensors:1.0']);
    assert.equal(shape1, shape2);
    assert.ok(shape1.startsWith('tela:'));
  });

  it('auto-selects V78/V80 turbo LoRA, 2-stage 3D latent upscaler, ref size=max, and safe base fallback', () => {
    const imgBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    // V78 parity: auto-picks ref2v_turbo_8step + 4+4 latent upscaler -> 1920x1088 + ref max + crf 12
    const v78Req = buildTelaShotVideoRequest({
      mode: 'ingredients',
      prompt: '让@{{sha_1|角色图}}和图2在雨夜街头对话',
      durationSec: 6,
      seed: 1489,
      refImages: [
        { fileName: 'hero.png', mimeType: 'image/png', data: imgBuf, sha256: 'sha_1' },
        { fileName: 'scene.png', mimeType: 'image/png', data: imgBuf, sha256: 'sha_2' },
      ],
      availableLoras: [
        'minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
        'dmad_minimax_h3_8step_full_critic_comfyui.safetensors',
      ],
      availableLatentUpscalers: ['minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors'],
    });

    assert.equal(v78Req.workflowId, 'V78');
    assert.equal(v78Req.quality, '1080p');
    assert.equal(v78Req.frames, 158);
    assert.equal(v78Req.normalizedPrompt, '让<Picture 1>和<Picture 2>在雨夜街头对话');
    assert.equal(v78Req.sampler, 'euler');
    assert.equal(v78Req.steps, 8);
    assert.equal(v78Req.shift, '6/3');
    assert.equal(v78Req.cfg, 1.0);
    assert.equal(v78Req.size, '1024x576');
    assert.ok(v78Req.knots && v78Req.knots.startsWith('1.0,'));
    assert.equal(v78Req.payload.knots, v78Req.knots);
    assert.equal(v78Req.payload.steps, undefined);
    assert.equal(
      v78Req.latentUpscaler,
      'minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors:4+4:size=1920x1088:spark-warmup=0.35'
    );
    assert.equal(v78Req.payload.crf, 12);
    assert.equal(v78Req.payload['spark-warmup'], 1.0);
    assert.equal(v78Req.outputSize, '1920x1080');
    assert.equal(v78Req.payload['output-size'], '1920x1080');
    assert.deepEqual(v78Req.payload.options, [
      'lora=none',
      'lora=minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors:1:fold',
    ]);

    // Community Singularity merged checkpoint dials 8-step LoRA down to 0.88
    const singReq = buildTelaShotVideoRequest({
      mode: 'ingredients',
      prompt: 'test',
      durationSec: 5,
      seed: 1,
      refImages: [{ fileName: 'hero.png', mimeType: 'image/png', data: imgBuf, sha256: 'sha_1' }],
      availableModels: ['Minimax-h3_Singularity_ref2va_v2_pruned_int8.safetensors'],
      availableLoras: ['minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors'],
    });
    assert.deepEqual(singReq.payload.options, [
      'lora=none',
      'lora=minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors:0.88:fold',
    ]);
    assert.equal(v78Req.payload.refs?.length, 2);
    assert.equal(v78Req.payload.refs?.[0].size, 'max');
    assert.ok(v78Req.payload.refs?.[0].data.startsWith('data:image/png;base64,'));
    assert.ok(v78Req.workflowShape.startsWith('tela:'));

    // >6 reference images should automatically drop ref size from 'max' to 'match' to prevent OOM
    const sevenRefs = Array.from({ length: 7 }, (_, i) => ({
      fileName: `r${i + 1}.png`,
      mimeType: 'image/png',
      data: imgBuf,
      sha256: `s${i + 1}`,
    }));
    const heavyRefReq = buildTelaShotVideoRequest({
      mode: 'ingredients',
      prompt: '群像镜头',
      durationSec: 3,
      seed: 42,
      refImages: sevenRefs,
    });
    assert.equal(heavyRefReq.payload.refs?.every((r) => r.size === 'match'), true);
    // Without installed turbo LoRA, falls back safely to 25-step base CFG 4.5 + prompt-neg + lora=none
    assert.equal(heavyRefReq.steps, 25);
    assert.equal(heavyRefReq.cfg, 4.5);
    assert.deepEqual(heavyRefReq.payload.options, ['lora=none']);
    assert.ok(heavyRefReq.payload['prompt-neg']);

    // V80 FL2VA short clip (<=8s) runs native 1920x1088 Stage 2 -> 1920x1080 output
    const flReq = buildTelaShotVideoRequest({
      mode: 'frames',
      prompt: '镜头从首帧平滑推进到尾帧',
      durationSec: 3,
      seed: 99,
      startFrame: { fileName: 'start.png', mimeType: 'image/png', data: imgBuf },
      endFrame: { fileName: 'end.png', mimeType: 'image/png', data: imgBuf },
      availableLoras: ['dmad_minimax_h3_8step_full_critic_comfyui.safetensors'],
      availableLatentUpscalers: ['minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors'],
    });
    assert.equal(flReq.workflowId, 'V80');
    assert.equal(flReq.steps, 8);
    assert.equal(flReq.sampler, 'euler');
    assert.equal(
      flReq.latentUpscaler,
      'minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors:4+4:size=1920x1088:spark-warmup=0.35'
    );
    assert.equal(flReq.outputSize, '1920x1080');
    assert.deepEqual(flReq.payload.options, [
      'lora=none',
      'lora=dmad_minimax_h3_8step_full_critic_comfyui.safetensors:1:fold',
    ]);
    assert.ok(flReq.payload['first-frame']?.startsWith('data:image/png;base64,'));
    assert.ok(flReq.payload['last-frame']?.startsWith('data:image/png;base64,'));

    // Longer FL2VA clip (>8s) drops Stage 2 to 1536x864 for 32GB VRAM safety
    const longFlReq = buildTelaShotVideoRequest({
      mode: 'frames',
      prompt: '12秒首尾帧长镜',
      durationSec: 12,
      seed: 100,
      startFrame: { fileName: 'start.png', mimeType: 'image/png', data: imgBuf },
      availableLoras: ['dmad_minimax_h3_8step_full_critic_comfyui.safetensors'],
      availableLatentUpscalers: ['minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors'],
    });
    assert.ok(longFlReq.latentUpscaler?.includes('size=1536x864'));

    // Long clip (>10s) Ref2VA auto-downscales Stage 2 to 1536x864 to prevent container OOM
    const longV78 = buildTelaShotVideoRequest({
      mode: 'ingredients',
      prompt: '15秒长镜头测试',
      durationSec: 15,
      seed: 7,
      refImages: [{ fileName: 'hero.png', mimeType: 'image/png', data: imgBuf, sha256: 'sha_1' }],
      availableLoras: ['minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors'],
      availableLatentUpscalers: ['minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors'],
    });
    assert.equal(longV78.frames, 362);
    assert.ok(longV78.latentUpscaler?.includes('size=1536x864'));
    assert.equal(longV78.outputSize, '1920x1080');

    // Missing refs in ingredients mode must fail fast
    assert.throws(() =>
      buildTelaShotVideoRequest({
        mode: 'ingredients',
        prompt: '无参考图',
        durationSec: 5,
        seed: 1,
        refImages: [],
      })
    );

    // Provisioned models.txt Pika Flex 8step HD LoRAs must pick 8-step 2-stage 1080p (never silently fall back to 4-step)
    const pikaRefReq = buildTelaShotVideoRequest({
      mode: 'ingredients',
      prompt: '参考图1080p自动选型测试',
      durationSec: 6,
      seed: 123,
      refImages: [{ fileName: 'hero.png', mimeType: 'image/png', data: imgBuf, sha256: 'sha_1' }],
      availableLoras: [
        'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors',
        'pika_h3_flex_turbo_8step_hd_ref2va.safetensors',
      ],
      availableLatentUpscalers: ['minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors'],
    });
    assert.equal(pikaRefReq.steps, 8);
    assert.equal(pikaRefReq.sampler, 'euler');
    assert.equal(pikaRefReq.shift, '12/3');
    assert.equal(pikaRefReq.outputSize, '1920x1080');
    assert.ok(pikaRefReq.latentUpscaler?.includes('4+4:size=1920x1088'));
    assert.deepEqual(pikaRefReq.payload.options, [
      'lora=none',
      'lora=pika_h3_flex_turbo_8step_hd_ref2va.safetensors:1:fold',
    ]);

    const pikaFlReq = buildTelaShotVideoRequest({
      mode: 'frames',
      prompt: '首尾帧1080p自动选型测试',
      durationSec: 6,
      seed: 124,
      startFrame: { fileName: 'start.png', mimeType: 'image/png', data: imgBuf },
      availableLoras: [
        'minimax_h3_pdmd_4nfe_comfyui_v6.safetensors',
        'pika_h3_flex_turbo_8step_hd_fl2va.safetensors',
      ],
      availableLatentUpscalers: ['minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors'],
    });
    assert.equal(pikaFlReq.steps, 8);
    assert.equal(pikaFlReq.sampler, 'euler');
    assert.equal(pikaFlReq.shift, '6/3');
    assert.equal(pikaFlReq.outputSize, '1920x1080');
    assert.ok(pikaFlReq.latentUpscaler?.includes('4+4:size=1920x1088'));
  });

  it('supports 2-tier presets (draft & 1080p), Beta knots, prompt_only style refs, and remotePath without inline upscaler', () => {
    const imgBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    // Beta knots strictly decrease from 1.0 to 0.0 with steps + 1 points
    const beta8 = computeComfyBetaKnots(8, 6).split(',').map(Number);
    assert.equal(beta8.length, 9);
    assert.equal(beta8[0], 1);
    assert.equal(beta8[8], 0);
    for (let i = 0; i < beta8.length - 1; i += 1) {
      assert.ok(beta8[i] > beta8[i + 1], `knot[${i}] must exceed knot[${i + 1}]`);
    }

    // Style/palette classification for prompt_only
    assert.equal(isStylePromptOnlyAsset({ category: 'palettes', title: 'Wong Kar Wai' }), true);
    assert.equal(isStylePromptOnlyAsset({ category: 'references', title: '电影光影色卡参考' }), true);
    assert.equal(isStylePromptOnlyAsset({ category: 'characters', title: '女主三区4K定妆卡' }), false);
    assert.equal(isStylePromptOnlyAsset({ category: 'locations', title: '雨夜巷口' }), false);

    // Draft preset: fastest blocking/camera preview (512x288 exact 16:9, 4-step, silent, match refs, spark-warmup=0, crf=23)
    const draftReq = buildTelaShotVideoRequest({
      mode: 'ingredients',
      quality: 'draft',
      prompt: '快速走位预览',
      durationSec: 5,
      seed: 11,
      refImages: [
        {
          fileName: 'hero.png',
          mimeType: 'image/png',
          data: imgBuf,
          remotePath: '/root/autodl-tmp/tela-refs/abc.png',
        },
        {
          fileName: 'mood.png',
          mimeType: 'image/png',
          data: imgBuf,
          promptOnly: true,
        },
      ],
      availableLoras: [
        'minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
        'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors',
      ],
      availableLatentUpscalers: ['minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors'],
    });
    assert.equal(draftReq.quality, 'draft');
    assert.equal(draftReq.latentUpscaler, null);
    assert.equal(draftReq.steps, 4);
    assert.equal(draftReq.size, '512x288');
    assert.equal(draftReq.outputSize, null);
    assert.equal(draftReq.payload.audio, 'none');
    assert.equal(draftReq.payload['spark-warmup'], undefined);
    assert.equal(draftReq.payload.crf, 23);
    assert.equal(draftReq.payload.upscaler, undefined);
    assert.equal(draftReq.payload.refs?.[0].data, '/root/autodl-tmp/tela-refs/abc.png');
    assert.equal(draftReq.payload.refs?.[0].size, 'match');
    assert.equal(draftReq.payload.refs?.[1].prompt_only, true);

    // FL2VA Draft auto-picks installed 4-step PDMD LoRA
    const flDraftReq = buildTelaShotVideoRequest({
      mode: 'frames',
      quality: 'draft',
      prompt: '首尾帧快速运镜预览',
      durationSec: 5,
      seed: 12,
      startFrame: { fileName: 's.png', mimeType: 'image/png', data: imgBuf },
      availableLoras: [
        'dmad_minimax_h3_8step_full_critic_comfyui.safetensors',
        'minimax_h3_pdmd_4nfe_comfyui_v6.safetensors',
      ],
    });
    assert.equal(flDraftReq.steps, 4);
    assert.equal(flDraftReq.size, '512x288');
    assert.equal(flDraftReq.payload.audio, 'none');
    assert.ok(flDraftReq.loras[0]?.includes('pdmd_4nfe'));

    // 1080p preset (best quality): exact 16:9 Stage-1 1024x576 + Beta sigma knots + 2-stage 1080p
    const hdReq = buildTelaShotVideoRequest({
      mode: 'ingredients',
      quality: '1080p',
      prompt: '精修母版镜头',
      durationSec: 6,
      seed: 22,
      refImages: [{ fileName: 'hero.png', mimeType: 'image/png', data: imgBuf }],
      availableLoras: ['minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors'],
      availableLatentUpscalers: ['minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors'],
    });
    assert.equal(hdReq.quality, '1080p');
    assert.equal(hdReq.size, '1024x576');
    assert.equal(hdReq.outputSize, '1920x1080');
    assert.ok(hdReq.knots && hdReq.knots.startsWith('1.0,'));
    assert.equal(hdReq.payload.knots, hdReq.knots);
    assert.equal(hdReq.payload.steps, undefined);
    assert.equal(hdReq.payload.upscaler, undefined);
  });

  it('builds MiniMax-H3-Image 2K and native 4K requests for txt2img, multi-ref img2img, and start/end frame editing', () => {
    const imgBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(
      pickTelaImageCheckpoint([
        'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
        'minimax_h3_image_pruned_int8_convrot.safetensors',
      ]),
      'minimax_h3_image_pruned_int8_convrot.safetensors'
    );

    const img2k = buildTelaImageRequest({
      prompt: '保持图1的场景和<image2>人物特征，生成中近景首帧',
      seed: 42,
      aspectRatio: '16:9',
      upscale4k: false,
      refImages: [
        { fileName: 'room.png', mimeType: 'image/png', data: imgBuf, remotePath: '/root/autodl-tmp/tela-refs/r1.png' },
        { fileName: 'hero.png', mimeType: 'image/png', data: imgBuf },
      ],
      availableModels: ['minimax_h3_image_pruned_int8_convrot.safetensors'],
    });
    assert.equal(img2k.workflowId, 'H3-IMAGE');
    assert.equal(img2k.model, 'minimax_h3_image_pruned_int8_convrot.safetensors');
    assert.equal(img2k.steps, 6);
    assert.equal(img2k.cfg, 1.0);
    assert.equal(img2k.size, '1920x1088');
    assert.equal(img2k.outputSize, '1920x1080');
    assert.equal(img2k.width, 1920);
    assert.equal(img2k.height, 1080);
    assert.equal(img2k.upscaled4k, false);
    assert.equal(img2k.normalizedPrompt, '保持<Picture 1>的场景和<Picture 2>人物特征，生成中近景首帧');
    assert.equal(img2k.payload.frames, 1);
    assert.equal(img2k.payload.audio, 'none');
    assert.equal(img2k.payload['image-vae'], 'auto');
    assert.deepEqual(img2k.payload.options, ['lora=none']);
    assert.equal(img2k.payload.refs?.[0].data, '/root/autodl-tmp/tela-refs/r1.png');

    const imgFast = buildTelaImageRequest({
      prompt: '电影故事写实素描，24mm广角书房全景',
      seed: 99,
      aspectRatio: '16:9',
      upscale4k: false,
      fastMode: true,
      availableModels: ['minimax_h3_image_pruned_int8_convrot.safetensors'],
    });
    assert.equal(imgFast.steps, 4);
    assert.equal(imgFast.size, '1280x736');
    assert.equal(imgFast.outputSize, '1280x720');
    assert.equal(imgFast.width, 1280);
    assert.equal(imgFast.height, 720);
    assert.equal(imgFast.upscaled4k, false);
    assert.equal(img2k.payload.refs?.[0].size, 'max');
    assert.ok(img2k.workflowShape.startsWith('tela:minimax_h3_image'));

    // Native 4K 16:9 direct output (3840x2176 -> 3840x2160) without external upscaler
    const img4k = buildTelaImageRequest({
      prompt: '电影 4K 尾帧',
      seed: 99,
      aspectRatio: '16:9',
      upscale4k: true,
    });
    assert.equal(img4k.size, '3840x2176');
    assert.equal(img4k.outputSize, '3840x2160');
    assert.equal(img4k.width, 3840);
    assert.equal(img4k.height, 2160);
    assert.equal(img4k.upscaled4k, true);
    assert.equal(img4k.payload.refs, undefined);
  });
});

describe('TelaEngineAdapter HTTP execution lifecycle & gateway resilience', () => {
  it('submits, polls through transient 502 blips, downloads MP4, frees VRAM, and cleans up via Agent relay', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    let pollCount = 0;
    const fakeMp4 = Buffer.from('00000018667479706d703432', 'hex');

    globalThis.fetch = async (url, init) => {
      const s = String(url);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${s}`);

      if (s.endsWith('/api/proxy/tela/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors', family: 'h3' }],
          }),
          { status: 200 }
        );
      }
      if (s.endsWith('/api/proxy/tela/v1/videos') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'vid_001', status: 'queued', progress: 0 }), {
          status: 202,
        });
      }
      if (s.endsWith('/api/proxy/tela/v1/videos/vid_001') && method === 'GET') {
        pollCount += 1;
        if (pollCount === 1) {
          return new Response('Bad Gateway', { status: 502 });
        }
        if (pollCount === 2) {
          return new Response(
            JSON.stringify({ id: 'vid_001', status: 'in_progress', progress: 55, elapsed_s: 8.2 }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({ id: 'vid_001', status: 'completed', progress: 100, elapsed_s: 16.4 }),
          { status: 200 }
        );
      }
      if (s.endsWith('/api/proxy/tela/v1/videos/vid_001/content') && method === 'GET') {
        return new Response(fakeMp4, { status: 200, headers: { 'Content-Type': 'video/mp4' } });
      }
      if (s.endsWith('/api/proxy/tela/v1/videos/vid_001') && method === 'DELETE') {
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }
      if (s.endsWith('/api/proxy/tela/free') && method === 'POST') {
        return new Response(JSON.stringify({ freed: true }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    try {
      const adapter = new TelaEngineAdapter({
        mode: 'standalone',
        comfyUrl: 'https://demo.seetacloud.com:6006',
        agentUrl: 'https://demo.seetacloud.com:6008',
      });

      const models = await adapter.listModels();
      assert.equal(models.length, 1);
      assert.equal(models[0].id, 'minimax_h3_ref2va_pruned_int8_convrot.safetensors');

      const job = await adapter.submitVideo({ prompt: 'test', frames: 73 });
      assert.equal(job.id, 'vid_001');

      const progressSeen = [];
      const done = await adapter.waitForVideo(job.id, {
        pollIntervalMs: 10,
        onProgress: (p) => progressSeen.push(p),
      });
      assert.equal(done.status, 'completed');
      assert.deepEqual(progressSeen, [55, 100]);

      const buf = await adapter.downloadVideo(job.id);
      assert.deepEqual(buf, fakeMp4);

      await adapter.deleteVideo(job.id);
      const freed = await adapter.freeVram();
      assert.equal(freed, true);

      assert.ok(calls.includes('DELETE https://demo.seetacloud.com:6008/api/proxy/tela/v1/videos/vid_001'));
      assert.ok(calls.includes('POST https://demo.seetacloud.com:6008/api/proxy/tela/free'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('streams SSE events + live preview, supports remix, SHA-256 ref cache, and archive reconciliation', async () => {
    const originalFetch = globalThis.fetch;
    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const fakeMp4 = Buffer.from('00000018667479706d703432', 'hex');
    const sha = 'a'.repeat(64);
    let uploadedRefCount = 0;

    globalThis.fetch = async (url, init) => {
      const s = String(url);
      const method = init?.method ?? 'GET';

      if (s.includes(`/api/tela/refs/stat?sha256=${sha}`)) {
        return new Response(
          JSON.stringify(
            uploadedRefCount > 0
              ? { exists: true, sha256: sha, path: `/root/autodl-tmp/tela-refs/${sha}.png`, bytes: 8 }
              : { exists: false, sha256: sha, path: null, bytes: 0 }
          ),
          { status: 200 }
        );
      }
      if (s.includes(`/api/tela/refs/upload?sha256=${sha}`) && method === 'POST') {
        uploadedRefCount += 1;
        return new Response(
          JSON.stringify({ sha256: sha, path: `/root/autodl-tmp/tela-refs/${sha}.png`, bytes: 8, deduplicated: false }),
          { status: 200 }
        );
      }
      if (s.endsWith('/api/proxy/tela/v1/videos/vid_sse/events')) {
        const sseBody =
          `event: progress\ndata: ${JSON.stringify({ id: 'vid_sse', status: 'in_progress', stage: 'sampling', step: 2, steps: 8, progress: 42, preview_available: true })}\n\n` +
          `event: completed\ndata: ${JSON.stringify({ id: 'vid_sse', status: 'completed', stage: 'completed', progress: 100, metrics: { encode_ms: 120, sample_ms: 4200, mux_ms: 300 } })}\n\n`;
        return new Response(sseBody, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        });
      }
      if (s.endsWith('/api/proxy/tela/v1/videos/vid_sse/preview')) {
        return new Response(fakeJpeg, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
      }
      if (s.endsWith('/api/proxy/tela/v1/videos/vid_sse/remix') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'vid_remix_2', status: 'queued', progress: 0 }), {
          status: 202,
        });
      }
      if (s.endsWith('/api/proxy/tela/v1/videos/vid_archived')) {
        return new Response('Not Found', { status: 404 });
      }
      if (s.includes('/api/tela/archive/download?jobId=vid_archived')) {
        return new Response(fakeMp4, { status: 200, headers: { 'Content-Type': 'video/mp4' } });
      }
      return new Response('Not Found', { status: 404 });
    };

    try {
      const agent = new AgentClient({ agentUrl: 'https://demo.seetacloud.com:6008' });
      const adapter = new TelaEngineAdapter({
        mode: 'standalone',
        comfyUrl: 'https://demo.seetacloud.com:6006',
        agentUrl: 'https://demo.seetacloud.com:6008',
      });

      // SHA-256 ref upload deduplicates on second call
      const p1 = await agent.ensureTelaRefUploaded(sha, 'png', Buffer.from('12345678'));
      const p2 = await agent.ensureTelaRefUploaded(sha, 'png', Buffer.from('12345678'));
      assert.equal(p1, `/root/autodl-tmp/tela-refs/${sha}.png`);
      assert.equal(p2, p1);
      assert.equal(uploadedRefCount, 1);

      // SSE + live preview + telemetry metrics
      const previews = [];
      const done = await adapter.waitForVideo('vid_sse', {
        useSse: true,
        fetchPreviews: true,
        onProgress: (_p, _s, _e, detail) => {
          if (detail?.previewDataUrl) previews.push(detail.previewDataUrl);
        },
      });
      assert.equal(done.status, 'completed');
      assert.equal(done.metrics?.sample_ms, 4200);
      assert.equal(previews.length, 1);
      assert.ok(previews[0].startsWith('data:image/jpeg;base64,'));

      // Remix
      const remixed = await adapter.remixVideo('vid_sse', { prompt: '微调镜头光影' });
      assert.equal(remixed.id, 'vid_remix_2');

      // Reconciliation falls back to Agent's harvested archive after Tela stop
      const rec = await adapter.reconcileVideoJob('vid_archived', agent);
      assert.equal(rec.state, 'completed');
      assert.equal(rec.source, 'archive');
      assert.deepEqual(rec.buffer, fakeMp4);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('runs Tela H3-Image /v1/images submit -> SSE wait -> PNG download -> delete lifecycle', async () => {
    const originalFetch = globalThis.fetch;
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const calls = [];

    globalThis.fetch = async (url, init) => {
      const s = String(url);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${s}`);
      if (s.endsWith('/api/proxy/tela/v1/images') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'img_001', object: 'image', status: 'queued', progress: 0 }), {
          status: 202,
        });
      }
      if (s.endsWith('/api/proxy/tela/v1/images/img_001/events')) {
        const sse =
          `event: progress\ndata: ${JSON.stringify({ id: 'img_001', status: 'in_progress', stage: 'sampling', step: 3, steps: 6, progress: 54 })}\n\n` +
          `event: completed\ndata: ${JSON.stringify({ id: 'img_001', status: 'completed', stage: 'completed', progress: 100, metrics: { output_width: 1920, output_height: 1080 } })}\n\n`;
        return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
      if (s.endsWith('/api/proxy/tela/v1/images/img_001/content')) {
        return new Response(fakePng, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
      if (s.endsWith('/api/proxy/tela/v1/images/img_001') && method === 'DELETE') {
        return new Response(JSON.stringify({ id: 'img_001', deleted: true }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    try {
      const adapter = new TelaEngineAdapter({
        mode: 'standalone',
        comfyUrl: 'https://demo.seetacloud.com:6006',
        agentUrl: 'https://demo.seetacloud.com:6008',
      });
      const sub = await adapter.submitImage({ prompt: 'test still', frames: 1, 'image-vae': 'auto' });
      assert.equal(sub.id, 'img_001');
      const seen = [];
      const done = await adapter.waitForImage(sub.id, {
        useSse: true,
        onProgress: (p) => seen.push(p),
      });
      assert.equal(done.status, 'completed');
      assert.equal(done.metrics?.output_width, 1920);
      assert.deepEqual(seen, [54, 100]);
      const png = await adapter.downloadImage(sub.id);
      assert.deepEqual(png, fakePng);
      await adapter.deleteImage(sub.id);
      assert.ok(calls.includes('DELETE https://demo.seetacloud.com:6008/api/proxy/tela/v1/images/img_001'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('Cross-engine GPU scheduler handoff & Tela provisioning', () => {
  it('propagates previousShape across ComfyUI <-> Tela switches for bidirectional /free', async () => {
    const scheduler = new GpuJobScheduler();
    const transitions = [];

    await scheduler.enqueue({
      jobId: 'c1',
      serverId: '5090',
      workflowShape: 'comfyui:v78',
      run: async ({ needsModelFree, previousShape }) => {
        transitions.push({ job: 'c1', needsModelFree, previousShape });
      },
    });
    await scheduler.enqueue({
      jobId: 't1',
      serverId: '5090',
      workflowShape: 'tela:ref2va',
      run: async ({ needsModelFree, previousShape }) => {
        transitions.push({ job: 't1', needsModelFree, previousShape });
      },
    });
    await scheduler.enqueue({
      jobId: 't2',
      serverId: '5090',
      workflowShape: 'tela:ref2va',
      run: async ({ needsModelFree, previousShape }) => {
        transitions.push({ job: 't2', needsModelFree, previousShape });
      },
    });
    await scheduler.enqueue({
      jobId: 'c2',
      serverId: '5090',
      workflowShape: 'comfyui:g02',
      run: async ({ needsModelFree, previousShape }) => {
        transitions.push({ job: 'c2', needsModelFree, previousShape });
      },
    });

    assert.deepEqual(transitions, [
      { job: 'c1', needsModelFree: false, previousShape: null },
      { job: 't1', needsModelFree: true, previousShape: 'comfyui:v78' },
      { job: 't2', needsModelFree: false, previousShape: 'tela:ref2va' },
      { job: 'c2', needsModelFree: true, previousShape: 'tela:ref2va' },
    ]);

    // Two-level engine clustering: queued tela:fl2va runs before comfyui:v78 while on tela:ref2va
    const clusterSched = new GpuJobScheduler();
    const order = [];
    let releaseFirst;
    const firstHold = new Promise((r) => {
      releaseFirst = r;
    });
    const j1 = clusterSched.enqueue({
      jobId: 'j1',
      serverId: '5090-b',
      workflowShape: 'tela:ref2va',
      run: async () => {
        order.push('j1:tela-ref2va');
        await firstHold;
      },
    });
    const j2 = clusterSched.enqueue({
      jobId: 'j2',
      serverId: '5090-b',
      workflowShape: 'comfyui:v78',
      run: async () => {
        order.push('j2:comfy-v78');
      },
    });
    const j3 = clusterSched.enqueue({
      jobId: 'j3',
      serverId: '5090-b',
      workflowShape: 'tela:fl2va',
      run: async () => {
        order.push('j3:tela-fl2va');
      },
    });
    releaseFirst();
    await Promise.all([j1, j2, j3]);
    assert.deepEqual(order, ['j1:tela-ref2va', 'j3:tela-fl2va', 'j2:comfy-v78']);
  });

  it('builds install_tela.sh command and deploys + inspects Tela via ProvisionService', async () => {
    const agentDir = resolveAgentAssetsDir();
    const bundleDir = resolveComfyBundleDir();
    const installCmd = buildInstallTelaCommand(agentDir);
    assert.ok(installCmd.includes('base64 -d'));
    assert.ok(installCmd.includes('/tmp/ad-install-tela.sh'));

    const originalFetch = globalThis.fetch;
    let stopTelaCalled = 0;
    let execCalled = 0;
    let startTelaCalled = 0;

    globalThis.fetch = async (url, init) => {
      const s = String(url);
      const method = init?.method ?? 'GET';
      if (s.endsWith('/api/tela/stop') && method === 'POST') {
        stopTelaCalled += 1;
        return new Response(JSON.stringify({ stopped: true }), { status: 200 });
      }
      if (s.endsWith('/api/exec') && method === 'POST') {
        execCalled += 1;
        return new Response(
          '[cuda] detected driver CUDA 13.0 -> cu134\n[done] installed tela to /opt/tela/bin/tela\n__AF_EXEC_DONE__{"code":0,"durationMs":800}\n',
          { status: 200 }
        );
      }
      if (s.endsWith('/api/tela/start') && method === 'POST') {
        startTelaCalled += 1;
        return new Response(JSON.stringify({ started: true, online: true, port: 6009 }), {
          status: 200,
        });
      }
      if (s.endsWith('/api/tela/status')) {
        return new Response(
          JSON.stringify({
            installed: true,
            binaryPath: '/opt/tela/bin/tela',
            version: '0.6.1',
            running: true,
            healthy: true,
            port: 6009,
            modelsDir: '/root/autodl-fs/models',
          }),
          { status: 200 }
        );
      }
      if (s.endsWith('/api/proxy/tela/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors' }],
          }),
          { status: 200 }
        );
      }
      if (s.endsWith('/api/workflows')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      if (s.endsWith('/api/nodes')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      if (s.endsWith('/object_info')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (s.endsWith('/api/models')) {
        return new Response(
          JSON.stringify({ realDir: '/root/autodl-fs/models', storage: { autodlFsAvailable: true } }),
          { status: 200 }
        );
      }
      if (s.includes('/api/files/stat')) {
        return new Response(JSON.stringify({ exists: false }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    try {
      const agentClient = new AgentClient({ agentUrl: 'https://agent.local:6008' });
      const comfyClient = new ComfyClient({ comfyUrl: 'https://comfy.local:6006' });
      const telaAdapter = new TelaEngineAdapter({
        mode: 'standalone',
        comfyUrl: 'https://comfy.local:6006',
        agentUrl: 'https://agent.local:6008',
      });

      const syncRes = await syncWorkstationResources({
        workstationId: 'ws-5090',
        agentClient,
        comfyClient,
        telaAdapter,
        scopes: ['tela'],
        bundleDir,
        agentDir,
      });

      assert.equal(syncRes.ok, true);
      assert.equal(syncRes.telaInstalled, true);
      assert.equal(syncRes.telaStarted, true);
      assert.equal(stopTelaCalled, 1);
      assert.equal(execCalled, 1);
      assert.equal(startTelaCalled, 1);
      assert.equal(syncRes.inspection?.tela?.healthy, true);
      assert.equal(syncRes.inspection?.tela?.availableModels.length, 1);

      const inspected = await inspectWorkstationResources({
        workstationId: 'ws-5090',
        agentClient,
        comfyClient,
        telaAdapter,
        bundleDir,
      });
      assert.equal(inspected.summary.tela?.healthy, true);
      assert.equal(inspected.summary.tela?.modelCount, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('installs latest Tela by default and bundles libtela.so bridge for v0.6.0/v0.6.1', async () => {
    const agentDir = resolveAgentAssetsDir();
    assert.ok(AGENT_BUNDLE_FILES.includes('tela_serve_bridge.py'));

    const installScript = fs.readFileSync(path.join(agentDir, 'install_tela.sh'), 'utf8');
    assert.ok(installScript.includes('VERSION="${TELA_VERSION:-latest}"'));
    assert.ok(installScript.includes('resolve_latest_tag'));

    const zipBuf = await packAgentBundle(agentDir);
    assert.ok(zipBuf.includes(Buffer.from('tela_serve_bridge.py')));

    // Verify Python syntax & pure helper functions of tela_serve_bridge.py & comfy_agent.py
    const pyCheck = `
import importlib.util, os, pathlib, sys, tempfile
spec = importlib.util.spec_from_file_location("tela_serve_bridge", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
w, h, rgb = mod.parse_ppm_p6(b"P6\\n# comment\\n2 1\\n255\\n\\x01\\x02\\x03\\x04\\x05\\x06")
assert (w, h, rgb) == (2, 1, b"\\x01\\x02\\x03\\x04\\x05\\x06")
assert mod.parse_ref_megapixels("match", 1024, 1024) == 0.0
assert abs(mod.parse_ref_megapixels("max", 1024, 1024) - 1.0) < 1e-6
assert mod.parse_output_size("960x544") == (960, 544, None)
assert mod.parse_output_size("0.92mp") == (0, 0, "0.92")
assert mod.parse_window_mask("0..2") == 0b111
assert mod.build_output_vf(1920, 1088, 1920, 1080) == "crop=1920:1080:0:4"
assert mod.build_output_vf(1536, 864, 1920, 1080) == "scale=1920:1080:flags=lanczos:force_original_aspect_ratio=increase,crop=1920:1080"
assert mod.build_output_vf(1920, 1080, 1920, 1080) is None
st, vol = mod.split_tela_options(["checkpoint=fl2va.safetensors", "first-frame=/tmp/a.png", "last-frame=/tmp/b.png"])
assert st == ["checkpoint=fl2va.safetensors"]
assert vol == {"first-frame": "/tmp/a.png", "last-frame": "/tmp/b.png"}
act, delta = mod.compute_tela_set_delta(st, vol, ["checkpoint=fl2va.safetensors", "first-frame=/tmp/c.png", "last-frame=/tmp/b.png"])
assert act == "incremental" and delta == ["first-frame=/tmp/c.png"]
act2, delta2 = mod.compute_tela_set_delta(st, vol, ["checkpoint=ref2va.safetensors", "first-frame=/tmp/c.png", "last-frame=/tmp/b.png"])
assert act2 == "reset" and delta2[0] == "reset=on"

# Verify lossless PNG frame encoding & exact 32-px centered crop for H3-Image
with tempfile.TemporaryDirectory() as img_td:
    raw_rgb = bytes([120, 80, 40] * (8 * 6))
    png_out = os.path.join(img_td, "out.png")
    fw, fh = mod.encode_png_bytes(raw_rgb, 8, 6, png_out, img_td, target_w=8, target_h=4)
    assert (fw, fh) == (8, 4)
    assert os.path.isfile(png_out) and os.path.getsize(png_out) > 20
    with open(png_out, "rb") as pf:
        assert pf.read(8) == b"\\x89PNG\\r\\n\\x1a\\n"

# Verify comfy_agent.py TelaRequestGate & SHA-256 ref cache validation
spec2 = importlib.util.spec_from_file_location("comfy_agent", sys.argv[2])
ag = importlib.util.module_from_spec(spec2)
spec2.loader.exec_module(ag)
gate = ag.TelaRequestGate()
gate.enter_request()
gate.leave_request()
gate.enter_exclusive()
gate.leave_exclusive()
with tempfile.TemporaryDirectory() as td:
    cfg = ag.Config(os.path.join(td, "agent_config.json"), {"tela_vram_budget": "28gb", "tela_gpu_limit": 90})
    assert cfg.proxy_timeout_sec == 600
    assert cfg.tela_vram_budget == "28gb"
    assert cfg.tela_gpu_limit == 90
    tm = ag.TelaManager(cfg, td)
    # Verify libtela.so bridge is preferred in default auto mode for Tela v0.6.3+ (ABI v5)
    fake_root = pathlib.Path(td) / "opt_tela"
    (fake_root / "bin").mkdir(parents=True)
    (fake_root / "lib").mkdir(parents=True)
    fake_bin = fake_root / "bin" / "tela"
    fake_bin.write_text("#!/bin/sh\\necho 'sfumato tela 0.6.3 (abi v5)'\\n")
    fake_bin.chmod(0o755)
    (fake_root / "lib" / "libtela.so").write_bytes(b"ELF")
    (pathlib.Path(td) / "tela_serve_bridge.py").write_text("# bridge\\n")
    os.environ.pop("TELA_SERVE_BACKEND", None)
    use_b, _, _, _ = tm._should_use_libtela_bridge(str(fake_bin))
    assert use_b is True, "expected libtela bridge enabled in auto mode for Tela 0.6.3"
    os.environ["TELA_SERVE_BACKEND"] = "native"
    use_n, _, _, _ = tm._should_use_libtela_bridge(str(fake_bin))
    assert use_n is False, "expected native mode override to disable bridge"
    os.environ.pop("TELA_SERVE_BACKEND", None)
    try:
        tm.stat_ref_cache("../etc/passwd")
        raise AssertionError("expected HttpError for invalid sha256")
    except ag.HttpError as e:
        assert e.status == 400
print("OK")
`;
    const out = execFileSync(
      'python3',
      [
        '-c',
        pyCheck,
        path.join(agentDir, 'tela_serve_bridge.py'),
        path.join(agentDir, 'comfy_agent.py'),
      ],
      { encoding: 'utf8' }
    );
    assert.equal(out.trim(), 'OK');
  });

  it('builds synchronized 3-zone 4K casting & clay sheet panel requests with exact 1:1 zone sizes and H3-Image reference normalization', () => {
    const models = [
      'minimax_h3_fl2va_pruned_int8_convrot.safetensors',
      'minimax_h3_image_pruned_int8_convrot.safetensors',
    ];
    const left = buildTelaImageRequest({
      availableModels: models,
      aspectRatio: '3:4',
      upscale4k: false,
      size: '1536x2176',
      outputSize: '1536x2160',
      seed: 1001,
      steps: 6,
      prompt: '严格继承图1人物面部骨相与服装，单人正面胸部以上特写定妆照',
      refImages: [{ remotePath: '/tmp/user_ref1_leftpad.png', sha256: 'a'.repeat(64) }],
    });
    assert.equal(left.size, '1536x2176');
    assert.equal(left.outputSize, '1536x2160');
    assert.equal(left.payload['output-size'], '1536x2160');
    assert.equal(left.payload['image-vae'], 'auto');
    assert.match(left.normalizedPrompt, /<Picture 1>/);

    const center = buildTelaImageRequest({
      availableModels: models,
      aspectRatio: '9:16',
      upscale4k: false,
      size: '1152x2176',
      outputSize: '1152x2160',
      seed: 1002,
      steps: 6,
      prompt: '严格锁定图1（正面胸部以上特写）并承接图2服装版型，延展为正面全身站立定妆照',
      refImages: [
        { remotePath: '/tmp/anchor_closeup.png', sha256: 'b'.repeat(64) },
        { remotePath: '/tmp/user_ref1.png', sha256: 'a'.repeat(64) },
      ],
    });
    assert.equal(center.size, '1152x2176');
    assert.equal(center.outputSize, '1152x2160');
    assert.equal(center.payload.refs?.length, 2);
    assert.match(center.normalizedPrompt, /<Picture 1>.*<Picture 2>/);

    const right = buildTelaImageRequest({
      availableModels: models,
      aspectRatio: '9:16',
      upscale4k: false,
      size: '1152x2176',
      outputSize: '1152x2160',
      seed: 1003,
      steps: 6,
      prompt: '严格锁定图1发长与图2身高比例，同时尊重图3至图9细节，180度纯背面全身站立',
      refImages: Array.from({ length: 9 }, (_, i) => ({
        remotePath: `/tmp/ref_${i + 1}.png`,
        sha256: String(i + 1).repeat(64),
      })),
    });
    assert.equal(right.size, '1152x2176');
    assert.equal(right.outputSize, '1152x2160');
    assert.equal(right.payload.refs?.length, 9);
    assert.equal(right.payload.refs?.[0]?.size, 'match');
    assert.match(right.normalizedPrompt, /<Picture 1>.*<Picture 2>.*<Picture 3>.*<Picture 9>/);
  });
});
