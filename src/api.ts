import {
  DEFAULT_CONFIG,
  DEFAULT_PRESETS,
  DEFAULT_ROLE_PARAMS,
  DEFAULT_VOICES,
  SecretsPayload,
  SuperAdminOverviewResponse,
  TenantConfig,
  TenantOptions,
  TenantStatus,
  YemotAutoSetupResponse,
} from './types';

export const API_SERVER_ORIGIN =
  typeof window !== 'undefined' ? window.location.origin : 'https://bot-yemot-114532963495.europe-west1.run.app';

export function getBaseApiUrl(tenantId: string): string {
  return `/tapi/${encodeURIComponent(tenantId.trim())}`;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(
  tenantId: string,
  token: string,
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const cleanId = tenantId.trim();
  const cleanToken = token.trim();
  const url = `${getBaseApiUrl(cleanId)}${path}`;

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
  } catch {
    throw new ApiError(
      'לא ניתן להתחבר לשרת. בדוק את החיבור לאינטרנט או נסה שוב בעוד מספר שניות.',
      0
    );
  }

  if (!response.ok) {
    let serverError = '';
    try {
      const data = await response.json();
      if (data && typeof data.error === 'string') {
        serverError = data.error;
      }
    } catch {
      // ignore json parse error
    }

    if (response.status === 401) {
      throw new ApiError(
        serverError && serverError !== 'unauthorized'
          ? serverError
          : 'מספר המערכת או הסיסמה שהוזנו אינם נכונים.',
        401
      );
    }

    if (response.status === 404) {
      throw new ApiError(
        serverError || 'מזהה המערכת לא נמצא או שהחשבון אינו פעיל.',
        404
      );
    }

    throw new ApiError(
      serverError || `הפעולה נכשלה מול השרת (קוד שגיאה ${response.status}).`,
      response.status
    );
  }

  return response.json() as Promise<T>;
}

export async function fetchStatus(
  tenantId: string,
  token: string,
  ext?: string
): Promise<TenantStatus> {
  const query = ext ? `?ext=${encodeURIComponent(ext.trim())}` : '';
  return request<TenantStatus>(tenantId, token, `/status${query}`, { method: 'GET' });
}

export async function fetchConfig(
  tenantId: string,
  token: string,
  ext?: string
): Promise<TenantConfig> {
  const query = ext ? `?ext=${encodeURIComponent(ext.trim())}` : '';
  const raw = await request<Partial<TenantConfig>>(tenantId, token, `/config${query}`, {
    method: 'GET',
  });
  return normalizeConfig(raw);
}

