import type { AssetAspectRatio } from '@airdirector/shared';

export interface AspectRatioSpec {
  selectorLabel: string;
  width: number;
  height: number;
}

export const G02_ASPECT_RATIO_MAP: Record<AssetAspectRatio, AspectRatioSpec> = {
  '16:9': { selectorLabel: '16:9 (Widescreen)', width: 1920, height: 1080 },
  '9:16': { selectorLabel: '9:16 (Portrait Widescreen)', width: 1080, height: 1920 },
  '1:1': { selectorLabel: '1:1 (Square)', width: 1440, height: 1440 },
  '4:3': { selectorLabel: '4:3 (Standard)', width: 1664, height: 1248 },
  '3:4': { selectorLabel: '3:4 (Portrait Standard)', width: 1248, height: 1664 },
  '3:2': { selectorLabel: '3:2 (Photo)', width: 1728, height: 1152 },
  '2:3': { selectorLabel: '2:3 (Portrait Photo)', width: 1152, height: 1728 },
  '21:9': { selectorLabel: '21:9 (Ultrawide)', width: 2112, height: 904 },
};

/**
 * Normalizes Chinese (`图1`) and H3 (`<Picture 1>`) reference tokens into
 * Qwen-Image 2.1's native `<image1>`..`<imageN>` syntax.
 */
export function normalizeReferenceTags(prompt: string): string {
  return prompt
    .replace(/<Picture\s*([1-9]\d*)>/gi, '<image$1>')
    .replace(/图\s*([1-9]\d*)/g, '<image$1>');
}

export interface BuildG02Img2ImgWorkflowOptions {
  prompt: string;
  negativePrompt?: string;
  aspectRatio: AssetAspectRatio;
  seed: number;
  steps: number;
  uploadedRefNames: string[];
  filenamePrefix?: string;
}

export interface BuiltG02Workflow {
  workflowId: 'G01' | 'G02';
  workflow: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  width: number;
  height: number;
  normalizedPrompt: string;
}

/**
 * Builds an API-format ComfyUI workflow for Qwen-Image 2.1:
 * - 0 reference images -> G01 (text-to-image)
 * - 1–6 reference images -> G02 (reference image-to-image)
 * Bypasses optional style LoRAs by default for maximum compatibility.
 */
