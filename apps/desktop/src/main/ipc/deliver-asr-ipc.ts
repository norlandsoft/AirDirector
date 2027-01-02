import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ipcMain, shell, type BrowserWindow } from 'electron';
import {
  AsrImportSrtInputSchema,
  AsrTranscribeInputSchema,
  DeliverBatchAspectExportInputSchema,
  DeliverExportInputSchema,
  DeliverPromoteMasterInputSchema,
  DeliverUpscaleTakesInputSchema,
  EXPORT_PROFILES,
  IPC_CHANNELS,
  MediaBuildProxiesInputSchema,
  SmartArchiveOptionsSchema,
  resolveWorkstationComfyTarget,
  type DeliverBatchAspectExportResult,
  type DeliverExportProgress,
  type DeliverPreflightSummary,
  type DeliverPromoteMasterResult,
  type DeliverUpscaleTakesItemResult,
  type DeliverUpscaleTakesResult,
  type ExportProfileId,
  type MediaBuildProxiesResult,
  type ProjectSummary,
} from '@airdirector/shared';
import {
  RelativePathGuard,
  buildInitialTimelineFromShots,
  buildProjectArchivePlan,
  computeFileSha256,
  evaluateChapterCacheState,
  executeSmartArchive,
  importGlobalAssets,
  readEditTimeline,
  readProjectJson,
  type LibraryDB,
  type ProjectDB,
  type SettingsDB,
  type StructuredLogger,
} from '@airdirector/core';
import {
  AgentClient,
  ComfyClient,
  buildProxyArgs,
  buildVideoUpscaleWorkflow,
  detectBrollGaps,
  parseSrtToAsrSegments,
  pickComfyVideoOutputs,
  probeFfmpegAvailable,
  probeLocalAsrBinary,
  probeMediaStreams,
  renderTimelineExport,
  resolveChapterRenderGroups,
  resolveComfyBundleDir,
  runFfmpegCommand,
  runLocalWhisperAsr,
  type GlobalTaskRegistry,
  type GpuJobScheduler,
} from '@airdirector/engines';

export interface DeliverAsrIpcContext {
  getMainWindow: () => BrowserWindow | null;
  getActiveProjectId: () => string | null;
  getActiveProjectRoot: () => string | null;
  getActiveProjectDb: () => ProjectDB | null;
  getActiveSummary: () => ProjectSummary | null;
  getLibraryDir: () => string;
  getLibraryDb: () => LibraryDB;
  getSettingsDb: () => SettingsDB;
  decryptWorkstationToken: (raw?: string | null) => string;
  writeJsonAtomic: (absPath: string, data: unknown) => void;
  globalTaskRegistry: GlobalTaskRegistry;
  gpuJobScheduler: GpuJobScheduler;
  activeDeliverExports: Map<string, AbortController>;
  logger: StructuredLogger;
}

