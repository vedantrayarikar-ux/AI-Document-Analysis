import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import { GoogleGenAI, Modality, type LiveServerMessage, type Session } from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyFirebaseBearerToken } from './authMiddleware.ts';

type LiveMode = 'voice' | 'translate' | 'transcribe';

interface StartLivePayload {
  type: 'start';
  mode: LiveMode;
  targetLanguageCode?: string;
  voiceName?: string;
  systemPrompt?: string;
}

interface AudioChunkPayload {
  type: 'audio';
  data: string;
}

interface TextTurnPayload {
  type: 'text';
  text: string;
}

interface StopLivePayload {
  type: 'stop';
}

type ClientLiveMessage =
  | StartLivePayload
  | AudioChunkPayload
  | TextTurnPayload
  | StopLivePayload;

function createLiveClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing.');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachLiveWebSocketServer(server: {
  on: (
    event: 'upgrade',
    listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void,
  ) => void;
}) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const host = req.headers.host || 'localhost';
      const url = new URL(req.url || '/', `http://${host}`);
      if (url.pathname !== '/ws/live') {
        return; // Let other handlers ignore or close non-live upgrades
      }

      const token =
        url.searchParams.get('token') ||
        (req.headers.authorization || '').replace(/^Bearer\s+/i, '');

      verifyFirebaseBearerToken(token)
        .then((user) => {
          wss.handleUpgrade(req, socket, head, (ws) => {
            wss.emit('connection', ws, req, user);
          });
        })
        .catch(() => {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
        });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket) => {
    let geminiSession: Session | null = null;
    let isClosing = false;

    const closeGemini = () => {
      if (geminiSession) {
        try {
          geminiSession.close();
        } catch {
          // ignore close errors
        }
        geminiSession = null;
      }
    };

    ws.on('message', async (raw) => {
      let msg: ClientLiveMessage;
      try {
        msg = JSON.parse(raw.toString('utf-8')) as ClientLiveMessage;
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid WebSocket JSON payload.' });
        return;
      }

      if (msg.type === 'start') {
        closeGemini();
        try {
          const liveAi = createLiveClient();
          const mode: LiveMode =
            msg.mode === 'translate' || msg.mode === 'transcribe' ? msg.mode : 'voice';

          let model = 'gemini-4-live';
          let config: Record<string, unknown>;

          if (mode === 'translate') {
            model = 'gemini-4-live-translate';
            // Dedicated Live Translation rules: NO tools, NO thinkingConfig, audio output + translationConfig
            config = {
              responseModalities: [Modality.AUDIO],
              translationConfig: {
                targetLanguageCode: (msg.targetLanguageCode || 'es').trim(),
                echoTargetLanguage: false,
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              ...(msg.voiceName
                ? {
                    speechConfig: {
                      voiceConfig: {
                        prebuiltVoiceConfig: { voiceName: msg.voiceName },
                      },
                    },
                  }
                : {}),
            };
          } else if (mode === 'transcribe') {
            model = 'gemini-3.5-transcribe-live';
            config = {
              responseModalities: [Modality.TEXT],
              inputAudioTranscription: {},
            };
          } else {
            model = 'gemini-4-live';
            config = {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction:
                msg.systemPrompt?.trim() ||
                'You are DocuMind Executive Voice Assistant. Speak naturally, concisely, and helpfully.',
              ...(msg.voiceName
                ? {
                    speechConfig: {
                      voiceConfig: {
                        prebuiltVoiceConfig: { voiceName: msg.voiceName },
                      },
                    },
                  }
                : {}),
            };
          }

          geminiSession = await liveAi.live.connect({
            model,
            config: config as never,
            callbacks: {
              onopen: () => {
                sendJson(ws, { type: 'ready', mode, model });
              },
              onmessage: (serverMsg: LiveServerMessage) => {
                const sc = serverMsg.serverContent;
                if (!sc) return;

                if (sc.interrupted) {
                  sendJson(ws, { type: 'interrupted' });
                }

                if (sc.inputTranscription?.text) {
                  sendJson(ws, {
                    type: 'input_transcript',
                    text: sc.inputTranscription.text,
                  });
                }

                if (sc.outputTranscription?.text) {
                  sendJson(ws, {
                    type: 'output_transcript',
                    text: sc.outputTranscription.text,
                  });
                }

                if (sc.modelTurn?.parts) {
                  for (const part of sc.modelTurn.parts) {
                    if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/')) {
                      sendJson(ws, {
                        type: 'audio',
                        data: part.inlineData.data,
                        mimeType: part.inlineData.mimeType,
                      });
                    } else if (part.text) {
                      sendJson(ws, { type: 'model_text', text: part.text });
                    }
                  }
                }

                if (sc.turnComplete) {
                  sendJson(ws, { type: 'turn_complete' });
                }
              },
              onerror: (err: { message?: string }) => {
                if (!isClosing) {
                  sendJson(ws, {
                    type: 'error',
                    message: err?.message || 'Live Gemini session encountered an error.',
                  });
                }
              },
              onclose: () => {
                if (!isClosing) {
                  sendJson(ws, { type: 'closed' });
                }
              },
            },
          });
        } catch (err) {
          sendJson(ws, {
            type: 'error',
            message: err instanceof Error ? err.message : 'Failed to start Live API session.',
          });
        }
        return;
      }

      if (msg.type === 'audio' && geminiSession && msg.data) {
        try {
          geminiSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch {
          // ignore transient stream drop
        }
        return;
      }

      if (msg.type === 'text' && geminiSession && msg.text?.trim()) {
        try {
          geminiSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text.trim() }] }],
            turnComplete: true,
          });
        } catch (err) {
          sendJson(ws, {
            type: 'error',
            message: err instanceof Error ? err.message : 'Failed to send text turn.',
          });
        }
        return;
      }

      if (msg.type === 'stop') {
        closeGemini();
        sendJson(ws, { type: 'closed' });
      }
    });

    ws.on('close', () => {
      isClosing = true;
      closeGemini();
    });
  });

  return wss;
}
