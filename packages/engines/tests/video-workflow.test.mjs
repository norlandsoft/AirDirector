import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildShotVideoWorkflow,
  normalizeH3ReferenceTags,
  pickComfyVideoOutputs,
} from '../dist/index.js';

describe('Video workflow builder (V78 / V80) & video output picker', () => {
  it('normalizes editor @mention chips, Chinese, and Qwen reference tokens into H3 <Picture N> tags', () => {
    assert.equal(
      normalizeH3ReferenceTags('保持图1场景和图片2人物，融合<image3>光影'),
      '保持<Picture 1>场景和<Picture 2>人物，融合<Picture 3>光影'
    );
    assert.equal(
      normalizeH3ReferenceTags(
        'subject_definitions:\n<Subject 1>: @{{sha_b|图片1}} in @{{sha_a|图片2}}',
        ['sha_a', 'sha_b']
      ),
      'subject_definitions:\n<Subject 1>: <Picture 2> in <Picture 1>'
    );
    assert.equal(
      normalizeH3ReferenceTags('玻璃豪宅 @{{unknown_sha|图片1}} 静立雾中'),
      '玻璃豪宅 <Picture 1> 静立雾中'
    );
  });

  it('builds V78 reference-to-video workflow, prunes unused refs, and inserts chunkFeedForward', () => {
    const built = buildShotVideoWorkflow({
      mode: 'ingredients',
      prompt: '图1 是玻璃豪宅远景，冷色晨雾缓慢推进',
      durationSec: 6,
      seed: 12345,
      uploadedRefNames: ['house.png', 'actor.png'],
      filenamePrefix: 'ad_v78_test',
    });

    assert.equal(built.workflowId, 'V78');
    assert.equal(built.durationSec, 6);
    assert.equal(built.workflow['217'].inputs.value, '<Picture 1> 是玻璃豪宅远景，冷色晨雾缓慢推进');
    assert.equal(built.workflow['129'].inputs.noise_seed, 12345);
    assert.equal(built.workflow['236'].inputs.value, 6);
    assert.equal(built.workflow['235'].inputs.image, 'house.png');
    assert.equal(built.workflow['270'].inputs.image, 'actor.png');
    assert.equal(built.workflow['271'], undefined);
    assert.equal(built.workflow['276'], undefined);
    assert.equal(built.workflow['901']?.class_type, 'MiniMaxChunkFeedForward');
    assert.equal(built.workflow['253'].inputs.filename_prefix, 'ad_v78_test');
    assert.equal(built.workflow['229'].inputs.lora_name, 'pika_h3_flex_turbo_8step_hd_ref2va.safetensors');
    assert.equal(built.workflow['229'].inputs.strength_model, 1);
    assert.equal(built.workflow['207'].inputs.shift_video, 12);
    assert.equal(built.workflow['207'].inputs.shift_audio, 3);
    assert.equal(built.workflow['168'].inputs['selection.tau'], 1.3);
    assert.equal(built.workflow['168'].inputs.start_percent, 0.2);
    assert.equal(built.workflow['258'].inputs.align, 64);
    assert.equal(built.workflow['350'].class_type, 'MiniMaxH3TokenHourglass');
    assert.equal(built.workflow['350'].inputs.first_blocks, 4);
    assert.equal(built.workflow['350'].inputs.last_blocks, 16);
    assert.equal(built.workflow['350'].inputs.face_percent, 20);
    // Ordering: LoRA(229) -> ChunkFF(901) -> Stage 1 Guider(126) AND Hourglass(350) -> Stage 2 Guider(259)
    assert.deepEqual(built.workflow['126'].inputs.model, ['901', 0]);
    assert.deepEqual(built.workflow['350'].inputs.model, ['901', 0]);
    assert.deepEqual(built.workflow['259'].inputs.model, ['350', 0]);

    // Verify no dangling links to deleted nodes
    for (const node of Object.values(built.workflow)) {
      for (const val of Object.values(node.inputs)) {
        if (Array.isArray(val) && typeof val[0] === 'string') {
          assert.ok(built.workflow[val[0]], `dangling link to missing node ${val[0]}`);
        }
      }
    }

    // Throws when no reference images are provided
    assert.throws(() =>
      buildShotVideoWorkflow({
        mode: 'ingredients',
        prompt: 'test',
        durationSec: 5,
        seed: 1,
        uploadedRefNames: [],
      })
    );
  });

  it('switches V78 ref_image_size to match when > 6 reference images are supplied', () => {
    const built = buildShotVideoWorkflow({
      mode: 'ingredients',
      prompt: '多图参考',
      durationSec: 8,
      seed: 99,
      uploadedRefNames: ['r1.png', 'r2.png', 'r3.png', 'r4.png', 'r5.png', 'r6.png', 'r7.png'],
    });
    assert.equal(built.workflow['268'].inputs.ref_image_size, 'match');
    assert.equal(built.workflow['267'].inputs.value, 2);
    assert.equal(built.workflow['283'].inputs.image, 'r7.png');
    assert.equal(built.workflow['284'], undefined);
  });

  it('reduces V78 latent upscaling to 1.5x (1536x864) for long clips (>10s) to prevent 15s Video VAE OOM', () => {
    const shortClip = buildShotVideoWorkflow({
      mode: 'ingredients',
      prompt: '中短镜头',
      durationSec: 10,
      seed: 10,
      uploadedRefNames: ['r1.png'],
    });
    assert.equal(shortClip.workflow['267'].inputs.value, 2);

    const longClip = buildShotVideoWorkflow({
      mode: 'ingredients',
      prompt: '15秒长镜头',
      durationSec: 15,
      seed: 15,
      uploadedRefNames: ['r1.png'],
    });
    assert.equal(longClip.durationSec, 15);
    assert.equal(longClip.workflow['267'].inputs.value, 1.5);
    assert.equal(longClip.workflow['258'].inputs.align, 64);
  });

  it('supports overriding Hourglass face_percent on V78 (e.g. 0 for non-face scenes)', () => {
    const built = buildShotVideoWorkflow({
      mode: 'ingredients',
      facePercent: 0,
      prompt: '图1 无人脸空景横移',
      durationSec: 6,
      seed: 202,
      uploadedRefNames: ['scene.png'],
    });
    assert.equal(built.workflowId, 'V78');
    assert.equal(built.workflow['350'].inputs.face_percent, 0);
  });

  it('builds V80 start/end-frame workflow for both, start-only (i2v), end-only (last), and t2v branches', () => {
    const both = buildShotVideoWorkflow({
      mode: 'frames',
      prompt: '镜头从图1平稳过渡到图2',
      durationSec: 8,
      seed: 7,
      uploadedStartFrame: 'start.png',
      uploadedEndFrame: 'end.png',
    });
    assert.equal(both.workflowId, 'V80');
    assert.equal(both.branch, undefined);
    assert.equal(both.workflow['149'].inputs.image, 'start.png');
    assert.equal(both.workflow['177'].inputs.image, 'end.png');

    const i2v = buildShotVideoWorkflow({
      mode: 'frames',
      prompt: '仅首帧',
      durationSec: 5,
      seed: 8,
      uploadedStartFrame: 'start.png',
      uploadedEndFrame: null,
    });
    assert.equal(i2v.branch, 'frame:i2v');
    assert.equal(i2v.workflow['149'].inputs.image, 'start.png');
    assert.equal(i2v.workflow['177'], undefined);
    assert.equal(i2v.workflow['401'], undefined);
    assert.deepEqual(i2v.workflow['126'].inputs.conditioning, ['400', 0]);

    const t2v = buildShotVideoWorkflow({
      mode: 'frames',
      prompt: '纯文生视频',
      durationSec: 5,
      seed: 9,
      uploadedStartFrame: null,
      uploadedEndFrame: null,
    });
    assert.equal(t2v.branch, 'frame:t2v');
    assert.equal(t2v.workflow['149'], undefined);
    assert.equal(t2v.workflow['177'], undefined);
    assert.deepEqual(t2v.workflow['126'].inputs.conditioning, ['300', 0]);
  });

  it('builds V81 FL2VA Hourglass workflow with 1920x1088 (<=10s), 1536x896 (>10s), Pika FL2VA LoRA, and ChunkFF -> Hourglass ordering', () => {
    const shortV81 = buildShotVideoWorkflow({
      mode: 'frames',
      framesWorkflowId: 'V81',
      prompt: '镜头从图1平滑过渡到图2',
      durationSec: 8,
      seed: 42,
      uploadedStartFrame: 'start.png',
      uploadedEndFrame: 'end.png',
    });
    assert.equal(shortV81.workflowId, 'V81');
    assert.equal(shortV81.workflow['229'].inputs.lora_name, 'pika_h3_flex_turbo_8step_hd_fl2va.safetensors');
    assert.equal(shortV81.workflow['207'].inputs.shift_video, 6);
    assert.equal(shortV81.workflow['207'].inputs.shift_audio, 3);
    assert.equal(shortV81.workflow['168'].inputs['selection.tau'], 1.3);
    assert.equal(shortV81.workflow['168'].inputs.start_percent, 0.2);
    assert.equal(shortV81.workflow['258'].inputs['mode.width'], 1920);
    assert.equal(shortV81.workflow['258'].inputs['mode.height'], 1088);
    assert.equal(shortV81.workflow['258'].inputs.align, 64);
    assert.equal(shortV81.workflow['300b'].inputs.width, 1920);
    assert.equal(shortV81.workflow['300b'].inputs.height, 1088);
    assert.equal(shortV81.workflow['350'].class_type, 'MiniMaxH3TokenHourglass');
    assert.equal(shortV81.workflow['350'].inputs.first_blocks, 4);
    assert.equal(shortV81.workflow['350'].inputs.last_blocks, 16);
    assert.equal(shortV81.workflow['350'].inputs.face_percent, 20);
    assert.equal(shortV81.workflow['901']?.class_type, 'MiniMaxChunkFeedForward');
    assert.deepEqual(shortV81.workflow['126'].inputs.model, ['901', 0]);
    assert.deepEqual(shortV81.workflow['350'].inputs.model, ['901', 0]);
    assert.deepEqual(shortV81.workflow['259'].inputs.model, ['350', 0]);

    const longV81 = buildShotVideoWorkflow({
      mode: 'frames',
      framesWorkflowId: 'V81',
      facePercent: 15,
      prompt: '15秒首尾帧长镜头',
      durationSec: 15,
      seed: 42,
      uploadedStartFrame: 'start.png',
      uploadedEndFrame: 'end.png',
    });
    assert.equal(longV81.durationSec, 15);
    assert.equal(longV81.workflow['258'].inputs['mode.width'], 1536);
    assert.equal(longV81.workflow['258'].inputs['mode.height'], 896);
    assert.equal(longV81.workflow['300b'].inputs.width, 1536);
    assert.equal(longV81.workflow['300b'].inputs.height, 896);
    assert.equal(longV81.workflow['350'].inputs.face_percent, 15);

    const i2vV81 = buildShotVideoWorkflow({
      mode: 'frames',
      framesWorkflowId: 'V81',
      prompt: '仅首帧',
      durationSec: 6,
      seed: 1,
      uploadedStartFrame: 'start.png',
      uploadedEndFrame: null,
    });
    assert.equal(i2vV81.branch, 'frame:i2v');
    assert.equal(i2vV81.workflow['401'], undefined);
    assert.deepEqual(i2vV81.workflow['259'].inputs.conditioning, ['402', 0]);
    assert.deepEqual(i2vV81.workflow['259'].inputs.model, ['350', 0]);
  });

  it('picks non-temp mp4 outputs from VHS_VideoCombine gifs and SaveVideo videos', () => {
    const picked = pickComfyVideoOutputs({
      '253': {
        gifs: [
          { filename: 'preview_temp.mp4', type: 'temp' },
          { filename: 'ad_v78_00001.mp4', subfolder: 'video', type: 'output' },
        ],
      },
      '99': {
        images: [{ filename: 'frame.png', type: 'output' }],
      },
    });
    assert.equal(picked.length, 1);
    assert.equal(picked[0].filename, 'ad_v78_00001.mp4');
    assert.equal(picked[0].subfolder, 'video');
    assert.equal(picked[0].media, 'video');
  });
});
