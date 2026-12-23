import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { AgentCliRunner, buildCliInvocation } from '../dist/index.js';

describe('AgentCliRunner', () => {
  it('builds stdin and arg invocations without shell interpolation', () => {
    const stdinInv = buildCliInvocation(
      {
        id: 'dsh',
        name: 'DSH CLI',
        enabled: true,
        executable: 'dsh',
        args: ['--profile', 'headless', '-'],
        promptMode: 'stdin',
        timeoutSec: 60,
      },
      'analyze $(rm -rf /)'
    );
    assert.deepEqual(stdinInv.args, ['--profile', 'headless', '-']);
    assert.equal(stdinInv.stdinText, 'analyze $(rm -rf /)');

    const argInv = buildCliInvocation(
      {
        id: 'antigravity',
        name: 'Antigravity CLI',
        enabled: true,
        executable: 'agy',
        args: ['-p', '{{prompt}}'],
        promptMode: 'arg',
        timeoutSec: 60,
      },
      'hello world'
    );
    assert.deepEqual(argInv.args, ['-p', 'hello world']);
    assert.equal(argInv.stdinText, null);
  });

  it('probes an existing executable and runs tasks in both stdin and arg modes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-cli-runner-'));
    try {
      const runner = new AgentCliRunner();

      const stdinProfile = {
        id: 'dsh',
        name: 'Mock Stdin CLI',
        enabled: true,
        executable: process.execPath,
        args: [
          '-e',
          'let data=""; process.stdin.on("data", c => data += c); process.stdin.on("end", () => process.stdout.write("ECHO:" + data.trim()));',
        ],
        promptMode: 'stdin',
        timeoutSec: 15,
      };

      const probe = await runner.probe(stdinProfile);
      assert.equal(probe.available, true);
      assert.equal(probe.resolvedPath, process.execPath);
      assert.ok(probe.version && probe.version.startsWith('v'));

      const stdinRes = await runner.run(stdinProfile, {
        prompt: 'check shot pacing',
        cwd: tmpDir,
      });
      assert.equal(stdinRes.ok, true);
      assert.equal(stdinRes.exitCode, 0);
      assert.equal(stdinRes.stdout, 'ECHO:check shot pacing');

      const argProfile = {
        id: 'antigravity',
        name: 'Mock Arg CLI',
        enabled: true,
        executable: process.execPath,
        args: ['-e', 'process.stdout.write("ARG:" + process.argv[1])', '{{prompt}}'],
        promptMode: 'arg',
        timeoutSec: 15,
      };

      const argRes = await runner.run(argProfile, {
        prompt: 'draft script outline',
        cwd: tmpDir,
      });
      assert.equal(argRes.ok, true);
      assert.equal(argRes.stdout, 'ARG:draft script outline');

      const envProfile = {
        id: 'dsh',
        name: 'Mock Auth Env CLI',
        enabled: true,
        executable: process.execPath,
        args: ['-e', 'process.stdout.write("KEY:" + (process.env.DEEPSEEK_API_KEY || ""))'],
        promptMode: 'stdin',
        authMode: 'api_key',
        authEnvVar: 'DEEPSEEK_API_KEY',
        timeoutSec: 15,
      };
      const envRes = await runner.run(envProfile, {
        prompt: 'ping',
        cwd: tmpDir,
        extraEnv: { DEEPSEEK_API_KEY: 'sk-test-token-1234' },
      });
      assert.equal(envRes.ok, true);
      assert.equal(envRes.stdout, 'KEY:sk-test-token-1234');
      assert.ok(!envRes.commandPreview.includes('sk-test-token-1234'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects disabled agents and supports cancelling a running task', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-cli-cancel-'));
    try {
      const runner = new AgentCliRunner();

      const disabledRes = await runner.run(
        {
          id: 'codex',
          name: 'Codex CLI',
          enabled: false,
          executable: process.execPath,
          args: [],
          promptMode: 'stdin',
          timeoutSec: 10,
        },
        { prompt: 'noop', cwd: tmpDir }
      );
      assert.equal(disabledRes.ok, false);
      assert.match(disabledRes.error ?? '', /禁用/);

      const runId = 'cancel-test-1';
      const slowPromise = runner.run(
        {
          id: 'antigravity',
          name: 'Slow CLI',
          enabled: true,
          executable: process.execPath,
          args: ['-e', 'setTimeout(() => {}, 10000)'],
          promptMode: 'stdin',
          timeoutSec: 30,
        },
        { runId, prompt: 'wait', cwd: tmpDir }
      );

      await new Promise((r) => setTimeout(r, 150));
      const cancelled = runner.cancel(runId);
      assert.equal(cancelled, true);

      const res = await slowPromise;
      assert.equal(res.ok, false);
      assert.equal(res.cancelled, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