export function buildQwenImageWorkflow(options: BuildG02Img2ImgWorkflowOptions): BuiltG02Workflow {
  const refs = options.uploadedRefNames.slice(0, 6);
  const workflowId: 'G01' | 'G02' = refs.length > 0 ? 'G02' : 'G01';

  const aspectSpec = G02_ASPECT_RATIO_MAP[options.aspectRatio] ?? G02_ASPECT_RATIO_MAP['16:9'];
  const normalizedPrompt = normalizeReferenceTags(options.prompt.trim());
  const negativePrompt = (options.negativePrompt ?? '').trim();

  const textEncodeInputs: Record<string, unknown> = {
    prompt: normalizedPrompt,
    negative_prompt: negativePrompt,
    resolution: 1024,
    clip: ['4', 0],
    vae: ['13', 0],
  };

  const workflow: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {
    '4': {
      class_type: 'CLIPLoader',
      inputs: {
        clip_name: 'qwen3vl_8b_int8_convrot.safetensors',
        type: 'qwen_image',
        device: 'default',
      },
    },
    '5': {
      class_type: 'UNETLoader',
      inputs: {
        unet_name: 'qwen_image_2.1_int8_convrot.safetensors',
        weight_dtype: 'default',
      },
    },
    '13': {
      class_type: 'VAELoader',
      inputs: {
        vae_name: 'qwen_image_2.1_vae_bf16.safetensors',
      },
    },
    '39': {
      class_type: 'ModelAttentionBackend',
      inputs: {
        attention: 'comfy kitchen attention',
        model: ['5', 0],
      },
    },
    '40': {
      class_type: 'QwenImage21Cache',
      inputs: {
        device: 'auto',
        dtype: 'default',
        model: ['39', 0],
      },
    },
    '41': {
      class_type: 'ModelSamplingFlux',
      inputs: {
        max_shift: 0.69,
        base_shift: 0.5,
        width: ['42', 0],
        height: ['42', 1],
        model: ['40', 0],
      },
    },
    '42': {
      class_type: 'ResolutionSelector',
      inputs: {
        aspect_ratio: aspectSpec.selectorLabel,
        megapixels: 2.0,
        multiple: 8,
      },
    },
    '36': {
      class_type: 'EmptyLatentImage',
      inputs: {
        width: ['42', 0],
        height: ['42', 1],
        batch_size: 1,
      },
    },
    '37': {
      class_type: 'TextEncodeQwenImage21',
      inputs: textEncodeInputs,
    },
    '23': {
      class_type: 'KSampler',
      inputs: {
        seed: options.seed,
        steps: options.steps,
        cfg: 1.0,
        sampler_name: 'euler',
        scheduler: 'simple',
        denoise: 1.0,
        model: ['41', 0],
        positive: ['37', 0],
        negative: ['37', 1],
        latent_image: ['36', 0],
      },
    },
    '25': {
      class_type: 'VAEDecode',
      inputs: {
        samples: ['23', 0],
        vae: ['13', 0],
      },
    },
    '44': {
      class_type: 'ImageScale',
      inputs: {
        image: ['25', 0],
        upscale_method: 'lanczos',
        width: aspectSpec.width,
        height: aspectSpec.height,
        crop: 'disabled',
      },
    },
    '43': {
      class_type: 'SaveImage',
      inputs: {
        filename_prefix: options.filenamePrefix ?? (workflowId === 'G02' ? 'ad_img2img' : 'ad_t2i'),
        images: ['44', 0],
      },
    },
  };

  refs.forEach((uploadedName, index) => {
    const slot = index + 1;
    const nodeId = String(100 + slot);
    workflow[nodeId] = {
      class_type: 'LoadImage',
      inputs: {
        image: uploadedName,
      },
    };
    textEncodeInputs[`images.image_${slot}`] = [nodeId, 0];
  });

  return {
    workflowId,
    workflow,
    width: aspectSpec.width,
    height: aspectSpec.height,
    normalizedPrompt,
  };
}

export const buildG02Img2ImgWorkflow = buildQwenImageWorkflow;

export const MOSS_DEFAULT_NEGATIVE_PROMPT =
  'nsfw, worst quality, bad anatomy, watermark, jpeg artifact';

export interface BuildMossImageWorkflowOptions {
  prompt: string;
  negativePrompt?: string;
  aspectRatio: AssetAspectRatio;
  seed: number;
  steps?: number;
  cfg?: number;
  megapixels?: number;
  uploadedRefNames: string[];
  filenamePrefix?: string;
  /** Optional SkipLayerGuidanceDiTSimple toggle for G11 t2i (G12 edit always enables SLG layer 22). */
  enableSlgForT2i?: boolean;
}

export interface BuiltMossWorkflow {
  workflowId: 'G11' | 'G12';
  workflow: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  width: number;
  height: number;
  normalizedPrompt: string;
}

/**
 * Builds an API-format ComfyUI workflow for MOSS-Image SFT:
 * - 0 reference images -> G11 (text-to-image, er_sde / simple / cfg 2.5 / 25 steps)
 * - 1–4 reference images -> G12 (reference image-to-image via Moss-Image-Edit LoRA +
 *   SkipLayerGuidanceDiTSimple layer 22 + TextEncodeMOSSImageEdit, euler / normal / cfg 4.0 / 30 steps)
 */