export function registerDeliverAsrIpc(ctx: DeliverAsrIpcContext): void {
  const {
    getMainWindow,
    getActiveProjectId,
    getActiveProjectRoot,
    getActiveProjectDb,
    getActiveSummary,
    getLibraryDir,
    getLibraryDb,
    getSettingsDb,
    decryptWorkstationToken,
    writeJsonAtomic,
    globalTaskRegistry,
    gpuJobScheduler,
    activeDeliverExports,
    logger,
  } = ctx;

  const notifyMutated = (projectId: string): void => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, projectId);
    }
  };

  const emitDeliverProgress = (progress: DeliverExportProgress): void => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.DELIVER_EXPORT_PROGRESS, progress);
    }
    globalTaskRegistry.update(progress.jobId, {
      status:
        progress.phase === 'done'
          ? 'completed'
          : progress.phase === 'error'
            ? 'failed'
            : progress.phase === 'cancelled'
              ? 'cancelled'
              : 'running',
      percent: progress.percent,
      message: progress.message,
      ...(progress.phase === 'error' ? { error: progress.message } : {}),
    });
  };

  const buildDeliverTimelineWithFallback = () => {
    const activeProjectRoot = getActiveProjectRoot();
    const activeProjectDb = getActiveProjectDb();
    if (!activeProjectRoot || !activeProjectDb) {
      throw new Error('No active project.');
    }
    const chapters = activeProjectDb.listChapters();
    const shots = activeProjectDb.listAllShots();
    const shotMediaFallback = new Map<string, { relPath: string; sha256: string }>();
    const allTakes = activeProjectDb.listAllTakes(false);
    const takesByShot = new Map<string, typeof allTakes>();
    for (const t of allTakes) {
      const list = takesByShot.get(t.shotId) ?? [];
      list.push(t);
      takesByShot.set(t.shotId, list);
    }
    for (const s of shots) {
      const takes = takesByShot.get(s.id) ?? [];
      const chosen =
        (s.approvedTakeId ? takes.find((t) => t.id === s.approvedTakeId) : undefined) ?? takes[0];
      if (chosen) {
        shotMediaFallback.set(s.id, {
          relPath: chosen.fileRelPath,
          sha256: chosen.fileSha256,
        });
      }
    }

    let timeline = readEditTimeline(activeProjectRoot);
    if (!timeline || timeline.videoClips.length === 0) {
      const summary = getActiveSummary();
      timeline = buildInitialTimelineFromShots(shots, summary?.videoSpec.fps ?? 24);
      timeline.videoClips = timeline.videoClips.map((c) => ({
        ...c,
        mediaRelPath: (c.shotId ? shotMediaFallback.get(c.shotId)?.relPath : null) ?? c.mediaRelPath,
      }));
    }
    const chapterLookup = new Map(
      chapters.map((c) => [
        c.id,
        {
          code: c.code,
          title: c.title,
          cacheHash: c.cacheHash ?? null,
          cacheRelPath: c.cacheRelPath ?? null,
        },
      ])
    );
    return { timeline, chapters, chapterLookup, shotMediaFallback };
  };

  ipcMain.handle(
    IPC_CHANNELS.DELIVER_PREFLIGHT,
    async (_event, rawProfileId?: unknown): Promise<DeliverPreflightSummary> => {
      const activeProjectRoot = getActiveProjectRoot();
      const activeProjectDb = getActiveProjectDb();
      if (!activeProjectRoot || !activeProjectDb) {
        throw new Error('No active project.');
      }
      const summary = getActiveSummary();
      const profileId: ExportProfileId =
        typeof rawProfileId === 'string' && rawProfileId in EXPORT_PROFILES
          ? (rawProfileId as ExportProfileId)
          : (summary?.defaultExportProfile ?? '1080p24_high_master');

      const [ffmpegInfo] = await Promise.all([probeFfmpegAvailable('ffmpeg')]);
      const { timeline, chapterLookup, shotMediaFallback } = buildDeliverTimelineWithFallback();
      const resolved = resolveChapterRenderGroups({
        projectRoot: activeProjectRoot,
        timeline,
        profileId,
        letterbox239: false,
        chapterLookup,
        shotMediaFallback,
        clipShaLookup: new Map(),
      });

      const chapterSummaries = resolved.groups.map((g) => {
        const stored = chapterLookup.get(g.chapterId);
        const segAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, g.cacheRelPath);
        const cacheStatus = evaluateChapterCacheState(
          stored?.cacheHash ?? null,
          g.contentHash,
          fs.existsSync(segAbs) && fs.statSync(segAbs).size > 0
        );
        return {
          chapterId: g.chapterId,
          code: g.chapterCode,
          title: g.chapterTitle,
          clipCount: g.clips.length,
          cacheStatus,
          cacheRelPath: cacheStatus === 'cached' ? g.cacheRelPath : null,
        };
      });

      const outDir = path.join(activeProjectRoot, '04_out');
      const existingExports: DeliverPreflightSummary['existingExports'] = [];
      if (fs.existsSync(outDir)) {
        for (const entry of fs.readdirSync(outDir, { withFileTypes: true })) {
          if (!entry.isFile() || !/\.(mp4|mov|mkv)$/i.test(entry.name)) continue;
          const abs = path.join(outDir, entry.name);
          const stat = fs.statSync(abs);
          existingExports.push({
            relPath: RelativePathGuard.toProjectRelative(abs, activeProjectRoot),
            fileName: entry.name,
            sizeBytes: stat.size,
            mtimeMs: stat.mtimeMs,
          });
        }
        existingExports.sort((a, b) => b.mtimeMs - a.mtimeMs);
      }

      return {
        ffmpegAvailable: ffmpegInfo.available,
        ffmpegVersion: ffmpegInfo.versionLine,
        videoToolbox: ffmpegInfo.videoToolbox,
        totalClips: timeline.videoClips.length,
        readyClips: resolved.readyClips,
        missingMediaClips: resolved.missingMediaClips,
        estimatedDurationMs: resolved.estimatedDurationMs,
        chapters: chapterSummaries,
        existingExports,
      };
    }
  );

  ipcMain.handle(IPC_CHANNELS.DELIVER_EXPORT, async (_event, rawInput: unknown) => {
    const activeProjectRoot = getActiveProjectRoot();
    const activeProjectDb = getActiveProjectDb();
    const activeProjectId = getActiveProjectId();
    if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const input = DeliverExportInputSchema.parse(rawInput);
    const summary = getActiveSummary();
    const jobId = `export_${crypto.randomUUID().slice(0, 10)}`;
    const controller = new AbortController();
    activeDeliverExports.set(jobId, controller);

    const profile = EXPORT_PROFILES[input.profileId];
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const defaultName = `${summary?.rootName ?? activeProjectId}_${input.profileId}_${stamp}.mp4`;
    const outputFileName = input.outputFileName?.trim() || defaultName;

    globalTaskRegistry.register(
      {
        taskId: jobId,
        kind: 'other',
        projectId: activeProjectId,
        priority: 'export',
        label: `导出成片 · ${profile.label}`,
        percent: 0,
        status: 'running',
        message: '准备导出管线...',
      },
      () => controller.abort()
    );

    try {
      const { timeline, chapterLookup, shotMediaFallback } = buildDeliverTimelineWithFallback();
      const result = await renderTimelineExport({
        jobId,
        projectRoot: activeProjectRoot,
        libraryRoot: getLibraryDir(),
        timeline,
        profileId: input.profileId,
        outputFileName,
        aspectRatioOverride: input.aspectRatio,
        letterbox239: input.letterbox239 ?? false,
        burnSubtitles: input.burnSubtitles ?? true,
        normalizeLoudness: input.normalizeLoudness ?? true,
        forceReencodeAll: input.forceReencodeAll ?? false,
        interpolateFps: input.interpolateFps ?? false,
        chapterLookup,
        shotMediaFallback,
        onChapterCacheUpdated: async ({ chapterId, cacheRelPath, cacheHash }) => {
          await activeProjectDb.updateChapterCache(chapterId, 'cached', cacheRelPath, cacheHash);
        },
        onProgress: emitDeliverProgress,
        signal: controller.signal,
      });

      try {
        const pjson = readProjectJson(activeProjectRoot);
        pjson.updated_at = new Date().toISOString();
        pjson.export_summary.last_export_at = pjson.updated_at;
        pjson.export_summary.default_profile = input.profileId;
        writeJsonAtomic(path.join(activeProjectRoot, 'project.json'), pjson);
      } catch {
        // non-fatal
      }

      logger.info('deliver.export_completed', {
        taskId: jobId,
        projectId: activeProjectId,
        engine: result.usedVideoToolbox ? 'ffmpeg:videotoolbox' : 'ffmpeg:software',
        elapsedMs: result.elapsedMs,
        cacheHit: result.reusedChapters > 0,
        meta: {
          profileId: input.profileId,
          outputRelPath: result.outputRelPath,
          reusedChapters: result.reusedChapters,
          reencodedChapters: result.reencodedChapters,
        },
      });

      globalTaskRegistry.update(jobId, {
        status: 'completed',
        percent: 100,
        message: `已导出 ${result.outputRelPath}`,
        resultSummary: `${result.outputRelPath} (${(result.fileSizeBytes / 1024 / 1024).toFixed(1)} MB · 复用 ${result.reusedChapters}/${result.totalChapters} 章)`,
      });
      notifyMutated(activeProjectId);
      return result;
    } catch (err) {
      const aborted = controller.signal.aborted;
      const msg = aborted
        ? '导出已取消'
        : err instanceof Error
          ? err.message
          : String(err);
      logger.error('deliver.export_failed', {
        taskId: jobId,
        projectId: activeProjectId,
        message: msg,
      });
      emitDeliverProgress({
        jobId,
        phase: aborted ? 'cancelled' : 'error',
        percent: 0,
        message: msg,
        reusedChapters: 0,
        reencodedChapters: 0,
        totalChapters: 0,
      });
      throw err;
    } finally {
      activeDeliverExports.delete(jobId);
    }
  });

  ipcMain.handle(IPC_CHANNELS.DELIVER_CANCEL_EXPORT, (_event, jobId: string) => {
    const controller = activeDeliverExports.get(jobId);
    if (!controller) return false;
    controller.abort();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.DELIVER_REVEAL_EXPORT, (_event, relPath: string) => {
    const activeProjectRoot = getActiveProjectRoot();
    if (!activeProjectRoot) return false;
    const safeRel = RelativePathGuard.assertValidRelPath(relPath);
    if (!safeRel.startsWith('04_out/')) {
      throw new Error('只能定位 04_out/ 下的导出成片文件');
    }
    const abs = RelativePathGuard.resolveInsideProject(activeProjectRoot, safeRel);
    if (!fs.existsSync(abs)) return false;
    shell.showItemInFolder(abs);
    return true;
  });

  ipcMain.handle(
    IPC_CHANNELS.DELIVER_BATCH_ASPECT_EXPORT,
    async (_event, rawInput: unknown): Promise<DeliverBatchAspectExportResult> => {
      const activeProjectRoot = getActiveProjectRoot();
      const activeProjectDb = getActiveProjectDb();
      const activeProjectId = getActiveProjectId();
      if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
        throw new Error('No active project.');
      }
      const input = DeliverBatchAspectExportInputSchema.parse(rawInput);
      const summary = getActiveSummary();
      const startedAt = Date.now();
      const jobId = `batch_export_${crypto.randomUUID().slice(0, 8)}`;
      const controller = new AbortController();
      activeDeliverExports.set(jobId, controller);

      const uniqueAspects = Array.from(new Set(input.aspectRatios));
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const baseName = (
        input.baseFileName?.trim() || `${summary?.rootName ?? activeProjectId}_${input.profileId}_${stamp}`
      ).replace(/\.mp4$/i, '');

      globalTaskRegistry.register(
        {
          taskId: jobId,
          kind: 'other',
          projectId: activeProjectId,
          priority: 'export',
          label: `多画幅批量导出 (${uniqueAspects.join(' / ')})`,
          percent: 0,
          status: 'running',
          message: `准备导出 ${uniqueAspects.length} 种画幅...`,
        },
        () => controller.abort()
      );

      const items: DeliverBatchAspectExportResult['items'] = [];
      try {
        const { timeline, chapterLookup, shotMediaFallback } = buildDeliverTimelineWithFallback();
        for (let idx = 0; idx < uniqueAspects.length; idx += 1) {
          if (controller.signal.aborted) throw new Error('多画幅导出已取消');
          const aspect = uniqueAspects[idx];
          const aspectTag = aspect.replace(':', 'x');
          const outName = `${baseName}_${aspectTag}.mp4`;
          const subJobId = `${jobId}_${aspectTag}`;
          const res = await renderTimelineExport({
            jobId: subJobId,
            projectRoot: activeProjectRoot,
            libraryRoot: getLibraryDir(),
            timeline,
            profileId: input.profileId,
            outputFileName: outName,
            aspectRatioOverride: aspect,
            letterbox239: aspect === '16:9' ? (input.letterbox239 ?? false) : false,
            burnSubtitles: input.burnSubtitles ?? true,
            normalizeLoudness: input.normalizeLoudness ?? true,
            forceReencodeAll: input.forceReencodeAll ?? false,
            interpolateFps: input.interpolateFps ?? false,
            chapterLookup,
            shotMediaFallback,
            onProgress: (p) => {
              const overallPct = Math.round(((idx + p.percent / 100) / uniqueAspects.length) * 100);
              emitDeliverProgress({
                ...p,
                jobId,
                percent: overallPct,
                message: `[${aspect} · ${idx + 1}/${uniqueAspects.length}] ${p.message}`,
              });
            },
            signal: controller.signal,
          });
          items.push({ aspectRatio: aspect, result: res });
        }

        const elapsedMs = Date.now() - startedAt;
        logger.info('deliver.batch_aspect_completed', {
          taskId: jobId,
          projectId: activeProjectId,
          elapsedMs,
          meta: { aspects: uniqueAspects, count: items.length },
        });
        emitDeliverProgress({
          jobId,
          phase: 'done',
          percent: 100,
          message: `多画幅批量导出完成（共 ${items.length} 个成片）`,
          reusedChapters: items.reduce((a, b) => a + b.result.reusedChapters, 0),
          reencodedChapters: items.reduce((a, b) => a + b.result.reencodedChapters, 0),
          totalChapters: items.reduce((a, b) => a + b.result.totalChapters, 0),
        });
        globalTaskRegistry.update(jobId, {
          status: 'completed',
          percent: 100,
          message: `已导出 ${items.length} 种画幅`,
          resultSummary: items.map((i) => i.result.outputRelPath).join(', '),
        });
        notifyMutated(activeProjectId);
        return { items, elapsedMs };
      } catch (err) {
        const msg = controller.signal.aborted
          ? '多画幅导出已取消'
          : err instanceof Error
            ? err.message
            : String(err);
        emitDeliverProgress({
          jobId,
          phase: controller.signal.aborted ? 'cancelled' : 'error',
          percent: 0,
          message: msg,
          reusedChapters: 0,
          reencodedChapters: 0,
          totalChapters: 0,
        });
        globalTaskRegistry.update(jobId, {
          status: controller.signal.aborted ? 'cancelled' : 'failed',
          percent: 0,
          error: msg,
          message: msg,
        });
        throw err;
      } finally {
        activeDeliverExports.delete(jobId);
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.DELIVER_UPSCALE_TAKES_4K,
    async (_event, rawInput: unknown): Promise<DeliverUpscaleTakesResult> => {
      const activeProjectRoot = getActiveProjectRoot();
      const activeProjectDb = getActiveProjectDb();
      const activeProjectId = getActiveProjectId();
      if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
        throw new Error('No active project.');
      }
      const input = DeliverUpscaleTakesInputSchema.parse(rawInput ?? {});
      const startedAt = Date.now();
      const workstations = getSettingsDb().listWorkstations();
      const targetWs = input.workstationId
        ? workstations.find((w) => w.id === input.workstationId)
        : workstations.find((w) => w.isDefault) ?? workstations[0];
      if (!targetWs) {
        throw new Error('未配置可用的 5090 算力节点，请先在算力节点中配置 AutoDL 服务器。');
      }

      const chapters = activeProjectDb.listChapters();
      const chapterById = new Map(chapters.map((c) => [c.id, c]));
      const allShots = activeProjectDb.listAllShots();
      const targetShots = allShots.filter((s) => {
        if (!s.approvedTakeId) return false;
        if (input.shotIds?.length && !input.shotIds.includes(s.id)) return false;
        return true;
      });
      if (targetShots.length === 0) {
        throw new Error('当前项目没有已锁定的镜头可供 4K 超分。');
      }

      const jobId = `upscale4k_${crypto.randomUUID().slice(0, 8)}`;
      const controller = new AbortController();
      globalTaskRegistry.register(
        {
          taskId: jobId,
          kind: 'other',
          projectId: activeProjectId,
          priority: 'export',
          label: `5090 批量 4K 超分 (${targetShots.length} 镜 · ${input.engine})`,
          percent: 0,
          status: 'running',
          engine: input.engine,
          message: `准备在 ${targetWs.name} 上超分 ${targetShots.length} 个镜头...`,
        },
        () => controller.abort()
      );

      const items: DeliverUpscaleTakesItemResult[] = [];
      let succeeded = 0;
      let skipped = 0;
      let failed = 0;

      try {
        for (let i = 0; i < targetShots.length; i += 1) {
          if (controller.signal.aborted) throw new Error('4K 超分已取消');
          const shot = targetShots[i];
          const shotLabel = shot.title || `Shot ${shot.shotNo}`;
          const takes = activeProjectDb.listTakesByShot(shot.id);
          const approved = takes.find((t) => t.id === shot.approvedTakeId);
          if (!approved) {
            skipped += 1;
            items.push({ shotId: shot.id, title: shotLabel, status: 'skipped', message: '未找到锁定 Take' });
            continue;
          }
          const srcAbs = RelativePathGuard.resolveInsideProject(
            activeProjectRoot,
            approved.fileRelPath
          );
          if (!fs.existsSync(srcAbs)) {
            failed += 1;
            items.push({ shotId: shot.id, title: shotLabel, status: 'failed', message: '源视频文件缺失' });
            continue;
          }

          const srcProbe = await probeMediaStreams(srcAbs);
          if (input.skipAlready4k && srcProbe.width >= 3200) {
            skipped += 1;
            items.push({
              shotId: shot.id,
              title: shotLabel,
              status: 'skipped',
              relPath: approved.fileRelPath,
              width: srcProbe.width,
              height: srcProbe.height,
              message: `已为 4K (${srcProbe.width}×${srcProbe.height})`,
            });
            continue;
          }

          globalTaskRegistry.update(jobId, {
            percent: Math.round((i / targetShots.length) * 95),
            message: `[${i + 1}/${targetShots.length}] 正在 4K 超分：${shotLabel}`,
          });

          try {
            const srcBuf = fs.readFileSync(srcAbs);
            let outBuf: Buffer | null = null;
            if (input.engine === 'tela') {
              if (!targetWs.agentUrl) {
                throw new Error(`节点 ${targetWs.name} 未配置 Agent URL，无法执行 Tela 4K 超分`);
              }
              const agent = new AgentClient({
                agentUrl: targetWs.agentUrl,
                authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
              });
              const remotePath = await agent.ensureTelaRefUploaded(approved.fileSha256, '.mp4', srcBuf);
              if (!remotePath) {
                throw new Error('上传视频至 Tela 算力节点失败');
              }
              const upRes = await agent.upscaleTelaVideo({
                inputPath: remotePath,
                upscaler: 'relayvsr',
              });
              const dl = await agent.downloadTelaArchived(upRes.jobId, controller.signal);
              if (!dl || dl.length === 0) {
                throw new Error('Tela 4K 超分未返回视频文件');
              }
              outBuf = dl;
            } else {
              const wfId = input.engine === 'a11_relayvsr' ? 'A11' : 'A12';
              const security = getSettingsDb().getWorkstationSecuritySettings();
              const comfyTarget = resolveWorkstationComfyTarget(targetWs, security);
              if (comfyTarget.mode === 'blocked') {
                throw new Error(comfyTarget.reason);
              }
              const comfy = new ComfyClient({
                comfyUrl: comfyTarget.comfyUrl,
                authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
                timeoutMs: 900_000,
                ...(comfyTarget.mode === 'agent_bridge'
                  ? {
                      wsTicketUrl: comfyTarget.wsTicketUrl,
                      wsTicketTarget: 'comfy',
                      viaAgentBridge: true,
                    }
                  : { viaAgentBridge: false }),
              });
              const uploadedName = await comfy.uploadImage(
                path.basename(srcAbs),
                srcBuf,
                'video/mp4',
                controller.signal
              );
              const built = buildVideoUpscaleWorkflow({
                uploadedVideoName: uploadedName,
                workflowId: wfId,
                scale: 2,
                decoder: 'fcvae',
                bundleDir: resolveComfyBundleDir(),
              });
              const clientId = `ad_up4k_${crypto.randomUUID().slice(0, 8)}`;
              await gpuJobScheduler.enqueue({
                jobId,
                serverId: targetWs.id,
                workflowShape: `comfyui:${wfId.toLowerCase()}`,
                skipModelFree: true,
                run: async () => {
                  const promptId = await comfy.submitPrompt(built.workflow, clientId);
                  const outputs = await comfy.waitForPrompt(promptId, {
                    clientId,
                    signal: controller.signal,
                  });
                  const vids = pickComfyVideoOutputs(outputs);
                  if (vids.length === 0) {
                    throw new Error(`${wfId} 超分工作流未返回视频输出`);
                  }
                  outBuf = await comfy.downloadOutput(vids[0], controller.signal);
                },
              });
            }

            if (!outBuf || outBuf.length === 0) {
              throw new Error('4K 超分未产出有效视频数据');
            }

            const chCode = chapterById.get(shot.chapterId)?.code ?? 'ch01';
            const outRel = RelativePathGuard.assertValidRelPath(
              `02_takes/${chCode}/shot_${String(shot.shotNo).padStart(3, '0')}_4k_${Date.now().toString(36)}.mp4`
            );
            const outAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, outRel);
            fs.mkdirSync(path.dirname(outAbs), { recursive: true });
            fs.writeFileSync(outAbs, outBuf);

            const outSha = crypto.createHash('sha256').update(outBuf).digest('hex');
            const outProbe = await probeMediaStreams(outAbs);
            const newTakeId = `take_${crypto.randomUUID().slice(0, 12)}`;
            await activeProjectDb.addTake({
              id: newTakeId,
              shotId: shot.id,
              version: `v${takes.length + 1}_4k`,
              engine: `upscale:${input.engine}`,
              tier: 'master',
              prompt: approved.prompt ?? shot.brief?.prompt ?? null,
              paramsJson: JSON.stringify({
                sourceTakeId: approved.id,
                upscaleEngine: input.engine,
                width: outProbe.width,
                height: outProbe.height,
              }),
              fileRelPath: outRel,
              fileSha256: outSha,
              costCny: 0,
            });
            await activeProjectDb.approveTake(shot.id, newTakeId);
            await activeProjectDb.updateChapterCache(shot.chapterId, 'reencode', null, null);

            succeeded += 1;
            items.push({
              shotId: shot.id,
              title: shotLabel,
              status: 'succeeded',
              relPath: outRel,
              width: outProbe.width,
              height: outProbe.height,
            });
          } catch (shotErr) {
            failed += 1;
            items.push({
              shotId: shot.id,
              title: shotLabel,
              status: 'failed',
              message: shotErr instanceof Error ? shotErr.message : String(shotErr),
            });
          }
        }

        const elapsedMs = Date.now() - startedAt;
        logger.info('deliver.upscale_4k_completed', {
          taskId: jobId,
          projectId: activeProjectId,
          engine: input.engine,
          elapsedMs,
          meta: { total: targetShots.length, succeeded, skipped, failed },
        });
        globalTaskRegistry.update(jobId, {
          status: failed > 0 && succeeded === 0 ? 'failed' : 'completed',
          percent: 100,
          message: `4K 超分完成：成功 ${succeeded} / 跳过 ${skipped} / 失败 ${failed}`,
          resultSummary: `${succeeded}/${targetShots.length} 镜已升级 4K`,
        });
        notifyMutated(activeProjectId);
        return {
          total: targetShots.length,
          succeeded,
          skipped,
          failed,
          engine: input.engine,
          elapsedMs,
          items,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        globalTaskRegistry.update(jobId, {
          status: controller.signal.aborted ? 'cancelled' : 'failed',
          percent: 0,
          error: msg,
          message: msg,
        });
        throw err;
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.DELIVER_PROMOTE_TO_LIBRARY,
    async (_event, rawInput: unknown): Promise<DeliverPromoteMasterResult> => {
      const activeProjectRoot = getActiveProjectRoot();
      const summary = getActiveSummary();
      if (!activeProjectRoot || !summary) {
        throw new Error('No active project.');
      }
      const input = DeliverPromoteMasterInputSchema.parse(rawInput);
      const absPath = RelativePathGuard.resolveInsideProject(activeProjectRoot, input.relPath);
      if (!fs.existsSync(absPath)) {
        throw new Error(`找不到导出文件：${input.relPath}`);
      }
      const libDir = getLibraryDir();
      const libDb = getLibraryDb();
      const autoTags = Array.from(
        new Set([summary.preset, 'master', ...(input.tags ?? [])].filter(Boolean))
      );
      const fileSha = await computeFileSha256(absPath);
      const imported = await importGlobalAssets(libDir, libDb, {
        filePaths: [absPath],
        category: input.category,
        tags: autoTags,
      });
      const rec = libDb.getAsset(fileSha);
      if (!rec) {
        throw new Error(imported.errors[0] ?? '沉淀至公共素材库失败');
      }
      if (input.title?.trim() && input.title.trim() !== rec.title) {
        await libDb.updateAsset({ sha256: rec.sha256, title: input.title.trim() });
      }
      logger.info('deliver.promoted_to_library', {
        projectId: summary.projectId,
        cacheHit: imported.deduplicated > 0,
        meta: { relPath: input.relPath, libraryRelPath: rec.relPath, category: rec.category },
      });
      return {
        sha256: rec.sha256,
        title: input.title?.trim() || rec.title,
        category: rec.category,
        libraryRelPath: rec.relPath,
        deduplicated: imported.deduplicated > 0,
      };
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.MEDIA_BUILD_PROXIES,
    async (_event, rawInput: unknown): Promise<MediaBuildProxiesResult> => {
      const activeProjectRoot = getActiveProjectRoot();
      const activeProjectDb = getActiveProjectDb();
      const activeProjectId = getActiveProjectId();
      if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
        throw new Error('No active project.');
      }
      const input = MediaBuildProxiesInputSchema.parse(rawInput ?? {});
      const startedAt = Date.now();
      const probe = await probeFfmpegAvailable();
      if (!probe.available) {
        throw new Error('本机未检测到 FFmpeg，无法生成 720p Proxy 代理文件。');
      }

      const shots = activeProjectDb.listAllShots();
      const targetPairs: Array<{ shotId: string; takeId: string; fileRelPath: string; proxyRelPath: string | null }> = [];
      for (const s of shots) {
        const takes = activeProjectDb.listTakesByShot(s.id);
        for (const t of takes) {
          if (input.takeIds?.length) {
            if (input.takeIds.includes(t.id)) {
              targetPairs.push({ shotId: s.id, takeId: t.id, fileRelPath: t.fileRelPath, proxyRelPath: t.proxyRelPath });
            }
          } else if (t.id === s.approvedTakeId) {
            targetPairs.push({ shotId: s.id, takeId: t.id, fileRelPath: t.fileRelPath, proxyRelPath: t.proxyRelPath });
          }
        }
      }

      const jobId = `proxy_${crypto.randomUUID().slice(0, 8)}`;
      const controller = new AbortController();
      globalTaskRegistry.register(
        {
          taskId: jobId,
          kind: 'other',
          projectId: activeProjectId,
          priority: 'export',
          label: `生成 720p 剪辑代理 (${targetPairs.length} 个镜头)`,
          percent: 0,
          status: 'running',
          engine: probe.videoToolbox ? 'ffmpeg:videotoolbox' : 'ffmpeg:libx264',
          message: '正在批量生成 720p Proxy...',
        },
        () => controller.abort()
      );

      let built = 0;
      let skipped = 0;
      let failed = 0;
      const items: MediaBuildProxiesResult['items'] = [];

      try {
        for (let i = 0; i < targetPairs.length; i += 1) {
          if (controller.signal.aborted) throw new Error('Proxy 生成已取消');
          const pair = targetPairs[i];
          const srcAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, pair.fileRelPath);
          if (!fs.existsSync(srcAbs)) {
            failed += 1;
            items.push({ takeId: pair.takeId, shotId: pair.shotId, status: 'failed', message: '源视频不存在' });
            continue;
          }

          if (!input.forceRebuild && pair.proxyRelPath) {
            try {
              const existingAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, pair.proxyRelPath);
              if (fs.existsSync(existingAbs) && fs.statSync(existingAbs).size > 0) {
                skipped += 1;
                items.push({
                  takeId: pair.takeId,
                  shotId: pair.shotId,
                  proxyRelPath: pair.proxyRelPath,
                  status: 'skipped',
                });
                continue;
              }
            } catch {
              // rebuild
            }
          }

          globalTaskRegistry.update(jobId, {
            percent: Math.round((i / Math.max(1, targetPairs.length)) * 95),
            message: `[${i + 1}/${targetPairs.length}] 生成 720p Proxy...`,
          });

          const proxyRel = RelativePathGuard.assertValidRelPath(
            `03_proxy/${pair.takeId}_720p.mp4`
          );
          const proxyAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, proxyRel);
          fs.mkdirSync(path.dirname(proxyAbs), { recursive: true });
          const args = buildProxyArgs({
            inputAbsPath: srcAbs,
            outputAbsPath: proxyAbs,
            useVideoToolbox: probe.videoToolbox,
          });
          const res = await runFfmpegCommand(args, controller.signal);
          if (res.exitCode === 0 && fs.existsSync(proxyAbs) && fs.statSync(proxyAbs).size > 0) {
            await activeProjectDb.updateTakeProxyRelPath(pair.takeId, proxyRel);
            built += 1;
            items.push({
              takeId: pair.takeId,
              shotId: pair.shotId,
              proxyRelPath: proxyRel,
              status: 'built',
            });
          } else {
            failed += 1;
            items.push({
              takeId: pair.takeId,
              shotId: pair.shotId,
              status: 'failed',
              message: res.stderr.slice(-180) || `ffmpeg exit ${res.exitCode}`,
            });
          }
        }

        const elapsedMs = Date.now() - startedAt;
        logger.info('media.proxies_completed', {
          taskId: jobId,
          projectId: activeProjectId,
          elapsedMs,
          meta: { built, skipped, failed, videoToolbox: probe.videoToolbox },
        });
        globalTaskRegistry.update(jobId, {
          status: 'completed',
          percent: 100,
          message: `720p Proxy 完成：新生成 ${built} / 复用 ${skipped} / 失败 ${failed}`,
        });
        notifyMutated(activeProjectId);
        return {
          total: targetPairs.length,
          built,
          skipped,
          failed,
          usedVideoToolbox: probe.videoToolbox,
          elapsedMs,
          items,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        globalTaskRegistry.update(jobId, {
          status: controller.signal.aborted ? 'cancelled' : 'failed',
          percent: 0,
          error: msg,
          message: msg,
        });
        throw err;
      }
    }
  );

  const computeCurrentBrollGaps = (segments: ReturnType<ProjectDB['listAsrSegments']>) => {
    const activeProjectRoot = getActiveProjectRoot();
    const activeProjectDb = getActiveProjectDb();
    if (!activeProjectRoot || !activeProjectDb) return [];
    const timeline = readEditTimeline(activeProjectRoot);
    const shots = activeProjectDb.listAllShots();
    const shotHasMedia = new Set<string>();
    for (const s of shots) {
      if (s.approvedTakeId) shotHasMedia.add(s.id);
    }
    return detectBrollGaps(segments, timeline, (shotId) => Boolean(shotId && shotHasMedia.has(shotId)));
  };

  ipcMain.handle(IPC_CHANNELS.ASR_PROBE, async () => {
    return probeLocalAsrBinary();
  });

  ipcMain.handle(IPC_CHANNELS.ASR_LIST_SEGMENTS, () => {
    const activeProjectDb = getActiveProjectDb();
    if (!activeProjectDb) return { segments: [], brollGaps: [] };
    const segments = activeProjectDb.listAsrSegments();
    return {
      segments,
      brollGaps: computeCurrentBrollGaps(segments),
    };
  });

  ipcMain.handle(IPC_CHANNELS.ASR_IMPORT_SRT, async (_event, rawInput: unknown) => {
    const activeProjectDb = getActiveProjectDb();
    const activeProjectId = getActiveProjectId();
    if (!activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const startedAt = Date.now();
    const input = AsrImportSrtInputSchema.parse(rawInput);
    const parsed = parseSrtToAsrSegments(input.srtText, input.chapterId ?? null);
    if (parsed.length === 0) {
      throw new Error('未能从该 SRT 文本中解析出有效字幕时间戳段落。');
    }
    const saved = await activeProjectDb.replaceAsrSegments(parsed, input.chapterId ?? null);
    notifyMutated(activeProjectId);
    return {
      engine: 'srt_import',
      segments: saved,
      brollGaps: computeCurrentBrollGaps(saved),
      elapsedMs: Date.now() - startedAt,
    };
  });

  ipcMain.handle(IPC_CHANNELS.ASR_TRANSCRIBE_AUDIO, async (_event, rawInput: unknown) => {
    const activeProjectRoot = getActiveProjectRoot();
    const activeProjectDb = getActiveProjectDb();
    const activeProjectId = getActiveProjectId();
    if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const startedAt = Date.now();
    const input = AsrTranscribeInputSchema.parse(rawInput);
    const baseDir = input.source === 'library' ? getLibraryDir() : activeProjectRoot;
    const absInput = RelativePathGuard.resolveInsideProject(baseDir, input.relPath);
    if (!fs.existsSync(absInput)) {
      throw new Error(`找不到音频/视频源文件：${input.relPath}`);
    }

    const jobId = `asr_${crypto.randomUUID().slice(0, 8)}`;
    const controller = new AbortController();
    globalTaskRegistry.register(
      {
        taskId: jobId,
        kind: 'other',
        projectId: activeProjectId,
        priority: 'export',
        label: `本地 Whisper 语音转写 (${path.basename(input.relPath)})`,
        percent: 15,
        status: 'running',
        engine: 'local:whisper',
        message: '正在提取音轨并运行本地 Whisper 语音转写...',
      },
      () => controller.abort()
    );

    try {
      const res = await runLocalWhisperAsr({
        inputAbsPath: absInput,
        chapterId: input.chapterId ?? null,
        language: input.language,
        model: input.model,
        signal: controller.signal,
      });
      const saved = await activeProjectDb.replaceAsrSegments(res.segments, input.chapterId ?? null);
      const elapsedMs = Date.now() - startedAt;
      logger.info('asr.transcribed', {
        taskId: jobId,
        projectId: activeProjectId,
        engine: `local:${res.engine}`,
        elapsedMs,
        meta: { segments: saved.length },
      });
      globalTaskRegistry.update(jobId, {
        status: 'completed',
        percent: 100,
        message: `转写完成，共 ${saved.length} 段语音`,
        engine: `local:${res.engine}`,
      });
      notifyMutated(activeProjectId);
      return {
        engine: res.engine,
        segments: saved,
        brollGaps: computeCurrentBrollGaps(saved),
        elapsedMs,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      globalTaskRegistry.update(jobId, {
        status: controller.signal.aborted ? 'cancelled' : 'failed',
        percent: 0,
        error: msg,
        message: msg,
      });
      throw err;
    }
  });

  ipcMain.handle(IPC_CHANNELS.ARCHIVE_PLAN, (_event, rawOptions: unknown) => {
    const activeProjectRoot = getActiveProjectRoot();
    const activeProjectDb = getActiveProjectDb();
    if (!activeProjectRoot || !activeProjectDb) {
      throw new Error('No active project.');
    }
    const options = SmartArchiveOptionsSchema.parse(rawOptions ?? {});
    return buildProjectArchivePlan(activeProjectRoot, activeProjectDb, options);
  });

  ipcMain.handle(IPC_CHANNELS.ARCHIVE_EXECUTE, async (_event, rawOptions: unknown) => {
    const activeProjectRoot = getActiveProjectRoot();
    const activeProjectDb = getActiveProjectDb();
    const activeProjectId = getActiveProjectId();
    if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const options = SmartArchiveOptionsSchema.parse(rawOptions ?? {});
    const res = await executeSmartArchive({
      projectRoot: activeProjectRoot,
      projectDb: activeProjectDb,
      libraryRoot: getLibraryDir(),
      libraryDb: getLibraryDb(),
      options,
    });
    logger.info('archive.executed', {
      projectId: activeProjectId,
      meta: {
        deletedFilesCount: res.deletedFilesCount,
        reclaimedBytes: res.reclaimedBytes,
        walCheckpointed: res.walCheckpointed,
      },
    });
    notifyMutated(activeProjectId);
    return res;
  });
}
