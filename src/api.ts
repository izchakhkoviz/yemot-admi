import {
  CollectedRecording,
  DEFAULT_CONFIG,
  DEFAULT_PRESETS,
  DEFAULT_ROLE_PARAMS,
  DEFAULT_VOICES,
  GeneratedPublication,
  GlobalSuperAdminPolicy,
  LockableSettingKey,
  RoleType,
  SecretsPayload,
  SuperAdminApiKeyItem,
  SuperAdminOverviewResponse,
  TenantConfig,
  TenantGovernance,
  TenantOptions,
  TenantStatus,
  VaultCapabilitiesSummary,
  VaultKeyVerificationResult,
  VoiceExpressivenessLevel,
  VoiceProviderPreference,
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
      voice_collector: {
        documentType:
          rp?.voice_collector?.documentType &&
          ['newsletter', 'article', 'document'].includes(rp.voice_collector.documentType)
            ? rp.voice_collector.documentType
            : DEFAULT_ROLE_PARAMS.voice_collector.documentType,
        outputFormat:
          rp?.voice_collector?.outputFormat &&
          ['pdf', 'word'].includes(rp.voice_collector.outputFormat)
            ? rp.voice_collector.outputFormat
            : DEFAULT_ROLE_PARAMS.voice_collector.outputFormat,
        writingStyle:
          rp?.voice_collector?.writingStyle ?? DEFAULT_ROLE_PARAMS.voice_collector.writingStyle,
        writingInstructions:
          rp?.voice_collector?.writingInstructions ??
          DEFAULT_ROLE_PARAMS.voice_collector.writingInstructions,
        documentTitlePrefix:
          rp?.voice_collector?.documentTitlePrefix ??
          DEFAULT_ROLE_PARAMS.voice_collector.documentTitlePrefix,
        afterRecordAction:
          rp?.voice_collector?.afterRecordAction === 'goto_ext' ? 'goto_ext' : 'hangup',
        returnToExt:
          rp?.voice_collector?.returnToExt ?? DEFAULT_ROLE_PARAMS.voice_collector.returnToExt,
        recordMaxSec:
          typeof rp?.voice_collector?.recordMaxSec === 'number'
            ? Math.min(600, Math.max(15, rp.voice_collector.recordMaxSec))
            : DEFAULT_ROLE_PARAMS.voice_collector.recordMaxSec,
        recipientEmails: Array.isArray(rp?.voice_collector?.recipientEmails)
          ? rp.voice_collector.recipientEmails.map((e) => String(e).trim()).filter(Boolean)
          : [],
        clearAfterPublish: Boolean(rp?.voice_collector?.clearAfterPublish),
        scheduleEnabled: Boolean(rp?.voice_collector?.scheduleEnabled),
        scheduleFrequency:
          rp?.voice_collector?.scheduleFrequency &&
          ['daily', 'weekly', 'monthly'].includes(rp.voice_collector.scheduleFrequency)
            ? rp.voice_collector.scheduleFrequency
            : DEFAULT_ROLE_PARAMS.voice_collector.scheduleFrequency,
        scheduleDayOfWeek:
          typeof rp?.voice_collector?.scheduleDayOfWeek === 'number'
            ? Math.min(6, Math.max(0, rp.voice_collector.scheduleDayOfWeek))
            : DEFAULT_ROLE_PARAMS.voice_collector.scheduleDayOfWeek,
        scheduleDayOfMonth:
          typeof rp?.voice_collector?.scheduleDayOfMonth === 'number'
            ? Math.min(31, Math.max(1, rp.voice_collector.scheduleDayOfMonth))
            : DEFAULT_ROLE_PARAMS.voice_collector.scheduleDayOfMonth,
        scheduleTime:
          typeof rp?.voice_collector?.scheduleTime === 'string' &&
          /^\d{2}:\d{2}$/.test(rp.voice_collector.scheduleTime)
            ? rp.voice_collector.scheduleTime
            : DEFAULT_ROLE_PARAMS.voice_collector.scheduleTime,
        lastScheduledSentAt: rp?.voice_collector?.lastScheduledSentAt,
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
      songs: typeof c.tools?.songs === 'boolean' ? c.tools.songs : DEFAULT_CONFIG.tools.songs,
      videos: typeof c.tools?.videos === 'boolean' ? c.tools.videos : DEFAULT_CONFIG.tools.videos,
      documents:
        typeof c.tools?.documents === 'boolean'
          ? c.tools.documents
          : DEFAULT_CONFIG.tools.documents,
    },
    voice: {
      name: c.voice?.name || DEFAULT_CONFIG.voice.name,
      speakingRate:
        typeof c.voice?.speakingRate === 'number'
          ? Math.min(Math.max(c.voice.speakingRate, 0.7), 1.3)
          : DEFAULT_CONFIG.voice.speakingRate,
      provider:
        c.voice?.provider &&
        ['auto', 'elevenlabs', 'google', 'openai', 'azure'].includes(c.voice.provider)
          ? (c.voice.provider as VoiceProviderPreference)
          : 'auto',
      expressiveness:
        c.voice?.expressiveness &&
        ['natural', 'expressive', 'broadcast'].includes(c.voice.expressiveness)
          ? (c.voice.expressiveness as VoiceExpressivenessLevel)
          : 'natural',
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
    instantBargeIn:
      typeof c.instantBargeIn === 'boolean' ? c.instantBargeIn : DEFAULT_CONFIG.instantBargeIn,
    notificationEmail:
      typeof c.notificationEmail === 'string'
        ? c.notificationEmail
        : DEFAULT_CONFIG.notificationEmail,
    ownerPhones: Array.isArray(c.ownerPhones)
      ? c.ownerPhones.map((p) => String(p).trim()).filter(Boolean)
      : [],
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
  payload: {
    chatExt: string;
    adminExt?: string;
    adminSystemNumber?: string;
    adminSystemPassword?: string;
  }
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
      vaultCapabilities: res.vaultCapabilities,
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
  text: string,
  options?: {
    speakingRate?: number;
    provider?: VoiceProviderPreference;
    expressiveness?: VoiceExpressivenessLevel;
    useNikud?: boolean;
  }
): Promise<{ mime: string; base64: string }> {
  return request<{ mime: string; base64: string }>(tenantId, token, '/tts-preview', {
    method: 'POST',
    body: JSON.stringify({
      voice,
      text,
      speakingRate: options?.speakingRate,
      provider: options?.provider,
      expressiveness: options?.expressiveness,
      useNikud: options?.useNikud,
    }),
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

export async function deleteInquiry(
  tenantId: string,
  token: string,
  inquiryId: string
): Promise<{ ok: boolean; clearedCount?: number }> {
  return request<{ ok: boolean; clearedCount?: number }>(
    tenantId,
    token,
    `/inquiries/${encodeURIComponent(inquiryId.trim())}`,
    {
      method: 'DELETE',
    }
  );
}

export async function fetchCollectedRecordings(
  tenantId: string,
  token: string,
  ext?: string
): Promise<{ ok: boolean; recordings: CollectedRecording[] }> {
  const query = ext ? `?ext=${encodeURIComponent(ext.trim())}` : '';
  return request<{ ok: boolean; recordings: CollectedRecording[] }>(
    tenantId,
    token,
    `/collected-recordings${query}`,
    { method: 'GET' }
  );
}

export async function createCollectedRecording(
  tenantId: string,
  token: string,
  payload: { ext?: string; callerPhone?: string; transcript: string }
): Promise<{ ok: boolean; recording: CollectedRecording }> {
  return request<{ ok: boolean; recording: CollectedRecording }>(
    tenantId,
    token,
    '/collected-recordings',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function updateCollectedRecording(
  tenantId: string,
  token: string,
  recId: string,
  payload: { transcript?: string; status?: 'new' | 'published' }
): Promise<{ ok: boolean; recording: CollectedRecording }> {
  return request<{ ok: boolean; recording: CollectedRecording }>(
    tenantId,
    token,
    `/collected-recordings/${encodeURIComponent(recId.trim())}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteCollectedRecording(
  tenantId: string,
  token: string,
  recId: string,
  ext?: string
): Promise<{ ok: boolean; deletedCount: number; recordings: CollectedRecording[] }> {
  const query = ext ? `?ext=${encodeURIComponent(ext.trim())}` : '';
  return request<{ ok: boolean; deletedCount: number; recordings: CollectedRecording[] }>(
    tenantId,
    token,
    `/collected-recordings/${encodeURIComponent(recId.trim())}${query}`,
    { method: 'DELETE' }
  );
}

export async function fetchPublications(
  tenantId: string,
  token: string,
  ext?: string
): Promise<{ ok: boolean; publications: GeneratedPublication[] }> {
  const query = ext ? `?ext=${encodeURIComponent(ext.trim())}` : '';
  return request<{ ok: boolean; publications: GeneratedPublication[] }>(
    tenantId,
    token,
    `/publications${query}`,
    { method: 'GET' }
  );
}

export async function generatePublication(
  tenantId: string,
  token: string,
  payload: {
    ext?: string;
    recordingIds?: string[];
    onlyNew?: boolean;
    docType: 'newsletter' | 'article' | 'document';
    format: 'pdf' | 'word';
    writingStyle?: string;
    writingInstructions?: string;
    title?: string;
    recipientEmails?: string[];
    sendEmail: boolean;
    clearAfterPublish?: boolean;
  }
): Promise<{
  ok: boolean;
  publication: GeneratedPublication;
  fileBase64: string;
  mime: string;
  filename: string;
  emailsSent: number;
  emailsFailed: number;
  recordings: CollectedRecording[];
}> {
  return request(tenantId, token, '/publications/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function downloadPublicationBlob(
  tenantId: string,
  token: string,
  pubId: string,
  format: 'pdf' | 'word',
  fallbackTitle: string
): Promise<void> {
  const url = `${getBaseApiUrl(tenantId)}/publications/${encodeURIComponent(pubId.trim())}/download?format=${format}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token.trim()}`,
    },
  });
  if (!response.ok) {
    throw new ApiError('הורדת המסמך נכשלה.', response.status);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const ext = format === 'word' ? 'docx' : 'pdf';
  a.href = objectUrl;
  a.download = `${fallbackTitle.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 48) || 'document'}.${ext}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

export async function deletePublication(
  tenantId: string,
  token: string,
  pubId: string,
  ext?: string
): Promise<{ ok: boolean; publications: GeneratedPublication[] }> {
  const query = ext ? `?ext=${encodeURIComponent(ext.trim())}` : '';
  return request<{ ok: boolean; publications: GeneratedPublication[] }>(
    tenantId,
    token,
    `/publications/${encodeURIComponent(pubId.trim())}${query}`,
    { method: 'DELETE' }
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

export async function saveSuperAdminApiKey(
  password: string,
  managerCode: string,
  keyItem: Omit<SuperAdminApiKeyItem, 'id' | 'createdAt'> & { id?: string }
): Promise<{ ok: boolean; apiKeys: SuperAdminApiKeyItem[]; message: string }> {
  const response = await fetch('/api/super-admin/api-keys', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-super-password': password.trim(),
      'x-super-code': managerCode.trim(),
    },
    body: JSON.stringify({
      password: password.trim(),
      managerCode: managerCode.trim(),
      keyItem,
      item: keyItem,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data?.error || 'שמירת המפתח נכשלה.', response.status);
  }
  return data as { ok: boolean; apiKeys: SuperAdminApiKeyItem[]; message: string };
}

export async function deleteSuperAdminApiKey(
  password: string,
  managerCode: string,
  keyId: string
): Promise<{ ok: boolean; apiKeys: SuperAdminApiKeyItem[]; message: string }> {
  const response = await fetch(`/api/super-admin/api-keys/${encodeURIComponent(keyId)}`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      'x-super-password': password.trim(),
      'x-super-code': managerCode.trim(),
    },
    body: JSON.stringify({
      password: password.trim(),
      managerCode: managerCode.trim(),
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data?.error || 'מחיקת המפתח נכשלה.', response.status);
  }
  return data as { ok: boolean; apiKeys: SuperAdminApiKeyItem[]; message: string };
}

export async function verifySuperAdminApiKeys(
  password: string,
  managerCode: string
): Promise<{
  ok: boolean;
  results: VaultKeyVerificationResult[];
  summary: VaultCapabilitiesSummary;
}> {
  const response = await fetch('/api/super-admin/verify-keys', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-super-password': password.trim(),
      'x-super-code': managerCode.trim(),
    },
    body: JSON.stringify({
      password: password.trim(),
      managerCode: managerCode.trim(),
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data?.error || 'בדיקת המפתחות נכשלה.', response.status);
  }
  return data as {
    ok: boolean;
    results: VaultKeyVerificationResult[];
    summary: VaultCapabilitiesSummary;
  };
}

export async function createSuperAdminSystem(
  password: string,
  managerCode: string,
  payload: {
    yemotNumber: string;
    yemotPassword?: string;
    name?: string;
    yemotChatExt?: string;
    yemotAdminExt?: string;
    dailyCallLimit?: number;
    roleMode: 'manager_choice' | 'locked';
    lockedRole?: RoleType;
    lockedFields: LockableSettingKey[];
    notes?: string;
  }
): Promise<{ ok: boolean; id: string; message: string }> {
  const response = await fetch('/api/super-admin/systems', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-super-password': password.trim(),
      'x-super-code': managerCode.trim(),
    },
    body: JSON.stringify({
      password: password.trim(),
      managerCode: managerCode.trim(),
      ...payload,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data?.error || 'פתיחת המערכת החדשה נכשלה.', response.status);
  }
  return data as { ok: boolean; id: string; message: string };
}

export async function updateSuperAdminGovernance(
  password: string,
  managerCode: string,
  targetId: string,
  payload: {
    authorized?: boolean;
    roleMode?: 'manager_choice' | 'locked';
    lockedRole?: RoleType;
    lockedFields?: LockableSettingKey[];
    notes?: string;
    name?: string;
    yemotPassword?: string;
    dailyCallLimit?: number;
  }
): Promise<{ ok: boolean; governance: TenantGovernance; message: string }> {
  const response = await fetch(
    `/api/super-admin/systems/${encodeURIComponent(targetId.trim())}/governance`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-super-password': password.trim(),
        'x-super-code': managerCode.trim(),
      },
      body: JSON.stringify({
        password: password.trim(),
        managerCode: managerCode.trim(),
        ...payload,
      }),
    }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data?.error || 'עדכון הרשאות המערכת נכשל.', response.status);
  }
  return data as { ok: boolean; governance: TenantGovernance; message: string };
}

export async function deleteSuperAdminSystem(
  password: string,
  managerCode: string,
  targetId: string
): Promise<{ ok: boolean; message: string }> {
  const response = await fetch(
    `/api/super-admin/systems/${encodeURIComponent(targetId.trim())}`,
    {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'x-super-password': password.trim(),
        'x-super-code': managerCode.trim(),
      },
      body: JSON.stringify({
        password: password.trim(),
        managerCode: managerCode.trim(),
      }),
    }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data?.error || 'הסרת המערכת נכשלה.', response.status);
  }
  return data as { ok: boolean; message: string };
}

export async function saveSuperAdminGlobalPolicy(
  password: string,
  managerCode: string,
  policy: Partial<GlobalSuperAdminPolicy>
): Promise<{ ok: boolean; globalPolicy: GlobalSuperAdminPolicy; message: string }> {
  const response = await fetch('/api/super-admin/global-policy', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-super-password': password.trim(),
      'x-super-code': managerCode.trim(),
    },
    body: JSON.stringify({
      password: password.trim(),
      managerCode: managerCode.trim(),
      ...policy,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data?.error || 'שמירת המדיניות הגלובלית נכשלה.', response.status);
  }
  return data as { ok: boolean; globalPolicy: GlobalSuperAdminPolicy; message: string };
}




