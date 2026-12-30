import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AgentClient,
  CORE_NODE_TYPES,
  CUSTOM_NODES,
  ComfyClient,
  assertSafeModelRelPath,
  buildInstallCustomNodesCommand,
  buildModelDownloadCommand,
  canonicalJsonSha256,
  inspectWorkstationResources,
  loadBundleModels,
  loadBundleWorkflows,
  resolveComfyBundleDir,
  syncWorkstationResources,
} from '../dist/index.js';

describe('ProvisionService bundle loading & safety guards', () => {
  it('loads bundled workflows, models, and custom-nodes.sh', () => {
    const bundleDir = resolveComfyBundleDir();
    const workflows = loadBundleWorkflows(bundleDir);
    const models = loadBundleModels(bundleDir);
    assert.ok(workflows.length >= 5, `expected >= 5 workflows, got ${workflows.length}`);
    assert.ok(models.length >= 15, `expected >= 15 models, got ${models.length}`);
    for (const wf of workflows) {
      assert.ok(wf.ui, `workflow ${wf.name} should include UI format`);
      assert.equal(wf.sha256, canonicalJsonSha256(wf.ui));
    }
    const installCmd = buildInstallCustomNodesCommand(bundleDir);
    assert.ok(installCmd.includes('base64 -d'));
    assert.ok(installCmd.includes('/tmp/ad-custom-nodes.sh'));
  });

  it('blocks path traversal and absolute paths in model relative paths', () => {
    assert.equal(
      assertSafeModelRelPath('diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors'),
      'diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors'
    );
    assert.throws(() => assertSafeModelRelPath('../etc/passwd'));
    assert.throws(() => assertSafeModelRelPath('/root/models/a.safetensors'));
    assert.throws(() => assertSafeModelRelPath('loras\\evil.safetensors'));
    assert.throws(() => assertSafeModelRelPath(''));
  });

  it('builds domestic proxy-free resume download commands for hf-mirror and modelscope', () => {
    const entry = {
      target: 'vae/ae.safetensors',
      repo: 'kandinskylab/Kandinsky-ImageSR-2.0',
      sourcePath: 'vae/diffusion_pytorch_model.safetensors',
      size: '167.7MB',
      downloadable: true,
    };
    const hfCmd = buildModelDownloadCommand(entry, 'hf-mirror');
    assert.ok(hfCmd.includes('unset http_proxy https_proxy all_proxy'));
    assert.ok(
      hfCmd.indexOf('https://hf-mirror.com/kandinskylab/Kandinsky-ImageSR-2.0') <
        hfCmd.indexOf('https://modelscope.cn/models/kandinskylab/Kandinsky-ImageSR-2.0')
    );
    const msCmd = buildModelDownloadCommand(entry, 'modelscope');
    assert.ok(
      msCmd.indexOf('https://modelscope.cn/models/kandinskylab/Kandinsky-ImageSR-2.0') <
        msCmd.indexOf('https://hf-mirror.com/kandinskylab/Kandinsky-ImageSR-2.0')
    );
    assert.throws(() =>
      buildModelDownloadCommand(
        { target: 'loras/manual.safetensors', repo: '-', sourcePath: '', size: '1GB', downloadable: false },
        'hf-mirror'
      )
    );
  });
});

