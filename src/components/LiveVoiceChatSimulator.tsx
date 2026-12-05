import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Mic,
  MicOff,
  Send,
  RefreshCw,
  Trash2,
  Radio,
  Sparkles,
} from 'lucide-react';
import { streamVoiceAudioChunk } from '../api';
import { TenantConfig } from '../types';

interface LiveVoiceChatSimulatorProps {
  tenantId: string;
  token: string;
  activeExt: string;
  config: TenantConfig;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

interface ChatTurn {
  role: 'user' | 'model';
  text: string;
  timestamp: string;
}

type VoiceDetectorState = 'idle' | 'listening' | 'speaking_user' | 'silence_detected' | 'responding_bot';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: ((ev: Event) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((ev: Event) => void) | null;
  onspeechend: ((ev: Event) => void) | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function encodeFloat32ToPcm16Base64(samples: Float32Array): string {
  const buf = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export const LiveVoiceChatSimulator: React.FC<LiveVoiceChatSimulatorProps> = ({
  tenantId,
  token,
  activeExt,
  config,
  onNotify,
}) => {
  const [continuousActive, setContinuousActive] = useState(false);
  const [detectorState, setDetectorState] = useState<VoiceDetectorState>('idle');
  const [interimText, setInterimText] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [streamedBytes, setStreamedBytes] = useState(0);

  const continuousActiveRef = useRef(false);
  const detectorStateRef = useRef<VoiceDetectorState>('idle');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const pendingTranscriptRef = useRef('');
  const silenceCommitTimerRef = useRef<number | null>(null);
  const turnsRef = useRef<ChatTurn[]>([]);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const sessionIdRef = useRef(`stream_${tenantId}_${activeExt}_${Date.now()}`);

  // Low-latency Server-Side Streaming Audio Fallback + Client Silence Detector refs
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const speechDetectedInTurnRef = useRef(false);
  const lastVoiceActivityAtRef = useRef(0);
  const sampleRateRef = useRef(16000);

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  const stopBotAudio = useCallback(() => {
    if (currentAudioRef.current) {
      try {
        currentAudioRef.current.pause();
        currentAudioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
      currentAudioRef.current = null;
    }
  }, []);

  // State-based transition helper: whenever state transitions to 'silence_detected',
  // the useEffect callback immediately triggers the bot response pipeline without '#' or button presses.
  const transitionDetectorState = useCallback((next: VoiceDetectorState) => {
    detectorStateRef.current = next;
    setDetectorState(next);
  }, []);

  const startWebSpeechRecognition = useCallback(() => {
    if (
      !continuousActiveRef.current ||
      detectorStateRef.current === 'silence_detected'
    ) {
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    const SpeechRecognitionCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) return;

    try {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }

      const recognition = new SpeechRecognitionCtor();
      recognition.lang = 'he-IL';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        if (
          continuousActiveRef.current &&
          detectorStateRef.current !== 'silence_detected' &&
          detectorStateRef.current !== 'responding_bot'
        ) {
          transitionDetectorState('listening');
        }
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        // Immediate Barge-In: as soon as the caller starts speaking, stop the bot's voice playback immediately!
        if (detectorStateRef.current === 'responding_bot' || currentAudioRef.current) {
          stopBotAudio();
          transitionDetectorState('speaking_user');
        }

        let finalChunk = '';
        let interimChunk = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript || '';
          if (res.isFinal) {
            finalChunk += ' ' + text;
          } else {
            interimChunk += text;
          }
        }

        if (finalChunk.trim()) {
          pendingTranscriptRef.current = `${pendingTranscriptRef.current} ${finalChunk}`.trim();
        }

        const combinedPreview = `${pendingTranscriptRef.current} ${interimChunk}`.trim();
        if (combinedPreview) {
          setInterimText(combinedPreview);
          if (detectorStateRef.current === 'listening' || detectorStateRef.current === 'responding_bot') {
            stopBotAudio();
            transitionDetectorState('speaking_user');
          }
        }

        if (silenceCommitTimerRef.current) {
          window.clearTimeout(silenceCommitTimerRef.current);
        }

        // Ultra-fast response commit: 240ms after final chunk or 650ms after interim speech
        const commitDelayMs = finalChunk.trim() ? 240 : 650;
        if (combinedPreview.length >= 2) {
          silenceCommitTimerRef.current = window.setTimeout(() => {
            const toSend = (pendingTranscriptRef.current || combinedPreview).trim();
            if (toSend && detectorStateRef.current !== 'silence_detected') {
              pendingTranscriptRef.current = toSend;
              try {
                recognition.stop();
              } catch {
                // ignore
              }
              transitionDetectorState('silence_detected');
            }
          }, commitDelayMs);
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          onNotify('error', 'גישה למיקרופון נחסמה בדפדפן. אנא אשר גישה למיקרופון.');
          continuousActiveRef.current = false;
          setContinuousActive(false);
          transitionDetectorState('idle');
        }
      };

      recognition.onend = () => {
        if (silenceCommitTimerRef.current) {
          window.clearTimeout(silenceCommitTimerRef.current);
          silenceCommitTimerRef.current = null;
        }
        const buffered = pendingTranscriptRef.current.trim();
        if (
          buffered &&
          detectorStateRef.current !== 'silence_detected'
        ) {
          stopBotAudio();
          transitionDetectorState('silence_detected');
          return;
        }
        if (
          continuousActiveRef.current &&
          detectorStateRef.current !== 'silence_detected'
        ) {
          window.setTimeout(() => {
            if (
              continuousActiveRef.current &&
              detectorStateRef.current !== 'silence_detected'
            ) {
              startWebSpeechRecognition();
            }
          }, 50);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      // Server streaming audio pipeline continues seamlessly as the fallback
    }
  }, [onNotify, stopBotAudio, transitionDetectorState]);

  // Low-latency Streaming Audio Pipeline + Client Silence Detector + Full-Duplex Barge-In:
  // Streams real-time PCM16 chunks to the server (/voice-stream) while the user speaks,
  // immediately halts bot playback if the caller interrupts (Barge-In),
  // and triggers the state-based 'silence_detected' callback the instant silence is detected.
  const startLowLatencyAudioStreamPipeline = useCallback(async () => {
    if (!continuousActiveRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;
      const audioCtx = new AudioContext({ sampleRate: 16000 });
      audioCtxRef.current = audioCtx;
      sampleRateRef.current = audioCtx.sampleRate;
      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);

      speechDetectedInTurnRef.current = false;
      lastVoiceActivityAtRef.current = Date.now();
      sessionIdRef.current = `stream_${tenantId}_${activeExt}_${Date.now()}`;

      processor.onaudioprocess = (e) => {
        if (
          !continuousActiveRef.current ||
          detectorStateRef.current === 'silence_detected'
        ) {
          return;
        }
        const input = e.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) {
          sumSq += input[i] * input[i];
        }
        const rms = Math.sqrt(sumSq / input.length);
        const now = Date.now();

        // Full-duplex Barge-In threshold (slightly higher while bot is speaking to ignore echo, sensitive when listening)
        const threshold = detectorStateRef.current === 'responding_bot' ? 0.032 : 0.016;
        if (rms > threshold) {
          if (detectorStateRef.current === 'responding_bot' || currentAudioRef.current) {
            stopBotAudio();
          }
          if (!speechDetectedInTurnRef.current) {
            speechDetectedInTurnRef.current = true;
            transitionDetectorState('speaking_user');
          }
          lastVoiceActivityAtRef.current = now;
          const pcmBase64 = encodeFloat32ToPcm16Base64(input);
          // Stream live audio chunk to server-side pipeline in background
          streamVoiceAudioChunk(tenantId, token, {
            sessionId: sessionIdRef.current,
            action: 'chunk',
            pcmBase64,
            sampleRate: audioCtx.sampleRate,
            silenceDetected: false,
            ext: activeExt,
          })
            .then((r) => {
              if (typeof r.bufferedBytes === 'number') {
                setStreamedBytes(r.bufferedBytes);
              }
            })
            .catch(() => {});
        } else if (speechDetectedInTurnRef.current) {
          // Stream trailing audio frames while silence is evaluated
          const pcmBase64 = encodeFloat32ToPcm16Base64(input);
          streamVoiceAudioChunk(tenantId, token, {
            sessionId: sessionIdRef.current,
            action: 'chunk',
            pcmBase64,
            sampleRate: audioCtx.sampleRate,
            silenceDetected: false,
            ext: activeExt,
          }).catch(() => {});

          // As soon as 850ms of silence is detected after speech, trigger the state-based callback!
          if (now - lastVoiceActivityAtRef.current > 850) {
            speechDetectedInTurnRef.current = false;
            if (recognitionRef.current) {
              try {
                recognitionRef.current.stop();
              } catch {
                // ignore
              }
            }
            transitionDetectorState('silence_detected');
          }
        }
      };

      source.connect(processor);
      processor.connect(audioCtx.destination);
    } catch {
      // If microphone stream fails, Web Speech API or manual input still operates
    }
  }, [activeExt, tenantId, token, transitionDetectorState]);

  const executeBotResponseOnSilenceState = useCallback(async () => {
    const clientTranscript = pendingTranscriptRef.current.trim();
    pendingTranscriptRef.current = '';
    setInterimText('');
    setStreamedBytes(0);
    transitionDetectorState('responding_bot');

    const nowTime = new Date().toLocaleTimeString('he-IL', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    if (clientTranscript) {
      setTurns((prev) => [...prev, { role: 'user', text: clientTranscript, timestamp: nowTime }]);
    }

    try {
      // Commit the server-side streaming session (or use the Web Speech transcript if already available)
      const res = await streamVoiceAudioChunk(tenantId, token, {
        sessionId: sessionIdRef.current,
        action: 'commit',
        silenceDetected: true,
        sampleRate: sampleRateRef.current,
        text: clientTranscript || undefined,
        history: turnsRef.current.map((t) => ({ role: t.role, text: t.text })),
        ext: activeExt,
      });

      // Reset session ID for the next continuous utterance
      sessionIdRef.current = `stream_${tenantId}_${activeExt}_${Date.now()}`;

      if (!clientTranscript && res.transcript) {
        setTurns((prev) => [...prev, { role: 'user', text: res.transcript!, timestamp: nowTime }]);
      }

      if (res.reply) {
        const replyTime = new Date().toLocaleTimeString('he-IL', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setTurns((prev) => [...prev, { role: 'model', text: res.reply!, timestamp: replyTime }]);
      }

      const resumeContinuousListening = () => {
        if (continuousActiveRef.current) {
          transitionDetectorState('listening');
          startWebSpeechRecognition();
        } else {
          transitionDetectorState('idle');
        }
      };

      if (res.audioBase64) {
        const audioUrl = `data:${res.mime || 'audio/wav'};base64,${res.audioBase64}`;
        const audio = new Audio(audioUrl);
        currentAudioRef.current = audio;
        audio.onended = () => {
          currentAudioRef.current = null;
          resumeContinuousListening();
        };
        audio.onerror = () => {
          currentAudioRef.current = null;
          resumeContinuousListening();
        };
        await audio.play().catch(() => {
          currentAudioRef.current = null;
          resumeContinuousListening();
        });
      } else {
        resumeContinuousListening();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'שגיאה בעיבוד הדיבור מול השרת.';
      onNotify('error', msg);
      if (continuousActiveRef.current) {
        transitionDetectorState('listening');
        startWebSpeechRecognition();
      } else {
        transitionDetectorState('idle');
      }
    }
  }, [activeExt, onNotify, startWebSpeechRecognition, tenantId, token, transitionDetectorState]);

  // State-based callback: triggers bot response immediately as soon as detectorState becomes 'silence_detected'
  useEffect(() => {
    if (detectorState === 'silence_detected') {
      void executeBotResponseOnSilenceState();
    }
  }, [detectorState, executeBotResponseOnSilenceState]);

  const toggleContinuousVoiceSession = async () => {
    if (continuousActive) {
      continuousActiveRef.current = false;
      setContinuousActive(false);
      transitionDetectorState('idle');
      setInterimText('');
      setStreamedBytes(0);
      pendingTranscriptRef.current = '';
      if (silenceCommitTimerRef.current) {
        window.clearTimeout(silenceCommitTimerRef.current);
        silenceCommitTimerRef.current = null;
      }
      stopBotAudio();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      streamVoiceAudioChunk(tenantId, token, {
        sessionId: sessionIdRef.current,
        action: 'reset',
        ext: activeExt,
      }).catch(() => {});
      return;
    }

    continuousActiveRef.current = true;
    setContinuousActive(true);
    transitionDetectorState('listening');
    startWebSpeechRecognition();
    await startLowLatencyAudioStreamPipeline();
  };

  useEffect(() => {
    return () => {
      continuousActiveRef.current = false;
      stopBotAudio();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [stopBotAudio]);

  const handleManualSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = manualInput.trim();
    if (!text || detectorState === 'silence_detected' || detectorState === 'responding_bot') return;
    setManualInput('');
    pendingTranscriptRef.current = text;
    transitionDetectorState('silence_detected');
  };

  const extLabel = activeExt === 'main' ? 'שלוחה ראשית' : `שלוחה ${activeExt}`;

  return (
    <div className="glass-card rounded-3xl p-6 sm:p-8 space-y-5 border border-amber-400/25">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-white/[0.07]">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-extrabold text-amber-300 mb-1">
            <Sparkles className="w-3.5 h-3.5" />
            סימולטור שיחה קולית רציפה בעברית (he-IL) · {extLabel}
          </div>
          <h2 className="text-lg sm:text-xl font-extrabold text-white">
            זיהוי דיבור רציף + הזרמת שמע לשרת בזמן אמת (ללא צורך ב-#)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            משלב Web Speech API (`he-IL`) עם צינור הזרמת שמע רציף לשרת (`/voice-stream`) וגלאי שקט אוטומטי שמפעיל את תגובת הבוט מיד בסיום הדיבור.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {turns.length > 0 && (
            <button
              type="button"
              onClick={() => setTurns([])}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-xl cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              נקה שיחה
            </button>
          )}

          <button
            type="button"
            onClick={toggleContinuousVoiceSession}
            className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-extrabold rounded-xl transition-all cursor-pointer ${
              continuousActive
                ? 'bg-rose-500/20 text-rose-200 border border-rose-400/50 hover:bg-rose-500/30 shadow-lg shadow-rose-950/50'
                : 'btn-glow'
            }`}
          >
            {continuousActive ? (
              <>
                <MicOff className="w-4 h-4 animate-pulse" />
                עצור האזנה רציפה
              </>
            ) : (
              <>
                <Mic className="w-4 h-4" />
                הפעל שיחה קולית רציפה (ללא לחיצה)
              </>
            )}
          </button>
        </div>
      </div>

      {/* Live State-Based Detector Bar */}
      <div className="p-3.5 rounded-2xl glass-subcard flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              detectorState === 'listening'
                ? 'bg-emerald-400 animate-ping'
                : detectorState === 'speaking_user'
                ? 'bg-amber-400 animate-ping'
                : detectorState === 'silence_detected' || detectorState === 'responding_bot'
                ? 'bg-sky-400 animate-pulse'
                : 'bg-slate-500'
            }`}
          />
          <span className="text-xs font-bold text-white">
            {detectorState === 'listening' &&
              'מאזין ברציפות בעברית (he-IL) — דבר חופשי, גלאי השקט יפעיל את הבוט אוטומטית...'}
            {detectorState === 'speaking_user' &&
              `מזרים שמע חי לשרת (${Math.round(streamedBytes / 1024)}KB) ומזהה דיבור בעברית...`}
            {detectorState === 'silence_detected' &&
              'זוהה סיום דיבור (Silence Detected) — מפעיל תגובת בוט מיידית...'}
            {detectorState === 'responding_bot' &&
              `הנציג הקולי (${config.businessName || extLabel}) משיב כעת...`}
            {detectorState === 'idle' &&
              'מצב המתנה — לחץ על "הפעל שיחה קולית רציפה" או הקלד הודעה לבדיקה.'}
          </span>
        </div>

        <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
          <Radio className="w-3.5 h-3.5 text-amber-400" />
          Web Speech (he-IL) + Server Audio Stream Fallback
        </span>
      </div>

      {/* Live Interim Speech Preview */}
      {interimText && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-400/30 text-xs text-emerald-200 flex items-center gap-2">
          <Mic className="w-4 h-4 text-emerald-300 shrink-0 animate-pulse" />
          <span className="font-bold">מזהה כעת:</span>
          <span className="text-white">{interimText}</span>
        </div>
      )}

      {/* Conversation Transcript */}
      {turns.length > 0 && (
        <div className="max-h-72 overflow-y-auto space-y-2.5 p-3 rounded-2xl bg-slate-950/50 border border-white/[0.06]">
          {turns.map((turn, idx) => (
            <div
              key={idx}
              className={`p-3 rounded-xl text-xs leading-relaxed flex flex-col gap-1 ${
                turn.role === 'user'
                  ? 'bg-amber-500/10 border border-amber-400/25 text-amber-100 mr-auto max-w-[85%]'
                  : 'bg-white/[0.05] border border-white/10 text-slate-100 ml-auto max-w-[85%]'
              }`}
            >
              <div className="flex items-center justify-between gap-3 text-[10px] text-slate-400">
                <span className="font-extrabold text-amber-300">
                  {turn.role === 'user'
                    ? 'אתה (זיהוי דיבור רציף he-IL)'
                    : config.businessName || 'נציג ימות AI'}
                </span>
                <span>{turn.timestamp}</span>
              </div>
              <div className="text-white font-medium">{turn.text}</div>
            </div>
          ))}
        </div>
      )}

      {/* Text / Manual Input Fallback */}
      <form onSubmit={handleManualSend} className="flex items-center gap-2.5">
        <input
          type="text"
          value={manualInput}
          onChange={(e) => setManualInput(e.target.value)}
          placeholder="או הקלד כאן משפט בעברית לבדיקה מיידית של תשובת הבוט והקול..."
          className="flex-1 px-4 py-2.5 text-xs glass-input rounded-xl"
        />
        <button
          type="submit"
          disabled={
            !manualInput.trim() ||
            detectorState === 'silence_detected' ||
            detectorState === 'responding_bot'
          }
          className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-extrabold btn-glow rounded-xl cursor-pointer disabled:opacity-50"
        >
          {detectorState === 'silence_detected' || detectorState === 'responding_bot' ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
          שלח והשמע תשובה
        </button>
      </form>
    </div>
  );
};
