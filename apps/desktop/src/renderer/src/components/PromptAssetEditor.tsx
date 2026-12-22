import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AudioWaveform,
  FileText,
  Film,
  Image as ImageIcon,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import type { ProjectAssetRecord, ShootMode, ShotReferenceAsset } from '@airdirector/shared';

const MENTION_REGEX = /@\{\{([^|}]+)\|([^}]+)\}\}/g;

export interface PromptAssetEditorProps {
  mode: ShootMode;
  onChangeMode: (nextMode: ShootMode) => void;
  value: string;
  onChange: (nextValue: string) => void;
  referenceAssets: ShotReferenceAsset[];
  onChangeReferenceAssets: (next: ShotReferenceAsset[]) => void;
  projectAssets: ProjectAssetRecord[];
  projectId: string | null;
  onOpenAssetPicker: () => void;
  framesContent: React.ReactNode;
  isZh: boolean;
}

type TrayFilter = 'all' | 'image' | 'video' | 'audio';

interface MentionMenuState {
  query: string;
  left: number;
  top: number;
  range: Range;
}

interface HoverPreviewState {
  title: string;
  fileName: string;
  relPath: string;
  mimeType: string;
  thumbUrl: string | null;
  badge: string;
  tags: string[];
  rect: DOMRect;
}

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function buildMediaUrl(
  relPath: string | null | undefined,
  source: 'local' | 'global_link' | undefined,
  projectId: string | null
): string | null {
  if (!relPath) return null;
  if (source === 'global_link') {
    return `airmedia://library/${encodeRelPath(relPath)}`;
  }
  if (!projectId) return null;
  return `airmedia://project/${encodeURIComponent(projectId)}/${encodeRelPath(relPath)}`;
}

function isImagePath(relPath: string, mimeType?: string): boolean {
  if (mimeType?.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(relPath);
}

function isVideoPath(relPath: string, mimeType?: string): boolean {
  if (mimeType?.startsWith('video/')) return true;
  return /\.(mp4|mov|mkv|webm|avi)$/i.test(relPath);
}

function isAudioPath(relPath: string, mimeType?: string): boolean {
  if (mimeType?.startsWith('audio/')) return true;
  return /\.(wav|mp3|m4a|flac|ogg|aac)$/i.test(relPath);
}

function serializeEditorDom(root: HTMLElement): string {
  let out = '';

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent ?? '').replace(/\u200B/g, '');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;

    const mentionSha = el.dataset.mentionSha;
    const mentionLabel = el.dataset.mentionLabel;
    if (mentionSha && mentionLabel) {
      out += `@{{${mentionSha}|${mentionLabel}}}`;
      return;
    }

    if (el.tagName === 'BR') {
      out += '\n';
      return;
    }

    const isBlock = el.tagName === 'DIV' || el.tagName === 'P';
    if (isBlock && out.length > 0 && !out.endsWith('\n')) {
      out += '\n';
    }
    for (const child of Array.from(el.childNodes)) {
      walk(child);
    }
    if (isBlock && !out.endsWith('\n')) {
      out += '\n';
    }
  };

  for (const child of Array.from(root.childNodes)) {
    walk(child);
  }
  return out.replace(/\n$/, '');
}

function createMentionChipElement(
  sha256: string,
  label: string,
  thumbUrl: string | null,
  mediaKind: 'image' | 'video' | 'audio' | 'other'
): HTMLSpanElement {
  const chip = document.createElement('span');
  chip.contentEditable = 'false';
  chip.dataset.mentionSha = sha256;
  chip.dataset.mentionLabel = label;
  chip.className =
    'prompt-mention-chip mx-0.5 inline-flex cursor-pointer select-none items-center gap-1.5 rounded-md border border-blue-500/35 bg-blue-500/15 px-1.5 py-0.5 align-middle text-[12px] font-medium text-blue-200 transition hover:border-blue-400/70 hover:bg-blue-500/25';

  if (thumbUrl && mediaKind === 'image') {
    const img = document.createElement('img');
    img.src = thumbUrl;
    img.alt = label;
    img.className = 'h-4 w-4 shrink-0 rounded-[3px] object-cover pointer-events-none';
    chip.appendChild(img);
  } else {
    const dot = document.createElement('span');
    dot.textContent = mediaKind === 'video' ? '▶' : mediaKind === 'audio' ? '♪' : '◈';
    dot.className =
      mediaKind === 'video'
        ? 'text-[10px] text-violet-300 pointer-events-none'
        : mediaKind === 'audio'
          ? 'text-[11px] text-emerald-300 pointer-events-none'
          : 'text-[11px] text-blue-300 pointer-events-none';
    chip.appendChild(dot);
  }

  const text = document.createElement('span');
  text.textContent = label;
  text.className = 'pointer-events-none leading-none';
  chip.appendChild(text);

  return chip;
}

