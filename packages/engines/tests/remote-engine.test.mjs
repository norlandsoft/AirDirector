import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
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

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

describe('Agent unified bridge: Bearer auth, /health exempt, ComfyUI HTTP+WS tunnel, and Service Registry', () => {
  it('enforces Bearer auth (except /health), strips tokens to downstream, tunnels WS via one-time ticket, and registers extension services', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-agent-bridge-test-'));
    const comfyDir = path.join(tmpDir, 'comfy');
    fs.mkdirSync(comfyDir, { recursive: true });

    const agentPort = await getFreePort();
    const mockComfyPort = await getFreePort();
    const mockBlenderPort = await getFreePort();
    const secretToken = `tok_${crypto.randomBytes(16).toString('hex')}`;

    const seenDownstreamHeaders = [];
    const seenWsPaths = [];

    // Mock ComfyUI HTTP + RFC6455 WebSocket echo server on 127.0.0.1:<mockComfyPort>
    const mockComfyServer = http.createServer((req, res) => {
      seenDownstreamHeaders.push({ path: req.url, headers: { ...req.headers } });
      if (req.url === '/' || req.url === '/index.html') {
        const html =
          '<!doctype html><html><head><title>ComfyUI</title>' +
          '<script type="module" src="/assets/index.js"></script>' +
          '<link rel="stylesheet" href="/assets/style.css" />' +
          '</head><body><div id="app">ComfyUI Mock</div></body></html>';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(html) });
        res.end(html);
        return;
      }
      if (req.url === '/scripts/app.js') {
        const js = 'export const app = "ok";';
        res.writeHead(200, { 'Content-Type': 'application/javascript', 'Content-Length': Buffer.byteLength(js) });
        res.end(js);
        return;
      }
      if (req.url === '/system_stats') {
        const body = JSON.stringify({
          system: { comfyui_version: '0.9.9-mock' },
          devices: [{ name: 'NVIDIA GeForce RTX 5090', vram_total: 32 * 1024 ** 3, vram_free: 28 * 1024 ** 3 }],
        });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
        res.end(body);
        return;
      }
      if (req.url === '/upload/image' && req.method === 'POST') {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const buf = Buffer.concat(chunks);
          const body = JSON.stringify({ name: 'streamed.png', bytes: buf.length });
          res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
          res.end(body);
        });
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    mockComfyServer.on('upgrade', (req, socket) => {
      seenWsPaths.push(req.url ?? '');
      seenDownstreamHeaders.push({ path: `WS:${req.url}`, headers: { ...req.headers } });
      const key = req.headers['sec-websocket-key'];
      const accept = crypto
        .createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
      );
      // Send a minimal unmasked text frame containing a ComfyUI progress JSON event
      const msg = Buffer.from(JSON.stringify({ type: 'progress', data: { value: 3, max: 8 } }), 'utf8');
      const frame = Buffer.concat([Buffer.from([0x81, msg.length]), msg]);
      socket.write(frame);
      socket.end();
    });

    // Mock headless Blender HTTP server on 127.0.0.1:<mockBlenderPort>
    const mockBlenderServer = http.createServer((req, res) => {
      seenDownstreamHeaders.push({ path: `BLENDER:${req.url}`, headers: { ...req.headers } });
      const body = JSON.stringify({ service: 'blender-headless', ok: true, path: req.url });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
      res.end(body);
    });

    await new Promise((r) => mockComfyServer.listen(mockComfyPort, '127.0.0.1', r));
    await new Promise((r) => mockBlenderServer.listen(mockBlenderPort, '127.0.0.1', r));

    const configPath = path.join(tmpDir, 'agent_config.json');
    fs.writeFileSync(
      configPath,
      JSON.stringify(
        {
          listen_host: '127.0.0.1',
          listen_port: agentPort,
          auth_token: secretToken,
          comfy_dir: comfyDir,
          comfy_listen_host: '127.0.0.1',
          comfy_port: mockComfyPort,
          proxy_allow_arbitrary_port: false,
        },
        null,
        2
      )
    );

    const agentScript = path.resolve(import.meta.dirname, '../assets/agent/comfy_agent.py');
    const agentProc = spawn('python3', [agentScript, '--config', configPath], {
      stdio: 'ignore',
    });

    const agentUrl = `http://127.0.0.1:${agentPort}`;

    try {
      // Wait for unauthenticated /health to come online
      const unauthAgent = new AgentClient({ agentUrl });
      let ready = false;
      for (let i = 0; i < 40; i++) {
        const h = await unauthAgent.probeHealth(1000);
        if (h.ok) {
          assert.equal(h.authRequired, true);
          ready = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      assert.ok(ready, 'Agent /health should be reachable without auth token');

      // Unauthenticated /api/system must fail with 401 & authFailed=true
      const unauthProbe = await unauthAgent.probe();
      assert.equal(unauthProbe.reachable, false);
      assert.equal(unauthProbe.statusCode, 401);
      assert.equal(unauthProbe.authFailed, true);

      // Unauthenticated ComfyUI proxy must fail with 401
      const unauthComfy = new ComfyClient({
        comfyUrl: `${agentUrl}/api/proxy/comfy`,
        viaAgentBridge: true,
      });
      const unauthComfyProbe = await unauthComfy.probe(3000);
      assert.equal(unauthComfyProbe.reachable, false);
      assert.equal(unauthComfyProbe.statusCode, 401);
      assert.equal(unauthComfyProbe.authFailed, true);

      // Authenticated AgentClient & bridged ComfyClient
      const authAgent = new AgentClient({ agentUrl, authToken: secretToken });
      const authProbe = await authAgent.probe();
      assert.equal(authProbe.reachable, true);
      assert.equal(authProbe.statusCode, 200);

      const authComfy = new ComfyClient({
        comfyUrl: `${agentUrl}/api/proxy/comfy`,
        authToken: secretToken,
        wsTicketUrl: `${agentUrl}/api/auth/ws-ticket`,
        viaAgentBridge: true,
      });
      const comfyProbe = await authComfy.probe(3000);
      assert.equal(comfyProbe.reachable, true);
      assert.match(comfyProbe.message, /Agent bridge/);

      const stats = await authComfy.getSystemStats(3000);
      assert.equal(stats?.comfyuiVersion, '0.9.9-mock');

      // Streaming upload through proxy
      const uploadedName = await authComfy.uploadImage('ref.png', Buffer.alloc(128 * 1024, 0x41));
      assert.equal(uploadedName, 'streamed.png');

      // Arbitrary raw port proxy must be denied (403) when proxy_allow_arbitrary_port=false
      const arbRes = await authAgent.proxyRequest(mockBlenderPort, '/health', { method: 'GET' });
      assert.equal(arbRes.status, 403);

      // Service registry extension: register headless blender -> proxy works -> unregister -> 404
      const initialServices = await authAgent.listRegisteredServices();
      assert.ok(initialServices.some((s) => s.name === 'comfy' && s.allowWebSocket === true));
      assert.ok(initialServices.some((s) => s.name === 'tela' && s.builtin === true));

      const reg = await authAgent.registerService({
        name: 'blender',
        port: mockBlenderPort,
        protocol: 'http',
        healthPath: '/health',
        description: 'Headless Blender render worker',
      });
      assert.equal(reg.name, 'blender');
      assert.equal(reg.port, mockBlenderPort);
      assert.equal(reg.reachable, true);

      const blenderRes = await authAgent.proxyRequest('blender', '/health', { method: 'GET' });
      assert.equal(blenderRes.status, 200);
      const blenderBody = await blenderRes.json();
      assert.equal(blenderBody.service, 'blender-headless');

      await authAgent.unregisterService('blender');
      const afterUnreg = await authAgent.proxyRequest('blender', '/health', { method: 'GET' });
      assert.equal(afterUnreg.status, 404);

      // WebSocket tunnel via one-time ticket
      const ticketRes = await authAgent.requestWsTicket('comfy');
      assert.ok(ticketRes?.ticket, 'Expected one-time WS ticket');

      const wsPayload = await new Promise((resolve, reject) => {
        const sock = net.createConnection({ host: '127.0.0.1', port: agentPort }, () => {
          const wsKey = crypto.randomBytes(16).toString('base64');
          sock.write(
            `GET /api/proxy/comfy/ws?clientId=test_ws&ticket=${encodeURIComponent(ticketRes.ticket)} HTTP/1.1\r\n` +
              `Host: 127.0.0.1:${agentPort}\r\n` +
              'Upgrade: websocket\r\n' +
              'Connection: Upgrade\r\n' +
              `Sec-WebSocket-Key: ${wsKey}\r\n` +
              'Sec-WebSocket-Version: 13\r\n\r\n'
          );
        });
        sock.setTimeout(5000, () => sock.destroy(new Error('WS tunnel timeout')));
        const chunks = [];
        sock.on('data', (d) => chunks.push(d));
        sock.on('end', () => resolve(Buffer.concat(chunks)));
        sock.on('error', reject);
      });
      const wsText = wsPayload.toString('utf8');
      assert.match(wsText, /^HTTP\/1\.1 101 Switching Protocols/);
      assert.match(wsText, /"type":"progress"/);
      // Ticket parameter must be stripped before reaching ComfyUI
      assert.equal(seenWsPaths[0], '/ws?clientId=test_ws');

      // Replaying the consumed one-time ticket must return 401
      const replayResp = await new Promise((resolve, reject) => {
        const sock = net.createConnection({ host: '127.0.0.1', port: agentPort }, () => {
          const wsKey = crypto.randomBytes(16).toString('base64');
          sock.write(
            `GET /api/proxy/comfy/ws?clientId=replay&ticket=${encodeURIComponent(ticketRes.ticket)} HTTP/1.1\r\n` +
              `Host: 127.0.0.1:${agentPort}\r\n` +
              'Upgrade: websocket\r\n' +
              'Connection: Upgrade\r\n' +
              `Sec-WebSocket-Key: ${wsKey}\r\n` +
              'Sec-WebSocket-Version: 13\r\n\r\n'
          );
        });
        sock.setTimeout(5000, () => sock.destroy(new Error('WS replay timeout')));
        const chunks = [];
        sock.on('data', (d) => chunks.push(d));
        sock.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        sock.on('error', reject);
      });
      assert.match(replayResp, /^HTTP\/1\.1 401 /);

      // Single-port /comfyui reverse proxy console flow:
      // 1) /comfyui redirects to /comfyui/
      const bareRes = await fetch(`${agentUrl}/comfyui`, { redirect: 'manual' });
      assert.equal(bareRes.status, 302);
      assert.equal(bareRes.headers.get('location'), '/comfyui/');

      // 2) Unauthenticated /comfyui/ redirects browser to /comfyui/_login
      const unauthUiRes = await fetch(`${agentUrl}/comfyui/`, {
        redirect: 'manual',
        headers: { Accept: 'text/html' },
      });
      assert.equal(unauthUiRes.status, 302);
      assert.equal(unauthUiRes.headers.get('location'), '/comfyui/_login');

      // 3) One-time ticket from AgentClient exchanges into HttpOnly ad_comfy_session cookie
      const webTicket = await authAgent.requestWebConsoleTicket('comfy');
      assert.ok(webTicket?.ticket, 'Expected one-time web console ticket');
      const authConsoleUrl = authAgent.buildComfyConsoleUrl(webTicket.ticket);
      assert.ok(authConsoleUrl.startsWith(`${agentUrl}/comfyui/_auth?ticket=`));

      const authExchangeRes = await fetch(authConsoleUrl, { redirect: 'manual' });
      assert.equal(authExchangeRes.status, 302);
      assert.equal(authExchangeRes.headers.get('location'), '/comfyui/');
      const setCookie = authExchangeRes.headers.get('set-cookie') || '';
      assert.match(setCookie, /ad_comfy_session=[0-9a-f]+/i);
      assert.match(setCookie, /HttpOnly/i);
      const cookiePair = setCookie.split(';')[0];

      // Replaying the consumed one-time ticket redirects to expired login page
      const replayTicketRes = await fetch(authConsoleUrl, { redirect: 'manual' });
      assert.equal(replayTicketRes.status, 302);
      assert.equal(replayTicketRes.headers.get('location'), '/comfyui/_login?err=expired');

      // 4) Authenticated /comfyui/ returns HTML with <base href="/comfyui/" />, prefix shim, and rewritten root attrs
      const uiHtmlRes = await fetch(`${agentUrl}/comfyui/`, {
        headers: { Cookie: cookiePair, Accept: 'text/html' },
      });
      assert.equal(uiHtmlRes.status, 200);
      const uiHtml = await uiHtmlRes.text();
      assert.ok(uiHtml.includes('<base href="/comfyui/" />'));
      assert.ok(uiHtml.includes('data-airdirector-comfy-proxy="1"'));
      assert.ok(uiHtml.includes('src="/comfyui/assets/index.js"'));
      assert.ok(uiHtml.includes('href="/comfyui/assets/style.css"'));

      // 5) Root-absolute ESM subresource (/scripts/app.js) works with console session cookie
      const esmRes = await fetch(`${agentUrl}/scripts/app.js`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(esmRes.status, 200);
      assert.match(await esmRes.text(), /export const app/);

      // 6) Console session cookie works for /comfyui/ws WebSocket upgrade
      const uiWsPayload = await new Promise((resolve, reject) => {
        const sock = net.createConnection({ host: '127.0.0.1', port: agentPort }, () => {
          const wsKey = crypto.randomBytes(16).toString('base64');
          sock.write(
            'GET /comfyui/ws?clientId=browser_ui HTTP/1.1\r\n' +
              `Host: 127.0.0.1:${agentPort}\r\n` +
              `Cookie: ${cookiePair}\r\n` +
              'Upgrade: websocket\r\n' +
              'Connection: Upgrade\r\n' +
              `Sec-WebSocket-Key: ${wsKey}\r\n` +
              'Sec-WebSocket-Version: 13\r\n\r\n'
          );
        });
        sock.setTimeout(5000, () => sock.destroy(new Error('ComfyUI console WS timeout')));
        const chunks = [];
        sock.on('data', (d) => chunks.push(d));
        sock.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        sock.on('error', reject);
      });
      assert.match(uiWsPayload, /^HTTP\/1\.1 101 Switching Protocols/);
      assert.ok(seenWsPaths.includes('/ws?clientId=browser_ui'));

      // 7) Console session cookie must NOT grant access to Agent admin APIs (/api/system)
      const adminWithCookieRes = await fetch(`${agentUrl}/api/system`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(adminWithCookieRes.status, 401);

      // 8) ComfyUI (:6008) external-access switch: requires auth, defaults to OFF (127.0.0.1), toggles & persists
      const unauthExtRes = await fetch(`${agentUrl}/api/service/external-access`);
      assert.equal(unauthExtRes.status, 401);

      const extInitial = await authAgent.getComfyExternalAccess();
      assert.equal(extInitial.enabled, false);
      assert.equal(extInitial.listenHost, '127.0.0.1');
      assert.equal(extInitial.port, mockComfyPort);

      const extOn = await authAgent.setComfyExternalAccess(true, false);
      assert.equal(extOn.enabled, true);
      assert.equal(extOn.listenHost, '0.0.0.0');
      assert.equal(extOn.changed, true);
      const persistedOn = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      assert.equal(persistedOn.comfy_listen_host, '0.0.0.0');

      const extOff = await authAgent.setComfyExternalAccess(false, false);
      assert.equal(extOff.enabled, false);
      assert.equal(extOff.listenHost, '127.0.0.1');
      assert.equal(extOff.changed, true);
      const persistedOff = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      assert.equal(persistedOff.comfy_listen_host, '127.0.0.1');

      // Verify Agent stripped Authorization and Cookie headers from ALL downstream proxied requests
      assert.ok(seenDownstreamHeaders.length >= 6);
      for (const entry of seenDownstreamHeaders) {
        assert.equal(
          entry.headers.authorization,
          undefined,
          `Authorization leaked to downstream ${entry.path}`
        );
        assert.equal(
          entry.headers['x-agent-token'],
          undefined,
          `X-Agent-Token leaked to downstream ${entry.path}`
        );
        assert.equal(
          entry.headers.cookie,
          undefined,
          `Cookie leaked to downstream ${entry.path}`
        );
      }
    } finally {
      agentProc.kill('SIGTERM');
      mockComfyServer.close();
      mockBlenderServer.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