export function buildMossImageWorkflow(options: BuildMossImageWorkflowOptions): BuiltMossWorkflow {
  const refs = options.uploadedRefNames.slice(0, 4);
  const workflowId: 'G11' | 'G12' = refs.length > 0 ? 'G12' : 'G11';

  const aspectSpec = G02_ASPECT_RATIO_MAP[options.aspectRatio] ?? G02_ASPECT_RATIO_MAP['16:9'];
  const normalizedPrompt = options.prompt.trim();
  const negativePrompt = (options.negativePrompt ?? '').trim() || MOSS_DEFAULT_NEGATIVE_PROMPT;

  const isEdit = workflowId === 'G12';
  const steps = options.steps ?? (isEdit ? 30 : 25);
  const cfg = options.cfg ?? (isEdit ? 4.0 : 2.5);
  const megapixels = options.megapixels ?? (isEdit ? 1.0 : 1.5);

  const workflow: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {
    '4': {
      class_type: 'CLIPLoader',
      inputs: {
        clip_name: 'qwen3.5_9b_w4a8_gptq.safetensors',
        type: 'moss_image',
        device: 'default',
      },
    },
    '5': {
      class_type: 'UNETLoader',
      inputs: {
        unet_name: 'moss_image_sft_int8_convrot.safetensors',
        weight_dtype: 'default',
      },
    },
    '13': {
      class_type: 'VAELoader',
      inputs: {
        vae_name: 'flux2-vae_small.safetensors',
      },
    },
    '42': {
      class_type: 'ResolutionSelector',
      inputs: {
        aspect_ratio: aspectSpec.selectorLabel,
        megapixels,
        multiple: 16,
      },
    },
    '36': {
      class_type: 'EmptyFlux2LatentImage',
      inputs: {
        width: ['42', 0],
        height: ['42', 1],
        batch_size: 1,
      },
    },
    '25': {
      class_type: 'VAEDecode',
      inputs: {
        samples: ['23', 0],
        vae: ['13', 0],
      },
    },
    '44': {
      class_type: 'ImageScale',
      inputs: {
        image: ['25', 0],
        upscale_method: 'lanczos',
        width: aspectSpec.width,
        height: aspectSpec.height,
        crop: 'disabled',
      },
    },
    '43': {
      class_type: 'SaveImage',
      inputs: {
        filename_prefix: options.filenamePrefix ?? (isEdit ? 'ad_moss_img2img' : 'ad_moss_t2i'),
        images: ['44', 0],
      },
    },
  };

  if (isEdit) {
    workflow['47'] = {
      class_type: 'LoraLoaderModelOnly',
      inputs: {
        model: ['5', 0],
        lora_name: 'moss_image_edit_lora_rank_64_bf16.safetensors',
        strength_model: 1.0,
      },
    };
    workflow['40'] = {
      class_type: 'SkipLayerGuidanceDiTSimple',
      inputs: {
        model: ['47', 0],
        double_layers: '',
        single_layers: '22',
        start_percent: 0.0,
        end_percent: 1.0,
      },
    };

    const posInputs: Record<string, unknown> = {
      clip: ['4', 0],
      vae: ['13', 0],
      prompt: normalizedPrompt,
      edit_format: 'Moss-Image-Edit',
      image_strength: 1.0,
    };
    const negInputs: Record<string, unknown> = {
      clip: ['4', 0],
      vae: ['13', 0],
      prompt: negativePrompt,
      edit_format: 'Moss-Image-Edit',
      image_strength: 1.0,
    };

    refs.forEach((uploadedName, index) => {
      const loadNodeId = String(101 + index);
      const scaleNodeId = String(111 + index);
      workflow[loadNodeId] = {
        class_type: 'LoadImage',
        inputs: {
          image: uploadedName,
        },
      };
      workflow[scaleNodeId] = {
        class_type: 'ImageScaleToTotalPixels',
        inputs: {
          image: [loadNodeId, 0],
          upscale_method: 'lanczos',
          megapixels: 1.0,
          resolution_steps: 16,
        },
      };
      posInputs[`images.image_${index}`] = [scaleNodeId, 0];
      negInputs[`images.image_${index}`] = [scaleNodeId, 0];
    });

    workflow['37'] = {
      class_type: 'TextEncodeMOSSImageEdit',
      inputs: posInputs,
    };
    workflow['38'] = {
      class_type: 'TextEncodeMOSSImageEdit',
      inputs: negInputs,
    };
    workflow['23'] = {
      class_type: 'KSampler',
      inputs: {
        seed: options.seed,
        steps,
        cfg,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: 1.0,
        model: ['40', 0],
        positive: ['37', 0],
        negative: ['38', 0],
        latent_image: ['36', 0],
      },
    };
  } else {
    let modelRef: [string, number] = ['5', 0];
    if (options.enableSlgForT2i) {
      workflow['40'] = {
        class_type: 'SkipLayerGuidanceDiTSimple',
        inputs: {
          model: ['5', 0],
          double_layers: '',
          single_layers: '22',
          start_percent: 0.0,
          end_percent: 0.5,
        },
      };
      modelRef = ['40', 0];
    }

    workflow['37'] = {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: normalizedPrompt,
        clip: ['4', 0],
      },
    };
    workflow['38'] = {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: negativePrompt,
        clip: ['4', 0],
      },
    };
    workflow['23'] = {
      class_type: 'KSampler',
      inputs: {
        seed: options.seed,
        steps,
        cfg,
        sampler_name: 'er_sde',
        scheduler: 'simple',
        denoise: 1.0,
        model: modelRef,
        positive: ['37', 0],
        negative: ['38', 0],
        latent_image: ['36', 0],
      },
    };
  }

  return {
    workflowId,
    workflow,
    width: aspectSpec.width,
    height: aspectSpec.height,
    normalizedPrompt,
  };
}

