import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  AgentClient,
  ComfyClient,
  ComfyWatchdogService,
  GpuJobScheduler,
  TelaEngineAdapter,
  WATCHDOG_COOLDOWN_MS,
  buildA02Upscale4kWorkflow,
  buildG02Img2ImgWorkflow,
  buildMossImageWorkflow,
  computeWorkflowShape,
  normalizeReferenceTags,
  packAgentBundle,
  pickComfyImageOutputs,
} from '../dist/index.js';

describe('workflowShape & GpuJobScheduler', () => {
  it('computes deterministic model fingerprint ignoring non-loader nodes', () => {
    const wf1 = {
      '1': { class_type: 'VAELoader', inputs: { vae_name: 'ae.safetensors' } },
      '2': { class_type: 'UNETLoader', inputs: { unet_name: 'h3.safetensors' } },
      '3': { class_type: 'KSampler', inputs: { seed: 123 } },
    };
    const wf2 = {
      '9': { class_type: 'UNETLoader', inputs: { unet_name: 'h3.safetensors' } },
      '8': { class_type: 'VAELoader', inputs: { vae_name: 'ae.safetensors' } },
      '7': { class_type: 'KSampler', inputs: { seed: 999 } },
    };
    assert.equal(computeWorkflowShape(wf1), computeWorkflowShape(wf2));
  });

  it('enforces single-GPU mutex and affinity-first ordering', async () => {
    const scheduler = new GpuJobScheduler();
    const order = [];
    const freeFlags = [];
    let releaseFirst;
    const firstGate = new Promise((res) => {
      releaseFirst = res;
    });

    const p1 = scheduler.enqueue({
      jobId: 'j1',
      serverId: '5090',
      workflowShape: 'shapeA',
      run: async ({ needsModelFree }) => {
        order.push('j1');
        freeFlags.push(needsModelFree);
        await firstGate;
      },
    });
    const p2 = scheduler.enqueue({
      jobId: 'j2',
      serverId: '5090',
      workflowShape: 'shapeB',
      run: async ({ needsModelFree }) => {
        order.push('j2');
        freeFlags.push(needsModelFree);
      },
    });
    const p3 = scheduler.enqueue({
      jobId: 'j3',
      serverId: '5090',
      workflowShape: 'shapeA',
      run: async ({ needsModelFree }) => {
        order.push('j3');
        freeFlags.push(needsModelFree);
      },
    });

    releaseFirst();
    await Promise.all([p1, p2, p3]);
    assert.deepEqual(order, ['j1', 'j3', 'j2']);
    assert.deepEqual(freeFlags, [false, false, true]);
  });
});