describe('ProvisionService 4-dimensional inspection & idempotent sync', () => {
  it('inspects workflows, custom nodes, core nodes, and models against live server state', async () => {
    const bundleDir = resolveComfyBundleDir();
    const localWorkflows = loadBundleWorkflows(bundleDir);
    const firstWf = localWorkflows[0];
    const originalFetch = globalThis.fetch;

    const objectInfo = {};
    for (const nt of CUSTOM_NODES[0].nodes) {
      objectInfo[nt] = { input: {} };
    }
    objectInfo[CORE_NODE_TYPES[0]] = { input: {} };

    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('/api/workflows/get')) {
        return new Response(JSON.stringify(firstWf.ui), { status: 200 });
      }
      if (s.endsWith('/api/workflows')) {
        return new Response(
          JSON.stringify({
            items: [
              { name: firstWf.name, file: firstWf.file, bytes: firstWf.bytes },
              { name: 'user-custom-wf', file: 'user-custom-wf.json', bytes: 120 },
            ],
          }),
          { status: 200 }
        );
      }
      if (s.endsWith('/api/nodes')) {
        return new Response(
          JSON.stringify({
            items: [{ name: CUSTOM_NODES[0].name }, { name: CUSTOM_NODES[1].name }],
          }),
          { status: 200 }
        );
      }
      if (s.endsWith('/object_info')) {
        return new Response(JSON.stringify(objectInfo), { status: 200 });
      }
      if (s.endsWith('/api/models')) {
        return new Response(
          JSON.stringify({
            realDir: '/root/autodl-fs/models',
            storage: { autodlFsAvailable: true },
            items: [],
          }),
          { status: 200 }
        );
      }
      if (s.includes('/api/files/stat')) {
        const isFirstModel = s.includes('minimax_h3_image_pruned_int8_convrot.safetensors');
        return new Response(
          JSON.stringify(isFirstModel ? { exists: true, type: 'file', size: 123456 } : { exists: false }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    try {
      const agentClient = new AgentClient({ agentUrl: 'https://agent.local:6008' });
      const comfyClient = new ComfyClient({ comfyUrl: 'https://comfy.local:6006' });
      const report = await inspectWorkstationResources({
        workstationId: 'ws-1',
        agentClient,
        comfyClient,
        bundleDir,
      });

      assert.equal(report.objectInfoReachable, true);
      assert.equal(report.autodlFsAvailable, true);
      assert.equal(report.summary.workflows.present, 1);
      assert.equal(report.summary.workflows.total, localWorkflows.length);
      // Pack 0 has directory AND all node types in /object_info; Pack 1 has directory only -> not ok
      assert.equal(report.summary.customNodes.present, 1);
      assert.equal(report.summary.coreNodes.present, 1);
      assert.equal(report.summary.models.present, 1);
      assert.equal(report.summary.inSync, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('syncs workflows (preserving user workflows) and nodes (with restart)', async () => {
    const bundleDir = resolveComfyBundleDir();
    const localWorkflows = loadBundleWorkflows(bundleDir);
    const savedWorkflows = new Map();
    const deletedWorkflows = [];
    let execCalled = 0;
    let restartCalled = 0;
    const progressEvents = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async (url, init) => {
      const s = String(url);
      if (s.endsWith('/api/workflows/save')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        savedWorkflows.set(body.name, body.workflow);
        return new Response(JSON.stringify({ saved: true }), { status: 201 });
      }
      if (s.endsWith('/api/workflows/delete')) {
        deletedWorkflows.push(String(init?.body ?? ''));
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }
      if (s.includes('/api/workflows/get')) {
        const parsed = new URL(s);
        const name = parsed.searchParams.get('name') ?? '';
        const wf = savedWorkflows.get(name);
        if (!wf) return new Response('Not Found', { status: 404 });
        return new Response(JSON.stringify(wf), { status: 200 });
      }
      if (s.endsWith('/api/workflows')) {
        const items = [...savedWorkflows.entries()].map(([name, wf]) => ({
          name,
          file: `${name}.json`,
          bytes: JSON.stringify(wf).length,
        }));
        items.push({ name: 'my-user-workflow', file: 'my-user-workflow.json', bytes: 42 });
        return new Response(JSON.stringify({ items }), { status: 200 });
      }
      if (s.endsWith('/api/exec')) {
        execCalled += 1;
        const streamBody =
          '== custom-nodes start ==\n[update] ComfyUI-KJNodes\n__AF_EXEC_DONE__{"code":0,"durationMs":420}\n';
        return new Response(streamBody, { status: 200 });
      }
      if (s.endsWith('/api/service/restart')) {
        restartCalled += 1;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (s.endsWith('/api/nodes')) {
        return new Response(
          JSON.stringify({ items: CUSTOM_NODES.map((p) => ({ name: p.name })) }),
          { status: 200 }
        );
      }
      if (s.endsWith('/object_info')) {
        const all = {};
        for (const p of CUSTOM_NODES) for (const n of p.nodes) all[n] = {};
        for (const c of CORE_NODE_TYPES) all[c] = {};
        return new Response(JSON.stringify(all), { status: 200 });
      }
      if (s.endsWith('/api/models')) {
        return new Response(
          JSON.stringify({ realDir: '/root/autodl-fs/models', storage: { autodlFsAvailable: true } }),
          { status: 200 }
        );
      }
      if (s.includes('/api/files/stat')) {
        return new Response(JSON.stringify({ exists: true, type: 'file', size: 1024 }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    try {
      const agentClient = new AgentClient({ agentUrl: 'https://agent.local:6008' });
      const comfyClient = new ComfyClient({ comfyUrl: 'https://comfy.local:6006' });
      const res = await syncWorkstationResources({
        workstationId: 'ws-1',
        agentClient,
        comfyClient,
        scopes: ['workflows', 'nodes'],
        restartOnNodes: true,
        bundleDir,
        onProgress: (p) => progressEvents.push(p),
      });

      assert.equal(res.ok, true);
      assert.equal(res.workflowsPushed.length, localWorkflows.length);
      assert.equal(deletedWorkflows.length, 0, 'must never delete user custom workflows');
      assert.equal(res.nodesUpdated, true);
      assert.equal(res.restartedComfy, true);
      assert.equal(execCalled, 1);
      assert.equal(restartCalled, 1);
      assert.equal(res.inspection?.summary.inSync, true);
      assert.ok(progressEvents.some((p) => p.stage === 'done'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('falls back to local tarball download + Agent /api/files/upload when a custom node is missing after custom-nodes.sh', async () => {
    const bundleDir = resolveComfyBundleDir();
    const missingPack = CUSTOM_NODES.find((p) => p.name === 'ComfyUI-H3-Hourglass');
    assert.ok(missingPack, 'expected ComfyUI-H3-Hourglass in CUSTOM_NODES');

    let uploadedPath = '';
    let uploadedSha = '';
    let deployedViaFallback = false;
    const fakeGzip = Buffer.concat([Buffer.from([0x1f, 0x8b, 0x08, 0x00]), Buffer.alloc(64, 0x41)]);
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async (url, init) => {
      const s = String(url);
      if (s.includes('github.com/alisson-anjos/ComfyUI-H3-Hourglass/archive/refs/heads/main.tar.gz')) {
        return new Response(new Uint8Array(fakeGzip), { status: 200 });
      }
      if (s.includes('/api/files/upload')) {
        const u = new URL(s);
        uploadedPath = u.searchParams.get('path') ?? '';
        const h = new Headers(init?.headers);
        uploadedSha = h.get('x-file-sha256') ?? '';
        return new Response(JSON.stringify({ path: uploadedPath, bytes: fakeGzip.length }), { status: 201 });
      }
      if (s.endsWith('/api/exec')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (String(body.command ?? '').includes('tar -xzf') && String(body.command ?? '').includes('ComfyUI-H3-Hourglass')) {
          deployedViaFallback = true;
        }
        return new Response('[ok]\n__AF_EXEC_DONE__{"code":0,"durationMs":120}\n', { status: 200 });
      }
      if (s.endsWith('/api/service/restart')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (s.endsWith('/api/nodes')) {
        const items = CUSTOM_NODES.filter((p) => deployedViaFallback || p.name !== missingPack.name).map((p) => ({
          name: p.name,
        }));
        return new Response(JSON.stringify({ items }), { status: 200 });
      }
      if (s.endsWith('/object_info')) {
        const all = {};
        for (const p of CUSTOM_NODES) for (const n of p.nodes) all[n] = {};
        for (const c of CORE_NODE_TYPES) all[c] = {};
        return new Response(JSON.stringify(all), { status: 200 });
      }
      if (s.endsWith('/api/workflows')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      if (s.endsWith('/api/models')) {
        return new Response(JSON.stringify({ realDir: '/root/autodl-fs/models', storage: { autodlFsAvailable: true } }), { status: 200 });
      }
      if (s.includes('/api/files/stat')) {
        return new Response(JSON.stringify({ exists: true, type: 'file', size: 1024 }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    try {
      const agentClient = new AgentClient({ agentUrl: 'https://agent.local:6008' });
      const comfyClient = new ComfyClient({ comfyUrl: 'https://comfy.local:6006' });
      const res = await syncWorkstationResources({
        workstationId: 'ws-1',
        agentClient,
        comfyClient,
        scopes: ['nodes'],
        restartOnNodes: true,
        bundleDir,
      });

      assert.equal(res.ok, true);
      assert.equal(uploadedPath, 'custom_nodes/.ComfyUI-H3-Hourglass.tar.gz');
      assert.equal(uploadedSha.length, 64);
      assert.equal(deployedViaFallback, true);
      assert.equal(res.inspection?.summary.customNodes.present, CUSTOM_NODES.length);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
