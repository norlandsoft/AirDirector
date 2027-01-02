import { ipcMain } from 'electron';
import {
  AGENT_CLI_PROVIDERS,
  IPC_CHANNELS,
  resolveWorkstationComfyTarget,
  type SystemReadinessReport,
} from '@airdirector/shared';
import type { SettingsDB, StructuredLogger } from '@airdirector/core';
import {
  AgentClient,
  ComfyClient,
  probeFfmpegAvailable,
  probeLocalAsrBinary,
  resolveCliExecutable,
} from '@airdirector/engines';

export interface SystemReadinessIpcContext {
  getSettingsDb: () => SettingsDB;
  getWorkspaceRootDir: () => string;
  decryptWorkstationToken: (raw?: string | null) => string;
  logger: StructuredLogger;
}

export function registerSystemReadinessIpc(ctx: SystemReadinessIpcContext): void {
  ipcMain.handle(IPC_CHANNELS.SYSTEM_GET_READINESS, async (): Promise<SystemReadinessReport> => {
    const startedAt = Date.now();
    const settingsDb = ctx.getSettingsDb();
    const workstations = settingsDb.listWorkstations();
    const agentSettings = settingsDb.getAgentCliSettings();

    const [ffmpegInfo, whisperInfo, wsResults] = await Promise.all([
      probeFfmpegAvailable('ffmpeg'),
      probeLocalAsrBinary(),
      Promise.all(
        workstations.map(async (ws) => {
          const token = ctx.decryptWorkstationToken(ws.authToken) || undefined;
          let online = false;
          let gpuName: string | undefined = ws.gpuModel || undefined;
          try {
            if (ws.agentUrl) {
              const agent = new AgentClient({
                agentUrl: ws.agentUrl,
                authToken: token,
                timeoutMs: 3500,
              });
              const probe = await agent.probe();
              online = probe.reachable;
              if (online) {
                const tel = await agent.getSystemTelemetry().catch(() => null);
                gpuName = tel?.gpus?.[0]?.name || gpuName;
              }
            }
            if (!online) {
              const comfyTarget = resolveWorkstationComfyTarget(
                ws,
                settingsDb.getWorkstationSecuritySettings()
              );
              if (comfyTarget.mode !== 'blocked') {
                const comfy = new ComfyClient({
                  comfyUrl: comfyTarget.comfyUrl,
                  authToken: token,
                  timeoutMs: 3500,
                  ...(comfyTarget.mode === 'agent_bridge'
                    ? {
                        wsTicketUrl: comfyTarget.wsTicketUrl,
                        wsTicketTarget: 'comfy',
                        viaAgentBridge: true,
                      }
                    : { viaAgentBridge: false }),
                });
                const probe = await comfy.probe(3500);
                online = probe.reachable;
              }
            }
          } catch {
            online = false;
          }
          return {
            id: ws.id,
            name: ws.name,
            online,
            ...(gpuName ? { gpuName } : {}),
          };
        })
      ),
    ]);

    const installedIds: string[] = [];
    for (const provider of AGENT_CLI_PROVIDERS) {
      try {
        const profile = agentSettings.agents[provider];
        const resolved = resolveCliExecutable(profile?.executable || provider, provider);
        if (resolved) {
          installedIds.push(provider);
        }
      } catch {
        // ignore missing agent binary
      }
    }

    const report: SystemReadinessReport = {
      checkedAt: new Date().toISOString(),
      ffmpeg: {
        available: ffmpegInfo.available,
        videoToolbox: ffmpegInfo.videoToolbox,
        versionLine: ffmpegInfo.versionLine,
      },
      whisperAsr: {
        available: whisperInfo.available,
        executable: whisperInfo.executable,
        kind: whisperInfo.kind,
      },
      workstations: {
        totalConfigured: workstations.length,
        onlineCount: wsResults.filter((n) => n.online).length,
        nodes: wsResults,
      },
      agents: {
        installedCount: installedIds.length,
        defaultAgentId: agentSettings.defaultAgentId,
        installedIds,
      },
      workspaceDir: ctx.getWorkspaceRootDir(),
    };

    ctx.logger.info('system.readiness_checked', {
      elapsedMs: Date.now() - startedAt,
      meta: {
        ffmpeg: report.ffmpeg.available,
        videoToolbox: report.ffmpeg.videoToolbox,
        whisper: report.whisperAsr.available,
        wsOnline: report.workstations.onlineCount,
        wsTotal: report.workstations.totalConfigured,
        agents: report.agents.installedCount,
      },
    });

    return report;
  });
}