describe('ComfyClient gateway anti-false-missing', () => {
  it('returns unknown instead of missing on transient 502/404 from gateway', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.endsWith('/queue')) {
        return new Response(JSON.stringify({ queue_running: [], queue_pending: [] }), {
          status: 200,
        });
      }
      return new Response('Bad Gateway', { status: 502 });
    };
    try {
      const client = new ComfyClient({ comfyUrl: 'https://demo.seetacloud.com:6006' });
      const res = await client.readPromptState('prompt-123');
      assert.equal(res.state, 'unknown');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('ComfyWatchdogService', () => {
  it('never restarts when queue is non-empty and respects 2-fail + cooldown', async () => {
    let now = 1_000_000;
    let queueCount = 1;
    let restarts = 0;

    const wd = new ComfyWatchdogService({
      getServiceStatus: () => 'running',
      probeComfy: async () => false,
      getQueueActiveCount: async () => queueCount,
      isAgentReachable: async () => true,
      startService: async () => {
        restarts += 1;
        return true;
      },
      nowMs: () => now,
    });

    const saved = await wd.tick();
    assert.equal(saved.action, 'busy_queue_saved');
    assert.equal(restarts, 0);

    queueCount = 0;
    const f1 = await wd.tick();
    assert.equal(f1.action, 'failure_recorded');
    assert.equal(f1.failCount, 1);

    const r1 = await wd.tick();
    assert.equal(r1.action, 'restarted');
    assert.equal(restarts, 1);

    // Within cooldown window, 2 more failures must NOT restart again.
    await wd.tick();
    const cd = await wd.tick();
    assert.equal(cd.action, 'cooldown');
    assert.equal(restarts, 1);

    now += WATCHDOG_COOLDOWN_MS + 1;
    const r2 = await wd.tick();
    assert.equal(r2.action, 'restarted');
    assert.equal(restarts, 2);
  });
});

describe('Agent bundle packager', () => {
  it('packages migrated assets/agent scripts into a non-empty zip buffer', async () => {
    const agentDir = path.resolve(import.meta.dirname, '../assets/agent');
    const buf = await packAgentBundle(agentDir);
    assert.ok(buf.length > 10_000, `Expected zip > 10KB, got ${buf.length}`);
    // ZIP magic bytes: PK\x03\x04
    assert.equal(buf[0], 0x50);
    assert.equal(buf[1], 0x4b);
  });
});

describe('AgentClient telemetry parsing & local-service relay', () => {
  it('parses comfy_agent.py /api/system payload and builds Agent relay URLs for Tela', async () => {
    const originalFetch = globalThis.fetch;
    const requestedUrls = [];
    globalThis.fetch = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      if (s.endsWith('/api/system')) {
        return new Response(
          JSON.stringify({
            gpu: [
              {
                index: 0,
                name: 'NVIDIA GeForce RTX 5090',
                memoryTotalMiB: 32768,
                memoryUsedMiB: 2048,
                utilizationPercent: 12,
                temperatureC: 44,
              },
            ],
            disk: [
              { path: '/', totalBytes: 30 * 1024 ** 3, freeBytes: 15 * 1024 ** 3 },
              { path: '/root/autodl-fs', totalBytes: 500 * 1024 ** 3, freeBytes: 300 * 1024 ** 3 },
            ],
          }),
          { status: 200 }
        );
      }
      if (s.endsWith('/api/proxy/tela/health')) {
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };
    try {
      const agent = new AgentClient({
        agentUrl: 'https://uu126024-demo.bjb2.seetacloud.com:8443/',
      });
      const tel = await agent.getSystemTelemetry();
      assert.equal(tel.gpuName, 'NVIDIA GeForce RTX 5090');
      assert.equal(tel.vramTotalGb, 32);
      assert.equal(tel.vramUsedGb, 2);
      assert.equal(tel.gpuTempC, 44);
      assert.equal(tel.gpuUtilPercent, 12);
      assert.equal(tel.autodlFsAvailable, true);
      assert.equal(
        agent.buildProxyUrl('tela', '/health'),
        'https://uu126024-demo.bjb2.seetacloud.com:8443/api/proxy/tela/health'
      );

      const tela = new TelaEngineAdapter({
        mode: 'standalone',
        comfyUrl: 'https://u126024-demo.bjb2.seetacloud.com:8443',
        agentUrl: 'https://uu126024-demo.bjb2.seetacloud.com:8443',
      });
      const probe = await tela.probe();
      assert.equal(probe.reachable, true);
      assert.ok(probe.message.includes('Agent relay'));
      assert.ok(requestedUrls.some((u) => u.endsWith('/api/proxy/tela/health')));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('G02 img2img workflow builder & output picker', () => {
  it('normalizes Chinese/H3 reference tags and wires only provided reference slots', () => {
    assert.equal(
      normalizeReferenceTags('让图1人物穿上<Picture 2>的风衣，站在图 3场景中'),
      '让<image1>人物穿上<image2>的风衣，站在<image3>场景中'
    );

    const built = buildG02Img2ImgWorkflow({
      prompt: '保持图1面部，换上霓虹夜景',
      negativePrompt: '模糊',
      aspectRatio: '9:16',
      seed: 4242,
      steps: 24,
      uploadedRefNames: ['ref_a.png', 'ref_b.png'],
    });

    assert.equal(built.workflowId, 'G02');
    assert.equal(built.width, 1080);
    assert.equal(built.height, 1920);
    assert.equal(built.normalizedPrompt, '保持<image1>面部，换上霓虹夜景');
    assert.equal(built.workflow['101']?.inputs.image, 'ref_a.png');
    assert.equal(built.workflow['102']?.inputs.image, 'ref_b.png');
    assert.equal(built.workflow['103'], undefined);
    assert.deepEqual(built.workflow['37']?.inputs['images.image_1'], ['101', 0]);
    assert.deepEqual(built.workflow['37']?.inputs['images.image_2'], ['102', 0]);
    assert.equal(built.workflow['37']?.inputs['images.image_3'], undefined);
    assert.equal(built.workflow['23']?.inputs.seed, 4242);
    assert.equal(built.workflow['23']?.inputs.steps, 24);

    // 0 references -> G01 text-to-image
    const builtG01 = buildG02Img2ImgWorkflow({
      prompt: '电影感雨夜霓虹街头',
      aspectRatio: '16:9',
      seed: 777,
      steps: 20,
      uploadedRefNames: [],
    });
    assert.equal(builtG01.workflowId, 'G01');
    assert.equal(builtG01.workflow['101'], undefined);
    assert.equal(builtG01.workflow['37']?.inputs['images.image_1'], undefined);
    assert.equal(builtG01.workflow['43']?.inputs.filename_prefix, 'ad_t2i');
  });

  it('builds G11 text-to-image and G12 reference edit workflows for MOSS-Image', () => {
    const g11 = buildMossImageWorkflow({
      prompt: '电影感雨夜霓虹街头',
      aspectRatio: '16:9',
      seed: 101,
      uploadedRefNames: [],
    });
    assert.equal(g11.workflowId, 'G11');
    assert.equal(g11.width, 1920);
    assert.equal(g11.height, 1080);
    assert.equal(g11.workflow['4']?.inputs.type, 'moss_image');
    assert.equal(g11.workflow['5']?.inputs.unet_name, 'moss_image_sft_int8_convrot.safetensors');
    assert.equal(g11.workflow['36']?.class_type, 'EmptyFlux2LatentImage');
    assert.equal(g11.workflow['42']?.inputs.multiple, 16);
    assert.equal(g11.workflow['23']?.inputs.sampler_name, 'er_sde');
    assert.equal(g11.workflow['23']?.inputs.cfg, 2.5);
    assert.equal(g11.workflow['47'], undefined);
    assert.equal(g11.workflow['101'], undefined);

    const g12 = buildMossImageWorkflow({
      prompt: '将人物的夹克换成黑色羊毛大衣，保持面部和背景不变',
      aspectRatio: '9:16',
      seed: 202,
      uploadedRefNames: ['ref_a.png', 'ref_b.png'],
    });
    assert.equal(g12.workflowId, 'G12');
    assert.equal(g12.width, 1080);
    assert.equal(g12.height, 1920);
    assert.equal(g12.workflow['47']?.inputs.lora_name, 'moss_image_edit_lora_rank_64_bf16.safetensors');
    assert.equal(g12.workflow['40']?.class_type, 'SkipLayerGuidanceDiTSimple');
    assert.equal(g12.workflow['37']?.class_type, 'TextEncodeMOSSImageEdit');
    assert.equal(g12.workflow['37']?.inputs.edit_format, 'Moss-Image-Edit');
    assert.deepEqual(g12.workflow['37']?.inputs['images.image_0'], ['111', 0]);
    assert.deepEqual(g12.workflow['37']?.inputs['images.image_1'], ['112', 0]);
    assert.equal(g12.workflow['37']?.inputs['images.image_2'], undefined);
    assert.equal(g12.workflow['101']?.inputs.image, 'ref_a.png');
    assert.equal(g12.workflow['102']?.inputs.image, 'ref_b.png');
    assert.equal(g12.workflow['23']?.inputs.sampler_name, 'euler');
    assert.equal(g12.workflow['23']?.inputs.scheduler, 'normal');
    assert.equal(g12.workflow['23']?.inputs.cfg, 4.0);
  });

  it('builds A02 Kandinsky 4K upscale workflow at 2x target dimensions', () => {
    const a02 = buildA02Upscale4kWorkflow({
      sourceImageName: 'ad_src.png',
      aspectRatio: '16:9',
      filenamePrefix: 'ad_4k_test',
    });
    assert.equal(a02.workflowId, 'A02');
    assert.equal(a02.width, 3840);
    assert.equal(a02.height, 2160);
    assert.equal(a02.workflow['2']?.inputs.image, 'ad_src.png');
    assert.equal(a02.workflow['4']?.inputs.width, 3840);
    assert.equal(a02.workflow['4']?.inputs.height, 2160);
    assert.equal(a02.workflow['5']?.inputs.filename_prefix, 'ad_4k_test');
  });

  it('picks only non-temp/non-input image outputs from ComfyUI history', () => {
    const picked = pickComfyImageOutputs({
      '43': {
        images: [
          { filename: 'preview.png', type: 'temp' },
          { filename: 'ad_img2img_00001_.png', subfolder: '', type: 'output' },
        ],
      },
    });
    assert.equal(picked.length, 1);
    assert.equal(picked[0].filename, 'ad_img2img_00001_.png');
  });
});
