import type {
  EngineHealthStatus,
  EngineId,
  GenerationArtifact,
  GenerationRequest,
  TaskProgress,
} from '@airdirector/shared';

export interface EngineAdapter {
  readonly engineId: EngineId;
  healthCheck(): Promise<EngineHealthStatus>;
  estimateCost(req: GenerationRequest): Promise<number>;
  execute(
    req: GenerationRequest,
    onProgress: (p: Pick<TaskProgress, 'percent' | 'message'>) => void,
    signal: AbortSignal
  ): Promise<GenerationArtifact>;
}

function makeOfflineAdapter(engineId: EngineId, note: string): EngineAdapter {
  return {
    engineId,
    async healthCheck(): Promise<EngineHealthStatus> {
      return {
        engineId,
        state: 'offline',
        message: note,
        checkedAt: new Date().toISOString(),
      };
    },
    async estimateCost(): Promise<number> {
      return 0;
    },
    async execute(): Promise<GenerationArtifact> {
      throw new Error(`Engine "${engineId}" is not yet connected: ${note}`);
    },
  };
}

export function createDefaultEngineRegistry(): Record<EngineId, EngineAdapter> {
  return {
    godot: makeOfflineAdapter('godot', 'Godot MCP adapter pending integration'),
    gemini: makeOfflineAdapter('gemini', 'Gemini API adapter pending integration'),
    minimax_h3: makeOfflineAdapter('minimax_h3', 'MiniMax-H3 adapter pending integration'),
    ffmpeg: makeOfflineAdapter('ffmpeg', 'FFmpeg VideoToolbox adapter pending integration'),
    local_asr: makeOfflineAdapter('local_asr', 'Local ASR adapter pending integration'),
    dsh: makeOfflineAdapter('dsh', 'dsh headless agent adapter pending integration'),
  };
}
