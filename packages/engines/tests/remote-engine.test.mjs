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
  buildA01Upscale4kWorkflow,
  buildG02Img2ImgWorkflow,
  computeWorkflowShape,
  extractProbeSemver,
  formatComfyCrashDiagnostic,
  getBundledAgentVersionInfo,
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

  it('fails fast when prompt disappears from both /queue and /history (backend crash/restart) and attaches Agent diagnostic', async () => {
    const originalFetch = globalThis.fetch;
    const originalWs = globalThis.WebSocket;
    globalThis.WebSocket = undefined;
    let pollCount = 0;
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.endsWith('/queue')) {
        pollCount += 1;
        // First poll sees job running; subsequent polls simulate crashed & restarted empty server
        return new Response(
          JSON.stringify({
            queue_running: pollCount === 1 ? [[0, 'prompt-crash']] : [],
            queue_pending: [],
          }),
          { status: 200 }
        );
      }
      if (s.includes('/history/prompt-crash')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };
    try {
      const client = new ComfyClient({ comfyUrl: 'https://demo.seetacloud.com:6006' });
      const started = Date.now();
      await assert.rejects(
        () =>
          client.waitForPrompt('prompt-crash', {
            clientId: 'test-client',
            timeoutMs: 30_000,
            pollIntervalMs: 250,
            missingFailThreshold: 3,
            missingGraceMs: 0,
            getCrashDiagnostic: async () =>
              formatComfyCrashDiagnostic(
                {
                  online: true,
                  pid: 447574,
                  pidAlive: true,
                  port: 6006,
                  lastStartAt: new Date(started + 50).toISOString(),
                  lastStartError: null,
                  lastExitCode: -9,
                },
                started
              ),
          }),
        (err) => {
          assert.ok(err instanceof Error);
          assert.match(err.message, /SIGKILL/);
          assert.match(err.message, /OOM/);
          assert.match(err.message, /自动重启/);
          return true;
        }
      );
      assert.ok(Date.now() - started < 5000, 'Expected fast failure well below 30s timeout');
    } finally {
      globalThis.fetch = originalFetch;
      globalThis.WebSocket = originalWs;
    }
  });

  it('tolerates transient 502 blips but fails fast on sustained unreachable backend', async () => {
    const originalFetch = globalThis.fetch;
    const originalWs = globalThis.WebSocket;
    globalThis.WebSocket = undefined;
    let queueCalls = 0;
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.endsWith('/queue')) {
        queueCalls += 1;
        if (queueCalls <= 2) {
          return new Response('Bad Gateway', { status: 502 });
        }
        return new Response(JSON.stringify({ queue_running: [], queue_pending: [] }), {
          status: 200,
        });
      }
      if (s.includes('/history/prompt-ok')) {
        return new Response(
          JSON.stringify({
            'prompt-ok': {
              status: { status_str: 'success', completed: true },
              outputs: { '253': { gifs: [{ filename: 'out.mp4', type: 'output' }] } },
            },
          }),
          { status: 200 }
        );
      }
      return new Response('Bad Gateway', { status: 502 });
    };
    try {
      const client = new ComfyClient({ comfyUrl: 'https://demo.seetacloud.com:6006' });
      const outputs = await client.waitForPrompt('prompt-ok', {
        clientId: 'test-client',
        timeoutMs: 10_000,
        pollIntervalMs: 250,
        unreachableFailThreshold: 4,
      });
      assert.ok(outputs['253']);

      // Now simulate sustained 502 (backend dead and not coming back)
      globalThis.fetch = async () => new Response('Bad Gateway', { status: 502 });
      await assert.rejects(
        () =>
          client.waitForPrompt('prompt-dead', {
            clientId: 'test-client',
            timeoutMs: 30_000,
            pollIntervalMs: 250,
            unreachableFailThreshold: 3,
            getCrashDiagnostic: async () =>
              formatComfyCrashDiagnostic({
                online: false,
                pid: null,
                pidAlive: false,
                port: 6006,
                lastStartAt: null,
                lastStartError: null,
                lastExitCode: -9,
              }),
          }),
        (err) => {
          assert.ok(err instanceof Error);
          assert.match(err.message, /已离线/);
          assert.match(err.message, /SIGKILL/);
          return true;
        }
      );
    } finally {
      globalThis.fetch = originalFetch;
      globalThis.WebSocket = originalWs;
    }
  });

  it('surfaces execution_error details from /history status messages', async () => {
    const originalFetch = globalThis.fetch;
    const originalWs = globalThis.WebSocket;
    globalThis.WebSocket = undefined;
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.endsWith('/queue')) {
        return new Response(JSON.stringify({ queue_running: [], queue_pending: [] }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          'prompt-err': {
            status: {
              status_str: 'error',
              messages: [
                [
                  'execution_error',
                  {
                    node_id: '263',
                    node_type: 'VAEDecode',
                    exception_message: 'CUDA out of memory',
                  },
                ],
              ],
            },
          },
        }),
        { status: 200 }
      );
    };
    try {
      const client = new ComfyClient({ comfyUrl: 'https://demo.seetacloud.com:6006' });
      await assert.rejects(
        () =>
          client.waitForPrompt('prompt-err', {
            clientId: 'test-client',
            timeoutMs: 5_000,
            pollIntervalMs: 250,
          }),
        /VAEDecode#263.*CUDA out of memory/
      );
    } finally {
      globalThis.fetch = originalFetch;
      globalThis.WebSocket = originalWs;
    }
  });
});