export function normalizeConfig(raw: Partial<TenantConfig> | null | undefined): TenantConfig {
  const c = raw || {};
  const days =
    Array.isArray(c.schedule?.days) && c.schedule!.days.length === 7
      ? c.schedule!.days.map((d) => ({
          open: Boolean(d?.open),
          from: String(d?.from || '08:00'),
          to: String(d?.to || '20:00'),
        }))
      : DEFAULT_CONFIG.schedule.days.map((d) => ({ ...d }));

  const rp = c.roleParams;

  return {
    enabled: typeof c.enabled === 'boolean' ? c.enabled : DEFAULT_CONFIG.enabled,
    role: c.role || DEFAULT_CONFIG.role,
    businessName: c.businessName ?? DEFAULT_CONFIG.businessName,
    businessInfo: c.businessInfo ?? DEFAULT_CONFIG.businessInfo,
    customInstructions: c.customInstructions ?? DEFAULT_CONFIG.customInstructions,
    roleParams: {
      receptionist: {
        ownerName: rp?.receptionist?.ownerName ?? DEFAULT_ROLE_PARAMS.receptionist.ownerName,
        ownerTitle: rp?.receptionist?.ownerTitle ?? DEFAULT_ROLE_PARAMS.receptionist.ownerTitle,
        availabilityStatus:
          rp?.receptionist?.availabilityStatus ??
          DEFAULT_ROLE_PARAMS.receptionist.availabilityStatus,
        collectFields:
          rp?.receptionist?.collectFields ?? DEFAULT_ROLE_PARAMS.receptionist.collectFields,
        faqAnswers: rp?.receptionist?.faqAnswers ?? DEFAULT_ROLE_PARAMS.receptionist.faqAnswers,
        urgentPolicy:
          rp?.receptionist?.urgentPolicy ?? DEFAULT_ROLE_PARAMS.receptionist.urgentPolicy,
      },
      sales: {
        productsCatalog: rp?.sales?.productsCatalog ?? DEFAULT_ROLE_PARAMS.sales.productsCatalog,
        uniqueSellingPoints:
          rp?.sales?.uniqueSellingPoints ?? DEFAULT_ROLE_PARAMS.sales.uniqueSellingPoints,
        currentPromo: rp?.sales?.currentPromo ?? DEFAULT_ROLE_PARAMS.sales.currentPromo,
        objectionHandling:
          rp?.sales?.objectionHandling ?? DEFAULT_ROLE_PARAMS.sales.objectionHandling,
        closingGoal: rp?.sales?.closingGoal ?? DEFAULT_ROLE_PARAMS.sales.closingGoal,
        persuasionStyle:
          rp?.sales?.persuasionStyle &&
          ['consultative', 'charismatic', 'closer'].includes(rp.sales.persuasionStyle)
            ? rp.sales.persuasionStyle
            : DEFAULT_ROLE_PARAMS.sales.persuasionStyle,
      },
      customer_service: {
        supportedServices:
          rp?.customer_service?.supportedServices ??
          DEFAULT_ROLE_PARAMS.customer_service.supportedServices,
        troubleshootingGuide:
          rp?.customer_service?.troubleshootingGuide ??
          DEFAULT_ROLE_PARAMS.customer_service.troubleshootingGuide,
        refundWarrantyPolicy:
          rp?.customer_service?.refundWarrantyPolicy ??
          DEFAULT_ROLE_PARAMS.customer_service.refundWarrantyPolicy,
        escalationPolicy:
          rp?.customer_service?.escalationPolicy ??
          DEFAULT_ROLE_PARAMS.customer_service.escalationPolicy,
        slaPromise:
          rp?.customer_service?.slaPromise ?? DEFAULT_ROLE_PARAMS.customer_service.slaPromise,
        empathyLevel:
          rp?.customer_service?.empathyLevel &&
          ['high', 'practical', 'vip'].includes(rp.customer_service.empathyLevel)
            ? rp.customer_service.empathyLevel
            : DEFAULT_ROLE_PARAMS.customer_service.empathyLevel,
      },
      free_chat: {
        botPersonaName:
          rp?.free_chat?.botPersonaName ?? DEFAULT_ROLE_PARAMS.free_chat.botPersonaName,
        personaBackground:
          rp?.free_chat?.personaBackground ?? DEFAULT_ROLE_PARAMS.free_chat.personaBackground,
        favoriteTopics:
          rp?.free_chat?.favoriteTopics ?? DEFAULT_ROLE_PARAMS.free_chat.favoriteTopics,
        contentFilterLevel:
          rp?.free_chat?.contentFilterLevel &&
          ['strict_kosher', 'family', 'open'].includes(rp.free_chat.contentFilterLevel)
            ? rp.free_chat.contentFilterLevel
            : DEFAULT_ROLE_PARAMS.free_chat.contentFilterLevel,
        conversationMode:
          rp?.free_chat?.conversationMode &&
          ['warm_friend', 'wise_advisor', 'storyteller', 'intellectual_debate'].includes(
            rp.free_chat.conversationMode
          )
            ? rp.free_chat.conversationMode
            : DEFAULT_ROLE_PARAMS.free_chat.conversationMode,
      },
    },
    greeting: c.greeting ?? DEFAULT_CONFIG.greeting,
    goodbye: c.goodbye ?? DEFAULT_CONFIG.goodbye,
    consentMessage: c.consentMessage ?? DEFAULT_CONFIG.consentMessage,
    style: c.style || DEFAULT_CONFIG.style,
    topicsMode: c.topicsMode || DEFAULT_CONFIG.topicsMode,
    topics: Array.isArray(c.topics) ? c.topics.map(String) : [],
    offTopicReply: c.offTopicReply ?? DEFAULT_CONFIG.offTopicReply,
    deniedMessage: c.deniedMessage ?? DEFAULT_CONFIG.deniedMessage,
    closedMessage: c.closedMessage ?? DEFAULT_CONFIG.closedMessage,
    useNikud: typeof c.useNikud === 'boolean' ? c.useNikud : DEFAULT_CONFIG.useNikud,
    maxMinutes:
      typeof c.maxMinutes === 'number'
        ? Math.min(Math.max(c.maxMinutes, 1), 15)
        : DEFAULT_CONFIG.maxMinutes,
    access: {
      mode:
        c.access?.mode && ['all', 'whitelist', 'blacklist'].includes(c.access.mode)
          ? c.access.mode
          : 'all',
      numbers: Array.isArray(c.access?.numbers) ? c.access!.numbers.map(String) : [],
    },
    schedule: {
      enabled: Boolean(c.schedule?.enabled),
      tz: String(c.schedule?.tz || 'Asia/Jerusalem'),
      days,
    },
    tools: {
      email: typeof c.tools?.email === 'boolean' ? c.tools.email : DEFAULT_CONFIG.tools.email,
      images: typeof c.tools?.images === 'boolean' ? c.tools.images : DEFAULT_CONFIG.tools.images,
    },
    voice: {
      name: c.voice?.name || DEFAULT_CONFIG.voice.name,
      speakingRate:
        typeof c.voice?.speakingRate === 'number'
          ? Math.min(Math.max(c.voice.speakingRate, 0.7), 1.3)
          : DEFAULT_CONFIG.voice.speakingRate,
    },
    yemotChatExt:
      typeof c.yemotChatExt === 'string' ? c.yemotChatExt : DEFAULT_CONFIG.yemotChatExt,
    yemotAdminExt:
      typeof c.yemotAdminExt === 'string' ? c.yemotAdminExt : DEFAULT_CONFIG.yemotAdminExt,
    autoSyncYemot:
      typeof c.autoSyncYemot === 'boolean' ? c.autoSyncYemot : DEFAULT_CONFIG.autoSyncYemot,
    handsFreeMode:
      typeof c.handsFreeMode === 'boolean' ? c.handsFreeMode : DEFAULT_CONFIG.handsFreeMode,
    handsFreeAutoStopSec:
      typeof c.handsFreeAutoStopSec === 'number'
        ? c.handsFreeAutoStopSec
        : DEFAULT_CONFIG.handsFreeAutoStopSec,
    notificationEmail:
      typeof c.notificationEmail === 'string'
        ? c.notificationEmail
        : DEFAULT_CONFIG.notificationEmail,
  };
}