export interface BuildA02Upscale4kOptions {
  sourceImageName: string;
  aspectRatio: AssetAspectRatio;
  creativity?: number;
  sharpenAlpha?: number;
  filenamePrefix?: string;
}

export interface BuiltA02Workflow {
  workflowId: 'A02';
  workflow: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  width: number;
  height: number;
}

/**
 * Builds an API-format ComfyUI workflow for A02 (Kandinsky ImageSR 2.0 4K upscale).
 * Targets 2x the G01/G02 2K delivery dimensions (e.g. 16:9 -> 3840x2160).
 */
export function buildA02Upscale4kWorkflow(options: BuildA02Upscale4kOptions): BuiltA02Workflow {
  const baseSpec = G02_ASPECT_RATIO_MAP[options.aspectRatio] ?? G02_ASPECT_RATIO_MAP['16:9'];
  const width = baseSpec.width * 2;
  const height = baseSpec.height * 2;

  const workflow: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {
    '1': {
      class_type: 'KandinskyImageSR2Loader',
      inputs: {
        model_name: 'kandinsky_imagesr2_bf16.safetensors',
        compute_dtype: 'bfloat16',
        fast_gelu_fusion: false,
        exact_mode: false,
      },
    },
    '2': {
      class_type: 'LoadImage',
      inputs: {
        image: options.sourceImageName,
      },
    },
    '3': {
      class_type: 'KandinskyImageSR2Upscale',
      inputs: {
        model: ['1', 0],
        vae: ['7', 0],
        image: ['2', 0],
        upscale_factor: '2',
        creativity: options.creativity ?? 1,
        overlap: 0.25,
        tile_batch_size: 1,
        one_step_t_override: 'auto',
        vae_decode_mode: 'fast_pixel_blend',
      },
    },
    '4': {
      class_type: 'ImageScale',
      inputs: {
        upscale_method: 'lanczos',
        width,
        height,
        crop: 'disabled',
        image: ['3', 0],
      },
    },
    '6': {
      class_type: 'ImageSharpen',
      inputs: {
        image: ['4', 0],
        sharpen_radius: 2,
        sigma: 1,
        alpha: options.sharpenAlpha ?? 0.05,
      },
    },
    '5': {
      class_type: 'GemSaveImageAdvanced',
      inputs: {
        images: ['6', 0],
        filename_prefix: options.filenamePrefix ?? 'hq/A02-kandinsky',
        format: 'jpg',
        bit_depth: '8-bit',
        input_color_space: 'sRGB',
        channels: 'auto',
        avif_crf: 18,
        jpg_quality_mode: 'auto (min size @ target PSNR)',
        jpg_quality: 96,
        jpg_target_psnr: 47,
        jpg_subsampling: '4:4:4 (no chroma loss)',
        jpg_pick_smaller_layout: true,
      },
    },
    '7': {
      class_type: 'VAELoader',
      inputs: {
        vae_name: 'ae.safetensors',
      },
    },
  };

  return {
    workflowId: 'A02',
    workflow,
    width,
    height,
  };
}