describe('AgentClient.getServiceStatus', () => {
  it('parses /api/service/status including lastExitCode and lastStartAt', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          online: true,
          pid: 447574,
          pidAlive: true,
          port: 6006,
          lastStartAt: '2026-12-27T18:45:44+0800',
          lastStartError: null,
          lastExitCode: -9,
          queue: { running: 0, pending: 0 },
        }),
        { status: 200 }
      );
    try {
      const agent = new AgentClient({ agentUrl: 'http://127.0.0.1:6008' });
      const st = await agent.getServiceStatus();
      assert.equal(st?.online, true);
      assert.equal(st?.pid, 447574);
      assert.equal(st?.lastExitCode, -9);
      assert.equal(st?.lastStartAt, '2026-12-27T18:45:44+0800');
      assert.deepEqual(st?.queue, { running: 0, pending: 0 });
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

  it('extracts bundled Agent & Tela Bridge semver versions from assets/agent scripts', () => {
    const agentDir = path.resolve(import.meta.dirname, '../assets/agent');
    const info = getBundledAgentVersionInfo(agentDir);
    assert.match(info.agentRaw, /^airdirector-agent\/\d+\.\d+\.\d+/);
    assert.match(info.agentVersion, /^\d+\.\d+\.\d+/);
    assert.match(info.bridgeVersion, /^\d+\.\d+\.\d+/);
    assert.ok(info.files.includes('comfy_agent.py'));
    assert.ok(info.files.includes('tela_serve_bridge.py'));
    assert.equal(extractProbeSemver('airfactory-agent/1.4.0'), '1.4.0');
    assert.equal(extractProbeSemver('airdirector-agent/1.5.0'), '1.5.0');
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

  it('builds A01 Kandinsky 4K upscale workflow at 2x target dimensions', () => {
    const a01 = buildA01Upscale4kWorkflow({
      sourceImageName: 'ad_src.png',
      aspectRatio: '16:9',
      filenamePrefix: 'ad_4k_test',
    });
    assert.equal(a01.workflowId, 'A01');
    assert.equal(a01.width, 3840);
    assert.equal(a01.height, 2160);
    assert.equal(a01.workflow['2']?.inputs.image, 'ad_src.png');
    assert.equal(a01.workflow['4']?.inputs.width, 3840);
    assert.equal(a01.workflow['4']?.inputs.height, 2160);
    assert.equal(a01.workflow['5']?.inputs.filename_prefix, 'ad_4k_test');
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

describe('AgentClient.getSystemTelemetry enriched fields', () => {
  it('parses multi-GPU, memory, load average, uptime, and disks from /api/system', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          gpu: [
            {
              index: 0,
              name: 'NVIDIA GeForce RTX 5090',
              memoryTotalMiB: 32768,
              memoryUsedMiB: 16384,
              utilizationPercent: 78,
              temperatureC: 66,
            },
          ],
          memory: {
            totalBytes: 64 * 1024 ** 3,
            availableBytes: 40 * 1024 ** 3,
          },
          load: [1.42, 1.18, 0.95],
          uptimeSec: 90123,
          disk: [
            {
              path: '/',
              totalBytes: 100 * 1024 ** 3,
              usedBytes: 45 * 1024 ** 3,
              freeBytes: 55 * 1024 ** 3,
            },
            {
              path: '/root/autodl-fs',
              totalBytes: 500 * 1024 ** 3,
              usedBytes: 200 * 1024 ** 3,
              freeBytes: 300 * 1024 ** 3,
            },
          ],
          nvidiaSmiError: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    try {
      const client = new AgentClient({ agentUrl: 'http://127.0.0.1:6008' });
      const tel = await client.getSystemTelemetry();
      assert.equal(tel.gpuName, 'NVIDIA GeForce RTX 5090');
      assert.equal(tel.vramTotalGb, 32);
      assert.equal(tel.vramUsedGb, 16);
      assert.equal(tel.gpuUtilPercent, 78);
      assert.equal(tel.gpuTempC, 66);
      assert.equal(tel.gpus?.length, 1);
      assert.equal(tel.memoryTotalGb, 64);
      assert.equal(tel.memoryUsedGb, 24);
      assert.deepEqual(tel.loadAvg, [1.42, 1.18, 0.95]);
      assert.equal(tel.uptimeSec, 90123);
      assert.equal(tel.autodlFsAvailable, true);
      assert.equal(tel.disks?.length, 2);
      assert.equal(tel.disks?.[0].usedGb, 45);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('Multi-node 5090 ClusterJobScheduler (fan-out, affinity, failover)', () => {
  it('fans out concurrent jobs across 3 nodes and sticks matching shapes to warm nodes', async () => {
    const scheduler = new GpuJobScheduler();
    const nodes = ['gpu-5090-a', 'gpu-5090-b', 'gpu-5090-c'];
    let concurrent = 0;
    let maxConcurrent = 0;
    const assigned = [];

    await Promise.all(
      [1, 2, 3].map((idx) =>
        scheduler.enqueueCluster({
          jobId: `j-${idx}`,
          candidateServerIds: nodes,
          workflowShape: 'tela:fl2va',
          run: async ({ serverId }) => {
            concurrent += 1;
            maxConcurrent = Math.max(maxConcurrent, concurrent);
            assigned.push(serverId);
            await new Promise((r) => setTimeout(r, 30));
            concurrent -= 1;
          },
        })
      )
    );

    assert.equal(maxConcurrent, 3, 'All 3 RTX 5090 nodes should run in parallel');
    assert.equal(new Set(assigned).size, 3);

    // Warm affinity: node with exact shape is preferred immediately when idle
    const warmPick = scheduler.pickBestNode(nodes, 'tela:fl2va');
    assert.ok(nodes.includes(warmPick));
  });

  it('automatically fails over to a healthy sibling node on transient transport/OOM errors', async () => {
    const scheduler = new GpuJobScheduler();
    const nodes = ['gpu-bad', 'gpu-good'];
    const attempts = [];

    const res = await scheduler.enqueueCluster({
      jobId: 'failover-job',
      candidateServerIds: nodes,
      workflowShape: 'tela:ref2va',
      run: async ({ serverId }) => {
        attempts.push(serverId);
        if (serverId === 'gpu-bad') {
          throw new Error('fetch failed: ECONNREFUSED');
        }
      },
    });

    assert.deepEqual(attempts, ['gpu-bad', 'gpu-good']);
    assert.equal(res.serverId, 'gpu-good');
    // Subsequent pick avoids degraded gpu-bad
    assert.equal(scheduler.pickBestNode(nodes, 'tela:ref2va'), 'gpu-good');
  });
});