export function PromptAssetEditor({
  mode,
  onChangeMode,
  value,
  onChange,
  referenceAssets,
  onChangeReferenceAssets,
  projectAssets,
  projectId,
  onOpenAssetPicker,
  framesContent,
  isZh,
}: PromptAssetEditorProps): React.JSX.Element {
  const isIngredientsMode = mode === 'ingredients';
  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastSerializedRef = useRef<string>(value);
  const isComposingRef = useRef(false);

  const [trayFilter, setTrayFilter] = useState<TrayFilter>('all');
  const [mentionMenu, setMentionMenu] = useState<MentionMenuState | null>(null);
  const [mentionActiveIdx, setMentionActiveIdx] = useState(0);
  const [hoverPreview, setHoverPreview] = useState<HoverPreviewState | null>(null);

  // Build quick lookup map across both shot referenceAssets and all projectAssets
  const assetLookup = useMemo(() => {
    const bySha = new Map<
      string,
      {
        sha256: string;
        title: string;
        fileName: string;
        relPath: string;
        source: 'local' | 'global_link';
        mimeType: string;
        tags: string[];
        shortLabel: string;
      }
    >();

    let imgSeq = 0;
    let vidSeq = 0;
    let audSeq = 0;
    let otherSeq = 0;

    referenceAssets.forEach((ref) => {
      const matchedProj = projectAssets.find((p) => p.sha256 === ref.sha256);
      const isVid = isVideoPath(ref.relPath, matchedProj?.mimeType);
      const isAud = isAudioPath(ref.relPath, matchedProj?.mimeType);
      const isImg = isImagePath(ref.relPath, matchedProj?.mimeType);
      const shortLabel = isImg
        ? `${isZh ? '图片' : 'Image'}${++imgSeq}`
        : isVid
          ? `${isZh ? '视频' : 'Video'}${++vidSeq}`
          : isAud
            ? `${isZh ? '音频' : 'Audio'}${++audSeq}`
            : `${isZh ? '素材' : 'Asset'}${++otherSeq}`;
      bySha.set(ref.sha256, {
        sha256: ref.sha256,
        title: ref.title,
        fileName: ref.relPath.split('/').pop() ?? ref.relPath,
        relPath: ref.relPath,
        source: ref.source,
        mimeType:
          matchedProj?.mimeType ??
          (isImg
            ? 'image/jpeg'
            : isVid
              ? 'video/mp4'
              : isAud
                ? 'audio/mpeg'
                : 'application/octet-stream'),
        tags: matchedProj?.tags ?? [],
        shortLabel,
      });
    });

    for (const p of projectAssets) {
      if (!bySha.has(p.sha256)) {
        bySha.set(p.sha256, {
          sha256: p.sha256,
          title: p.title,
          fileName: p.fileName,
          relPath: p.relPath,
          source: p.source,
          mimeType: p.mimeType,
          tags: p.tags,
          shortLabel: p.title,
        });
      }
    }

    return bySha;
  }, [isZh, projectAssets, referenceAssets]);

  // Populate editor DOM whenever external `value` changes (e.g. switching shots)
  const renderValueIntoDom = useCallback(
    (raw: string) => {
      const el = editorRef.current;
      if (!el) return;

      el.innerHTML = '';
      if (!raw) return;

      const frag = document.createDocumentFragment();
      let cursor = 0;
      let match: RegExpExecArray | null;
      const regex = new RegExp(MENTION_REGEX.source, 'g');

      const appendPlainText = (segment: string): void => {
        const lines = segment.split('\n');
        lines.forEach((line, idx) => {
          if (idx > 0) {
            frag.appendChild(document.createElement('br'));
          }
          if (line.length > 0) {
            frag.appendChild(document.createTextNode(line));
          }
        });
      };

      while ((match = regex.exec(raw)) !== null) {
        if (match.index > cursor) {
          appendPlainText(raw.slice(cursor, match.index));
        }
        const sha = match[1];
        const label = match[2];
        const info = assetLookup.get(sha);
        const thumbUrl = info ? buildMediaUrl(info.relPath, info.source, projectId) : null;
        const mediaKind: 'image' | 'video' | 'audio' | 'other' = !info
          ? 'other'
          : isImagePath(info.relPath, info.mimeType)
            ? 'image'
            : isVideoPath(info.relPath, info.mimeType)
              ? 'video'
              : isAudioPath(info.relPath, info.mimeType)
                ? 'audio'
                : 'other';
        frag.appendChild(createMentionChipElement(sha, label, thumbUrl, mediaKind));
        cursor = match.index + match[0].length;
      }

      if (cursor < raw.length) {
        appendPlainText(raw.slice(cursor));
      }

      el.appendChild(frag);
    },
    [assetLookup, projectId]
  );

  useEffect(() => {
    if (value !== lastSerializedRef.current) {
      lastSerializedRef.current = value;
      renderValueIntoDom(value);
    }
  }, [value, renderValueIntoDom]);

  // Initial mount hydration & refresh chip thumbnails when assetLookup loads
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (document.activeElement !== el) {
      renderValueIntoDom(value);
      lastSerializedRef.current = value;
    }
  }, [assetLookup, renderValueIntoDom, value]);

  // Selectable options for @ mention menu: strictly limited to already-added referenceAssets
  const mentionCandidates = useMemo(() => {
    const query = (mentionMenu?.query ?? '').trim().toLowerCase();
    const list: Array<{
      sha256: string;
      assetId: string;
      source: 'local' | 'global_link';
      title: string;
      fileName: string;
      relPath: string;
      mimeType: string;
      shortLabel: string;
      tags: string[];
    }> = [];
    const seen = new Set<string>();

    referenceAssets.forEach((ref) => {
      if (seen.has(ref.sha256)) return;
      seen.add(ref.sha256);
      const info = assetLookup.get(ref.sha256);
      list.push({
        sha256: ref.sha256,
        assetId: ref.assetId,
        source: ref.source,
        title: ref.title,
        fileName: info?.fileName ?? ref.relPath.split('/').pop() ?? ref.relPath,
        relPath: ref.relPath,
        mimeType: info?.mimeType ?? 'image/jpeg',
        shortLabel: info?.shortLabel ?? ref.title,
        tags: info?.tags ?? [],
      });
    });

    if (!query) return list;
    return list.filter(
      (item) =>
        item.title.toLowerCase().includes(query) ||
        item.shortLabel.toLowerCase().includes(query) ||
        item.fileName.toLowerCase().includes(query) ||
        item.tags.some((t) => t.toLowerCase().includes(query))
    );
  }, [assetLookup, mentionMenu?.query, referenceAssets]);

  useEffect(() => {
    setMentionActiveIdx(0);
  }, [mentionMenu?.query, mentionCandidates.length]);

  const emitChangeFromDom = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const serialized = serializeEditorDom(el);
    lastSerializedRef.current = serialized;
    onChange(serialized);
  }, [onChange]);

  const detectAtTrigger = useCallback(() => {
    if (!isIngredientsMode) {
      setMentionMenu(null);
      return;
    }
    const el = editorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      setMentionMenu(null);
      return;
    }

    const range = sel.getRangeAt(0);
    if (!el.contains(range.startContainer) || range.startContainer.nodeType !== Node.TEXT_NODE) {
      setMentionMenu(null);
      return;
    }

    const textNode = range.startContainer as Text;
    const beforeCaret = textNode.data.slice(0, range.startOffset);
    const atIndex = beforeCaret.lastIndexOf('@');
    if (atIndex === -1) {
      setMentionMenu(null);
      return;
    }

    const query = beforeCaret.slice(atIndex + 1);
    // Cancel mention popup if user typed whitespace or newline after @
    if (/[\s\n]/.test(query) || query.length > 30) {
      setMentionMenu(null);
      return;
    }

    const triggerRange = document.createRange();
    triggerRange.setStart(textNode, atIndex);
    triggerRange.setEnd(textNode, range.startOffset);

    const rect = triggerRange.getBoundingClientRect();
    const menuWidth = 260;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 12));
    const top = Math.min(rect.bottom + 6, window.innerHeight - 280);

    setMentionMenu({ query, left, top, range: triggerRange });
  }, [isIngredientsMode]);

  useEffect(() => {
    if (!isIngredientsMode && mentionMenu) {
      setMentionMenu(null);
    }
  }, [isIngredientsMode, mentionMenu]);

  const insertMentionChip = useCallback(
    (candidate: (typeof mentionCandidates)[number], replaceRange?: Range) => {
      const el = editorRef.current;
      if (!el) return;

      // Ensure the asset is linked in shot's referenceAssets tray
      let nextRefs = referenceAssets;
      let existingIndex = referenceAssets.findIndex((r) => r.sha256 === candidate.sha256);
      if (existingIndex === -1) {
        const added: ShotReferenceAsset = {
          assetId: candidate.assetId,
          source: candidate.source,
          sha256: candidate.sha256,
          title: candidate.title,
          relPath: candidate.relPath,
          role: 'character',
        };
        nextRefs = [...referenceAssets, added];
        existingIndex = nextRefs.length - 1;
        onChangeReferenceAssets(nextRefs);
      }

      const isImg = isImagePath(candidate.relPath, candidate.mimeType);
      const isVid = isVideoPath(candidate.relPath, candidate.mimeType);
      const isAud = isAudioPath(candidate.relPath, candidate.mimeType);
      const mediaKind: 'image' | 'video' | 'audio' | 'other' = isImg
        ? 'image'
        : isVid
          ? 'video'
          : isAud
            ? 'audio'
            : 'other';
      const chipLabel = candidate.shortLabel;
      const thumbUrl = buildMediaUrl(candidate.relPath, candidate.source, projectId);
      const chip = createMentionChipElement(candidate.sha256, chipLabel, thumbUrl, mediaKind);
      const trailingSpace = document.createTextNode(' ');

      el.focus();
      const sel = window.getSelection();
      let targetRange = replaceRange;
      if (!targetRange) {
        if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
          targetRange = sel.getRangeAt(0);
        } else {
          targetRange = document.createRange();
          targetRange.selectNodeContents(el);
          targetRange.collapse(false);
        }
      }

      targetRange.deleteContents();
      targetRange.insertNode(trailingSpace);
      targetRange.insertNode(chip);

      // Move caret immediately after the trailing space
      const nextCaret = document.createRange();
      nextCaret.setStartAfter(trailingSpace);
      nextCaret.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(nextCaret);

      setMentionMenu(null);
      emitChangeFromDom();
    },
    [emitChangeFromDom, isZh, onChangeReferenceAssets, projectId, referenceAssets]
  );

  // Close mention popup when clicking outside
  useEffect(() => {
    if (!mentionMenu) return;
    const onPointerDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-mention-menu="true"]')) return;
      setMentionMenu(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [mentionMenu]);

  // Tray filtering
  const trayItems = useMemo(() => {
    return referenceAssets.map((ref, idx) => {
      const info = assetLookup.get(ref.sha256);
      const isImg = isImagePath(ref.relPath, info?.mimeType);
      const isVid = isVideoPath(ref.relPath, info?.mimeType);
      const isAud = isAudioPath(ref.relPath, info?.mimeType);
      const shortLabel = info?.shortLabel ?? `${isZh ? '素材' : 'Asset'}${idx + 1}`;
      return {
        ref,
        idx,
        isImg,
        isVid,
        isAud,
        shortLabel,
        mimeType:
          info?.mimeType ??
          (isImg
            ? 'image/jpeg'
            : isVid
              ? 'video/mp4'
              : isAud
                ? 'audio/mpeg'
                : 'application/octet-stream'),
        fileName: info?.fileName ?? ref.relPath.split('/').pop() ?? ref.relPath,
        tags: info?.tags ?? [],
        thumbUrl: buildMediaUrl(ref.relPath, ref.source, projectId),
      };
    });
  }, [assetLookup, isZh, projectId, referenceAssets]);

  const imageCount = trayItems.filter((i) => i.isImg).length;
  const videoCount = trayItems.filter((i) => i.isVid).length;
  const audioCount = trayItems.filter((i) => i.isAud).length;
  const visibleTrayItems = useMemo(() => {
    if (trayFilter === 'image') return trayItems.filter((i) => i.isImg);
    if (trayFilter === 'video') return trayItems.filter((i) => i.isVid);
    if (trayFilter === 'audio') return trayItems.filter((i) => i.isAud);
    return trayItems;
  }, [trayFilter, trayItems]);

  const showPreviewForSha = (sha256: string, anchorEl: HTMLElement): void => {
    const info = assetLookup.get(sha256);
    if (!info) return;
    setHoverPreview({
      title: info.title,
      fileName: info.fileName,
      relPath: info.relPath,
      mimeType: info.mimeType,
      thumbUrl: buildMediaUrl(info.relPath, info.source, projectId),
      badge: info.shortLabel,
      tags: info.tags,
      rect: anchorEl.getBoundingClientRect(),
    });
  };

  const handleEditorMouseMove = (e: React.MouseEvent<HTMLDivElement>): void => {
    const target = e.target as HTMLElement | null;
    const chip = target?.closest('.prompt-mention-chip') as HTMLElement | null;
    if (chip && chip.dataset.mentionSha) {
      if (hoverPreview?.relPath !== assetLookup.get(chip.dataset.mentionSha)?.relPath) {
        showPreviewForSha(chip.dataset.mentionSha, chip);
      }
      return;
    }
    if (hoverPreview) {
      setHoverPreview(null);
    }
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (mentionMenu && mentionCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionActiveIdx((prev) => (prev + 1) % mentionCandidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionActiveIdx(
          (prev) => (prev - 1 + mentionCandidates.length) % mentionCandidates.length
        );
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const picked = mentionCandidates[mentionActiveIdx];
        if (picked) {
          insertMentionChip(picked, mentionMenu.range);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionMenu(null);
        return;
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>): void => {
    e.preventDefault();
    const plain = e.clipboardData.getData('text/plain');
    if (!plain) return;
    document.execCommand('insertText', false, plain);
    emitChangeFromDom();
  };

  const previewPosition = useMemo(() => {
    if (!hoverPreview) return null;
    const cardW = 248;
    const cardH = 210;
    const gap = 8;
    const showAbove = hoverPreview.rect.top > cardH + 20;
    const left = Math.max(
      12,
      Math.min(
        hoverPreview.rect.left + hoverPreview.rect.width / 2 - cardW / 2,
        window.innerWidth - cardW - 12
      )
    );
    const top = showAbove
      ? hoverPreview.rect.top - cardH - gap
      : hoverPreview.rect.bottom + gap;
    return { left, top, width: cardW };
  }, [hoverPreview]);

  return (
    <section
      className="rounded-xl border p-4 space-y-4"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      {/* Top Bar: Mode Switcher + Context Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex items-center rounded-lg border p-0.5 text-[11px]"
          style={{ background: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
        >
          {(
            [
              { id: 'frames', label: isZh ? '首尾帧模式' : 'Start / End Frames' },
              { id: 'ingredients', label: isZh ? '参考图模式' : 'Reference Assets' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeMode(tab.id)}
              className={`rounded-md px-3 py-1 font-medium transition ${
                mode === tab.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {isIngredientsMode ? (
          <div className="flex items-center gap-2.5">
            <span className="hidden items-center gap-1 text-[11px] text-slate-500 sm:inline-flex">
              <Sparkles className="h-3 w-3 text-blue-400" />
              <span>{isZh ? '输入 @ 引用素材' : 'Type @ to embed asset'}</span>
            </span>
            {referenceAssets.length > 0 && (
              <button
                type="button"
                onClick={() => onChangeReferenceAssets([])}
                className="text-[11px] text-slate-400 transition hover:text-rose-400"
              >
                {isZh ? '清空全部素材' : 'Clear All'}
              </button>
            )}
          </div>
        ) : (
          <span className="text-[11px] text-slate-500">
            {isZh ? '通过首帧与尾帧控制镜头起止画面' : 'Guide motion with start & end keyframes'}
          </span>
        )}
      </div>

      {/* Mode-Specific Visual Input Area */}
      {isIngredientsMode ? (
        <div className="space-y-3">
          {/* Asset Filter Tabs */}
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'all', label: `${isZh ? '全部' : 'All'} (${trayItems.length})` },
                { id: 'image', label: `${isZh ? '图片' : 'Images'} (${imageCount})` },
                { id: 'video', label: `${isZh ? '视频' : 'Videos'} (${videoCount})` },
                { id: 'audio', label: `${isZh ? '音频' : 'Audio'} (${audioCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTrayFilter(tab.id)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  trayFilter === tab.id
                    ? 'bg-white/12 text-slate-100'
                    : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Asset Thumbnail Tray */}
          <div className="flex flex-wrap items-center gap-2">
            {visibleTrayItems.map((item) => (
              <div
                key={`${item.ref.sha256}-${item.idx}`}
                onMouseEnter={(e) => showPreviewForSha(item.ref.sha256, e.currentTarget)}
                onMouseLeave={() => setHoverPreview(null)}
                className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-white/12 bg-[#11141b] transition hover:border-blue-500/60"
              >
                <button
                  type="button"
                  onClick={() =>
                    insertMentionChip({
                      sha256: item.ref.sha256,
                      assetId: item.ref.assetId,
                      source: item.ref.source,
                      title: item.ref.title,
                      fileName: item.fileName,
                      relPath: item.ref.relPath,
                      mimeType: item.mimeType,
                      shortLabel: item.shortLabel,
                      tags: item.tags,
                    })
                  }
                  title={
                    isZh
                      ? `点击插入 ${item.shortLabel}（${item.ref.title}）`
                      : `Click to insert ${item.shortLabel}`
                  }
                  className="flex h-full w-full items-center justify-center"
                >
                  {item.thumbUrl && item.isImg ? (
                    <img
                      src={item.thumbUrl}
                      alt={item.ref.title}
                      className="h-full w-full object-cover"
                    />
                  ) : item.thumbUrl && item.isVid ? (
                    <video
                      src={item.thumbUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover"
                    />
                  ) : item.isAud ? (
                    <AudioWaveform className="h-5 w-5 text-emerald-400" />
                  ) : (
                    <FileText className="h-5 w-5 text-slate-400" />
                  )}
                </button>
                <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-black/70 px-1 py-0.5 text-center text-[9px] font-medium text-slate-200">
                  {item.shortLabel}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setHoverPreview(null);
                    onChangeReferenceAssets(referenceAssets.filter((_, i) => i !== item.idx));
                  }}
                  title={isZh ? '移除素材' : 'Remove asset'}
                  className="absolute right-0.5 top-0.5 hidden h-4 w-4 items-center justify-center rounded-full bg-black/75 text-slate-200 hover:bg-rose-500 group-hover:flex"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            ))}

            {/* Add Asset Square Button */}
            <button
              type="button"
              onClick={onOpenAssetPicker}
              title={isZh ? '从项目资产库添加素材' : 'Add asset from Project Library'}
              className="flex h-16 w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/15 bg-black/15 text-slate-400 transition hover:border-blue-500/60 hover:bg-blue-500/10 hover:text-blue-300"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : (
        framesContent
      )}

      {/* Unified Rich Prompt Editor (Always Below) */}
      <div className="relative">
        {!value.trim() && (
          <div className="pointer-events-none absolute left-3.5 top-3 text-xs leading-relaxed text-slate-500">
            {isIngredientsMode
              ? isZh
                ? '输入完整分镜提示词、动作描述、台词与音效… 输入 @ 可随时嵌入参考素材'
                : 'Write full shot prompt, action, dialogue, and sound cues... Type @ to embed assets'
              : isZh
                ? '输入首尾帧之间的过渡动作、运镜节奏、台词与音效提示词…'
                : 'Describe transition motion, camera pacing, dialogue, and sound between start & end frames...'}
          </div>
        )}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={isZh ? '分镜提示词编辑器' : 'Shot Prompt Editor'}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
            emitChangeFromDom();
            detectAtTrigger();
          }}
          onInput={() => {
            if (isComposingRef.current) return;
            emitChangeFromDom();
            detectAtTrigger();
          }}
          onKeyDown={handleEditorKeyDown}
          onPaste={handlePaste}
          onMouseMove={handleEditorMouseMove}
          onMouseLeave={() => setHoverPreview(null)}
          className="min-h-[168px] w-full rounded-xl border border-white/10 bg-[#11141b] px-3.5 py-3 text-[13px] leading-7 text-slate-100 outline-none transition focus:border-blue-500/60"
        />
      </div>

      {/* @ Mention Floating Picker */}
      {mentionMenu &&
        createPortal(
          <div
            data-mention-menu="true"
            style={{
              position: 'fixed',
              left: `${mentionMenu.left}px`,
              top: `${mentionMenu.top}px`,
              width: '264px',
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-float)',
            }}
            className="z-[110] flex max-h-64 flex-col gap-[1px] overflow-y-auto rounded-xl border p-1.5 backdrop-blur-md"
          >
            <div className="flex items-center justify-between px-2 py-1 text-[10px] font-medium text-slate-400">
              <span>{isZh ? '选择嵌入素材' : 'Embed Asset'}</span>
              {mentionMenu.query && (
                <span className="mono text-blue-300">@{mentionMenu.query}</span>
              )}
            </div>
            {mentionCandidates.length === 0 ? (
              <div className="px-2.5 py-4 text-center text-[11px] text-slate-500">
                {referenceAssets.length === 0
                  ? isZh
                    ? '尚未添加参考素材，请先点击上方 + 添加'
                    : 'No added assets yet. Click + above first.'
                  : isZh
                    ? '没有匹配的已添加素材'
                    : 'No matching added assets'}
              </div>
            ) : (
              mentionCandidates.map((cand, idx) => {
                const active = idx === mentionActiveIdx;
                const thumbUrl = buildMediaUrl(cand.relPath, cand.source, projectId);
                const isImg = isImagePath(cand.relPath, cand.mimeType);
                const isVid = isVideoPath(cand.relPath, cand.mimeType);
                const isAud = isAudioPath(cand.relPath, cand.mimeType);
                return (
                  <button
                    key={cand.sha256}
                    type="button"
                    onMouseEnter={() => setMentionActiveIdx(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertMentionChip(cand, mentionMenu.range);
                    }}
                    className="flex h-9 w-full shrink-0 items-center justify-between gap-2 rounded-lg px-2 text-left text-xs transition"
                    style={{
                      background: active ? 'var(--accent-blue-soft)' : 'transparent',
                      color: active ? 'var(--accent-blue)' : 'var(--text-primary)',
                    }}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      {thumbUrl && isImg ? (
                        <img
                          src={thumbUrl}
                          alt={cand.title}
                          className="h-6 w-6 shrink-0 rounded object-cover"
                        />
                      ) : thumbUrl && isVid ? (
                        <video
                          src={thumbUrl}
                          muted
                          playsInline
                          preload="metadata"
                          className="h-6 w-6 shrink-0 rounded object-cover"
                        />
                      ) : isVid ? (
                        <Film className="h-4 w-4 shrink-0 text-violet-400" />
                      ) : isAud ? (
                        <AudioWaveform className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : (
                        <ImageIcon className="h-4 w-4 shrink-0 text-slate-400" />
                      )}
                      <span className="truncate whitespace-nowrap font-medium">{cand.title}</span>
                    </span>
                    <span className="mono shrink-0 text-[10px] text-slate-400">
                      {cand.shortLabel}
                    </span>
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )}

      {/* Hover Preview Floating Card */}
      {hoverPreview &&
        previewPosition &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              left: `${previewPosition.left}px`,
              top: `${previewPosition.top}px`,
              width: `${previewPosition.width}px`,
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-float)',
            }}
            className="pointer-events-none z-[120] overflow-hidden rounded-xl border backdrop-blur-md"
          >
            {hoverPreview.thumbUrl && isImagePath(hoverPreview.relPath, hoverPreview.mimeType) ? (
              <div className="aspect-video w-full bg-black/40">
                <img
                  src={hoverPreview.thumbUrl}
                  alt={hoverPreview.title}
                  className="h-full w-full object-contain"
                />
              </div>
            ) : hoverPreview.thumbUrl && isVideoPath(hoverPreview.relPath, hoverPreview.mimeType) ? (
              <div className="aspect-video w-full bg-black/40">
                <video
                  src={hoverPreview.thumbUrl}
                  autoPlay
                  loop
                  muted
                  playsInline
                  className="h-full w-full object-contain"
                />
              </div>
            ) : (
              <div className="flex h-24 w-full items-center justify-center bg-black/25">
                {isAudioPath(hoverPreview.relPath, hoverPreview.mimeType) ? (
                  <AudioWaveform className="h-8 w-8 text-emerald-400" />
                ) : (
                  <FileText className="h-6 w-6 text-slate-400" />
                )}
              </div>
            )}
            <div className="space-y-1 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-slate-100">
                  {hoverPreview.title}
                </span>
                <span className="mono shrink-0 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300">
                  {hoverPreview.badge}
                </span>
              </div>
              <div className="mono truncate text-[10px] text-slate-400">
                {hoverPreview.fileName}
              </div>
              {hoverPreview.tags.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {hoverPreview.tags.slice(0, 4).map((tag) => (
                    <span
                      key={tag}
                      className="rounded bg-white/8 px-1.5 py-0.5 text-[9px] text-slate-300"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </section>
  );
}
