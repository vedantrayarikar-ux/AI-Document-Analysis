import DOMPurify from 'dompurify';
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  Download,
  Eye,
  EyeOff,
  Film,
  Languages,
  Layers,
  Loader2,
  Mic,
  MicOff,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  generateNanoLayers,
  generateOmniVideo,
  getAuthToken,
  transcribeUploadedAudio,
} from '../../lib/aiSuiteApi';
import {
  GaplessPcmPlayer,
  startMicPcm16Streamer,
  type MicStreamerHandle,
} from '../../lib/pcmAudio';

type StudioTab = 'voice' | 'translate' | 'transcribe' | 'video' | 'layers';

interface SvgLayerItem {
  index: number;
  id: string;
  label: string;
  visible: boolean;
  fillColor: string;
}

interface SvgTextNodeItem {
  index: number;
  text: string;
}

const TRANSLATE_LANGUAGES = [
  { code: 'es', label: 'Spanish (Español)' },
  { code: 'fr', label: 'French (Français)' },
  { code: 'de', label: 'German (Deutsch)' },
  { code: 'hi', label: 'Hindi (हिन्दी)' },
  { code: 'ja', label: 'Japanese (日本語)' },
  { code: 'pt', label: 'Portuguese (Português)' },
  { code: 'ar', label: 'Arabic (العربية)' },
  { code: 'zh', label: 'Mandarin Chinese (中文)' },
];

const VOICE_OPTIONS = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede'];