export async function updateConfig(
  tenantId: string,
  token: string,
  patch: Partial<TenantConfig>,
  ext?: string
): Promise<TenantConfig & { yemotSyncMessage?: string }> {
  const query = ext ? `?ext=${encodeURIComponent(ext.trim())}` : '';
  const res = await request<Partial<TenantConfig> & { yemotSyncMessage?: string }>(
    tenantId,
    token,
    `/config${query}`,
    {
      method: 'PUT',
      body: JSON.stringify(patch),
    }
  );
  return {
    ...normalizeConfig(res),
    yemotSyncMessage: res.yemotSyncMessage,
  };
}

export async function setupYemotExtensionAuto(
  tenantId: string,
  token: string,
  payload: { chatExt: string; adminExt?: string }
): Promise<YemotAutoSetupResponse> {
  return request<YemotAutoSetupResponse>(tenantId, token, '/setup-yemot', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteExtension(
  tenantId: string,
  token: string,
  extKey: string
): Promise<{ ok: boolean; activeExt: string; extensions: string[] }> {
  return request<{ ok: boolean; activeExt: string; extensions: string[] }>(
    tenantId,
    token,
    `/extensions/${encodeURIComponent(extKey.trim())}`,
    {
      method: 'DELETE',
    }
  );
}

export async function updateSecrets(
  tenantId: string,
  token: string,
  payload: SecretsPayload
): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(tenantId, token, '/secrets', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function fetchOptions(tenantId: string, token: string): Promise<TenantOptions> {
  try {
    const res = await request<Partial<TenantOptions>>(tenantId, token, '/options', {
      method: 'GET',
    });
    return {
      presets:
        Array.isArray(res.presets) && res.presets.length > 0 ? res.presets : DEFAULT_PRESETS,
      styles:
        Array.isArray(res.styles) && res.styles.length > 0
          ? res.styles
          : ['warm', 'formal', 'brief', 'humorous', 'calm', 'energetic'],
      voices: Array.isArray(res.voices) && res.voices.length > 0 ? res.voices : DEFAULT_VOICES,
    };
  } catch {
    return {
      presets: DEFAULT_PRESETS,
      styles: ['warm', 'formal', 'brief', 'humorous', 'calm', 'energetic'],
      voices: DEFAULT_VOICES,
    };
  }
}

export async function previewTts(
  tenantId: string,
  token: string,
  voice: string,
  text: string
): Promise<{ mime: string; base64: string }> {
  return request<{ mime: string; base64: string }>(tenantId, token, '/tts-preview', {
    method: 'POST',
    body: JSON.stringify({ voice, text }),
  });
}

export interface VoiceChatTurnPayload {
  text?: string;
  audioBase64?: string;
  history: Array<{ role: 'user' | 'model'; text: string }>;
  ext?: string;
}

export interface VoiceChatTurnResponse {
  ok: boolean;
  transcript: string;
  reply: string;
  ended?: boolean;
  audioBase64: string;
  mime: string;
}

export async function sendVoiceChatTurn(
  tenantId: string,
  token: string,
  payload: VoiceChatTurnPayload
): Promise<VoiceChatTurnResponse> {
  const query = payload.ext ? `?ext=${encodeURIComponent(payload.ext.trim())}` : '';
  return request<VoiceChatTurnResponse>(tenantId, token, `/voice-chat${query}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface StreamVoiceChunkPayload {
  sessionId: string;
  action: 'chunk' | 'commit' | 'reset';
  pcmBase64?: string;
  sampleRate?: number;
  silenceDetected?: boolean;
  text?: string;
  history?: Array<{ role: 'user' | 'model'; text: string }>;
  ext?: string;
}

export interface StreamVoiceChunkResponse {
  ok: boolean;
  state: 'idle' | 'streaming' | 'listening' | 'responding';
  bufferedBytes?: number;
  transcript?: string;
  reply?: string;
  ended?: boolean;
  audioBase64?: string;
  mime?: string;
}

export async function streamVoiceAudioChunk(
  tenantId: string,
  token: string,
  payload: StreamVoiceChunkPayload
): Promise<StreamVoiceChunkResponse> {
  const query = payload.ext ? `?ext=${encodeURIComponent(payload.ext.trim())}` : '';
  return request<StreamVoiceChunkResponse>(tenantId, token, `/voice-stream${query}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteCallerMemory(
  tenantId: string,
  token: string,
  phone: string,
  ext?: string
): Promise<{ ok: boolean; clearedCount?: number }> {
  const cleanPhone = phone.trim();
  const query = ext ? `?ext=${encodeURIComponent(ext.trim())}` : '';
  return request<{ ok: boolean; clearedCount?: number }>(
    tenantId,
    token,
    `/memory/${encodeURIComponent(cleanPhone)}${query}`,
    {
      method: 'DELETE',
    }
  );
}

export async function fetchSuperAdminOverview(
  password: string,
  managerCode: string
): Promise<SuperAdminOverviewResponse> {
  const response = await fetch('/api/super-admin/overview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      password: password.trim(),
      managerCode: managerCode.trim(),
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      data?.error || 'גישה נדחתה: סיסמת מנהל או קוד מנהל שגויים.',
      response.status
    );
  }
  return data as SuperAdminOverviewResponse;
}

export async function syncAllSuperAdminSystems(
  password: string,
  managerCode: string
): Promise<{ ok: boolean; message: string }> {
  const response = await fetch('/api/super-admin/sync-all', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      password: password.trim(),
      managerCode: managerCode.trim(),
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      data?.error || 'הסנכרון נכשל.',
      response.status
    );
  }
  return data as { ok: boolean; message: string };
}

