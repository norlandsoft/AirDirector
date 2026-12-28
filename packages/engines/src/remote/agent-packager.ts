import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BundledProbeVersionInfo } from '@airdirector/shared';

export const AGENT_BUNDLE_FILES = [
  'comfy_agent.py',
  'tela_serve_bridge.py',
  'start_agent.sh',
  'install_tela.sh',
  'selftest.py',
  'upgrade_test.py',
] as const;

export function extractProbeSemver(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
  return match ? match[1] : trimmed;
}

/**
 * Reads `AGENT_VERSION` from `comfy_agent.py` and `BRIDGE_VERSION` from `tela_serve_bridge.py`
 * directly from the bundled agent directory so platform & probe versions stay in sync.
 */
export function getBundledAgentVersionInfo(agentSourceDir: string): BundledProbeVersionInfo {
  const existing = AGENT_BUNDLE_FILES.filter((file) =>
    fs.existsSync(path.join(agentSourceDir, file))
  );

  let agentRaw = 'unknown';
  try {
    const agentSrc = fs.readFileSync(path.join(agentSourceDir, 'comfy_agent.py'), 'utf8');
    const m = agentSrc.match(/^\s*AGENT_VERSION\s*=\s*["']([^"']+)["']/m);
    if (m?.[1]) {
      agentRaw = m[1].trim();
    }
  } catch {
    // Fallback to unknown if file unavailable
  }

  let bridgeVersion = 'unknown';
  try {
    const bridgeSrc = fs.readFileSync(path.join(agentSourceDir, 'tela_serve_bridge.py'), 'utf8');
    const m = bridgeSrc.match(/^\s*BRIDGE_VERSION\s*=\s*["']([^"']+)["']/m);
    if (m?.[1]) {
      bridgeVersion = m[1].trim();
    }
  } catch {
    // Fallback to unknown if file unavailable
  }

  return {
    agentRaw,
    agentVersion: extractProbeSemver(agentRaw) ?? agentRaw,
    bridgeVersion: extractProbeSemver(bridgeVersion) ?? bridgeVersion,
    files: [...existing],
  };
}

/**
 * Packages the local AirDirector remote Agent scripts into raw zip bytes
 * compatible with `POST /api/agent/update`.
 * Uses `spawn('zip', args, { shell: false })` and excludes runtime configs/logs.
 */
export async function packAgentBundle(agentSourceDir: string): Promise<Buffer> {
  const existing = AGENT_BUNDLE_FILES.filter((file) =>
    fs.existsSync(path.join(agentSourceDir, file))
  );
  if (existing.length === 0 || !existing.includes('comfy_agent.py')) {
    throw new Error(`Agent bundle missing comfy_agent.py in "${agentSourceDir}".`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-agent-pkg-'));
  const zipPath = path.join(tmpDir, 'agent-bundle.zip');

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        'zip',
        ['-q', '-X', zipPath, ...existing],
        { cwd: agentSourceDir, shell: false }
      );
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`zip failed (exit ${code}): ${stderr.trim()}`));
        }
      });
    });

    return fs.readFileSync(zipPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