export function MediaLiveStudioPanel() {
  const [tab, setTab] = useState<StudioTab>('voice');

  // Shared Live WebSocket + Audio Refs (supports voice, translate, live transcribe)
  const wsRef = useRef<WebSocket | null>(null);
  const micRef = useRef<MicStreamerHandle | null>(null);
  const playerRef = useRef<GaplessPcmPlayer | null>(null);

  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'active'>('idle');
  const [activeLiveMode, setActiveLiveMode] = useState<'voice' | 'translate' | 'transcribe' | null>(
    null,
  );
  const [liveError, setLiveError] = useState('');
  const [voiceName, setVoiceName] = useState('Aoede');
  const [voicePrompt, setVoicePrompt] = useState(
    'You are an articulate corporate communications partner. Answer concisely and naturally.',
  );
  const [targetLang, setTargetLang] = useState('es');
  const [textTurnInput, setTextTurnInput] = useState('');
  const [inputTranscript, setInputTranscript] = useState('');
  const [outputTranscript, setOutputTranscript] = useState('');

  // Pre-recorded Audio Transcription
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioBusy, setAudioBusy] = useState(false);
  const [audioError, setAudioError] = useState('');
  const [uploadedTranscript, setUploadedTranscript] = useState('');

  // Omni Video Studio
  const [videoPrompt, setVideoPrompt] = useState('');
  const [videoAspect, setVideoAspect] = useState<'16:9' | '9:16'>('16:9');
  const [videoRes, setVideoRes] = useState<'480p' | '720p' | '1080p'>('720p');
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoError, setVideoError] = useState('');
  const [videoResult, setVideoResult] = useState<{ dataUrl: string; mimeType: string } | null>(
    null,
  );

  // Editable Layered SVG Studio
  const [layerPrompt, setLayerPrompt] = useState('');
  const [layerMode, setLayerMode] = useState<'svg_layering' | 'image'>('svg_layering');
  const [layerAspect, setLayerAspect] = useState('16:9');
  const [layerBusy, setLayerBusy] = useState(false);
  const [layerError, setLayerError] = useState('');
  const [rawSvg, setRawSvg] = useState('');
  const [previewPng, setPreviewPng] = useState('');
  const [svgLayers, setSvgLayers] = useState<SvgLayerItem[]>([]);
  const [svgTexts, setSvgTexts] = useState<SvgTextNodeItem[]>([]);

  async function stopLiveSession() {
    try {
      if (micRef.current) {
        await micRef.current.stop();
        micRef.current = null;
      }
    } catch {
      // ignore
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'stop' }));
        }
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (playerRef.current) {
      await playerRef.current.dispose().catch(() => {});
      playerRef.current = null;
    }
    setLiveStatus('idle');
    setActiveLiveMode(null);
  }

  useEffect(() => {
    return () => {
      void stopLiveSession();
    };
  }, []);

  async function startLiveSession(mode: 'voice' | 'translate' | 'transcribe') {
    await stopLiveSession();
    setLiveError('');
    setLiveStatus('connecting');
    setActiveLiveMode(mode);
    setInputTranscript('');
    setOutputTranscript('');

    try {
      const token = await getAuthToken();
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/live?token=${encodeURIComponent(token)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      if (mode !== 'transcribe') {
        playerRef.current = new GaplessPcmPlayer(24000);
      }

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'start',
            mode,
            targetLanguageCode: targetLang,
            voiceName,
            systemPrompt: voicePrompt,
          }),
        );
      };

      ws.onmessage = async (event) => {
        let msg: {
          type?: string;
          data?: string;
          text?: string;
          message?: string;
        };
        try {
          msg = JSON.parse(String(event.data || '{}'));
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          setLiveStatus('active');
          try {
            micRef.current = await startMicPcm16Streamer((b64) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'audio', data: b64 }));
              }
            });
          } catch (err) {
            setLiveError(
              err instanceof Error ? err.message : 'Microphone access was denied by your browser.',
            );
            await stopLiveSession();
          }
          return;
        }

        if (msg.type === 'audio' && msg.data) {
          playerRef.current?.enqueueBase64Pcm(msg.data);
          return;
        }

        if (msg.type === 'interrupted') {
          playerRef.current?.clearQueue();
          return;
        }

        if (msg.type === 'input_transcript' && msg.text) {
          setInputTranscript((prev) => `${prev}${msg.text}`);
          return;
        }

        if (msg.type === 'output_transcript' && msg.text) {
          setOutputTranscript((prev) => `${prev}${msg.text}`);
          return;
        }

        if (msg.type === 'model_text' && msg.text) {
          setOutputTranscript((prev) => `${prev}${msg.text}`);
          return;
        }

        if (msg.type === 'error') {
          setLiveError(msg.message || 'Live connection error.');
          await stopLiveSession();
        }
      };

      ws.onerror = () => {
        setLiveError('Live WebSocket connection failed.');
        void stopLiveSession();
      };

      ws.onclose = () => {
        setLiveStatus('idle');
        setActiveLiveMode(null);
      };
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Could not open live session.');
      setLiveStatus('idle');
      setActiveLiveMode(null);
    }
  }

  function handleSendTextTurn(e: React.FormEvent) {
    e.preventDefault();
    if (!textTurnInput.trim() || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return;
    }
    const text = textTurnInput.trim();
    setTextTurnInput('');
    setInputTranscript((prev) => `${prev}\n[Typed]: ${text}\n`);
    wsRef.current.send(JSON.stringify({ type: 'text', text }));
  }

  async function handleTranscribeUpload() {
    if (!audioFile || audioBusy) return;
    setAudioBusy(true);
    setAudioError('');
    try {
      const res = await transcribeUploadedAudio(audioFile);
      setUploadedTranscript(res.transcript);
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Transcription failed.');
    } finally {
      setAudioBusy(false);
    }
  }

  async function handleGenerateVideo(e: React.FormEvent) {
    e.preventDefault();
    if (!videoPrompt.trim() || videoBusy) return;
    setVideoBusy(true);
    setVideoError('');
    try {
      const res = await generateOmniVideo({
        prompt: videoPrompt.trim(),
        aspectRatio: videoAspect,
        resolution: videoRes,
      });
      setVideoResult({ dataUrl: res.dataUrl, mimeType: res.mimeType });
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Video generation failed.');
    } finally {
      setVideoBusy(false);
    }
  }

  function parseSvgInspector(svgCode: string) {
    const clean = DOMPurify.sanitize(svgCode, { USE_PROFILES: { svg: true } });
    const parser = new DOMParser();
    const doc = parser.parseFromString(clean, 'image/svg+xml');
    const svgEl = doc.querySelector('svg');
    if (!svgEl) {
      setRawSvg(clean);
      setSvgLayers([]);
      setSvgTexts([]);
      return;
    }

    const groups = Array.from(svgEl.children).filter(
      (el) => el.tagName.toLowerCase() === 'g' || el.tagName.toLowerCase() === 'path' || el.tagName.toLowerCase() === 'rect' || el.tagName.toLowerCase() === 'circle',
    );
    const layerItems: SvgLayerItem[] = groups.map((el, idx) => {
      const styleDisplay = el.getAttribute('display');
      const firstFill =
        el.getAttribute('fill') ||
        el.querySelector('[fill]')?.getAttribute('fill') ||
        '#f5c768';
      return {
        index: idx,
        id: el.getAttribute('id') || `layer-${idx + 1}`,
        label:
          el.getAttribute('inkscape:label') ||
          el.getAttribute('id') ||
          `${el.tagName.toUpperCase()} Layer ${idx + 1}`,
        visible: styleDisplay !== 'none',
        fillColor: /^#[0-9a-fA-F]{6}$/.test(firstFill) ? firstFill : '#f5c768',
      };
    });

    const textEls = Array.from(svgEl.querySelectorAll('text'));
    const textItems: SvgTextNodeItem[] = textEls.map((el, idx) => ({
      index: idx,
      text: el.textContent || '',
    }));

    setRawSvg(new XMLSerializer().serializeToString(svgEl));
    setSvgLayers(layerItems);
    setSvgTexts(textItems);
  }

  function mutateSvg(mutator: (svgEl: SVGSVGElement) => void) {
    if (!rawSvg) return;
    const clean = DOMPurify.sanitize(rawSvg, { USE_PROFILES: { svg: true } });
    const doc = new DOMParser().parseFromString(clean, 'image/svg+xml');
    const svgEl = doc.querySelector('svg');
    if (!svgEl) return;
    mutator(svgEl as unknown as SVGSVGElement);
    const serialized = new XMLSerializer().serializeToString(svgEl);
    parseSvgInspector(serialized);
  }

  function toggleLayerVisibility(layerIndex: number) {
    mutateSvg((svgEl) => {
      const groups = Array.from(svgEl.children).filter(
        (el) =>
          el.tagName.toLowerCase() === 'g' ||
          el.tagName.toLowerCase() === 'path' ||
          el.tagName.toLowerCase() === 'rect' ||
          el.tagName.toLowerCase() === 'circle',
      );
      const target = groups[layerIndex];
      if (!target) return;
      if (target.getAttribute('display') === 'none') {
        target.removeAttribute('display');
      } else {
        target.setAttribute('display', 'none');
      }
    });
  }

  function moveLayerOrder(layerIndex: number, dir: -1 | 1) {
    mutateSvg((svgEl) => {
      const groups = Array.from(svgEl.children).filter(
        (el) =>
          el.tagName.toLowerCase() === 'g' ||
          el.tagName.toLowerCase() === 'path' ||
          el.tagName.toLowerCase() === 'rect' ||
          el.tagName.toLowerCase() === 'circle',
      );
      const nextIdx = layerIndex + dir;
      if (nextIdx < 0 || nextIdx >= groups.length) return;
      const node = groups[layerIndex];
      const sibling = groups[nextIdx];
      if (dir < 0) {
        svgEl.insertBefore(node, sibling);
      } else {
        svgEl.insertBefore(sibling, node);
      }
    });
  }

  function recolorLayer(layerIndex: number, hexColor: string) {
    mutateSvg((svgEl) => {
      const groups = Array.from(svgEl.children).filter(
        (el) =>
          el.tagName.toLowerCase() === 'g' ||
          el.tagName.toLowerCase() === 'path' ||
          el.tagName.toLowerCase() === 'rect' ||
          el.tagName.toLowerCase() === 'circle',
      );
      const target = groups[layerIndex];
      if (!target) return;
      if (target.hasAttribute('fill') && target.getAttribute('fill') !== 'none') {
        target.setAttribute('fill', hexColor);
      }
      target.querySelectorAll('[fill]').forEach((child) => {
        if (child.getAttribute('fill') !== 'none') {
          child.setAttribute('fill', hexColor);
        }
      });
    });
  }

  function updateSvgText(textIndex: number, newValue: string) {
    mutateSvg((svgEl) => {
      const textEls = Array.from(svgEl.querySelectorAll('text'));
      if (textEls[textIndex]) {
        textEls[textIndex].textContent = newValue;
      }
    });
  }

  async function handleGenerateLayers(e: React.FormEvent) {
    e.preventDefault();
    if (!layerPrompt.trim() || layerBusy) return;
    setLayerBusy(true);
    setLayerError('');
    try {
      const res = await generateNanoLayers({
        prompt: layerPrompt.trim(),
        aspectRatio: layerAspect,
        mode: layerMode,
      });
      setPreviewPng(res.previewDataUrl || '');
      if (res.svgMarkup) {
        parseSvgInspector(res.svgMarkup);
      } else {
        setRawSvg('');
        setSvgLayers([]);
        setSvgTexts([]);
      }
    } catch (err) {
      setLayerError(err instanceof Error ? err.message : 'Layer generation failed.');
    } finally {
      setLayerBusy(false);
    }
  }

  function handleDownloadSvg() {
    if (!rawSvg) return;
    const clean = DOMPurify.sanitize(rawSvg, { USE_PROFILES: { svg: true } });
    const blob = new Blob([clean], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'documind_editable_layers.svg';
    a.click();
    URL.revokeObjectURL(url);
  }

  const tabs: { id: StudioTab; label: string; icon: typeof Mic }[] = [
    { id: 'voice', label: 'Voice Conversation', icon: Mic },
    { id: 'translate', label: 'Live Translation', icon: Languages },
    { id: 'transcribe', label: 'Transcribe Audio', icon: AudioLines },
    { id: 'video', label: 'Generate Video', icon: Film },
    { id: 'layers', label: 'Editable Layers', icon: Layers },
  ];

  return (
    <section className="obsidian-surface rounded-[24px] p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#f5c768]/20 pb-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#fbd47c]">
            Live Speech, Audio, Video &amp; Vector Studio
          </p>
          <h2 className="mt-1 font-editorial text-2xl font-semibold text-[#fffaf0]">
            Real-Time Voice, Translation, Transcription, Omni Video &amp; Layered SVG
          </h2>
        </div>

        <div className="flex flex-wrap gap-1.5" role="tablist">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'gold-cta-btn font-semibold text-[#181004]'
                    : 'border border-[#f5c768]/25 bg-[#0a1834] text-[#dce4f3] hover:border-[#f5c768]/60'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1 & 2: LIVE VOICE CONVERSATION & LIVE TRANSLATION */}
      {(tab === 'voice' || tab === 'translate') && (
        <div className="grid gap-5 lg:grid-cols-[330px_1fr]">
          <div className="obsidian-soft rounded-2xl p-4 space-y-4">
            <h3 className="font-heading text-[15px] font-bold text-[#fffaf0]">
              {tab === 'voice'
                ? 'Gemini 4 Live Voice Assistant'
                : 'Gemini 4 Live Speech-to-Speech Translation'}
            </h3>
            <p className="text-[12.5px] leading-relaxed text-[#c7d3e6]">
              {tab === 'voice'
                ? 'Speak naturally into your microphone with instant bidirectional 24kHz audio responses and live transcripts.'
                : 'Real-time spoken translation with automatic source language detection and translated voice output.'}
            </p>

            {tab === 'translate' ? (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                  Target Translation Language
                </label>
                <select
                  value={targetLang}
                  onChange={(e) => setTargetLang(e.target.value)}
                  disabled={liveStatus !== 'idle'}
                  className="mt-1.5 w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[13px] text-[#fffaf0]"
                >
                  {TRANSLATE_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                  Assistant Persona
                </label>
                <textarea
                  rows={3}
                  value={voicePrompt}
                  onChange={(e) => setVoicePrompt(e.target.value)}
                  disabled={liveStatus !== 'idle'}
                  className="mt-1.5 w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[12.5px] text-[#fffaf0]"
                />
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                Voice Timbre
              </label>
              <select
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value)}
                disabled={liveStatus !== 'idle'}
                className="mt-1.5 w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[13px] text-[#fffaf0]"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            {liveStatus === 'active' && activeLiveMode === tab ? (
              <button
                type="button"
                onClick={() => void stopLiveSession()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-rose-400/60 bg-rose-600/85 px-4 py-2.5 text-[13px] font-semibold text-white hover:bg-rose-600"
              >
                <MicOff className="h-4 w-4" />
                <span>End Live Session</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={liveStatus === 'connecting'}
                onClick={() => void startLiveSession(tab)}
                className="gold-cta-btn w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold disabled:opacity-50"
              >
                {liveStatus === 'connecting' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
                <span>
                  {liveStatus === 'connecting'
                    ? 'Connecting Audio Stream…'
                    : tab === 'voice'
                      ? 'Start Live Voice Chat'
                      : 'Start Live Translator'}
                </span>
              </button>
            )}

            {liveError && (
              <p className="rounded-xl border border-rose-400/40 bg-rose-950/50 px-3 py-2 text-[12px] text-rose-200">
                {liveError}
              </p>
            )}
          </div>

          <div className="obsidian-soft rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div className="grid gap-4 md:grid-cols-2 flex-1">
              <div className="rounded-xl border border-white/10 bg-[#081327] p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                  Your Spoken Input
                </p>
                <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-[#e6ecf6]">
                  {inputTranscript || 'Microphone transcript will stream here as you speak…'}
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#081327] p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                  {tab === 'translate' ? 'Translated Voice Transcript' : 'Assistant Voice Transcript'}
                </p>
                <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-[#fffaf0]">
                  {outputTranscript || 'Model audio & transcript will appear here…'}
                </p>
              </div>
            </div>

            {tab === 'voice' && (
              <form onSubmit={handleSendTextTurn} className="flex gap-2">
                <input
                  type="text"
                  value={textTurnInput}
                  onChange={(e) => setTextTurnInput(e.target.value)}
                  disabled={liveStatus !== 'active' || activeLiveMode !== 'voice'}
                  placeholder="Optional: send a typed turn into the active voice session…"
                  className="flex-1 rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3.5 py-2 text-[13px] text-[#fffaf0] disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={liveStatus !== 'active' || activeLiveMode !== 'voice' || !textTurnInput.trim()}
                  className="gold-cta-btn rounded-xl px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
                >
                  Speak Reply
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: AUDIO TRANSCRIPTION (LIVE + PRE-RECORDED) */}
      {tab === 'transcribe' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="obsidian-soft rounded-2xl p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-heading text-[15px] font-bold text-[#fffaf0]">
                  Live Microphone Transcription
                </h3>
                <p className="text-[12px] text-[#b7c5dd]">
                  Streaming speech-to-text powered by Gemini 3.5 Transcribe Live.
                </p>
              </div>
              {liveStatus === 'active' && activeLiveMode === 'transcribe' ? (
                <button
                  type="button"
                  onClick={() => void stopLiveSession()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-[12.5px] font-semibold text-white"
                >
                  <MicOff className="h-4 w-4" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={liveStatus === 'connecting'}
                  onClick={() => void startLiveSession('transcribe')}
                  className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12.5px] font-semibold"
                >
                  <Mic className="h-4 w-4" />
                  <span>Record Live</span>
                </button>
              )}
            </div>
            <div className="min-h-[220px] rounded-xl border border-white/10 bg-[#081327] p-4 text-[13px] leading-relaxed text-[#f5efe3] whitespace-pre-wrap">
              {activeLiveMode === 'transcribe' && (outputTranscript || inputTranscript)
                ? `${inputTranscript}${outputTranscript}`
                : 'Click "Record Live" and begin speaking to capture a live transcript…'}
            </div>
          </div>

          <div className="obsidian-soft rounded-2xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-heading text-[15px] font-bold text-[#fffaf0]">
                  Upload Pre-Recorded Audio
                </h3>
                <p className="text-[12px] text-[#b7c5dd]">
                  MP3, WAV, M4A, OGG, or WEBM transcribed via Gemini 3.5 Transcribe.
                </p>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#f5c768]/35 bg-[#081327] px-3 py-2 text-[12px] text-[#fffaf0] hover:border-[#fbd47c]">
                <Upload className="h-3.5 w-3.5 text-[#fbd47c]" />
                <span>{audioFile ? audioFile.name : 'Choose Audio'}</span>
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            <button
              type="button"
              disabled={!audioFile || audioBusy}
              onClick={() => void handleTranscribeUpload()}
              className="gold-cta-btn w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-[13px] font-semibold disabled:opacity-50"
            >
              {audioBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <AudioLines className="h-4 w-4" />}
              <span>{audioBusy ? 'Transcribing…' : 'Transcribe Uploaded Audio'}</span>
            </button>

            {audioError && (
              <p className="rounded-xl border border-rose-400/40 bg-rose-950/50 px-3 py-2 text-[12px] text-rose-200">
                {audioError}
              </p>
            )}

            <div className="min-h-[168px] rounded-xl border border-white/10 bg-[#081327] p-4 text-[13px] leading-relaxed text-[#f5efe3] whitespace-pre-wrap">
              {uploadedTranscript || 'Uploaded audio transcript will appear here…'}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: VIDEO GENERATION (gemini-omni-1.2-flash) */}
      {tab === 'video' && (
        <div className="grid gap-5 lg:grid-cols-[340px_1fr]">
          <form onSubmit={(e) => void handleGenerateVideo(e)} className="obsidian-soft rounded-2xl p-4 space-y-4">
            <h3 className="font-heading text-[15px] font-bold text-[#fffaf0]">
              Text-to-Video Studio (Omni 1.2 Flash)
            </h3>
            <textarea
              rows={5}
              value={videoPrompt}
              onChange={(e) => setVideoPrompt(e.target.value)}
              placeholder="Describe the scene, camera movement, lighting, and subject…"
              className="w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[13px] text-[#fffaf0]"
            />

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                  Aspect Ratio
                </label>
                <select
                  value={videoAspect}
                  onChange={(e) => setVideoAspect(e.target.value === '9:16' ? '9:16' : '16:9')}
                  className="mt-1 w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[12.5px] text-[#fffaf0]"
                >
                  <option value="16:9">16:9 Landscape</option>
                  <option value="9:16">9:16 Portrait</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                  Resolution
                </label>
                <select
                  value={videoRes}
                  onChange={(e) => setVideoRes(e.target.value as '480p' | '720p' | '1080p')}
                  className="mt-1 w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[12.5px] text-[#fffaf0]"
                >
                  <option value="480p">480p Fast</option>
                  <option value="720p">720p HD</option>
                  <option value="1080p">1080p Full HD</option>
                </select>
              </div>
            </div>

            <button
              type="submit"
              disabled={videoBusy || videoPrompt.trim().length < 4}
              className="gold-cta-btn w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold disabled:opacity-50"
            >
              {videoBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
              <span>{videoBusy ? 'Rendering Video…' : 'Generate Video'}</span>
            </button>

            {videoError && (
              <p className="rounded-xl border border-rose-400/40 bg-rose-950/50 px-3 py-2 text-[12px] text-rose-200">
                {videoError}
              </p>
            )}
          </form>

          <div className="obsidian-soft rounded-2xl p-5 flex flex-col items-center justify-center min-h-[360px]">
            {videoResult ? (
              <div className="w-full space-y-3">
                <video
                  src={videoResult.dataUrl}
                  controls
                  autoPlay
                  loop
                  className="max-h-[420px] w-full rounded-xl border border-[#f5c768]/35 bg-black"
                />
                <div className="flex justify-end">
                  <a
                    href={videoResult.dataUrl}
                    download="documind_omni_video.mp4"
                    className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download Video</span>
                  </a>
                </div>
              </div>
            ) : (
              <div className="text-center text-[#b7c5dd]">
                <Film className="mx-auto h-10 w-10 text-[#fbd47c]/75" />
                <p className="mt-2 font-medium text-[#fffaf0]">
                  Generate MP4 clips directly from text descriptions
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: EDITABLE LAYERED SVG STUDIO (gemini-nano-banana-3) */}
      {tab === 'layers' && (
        <div className="grid gap-5 lg:grid-cols-[340px_1fr]">
          <div className="obsidian-soft rounded-2xl p-4 space-y-4">
            <form onSubmit={(e) => void handleGenerateLayers(e)} className="space-y-3">
              <h3 className="font-heading text-[15px] font-bold text-[#fffaf0]">
                Editable Layered Vectors &amp; Graphics
              </h3>
              <textarea
                rows={4}
                value={layerPrompt}
                onChange={(e) => setLayerPrompt(e.target.value)}
                placeholder="Describe a multi-layered vector illustration, infographic, diagram, or UI hero visual…"
                className="w-full rounded-xl border border-[#f5c768]/30 bg-[#081327] px-3 py-2 text-[13px] text-[#fffaf0]"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={layerMode}
                  onChange={(e) =>
                    setLayerMode(e.target.value === 'image' ? 'image' : 'svg_layering')
                  }
                  className="rounded-xl border border-[#f5c768]/30 bg-[#081327] px-2.5 py-2 text-[12px] text-[#fffaf0]"
                >
                  <option value="svg_layering">Layered SVG</option>
                  <option value="image">Standard Image</option>
                </select>
                <select
                  value={layerAspect}
                  onChange={(e) => setLayerAspect(e.target.value)}
                  className="rounded-xl border border-[#f5c768]/30 bg-[#081327] px-2.5 py-2 text-[12px] text-[#fffaf0]"
                >
                  <option value="16:9">16:9</option>
                  <option value="1:1">1:1</option>
                  <option value="4:3">4:3</option>
                  <option value="9:16">9:16</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={layerBusy || layerPrompt.trim().length < 4}
                className="gold-cta-btn w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold disabled:opacity-50"
              >
                {layerBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span>{layerBusy ? 'Generating Layers…' : 'Create Editable Artwork'}</span>
              </button>
            </form>

            {layerError && (
              <p className="rounded-xl border border-rose-400/40 bg-rose-950/50 px-3 py-2 text-[12px] text-rose-200">
                {layerError}
              </p>
            )}

            {svgLayers.length > 0 && (
              <div className="space-y-2 border-t border-white/10 pt-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                  SVG Layers ({svgLayers.length})
                </p>
                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {svgLayers.map((layer) => (
                    <div
                      key={`${layer.id}-${layer.index}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#081327] px-2.5 py-1.5 text-[12px]"
                    >
                      <span className="truncate text-[#fffaf0]">{layer.label}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <input
                          type="color"
                          value={layer.fillColor}
                          onChange={(e) => recolorLayer(layer.index, e.target.value)}
                          title="Recolor layer fill"
                          className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
                        />
                        <button
                          type="button"
                          onClick={() => moveLayerOrder(layer.index, -1)}
                          title="Move layer backward"
                          className="rounded p-1 text-[#cbd6e8] hover:text-[#fbd47c]"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveLayerOrder(layer.index, 1)}
                          title="Move layer forward"
                          className="rounded p-1 text-[#cbd6e8] hover:text-[#fbd47c]"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleLayerVisibility(layer.index)}
                          title={layer.visible ? 'Hide layer' : 'Show layer'}
                          className="rounded p-1 text-[#fbd47c]"
                        >
                          {layer.visible ? (
                            <Eye className="h-3.5 w-3.5" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5 text-rose-400" />
                          )}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {svgTexts.length > 0 && (
              <div className="space-y-2 border-t border-white/10 pt-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#fbd47c]">
                  Editable Text Nodes
                </p>
                <div className="max-h-40 space-y-1.5 overflow-y-auto">
                  {svgTexts.map((node) => (
                    <input
                      key={node.index}
                      type="text"
                      value={node.text}
                      onChange={(e) => updateSvgText(node.index, e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-[#081327] px-2.5 py-1.5 text-[12px] text-[#fffaf0]"
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="obsidian-soft rounded-2xl p-5 flex flex-col justify-between gap-4 min-h-[380px]">
            {rawSvg ? (
              <>
                <div
                  className="flex flex-1 items-center justify-center rounded-xl border border-white/15 bg-white p-4 overflow-hidden [&>svg]:max-h-[420px] [&>svg]:w-full"
                  dangerouslySetInnerHTML={{
                    __html: DOMPurify.sanitize(rawSvg, { USE_PROFILES: { svg: true } }),
                  }}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] text-[#c7d3e6]">
                    Sanitized SVG vector ready for layer edits and export.
                  </span>
                  <button
                    type="button"
                    onClick={handleDownloadSvg}
                    className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold"
                  >
                    <Download className="h-4 w-4" />
                    <span>Export .SVG</span>
                  </button>
                </div>
              </>
            ) : previewPng ? (
              <div className="space-y-3">
                <img
                  src={previewPng}
                  alt="Generated Nano Banana artwork"
                  className="mx-auto max-h-[420px] rounded-xl border border-[#f5c768]/35"
                />
                <div className="flex justify-end">
                  <a
                    href={previewPng}
                    download="documind_artwork.png"
                    className="gold-cta-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download Image</span>
                  </a>
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center text-center text-[#b7c5dd]">
                <Layers className="h-10 w-10 text-[#fbd47c]/75" />
                <p className="mt-2 font-medium text-[#fffaf0]">
                  Create layered SVGs with live visibility, color &amp; text editing
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
