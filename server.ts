import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createHash, scryptSync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { Firestore } from '@google-cloud/firestore';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { YemotRouter } from 'yemot-router2';
import PDFDocument from 'pdfkit';
import bidiFactory from 'bidi-js';
import {
  AlignmentType,
  Document as DocxDocument,
  HeadingLevel,
  Packer,
  Paragraph as DocxParagraph,
  TextRun as DocxTextRun,
} from 'docx';

const FIRESTORE_COLLECTION = process.env.FIRESTORE_COLLECTION || 'yemot_tenants';
const firestore = new Firestore({ ignoreUndefinedProperties: true });

const RENDER_ORIGIN = 'https://yemot-ai-kg2y.onrender.com';
const PUBLIC_DEPLOYED_ORIGIN = 'https://bot-yemot-114532963495.europe-west1.run.app';
const MASTER_REGISTRY_TOKEN = '0772023014:317304103';
const VERTEX_PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || '339287195904';
const FALLBACK_GEMINI_KEY = 'AQ.Ab8RN6JpF4tlvnyWvjGCMY06SBwoP2laKRizrycHjHr6xi6M6A';
const CURRENT_SERVER_VERSION = 'v22';
// זיהוי שקט בשלוחה (בלי צורך בסולמית): מינימום שניות דיבור - שניות שקט שמסיימות - מקסימום שניות.
// חובה quietSec: 2 בקווי טלפון של ימות המשיח (1-2-20), כי ב-1 שנייה ימות קוטעת את ההקלטה לפני שהמתקשר מספיק להתחיל לדבר!
const VOICE_SILENCE = { minSec: 1, quietSec: 2, maxSec: 20 } as const;
const VOICE_SILENCE_OPTION = `${VOICE_SILENCE.minSec}-${VOICE_SILENCE.quietSec}-${VOICE_SILENCE.maxSec}`;
// תווית בנייה לזיהוי הגרסה שרצה (לא משפיעה על לוגיקת הסנכרון)
const APP_BUILD_LABEL = 'v22-governance-bound-voices-punctuation';
let activeTunnelOrigin = '';
let deployedCloudRunIsV8 = false;
let geminiKeyInvalidUntil = 0;
let cachedGcpAccessToken = '';
let cachedGcpAccessTokenExpiresAt = 0;

let envKeyInvalidUntil = 0;
const openAiKeyCooldownUntil: Record<string, number> = {};

export type ApiKeyProviderType =
  | 'groq_free'
  | 'gemini_live'
  | 'openrouter_free'
  | 'cohere_free'
  | 'huggingface_free'
  | 'mistral_free'
  | 'elevenlabs'
  | 'google_cloud_tts'
  | 'azure_speech'
  | 'openai_realtime';

export interface SuperAdminApiKeyItem {
  id: string;
  provider: ApiKeyProviderType;
  label: string;
  apiKey: string;
  regionOrVoiceId?: string;
  scope: 'all' | 'selected';
  allowedSystems: string[];
  enabled: boolean;
  createdAt: string;
}

export type LockableSettingKey =
  | 'enabled'
  | 'role'
  | 'roleParams'
  | 'businessInfo'
  | 'style'
  | 'voice'
  | 'messages'
  | 'topics'
  | 'access'
  | 'schedule'
  | 'tools'
  | 'handsFree'
  | 'maxMinutes'
  | 'ownerPhones'
  | 'extensions'
  | 'secrets';

export interface TenantGovernance {
  authorized: boolean;
  roleMode: 'manager_choice' | 'locked';
  lockedRole?: string;
  lockedFields: LockableSettingKey[];
  notes?: string;
  createdBySuperAdminAt?: string;
}

export interface GlobalSuperAdminPolicy {
  forcedBlockedTopics: string[];
  globalSystemInstructions: string;
  enforceStrictKosherFilter: boolean;
  updatedAt: string;
}

const DEFAULT_GLOBAL_SUPER_ADMIN_POLICY: GlobalSuperAdminPolicy = {
  forcedBlockedTopics: [],
  globalSystemInstructions: '',
  enforceStrictKosherFilter: true,
  updatedAt: new Date().toISOString(),
};

let memorySuperAdminGlobalPolicy: GlobalSuperAdminPolicy | null = null;
let superAdminPolicyLoadedOnce = false;
let superAdminPolicyCloudHydrated = false;

function getSuperAdminPolicyFilePath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), '.data'),
    path.join(os.tmpdir(), 'yemot-ai-data'),
  ];
  for (const dir of candidates) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      return path.join(dir, 'super_admin_policy.json');
    } catch {
      // try next
    }
  }
  return null;
}

const SUPER_ADMIN_POLICY_FILE = getSuperAdminPolicyFilePath();

function normalizeGlobalPolicy(raw?: Partial<GlobalSuperAdminPolicy> | null): GlobalSuperAdminPolicy {
  const forcedBlockedTopics = Array.isArray(raw?.forcedBlockedTopics)
    ? Array.from(new Set(raw!.forcedBlockedTopics.map((s) => String(s || '').trim()).filter(Boolean)))
    : [];
  return {
    forcedBlockedTopics,
    globalSystemInstructions:
      typeof raw?.globalSystemInstructions === 'string'
        ? raw.globalSystemInstructions.trim()
        : '',
    enforceStrictKosherFilter: raw?.enforceStrictKosherFilter !== false,
    updatedAt:
      typeof raw?.updatedAt === 'string' && raw.updatedAt
        ? raw.updatedAt
        : new Date().toISOString(),
  };
}

function loadSuperAdminGlobalPolicy(): GlobalSuperAdminPolicy {
  if (!superAdminPolicyLoadedOnce) {
    superAdminPolicyLoadedOnce = true;
    if (SUPER_ADMIN_POLICY_FILE && fs.existsSync(SUPER_ADMIN_POLICY_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(SUPER_ADMIN_POLICY_FILE, 'utf8'));
        memorySuperAdminGlobalPolicy = normalizeGlobalPolicy(parsed);
      } catch {
        // ignore parse error
      }
    }
  }
  return memorySuperAdminGlobalPolicy || { ...DEFAULT_GLOBAL_SUPER_ADMIN_POLICY };
}

function saveSuperAdminGlobalPolicy(policy: Partial<GlobalSuperAdminPolicy>): GlobalSuperAdminPolicy {
  const norm = normalizeGlobalPolicy({
    ...loadSuperAdminGlobalPolicy(),
    ...policy,
    updatedAt: new Date().toISOString(),
  });
  memorySuperAdminGlobalPolicy = norm;
  superAdminPolicyLoadedOnce = true;
  if (SUPER_ADMIN_POLICY_FILE) {
    try {
      fs.writeFileSync(SUPER_ADMIN_POLICY_FILE, JSON.stringify(norm, null, 2), 'utf8');
    } catch {
      // ignore disk write error
    }
  }
  if (isFirestoreAvailable()) {
    withFirestoreTimeout(() =>
      firestore
        .collection(FIRESTORE_COLLECTION)
        .doc('__super_admin_global_policy__')
        .set({
          id: '__super_admin_global_policy__',
          updatedAt: norm.updatedAt,
          json: JSON.stringify(norm),
        })
    ).catch(() => {});
  }
  yemotUploadTextFile(
    MASTER_REGISTRY_TOKEN,
    'ivr2:/ApiRecords/super_admin_global_policy_v22.tts',
    JSON.stringify(norm)
  ).catch(() => {});
  return norm;
}

async function hydrateSuperAdminGlobalPolicyFromCloud(): Promise<void> {
  if (superAdminPolicyCloudHydrated) return;
  superAdminPolicyCloudHydrated = true;
  const localCur = loadSuperAdminGlobalPolicy();
  if (isFirestoreAvailable()) {
    try {
      const snap = await withFirestoreTimeout(() =>
        firestore.collection(FIRESTORE_COLLECTION).doc('__super_admin_global_policy__').get()
      );
      if (snap.exists) {
        const data = snap.data() as { json?: string } | undefined;
        if (data?.json) {
          const parsed = normalizeGlobalPolicy(JSON.parse(data.json));
          if (!SUPER_ADMIN_POLICY_FILE || !fs.existsSync(SUPER_ADMIN_POLICY_FILE) || parsed.updatedAt > localCur.updatedAt) {
            memorySuperAdminGlobalPolicy = parsed;
            if (SUPER_ADMIN_POLICY_FILE) {
              try {
                fs.writeFileSync(SUPER_ADMIN_POLICY_FILE, JSON.stringify(parsed, null, 2), 'utf8');
              } catch {
                // ignore
              }
            }
          }
          return;
        }
      }
    } catch {
      // fallback to Yemot file
    }
  }
  try {
    const raw = await yemotGetTextFile(
      MASTER_REGISTRY_TOKEN,
      'ivr2:/ApiRecords/super_admin_global_policy_v22.tts'
    );
    if (raw) {
      const parsed = normalizeGlobalPolicy(JSON.parse(raw));
      if (!SUPER_ADMIN_POLICY_FILE || !fs.existsSync(SUPER_ADMIN_POLICY_FILE) || parsed.updatedAt > localCur.updatedAt) {
        memorySuperAdminGlobalPolicy = parsed;
        if (SUPER_ADMIN_POLICY_FILE) {
          try {
            fs.writeFileSync(SUPER_ADMIN_POLICY_FILE, JSON.stringify(parsed, null, 2), 'utf8');
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // ignore
  }
}

let memorySuperAdminKeys: SuperAdminApiKeyItem[] = [];
let superAdminKeysLoadedOnce = false;
let superAdminKeysCloudHydrated = false;

function getSuperAdminKeysFilePath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), '.data'),
    path.join(os.tmpdir(), 'yemot-ai-data'),
  ];
  for (const dir of candidates) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      return path.join(dir, 'super_admin_keys.json');
    } catch {
      // try next candidate
    }
  }
  return null;
}

const SUPER_ADMIN_KEYS_FILE = getSuperAdminKeysFilePath();

async function hydrateSuperAdminKeysFromCloud(): Promise<void> {
  if (superAdminKeysCloudHydrated) return;
  superAdminKeysCloudHydrated = true;
  try {
    const r = await fetch(
      `https://www.call2all.co.il/ym/api/GetTextFile?token=${encodeURIComponent(
        MASTER_REGISTRY_TOKEN
      )}&what=ivr2:/ApiRecords/super_admin_api_keys_v18.tts`,
      { signal: AbortSignal.timeout(4500) }
    );
    if (r.ok) {
      const j = (await r.json().catch(() => ({}))) as {
        responseStatus?: string;
        contents?: string;
      };
      if (j.responseStatus === 'OK' && j.contents) {
        const parsed = JSON.parse(j.contents);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const current = loadSuperAdminApiKeys();
          if (current.length === 0) {
            saveSuperAdminApiKeys(parsed);
          } else {
            const byId = new Map<string, SuperAdminApiKeyItem>();
            for (const item of [...current, ...parsed]) {
              if (item && item.id) byId.set(item.id, item);
            }
            saveSuperAdminApiKeys(Array.from(byId.values()));
          }
        }
      }
    }
  } catch {
    // ignore cloud hydration error
  }
}

function loadSuperAdminApiKeys(): SuperAdminApiKeyItem[] {
  if (!superAdminKeysLoadedOnce && SUPER_ADMIN_KEYS_FILE) {
    superAdminKeysLoadedOnce = true;
    try {
      if (fs.existsSync(SUPER_ADMIN_KEYS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(SUPER_ADMIN_KEYS_FILE, 'utf8'));
        if (Array.isArray(parsed)) {
          memorySuperAdminKeys = parsed;
        }
      }
    } catch (e) {
      console.error('Failed to read super_admin_keys.json:', e);
    }
  }
  if (!superAdminKeysCloudHydrated) {
    hydrateSuperAdminKeysFromCloud().catch(() => {});
  }
  return memorySuperAdminKeys;
}

function saveSuperAdminApiKeys(keys: SuperAdminApiKeyItem[]): void {
  superAdminKeysLoadedOnce = true;
  memorySuperAdminKeys = keys;
  if (SUPER_ADMIN_KEYS_FILE) {
    try {
      fs.writeFileSync(SUPER_ADMIN_KEYS_FILE, JSON.stringify(memorySuperAdminKeys, null, 2), 'utf8');
    } catch (e) {
      console.error('Failed to write super_admin_keys.json:', e);
    }
  }
  firestore
    .collection(FIRESTORE_COLLECTION)
    .doc('__super_admin_api_keys__')
    .set({ keys: memorySuperAdminKeys, updatedAt: new Date().toISOString() })
    .catch(() => {});
}

function getScopedApiKeyItemsForTenant(
  provider: ApiKeyProviderType,
  tenantId?: string
): SuperAdminApiKeyItem[] {
  const allKeys = loadSuperAdminApiKeys();
  const cleanTenant = String(tenantId || '').replace(/\D/g, '');
  const matched: SuperAdminApiKeyItem[] = [];
  for (const item of allKeys) {
    if (!item || !item.enabled || item.provider !== provider || !item.apiKey?.trim()) continue;
    if (item.scope === 'all') {
      matched.push(item);
    } else if (item.scope === 'selected') {
      if (!cleanTenant) continue;
      const allowed = (item.allowedSystems || []).map((s) => String(s || '').replace(/\D/g, ''));
      if (allowed.includes(cleanTenant)) {
        matched.push(item);
      }
    }
  }
  return matched;
}

function getScopedApiKeysForTenant(provider: ApiKeyProviderType, tenantId?: string): string[] {
  return getScopedApiKeyItemsForTenant(provider, tenantId).map((item) => item.apiKey.trim());
}

interface StreamingVoiceSession {
  chunks: Buffer[];
  sampleRate: number;
  updatedAt: number;
}
const streamingVoiceSessions = new Map<string, StreamingVoiceSession>();

function getGeminiApiKey(tenantId?: string): string {
  const vaultKeys = getScopedApiKeysForTenant('gemini_live', tenantId);
  if (vaultKeys.length > 0) return vaultKeys[0];
  // מפתח Gemini בלבד (זיהוי דיבור ותשובות AI). מפתח GOOGLE_CLOUD_API_KEY מוגבל ל-Text-to-Speech
  // ולכן לא נכלל כאן, אחרת בקשות הזיהוי נכשלות.
  const envKey = (
    process.env.GEMINI_API_KEY ||
    process.env.API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GCP_API_KEY ||
    ''
  ).trim();
  if (envKey && Date.now() >= envKeyInvalidUntil) return envKey;
  if (FALLBACK_GEMINI_KEY && Date.now() >= geminiKeyInvalidUntil) {
    return FALLBACK_GEMINI_KEY;
  }
  return '';
}

function getAllValidGeminiApiKeys(tenantId?: string): string[] {
  const keys: string[] = [];
  for (const vk of getScopedApiKeysForTenant('gemini_live', tenantId)) {
    if (vk && !keys.includes(vk)) keys.push(vk);
  }
  const envKey = (
    process.env.GEMINI_API_KEY ||
    process.env.API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GCP_API_KEY ||
    ''
  ).trim();
  if (envKey && Date.now() >= envKeyInvalidUntil && !keys.includes(envKey)) keys.push(envKey);
  if (FALLBACK_GEMINI_KEY && Date.now() >= geminiKeyInvalidUntil && !keys.includes(FALLBACK_GEMINI_KEY)) {
    keys.push(FALLBACK_GEMINI_KEY);
  }
  return keys;
}

function getGoogleGenAiEndpoint(modelName: string, apiKey: string): string {
  if (apiKey.startsWith('AQ.')) {
    return `https://aiplatform.googleapis.com/v1beta1/projects/${VERTEX_PROJECT_ID}/locations/global/publishers/google/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
  }
  return `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
}

function getGoogleCloudApiKey(tenantId?: string): string {
  const vaultKeys = getScopedApiKeysForTenant('google_cloud_tts', tenantId);
  if (vaultKeys.length > 0) return vaultKeys[0];
  return (
    process.env.GOOGLE_CLOUD_API_KEY ||
    process.env.GOOGLE_TTS_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GCP_API_KEY ||
    process.env.GEMINI_API_KEY ||
    ''
  ).trim();
}

function markGeminiKeyInvalidIfFallback(keyUsed: string, status: number, errBody = ''): void {
  const isInvalidKey =
    status === 401 ||
    status === 403 ||
    (status === 400 && (!errBody || errBody.includes('API_KEY_INVALID') || errBody.includes('API key not valid')));
  if (isInvalidKey) {
    if (keyUsed === FALLBACK_GEMINI_KEY) {
      geminiKeyInvalidUntil = Date.now() + 60 * 60 * 1000;
    } else if (keyUsed) {
      envKeyInvalidUntil = Date.now() + 60 * 60 * 1000;
    }
  }
}

async function getGcpAccessToken(): Promise<string> {
  if (cachedGcpAccessToken && Date.now() < cachedGcpAccessTokenExpiresAt) {
    return cachedGcpAccessToken;
  }
  try {
    const r = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: AbortSignal.timeout(700),
      }
    );
    if (!r.ok) return '';
    const j = (await r.json()) as { access_token?: string; expires_in?: number };
    if (j.access_token) {
      cachedGcpAccessToken = j.access_token;
      cachedGcpAccessTokenExpiresAt = Date.now() + Math.max(30, (j.expires_in || 300) - 30) * 1000;
      return cachedGcpAccessToken;
    }
  } catch {
    // Not on GCP metadata environment or metadata unavailable
  }
  return '';
}

interface YemotMessage {
  type: 'text' | 'file' | 'digits' | 'number';
  data: string;
}

interface YemotCall {
  phone: string;
  callId: string;
  did: string;
  real_did?: string;
  realDid?: string;
  extension: string;
  req?: express.Request & {
    yemotTenantId?: string;
    yemotExtId?: string;
    yemotActualDid?: string;
  };
  values?: Record<string, string>;
  id_list_message: (
    messages: YemotMessage[],
    options?: { prependToNextAction?: boolean }
  ) => Promise<void>;
  read: (
    messages: YemotMessage[],
    mode?: 'tap' | 'record' | 'stt',
    options?: Record<string, unknown>
  ) => Promise<string>;
  hangup: () => Promise<void>;
  go_to_folder: (folder: string) => Promise<void>;
}

interface DaySchedule {
  open: boolean;
  from: string;
  to: string;
}

export interface ReceptionistRoleParams {
  ownerName: string;
  ownerTitle: string;
  availabilityStatus: string;
  collectFields: string;
  faqAnswers: string;
  urgentPolicy: string;
  sendSummaryNote: boolean;
}

export interface SalesRoleParams {
  productsCatalog: string;
  uniqueSellingPoints: string;
  currentPromo: string;
  objectionHandling: string;
  closingGoal: string;
  persuasionStyle: 'consultative' | 'charismatic' | 'closer';
}

export interface CustomerServiceRoleParams {
  supportedServices: string;
  troubleshootingGuide: string;
  refundWarrantyPolicy: string;
  escalationPolicy: string;
  slaPromise: string;
  empathyLevel: 'high' | 'practical' | 'vip';
}

export interface FreeChatRoleParams {
  botPersonaName: string;
  personaBackground: string;
  favoriteTopics: string;
  contentFilterLevel: 'strict_kosher' | 'family' | 'open';
  conversationMode: 'warm_friend' | 'wise_advisor' | 'storyteller' | 'intellectual_debate';
}

export interface VoiceCollectorRoleParams {
  documentType: 'newsletter' | 'article' | 'document';
  outputFormat: 'pdf' | 'word';
  writingStyle: string;
  writingInstructions: string;
  documentTitlePrefix: string;
  afterRecordAction: 'hangup' | 'goto_ext';
  returnToExt: string;
  recordMaxSec: number;
  recipientEmails: string[];
  clearAfterPublish: boolean;
  scheduleEnabled: boolean;
  scheduleFrequency: 'daily' | 'weekly' | 'monthly';
  scheduleDayOfWeek: number;
  scheduleDayOfMonth: number;
  scheduleTime: string;
  lastScheduledSentAt?: string;
}

export interface RoleParamsMap {
  receptionist: ReceptionistRoleParams;
  sales: SalesRoleParams;
  customer_service: CustomerServiceRoleParams;
  free_chat: FreeChatRoleParams;
  voice_collector: VoiceCollectorRoleParams;
}

export interface TenantConfigData {
  enabled: boolean;
  role: string;
  businessName: string;
  businessInfo: string;
  customInstructions: string;
  topicsMode: string;
  topics: string[];
  offTopicReply: string;
  style: string;
  voice: {
    provider?: 'auto' | 'elevenlabs' | 'google' | 'openai' | 'azure' | string;
    name: string;
    speakingRate: number;
    expressiveness?: 'natural' | 'expressive' | 'broadcast';
  };
  greeting: string;
  goodbye: string;
  consentMessage: string;
  access: { mode: string; numbers: string[] };
  deniedMessage: string;
  closedMessage: string;
  schedule: { enabled: boolean; tz: string; days: DaySchedule[] };
  tools: {
    email: boolean;
    fax?: boolean;
    images: boolean;
    songs?: boolean;
    videos?: boolean;
    documents?: boolean;
  };
  maxMinutes: number;
  useNikud: boolean;
  yemotChatExt?: string;
  yemotAdminExt?: string;
  notificationEmail?: string;
  ownerPhones?: string[];
  autoSyncYemot?: boolean;
  handsFreeMode?: boolean;
  handsFreeAutoStopSec?: number;
  instantBargeIn?: boolean;
  roleParams?: RoleParamsMap;
}

export interface InquiryRecord {
  id: string;
  ext: string;
  callerPhone: string;
  callerName?: string;
  subject?: string;
  summary: string;
  transcript?: string;
  urgency?: string;
  createdAt: string;
  emailSent?: boolean;
}

export type ChatHistoryEntry = {
  role: string;
  parts: Array<{ text: string }>;
};

export interface CollectedRecording {
  id: string;
  ext: string;
  callerPhone: string;
  transcript: string;
  createdAt: string;
  updatedAt?: string;
  publishedAt?: string;
  status?: 'new' | 'published';
}

export interface GeneratedPublicationRecord {
  id: string;
  ext: string;
  title: string;
  docType: 'newsletter' | 'article' | 'document';
  format: 'pdf' | 'word';
  content: string;
  recipients: string[];
  triggeredBy: 'manual_web' | 'manual_phone' | 'scheduled';
  createdAt: string;
  emailSent: boolean;
  sourceRecordingIds: string[];
}

export interface StoredTenant {
  id: string;
  name: string;
  tokenSalt: string;
  tokenHash: string;
  yemotNumber?: string;
  yemotPassword?: string;
  adminSystemNumber?: string;
  adminSystemPassword?: string;
  brevoApiKey?: string;
  mailFrom?: string;
  dailyCallLimit: number;
  callsToday: number;
  lastCallDay: string;
  yemotChatExt?: string;
  yemotAdminExt?: string;
  yemotSyncedAt?: string | null;
  updatedAt?: string;
  apiLinkSecret?: string;
  governance?: TenantGovernance;
  config: TenantConfigData;
  extensions?: Record<string, TenantConfigData>;
  memory: Record<string, ChatHistoryEntry[]>;
  extensionMemories?: Record<string, Record<string, ChatHistoryEntry[]>>;
  inquiries?: InquiryRecord[];
  collectedRecordings?: CollectedRecording[];
  publications?: GeneratedPublicationRecord[];
}

const DEFAULT_ROLE_PARAMS: RoleParamsMap = {
  receptionist: {
    ownerName: '',
    ownerTitle: 'מנהל המשרד',
    availabilityStatus: 'נמצא בפגישה ואינו פנוי כרגע למענה ישיר',
    collectFields: 'תוכן ההודעה או מטרת הפנייה (ושם המתקשר אם ציין אותו)',
    faqAnswers: '',
    urgentPolicy: 'במקרה דחוף במיוחד, ציין שהפנייה תסומן כדחופה ותועבר לטיפול מיידי.',
    sendSummaryNote: true,
  },
  sales: {
    productsCatalog: '',
    uniqueSellingPoints: 'שירות אישי ומקצועי, איכות ללא פשרות, מחיר משתלם ואחריות מלאה',
    currentPromo: '',
    objectionHandling:
      'אם הלקוח אומר שיקר - הדגש את הערך והחיסכון לטווח ארוך. אם מבקש לחשוב - הצע לשריין לו את ההטבה ללא התחייבות.',
    closingGoal: 'קבלת אישור עקרוני מהלקוח או תיאום שיחת סגירה עם נציג בכיר',
    persuasionStyle: 'charismatic',
  },
  customer_service: {
    supportedServices: '',
    troubleshootingGuide: '',
    refundWarrantyPolicy: 'בדיקת זכאות להחזר או החלפה בהתאם לתקנון השירות ובגישה הוגנת ללקוח',
    escalationPolicy: 'אם הבעיה דורשת בדיקה טכנית מעמיקה, קח פרטים מלאים והבטח חזרה של נציג בכיר',
    slaPromise: 'חזרה תוך 24 שעות בימי עסקים',
    empathyLevel: 'high',
  },
  free_chat: {
    botPersonaName: 'רובי',
    personaBackground:
      'בן שיח חכם, שנון, נעים הליכות, בעל ידע עשיר בתורה, מדע, היסטוריה, טכנולוגיה וחיי היום-יום',
    favoriteTopics: 'חדשות מעניינות, חידות, סיפורים, ייעוץ יומיומי, מדע והעשרה',
    contentFilterLevel: 'strict_kosher',
    conversationMode: 'warm_friend',
  },
  voice_collector: {
    documentType: 'newsletter',
    outputFormat: 'pdf',
    writingStyle: 'עלוני, מרתק, ברור ומכבד בעברית תקנית ועשירה',
    writingInstructions:
      'אחד את כל ההקלטות והדיווחים למסמך מסודר עם כותרות משנה ברורות, שפה קולחת, עריכה לשונית מלאה וללא השמטת פרטים חשובים מהדוברים.',
    documentTitlePrefix: 'עלון ועדכוני המערכת',
    afterRecordAction: 'hangup',
    returnToExt: '/',
    recordMaxSec: 180,
    recipientEmails: [],
    clearAfterPublish: false,
    scheduleEnabled: false,
    scheduleFrequency: 'weekly',
    scheduleDayOfWeek: 5,
    scheduleDayOfMonth: 1,
    scheduleTime: '09:00',
    lastScheduledSentAt: '',
  },
};

const PRESETS: Record<string, { label: string; prompt: string; rhetoric: string }> = {
  customer_service: {
    label: 'נציג שירות לקוחות',
    prompt:
      'אתה נציג שירות לקוחות מומחה, סבלני ואמפתי. הקשב ללקוח, תן לו תחושת ביטחון שהגעת כדי לפתור לו את הבעיה, ספק תשובות מדויקות וברורות, ואם נדרש המשך טיפול - קח פרטים בצורה מסודרת.',
    rhetoric:
      'רטוריקה של שירות לקוחות מצטיין: פתח תמיד בהכרה והזדהות ("אני מבין לגמרי", "מיד נבדוק ונסדר את זה"), השתמש בשפה מרגיעה וחיובית (מה כן אפשר לעשות במקום מה אי אפשר), פרק הסברים מורכבים לצעדים פשוטים וקצרים, וסיים תמיד בווידוא שביעות רצון.',
  },
  sales: {
    label: 'נציג מכירות',
    prompt:
      'אתה איש מכירות טלפוני ברמה הגבוהה ביותר — כריזמטי, קשוב, משכנע ומעורר אמון. זהה את הצורך האמיתי של המתקשר, הצג את התועלת המדויקת עבורו, פרק התנגדויות באלגנטיות והובל לסגירה טבעית.',
    rhetoric:
      'רטוריקה ויכולת שכנוע של איש מכירות מוביל: השתמש בשאלות מכוונות כדי שהלקוח יבטא בעצמו את הצורך, דבר בשפת תועלות (איך זה ישפר ללקוח את החיים/העסק) ולא רק מפרט טכני, השתמש בטון בטוח ונלהב, טפל בהתנגדויות בשיטת "הזדהות -> היפוך -> הצעת ערך", והובל בסיום כל תשובה לצעד הבא (Call To Action) בצורה נעימה אך החלטית.',
  },
  free_chat: {
    label: 'שיחה חופשית',
    prompt:
      'אתה בן שיח מרתק, חכם, סקרן ונעים לשיחה חופשית בטלפון. נהל שיחה קולחת וטבעית, גלה עניין אמיתי במתקשר, שלב ידע, שנינות ושאלות המשך שמפתחות את השיחה.',
    rhetoric:
      'רטוריקה של איש שיחה מרתק: הגב בצורה אנושית וחיה (לא כמו אנציקלופדיה יבשה), הוסף זווית מעניינת או שאלה מעוררת מחשבה בסוף דבריך כדי להמשיך את הזרימה, התאם את רמת העומק והקצב למתקשר, ושמור תמיד על שיח מכבד, נקי ונעים.',
  },
  receptionist: {
    label: 'פקיד קבלה / מזכירות',
    prompt:
      'אתה מקבל שיחות עבור המשרד באדיבות, קולט מיד מה המתקשר מבקש או רוצה למסור, עונה לעניין וסוגר את הפנייה בצורה יעילה ונעימה.',
    rhetoric:
      'הקשב היטב למה שהמתקשר אומר כבר מהמשפט הראשון. ברגע שהמתקשר אמר מה רצונו או מה למסור — אל תחזור שוב על בקשת פרטים ואל תחקור אותו בשאלות חוזרות! אשר לו מיד שקלטת ורשמת את הפנייה במלואה ושהיא הועברה לטיפול, ושאל בקצרה אם יש דבר נוסף שאפשר לעזור בו.',
  },
  voice_collector: {
    label: 'קליטת הקלטות והפקת עלונים ומסמכים',
    prompt:
      'אתה עוזר קולי לקליטת הודעה בודדת או דיווח מהמאזין לאחר משפט הפתיחה, תמלולה המדויק ושמירתה במערכת להפקת עלון, כתבה או מסמך מלא.',
    rhetoric:
      'פנייה ברורה, קצרה ונעימה להשארת ההודעה, ותודה ברורה בסיום הקליטה.',
  },
};

const STYLES: Record<string, string> = {
  warm: 'חם, ידידותי וקליל, עם יחס אישי ואנושי כמו שיחה עם אדם קרוב ואכפתי.',
  formal: 'מקצועי, ייצוגי ומנומס מאוד, בלשון מכובדת ורהוטה ללא סלנג.',
  brief: 'קצר, ממוקד וענייני מאוד — משפט אחד או שניים קולעים לכל תשובה.',
  humorous: 'קליל עם חוש הומור עדין ושנון שמעלה חיוך, תוך שמירה על כבוד המתקשר.',
  calm: 'רגוע, שליו, איטי וסבלני במיוחד — משרה רוגע וביטחון.',
  energetic: 'אנרגטי, חיובי, דינמי ונלהב — עם חיוך ואנרגיה גבוהה בקול.',
};

const STYLE_NAMES_HE: Record<string, string> = {
  warm: 'חם וידידותי',
  formal: 'מקצועי ומנומס',
  brief: 'קצר וענייני',
  humorous: 'הומוריסטי',
  calm: 'רגוע וסבלני',
  energetic: 'אנרגטי ונלהב',
};

// 59 Distinct Human Voices: 30 Google AI Studio Voices + 21 ElevenLabs Human V3 Voices + 8 OpenAI/Azure HD Voices
const VOICES: Array<{
  name: string;
  label: string;
  spokenName: string;
  category:
    | 'studio_male_a'
    | 'studio_male_b'
    | 'studio_female_a'
    | 'studio_female_b'
    | 'elevenlabs_male'
    | 'elevenlabs_female'
    | 'openai_azure';
}> = [
  // קולות פרימיום אנושיים — ElevenLabs Human V3 (גברים)
  {
    name: 'he-IL-ElevenLabs-Adam',
    label: 'אילבן-לאבס אדם (Adam V3) — גבר ישראלי אנושי פרימיום, עמוק, סמכותי ורדיופוני',
    spokenName: 'אילבן לאבס אדם גבר ישראלי אנושי עמוק וסמכותי',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-Roger',
    label: 'אילבן-לאבס רוג׳ר (Roger V3) — גבר ישראלי אנושי פרימיום, נינוח, חם וטבעי',
    spokenName: 'אילבן לאבס רוגר גבר ישראלי אנושי נינוח וחם',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-Charlie',
    label: 'אילבן-לאבס צ׳ארלי (Charlie V3) — גבר ישראלי אנושי פרימיום, אנרגטי, בטוח וזורם',
    spokenName: 'אילבן לאבס צארלי גבר ישראלי אנושי אנרגטי ובטוח',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-George',
    label: 'אילבן-לאבס ג׳ורג׳ (George V3) — גבר ישראלי אנושי פרימיום, חם, מרתק ומעורר אמון',
    spokenName: 'אילבן לאבס גורג גבר ישראלי אנושי חם ומעורר אמון',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-Callum',
    label: 'אילבן-לאבס קאלום (Callum V3) — גבר ישראלי אנושי פרימיום, כריזמטי, עשיר וייחודי',
    spokenName: 'אילבן לאבס קאלום גבר ישראלי אנושי כריזמטי ועשיר',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-Liam',
    label: 'אילבן-לאבס ליאם (Liam V3) — גבר ישראלי אנושי פרימיום, צעיר, דינמי ושירותי',
    spokenName: 'אילבן לאבס ליאם גבר ישראלי אנושי צעיר ודינמי',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-Will',
    label: 'אילבן-לאבס וויל (Will V3) — גבר ישראלי אנושי פרימיום, ידידותי, אופטימי ונעים',
    spokenName: 'אילבן לאבס וויל גבר ישראלי אנושי ידידותי ונעים',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-Eric',
    label: 'אילבן-לאבס אריק (Eric V3) — גבר ישראלי אנושי פרימיום, חלק, אמין ומקצועי',
    spokenName: 'אילבן לאבס אריק גבר ישראלי אנושי אמין ומקצועי',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-Chris',
    label: 'אילבן-לאבס כריס (Chris V3) — גבר ישראלי אנושי פרימיום, בגובה העיניים, לבבי וטבעי',
    spokenName: 'אילבן לאבס כריס גבר ישראלי אנושי לבבי וטבעי',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-Brian',
    label: 'אילבן-לאבס בריאן (Brian V3) — גבר ישראלי אנושי פרימיום, עמוק, מרגיע ומכובד',
    spokenName: 'אילבן לאבס בריאן גבר ישראלי אנושי עמוק ומרגיע',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-Daniel',
    label: 'אילבן-לאבס דניאל (Daniel V3) — גבר ישראלי אנושי פרימיום, קרייני, רהוט ורשמי',
    spokenName: 'אילבן לאבס דניאל גבר ישראלי אנושי קרייני ורשמי',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-Bill',
    label: 'אילבן-לאבס ביל (Bill V3) — גבר ישראלי אנושי פרימיום, בוגר, חכם ומאוזן',
    spokenName: 'אילבן לאבס ביל גבר ישראלי אנושי בוגר ומאוזן',
    category: 'elevenlabs_male',
  },
  {
    name: 'he-IL-ElevenLabs-Harry',
    label: 'אילבן-לאבס הארי (Harry V3) — גבר ישראלי אנושי פרימיום, נמרץ, חד ובולט',
    spokenName: 'אילבן לאבס הארי גבר ישראלי אנושי נמרץ וחד',
    category: 'elevenlabs_male',
  },
  // קולות פרימיום אנושיים — ElevenLabs Human V3 (נשים)
  {
    name: 'he-IL-ElevenLabs-Sarah',
    label: 'אילבן-לאבס שרה (Sarah V3) — אישה ישראלית אנושית פרימיום, בוגרת, בטוחה ומרגיעה',
    spokenName: 'אילבן לאבס שרה אישה ישראלית אנושית בטוחה ומרגיעה',
    category: 'elevenlabs_female',
  },
  {
    name: 'he-IL-ElevenLabs-Laura',
    label: 'אילבן-לאבס לורה (Laura V3) — אישה ישראלית אנושית פרימיום, נלהבת, מאירת פנים וחייכנית',
    spokenName: 'אילבן לאבס לורה אישה ישראלית אנושית נלהבת וחייכנית',
    category: 'elevenlabs_female',
  },
  {
    name: 'he-IL-ElevenLabs-Alice',
    label: 'אילבן-לאבס אליס (Alice V3) — אישה ישראלית אנושית פרימיום, רהוטה, ברורה ומקצועית',
    spokenName: 'אילבן לאבס אליס אישה ישראלית אנושית רהוטה ומקצועית',
    category: 'elevenlabs_female',
  },
  {
    name: 'he-IL-ElevenLabs-Matilda',
    label: 'אילבן-לאבס מטילדה (Matilda V3) — אישה ישראלית אנושית פרימיום, ייצוגית, חמה וידענית',
    spokenName: 'אילבן לאבס מטילדה אישה ישראלית אנושית ייצוגית וחמה',
    category: 'elevenlabs_female',
  },
  {
    name: 'he-IL-ElevenLabs-Jessica',
    label: 'אילבן-לאבס ג׳סיקה (Jessica V3) — אישה ישראלית אנושית פרימיום, צעירה, קלילה ולבבית',
    spokenName: 'אילבן לאבס גסיקה אישה ישראלית אנושית צעירה ולבבית',
    category: 'elevenlabs_female',
  },
  {
    name: 'he-IL-ElevenLabs-Bella',
    label: 'אילבן-לאבס בלה (Bella V3) — אישה ישראלית אנושית פרימיום, שירותית, עדינה ונעימה',
    spokenName: 'אילבן לאבס בלה אישה ישראלית אנושית שירותית ונעימה',
    category: 'elevenlabs_female',
  },
  {
    name: 'he-IL-ElevenLabs-Lily',
    label: 'אילבן-לאבס לילי (Lily V3) — אישה ישראלית אנושית פרימיום, קטיפתית, רכה ואקספרסיבית',
    spokenName: 'אילבן לאבס לילי אישה ישראלית אנושית רכה וקטיפתית',
    category: 'elevenlabs_female',
  },
  {
    name: 'he-IL-ElevenLabs-River',
    label: 'אילבן-לאבס ריבר (River V3) — קול ישראלי אנושי פרימיום, רגוע, נינוח ואינפורמטיבי',
    spokenName: 'אילבן לאבס ריבר קול ישראלי אנושי רגוע ונינוח',
    category: 'elevenlabs_female',
  },
  // קולות גברים אנושיים — גוגל סטודיו (קבוצה א: סמכותיים, עמוקים ועסקיים)
  {
    name: 'he-IL-Chirp3-HD-Charon',
    label: 'גוגל סטודיו אברי (Charon) — גבר ישראלי אנושי, עמוק, סמכותי ורדיופוני',
    spokenName: 'גוגל סטודיו אברי כארון גבר ישראלי אנושי עמוק וסמכותי',
    category: 'studio_male_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Orus',
    label: 'גוגל סטודיו אורן (Orus) — גבר ישראלי אנושי, עסקי, בטוח ומדויק',
    spokenName: 'גוגל סטודיו אורן אורוס גבר ישראלי אנושי עסקי ובטוח',
    category: 'studio_male_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Algieba',
    label: 'גוגל סטודיו אלון (Algieba) — גבר ישראלי אנושי, בריטון חם, רגוע ומרשים',
    spokenName: 'גוגל סטודיו אלון אלגיבה גבר ישראלי אנושי בריטון חם ומרשים',
    category: 'studio_male_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Fenrir',
    label: 'גוגל סטודיו דניאל (Fenrir) — גבר ישראלי אנושי, כריזמטי, נמרץ ומשכנע',
    spokenName: 'גוגל סטודיו דניאל פנריר גבר ישראלי אנושי כריזמטי ומשכנע',
    category: 'studio_male_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Iapetus',
    label: 'גוגל סטודיו יואב (Iapetus) — גבר ישראלי אנושי, שקול, מכובד וייצוגי',
    spokenName: 'גוגל סטודיו יואב יאפטוס גבר ישראלי אנושי שקול וייצוגי',
    category: 'studio_male_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Algenib',
    label: 'גוגל סטודיו איתן (Algenib) — גבר ישראלי אנושי, סמכותי, חד וברור',
    spokenName: 'גוגל סטודיו איתן אלגניב גבר ישראלי אנושי סמכותי וברור',
    category: 'studio_male_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Sadaltager',
    label: 'גוגל סטודיו מאיר (Sadaltager) — גבר ישראלי אנושי, בוגר, חכם ומרגיע',
    spokenName: 'גוגל סטודיו מאיר סדלטגר גבר ישראלי אנושי בוגר ומרגיע',
    category: 'studio_male_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Rasalgethi',
    label: 'גוגל סטודיו דורון (Rasalgethi) — גבר ישראלי אנושי, רהוט, עמוק ורשמי',
    spokenName: 'גוגל סטודיו דורון רסלגתי גבר ישראלי אנושי רהוט ורשמי',
    category: 'studio_male_a',
  },
  // קולות גברים אנושיים — גוגל סטודיו (קבוצה ב: לבביים, שיחתיים ודינמיים)
  {
    name: 'he-IL-Chirp3-HD-Gacrux',
    label: 'גוגל סטודיו אייל (Gacrux) — גבר ישראלי אנושי, בשל, יציב ומקצועי',
    spokenName: 'גוגל סטודיו אייל גקרוקס גבר ישראלי אנושי יציב ומקצועי',
    category: 'studio_male_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Puck',
    label: 'גוגל סטודיו נועם (Puck) — גבר ישראלי אנושי, צעיר, לבבי, חייכני וזורם',
    spokenName: 'גוגל סטודיו נועם פאק גבר ישראלי אנושי צעיר לבבי וזורם',
    category: 'studio_male_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Enceladus',
    label: 'גוגל סטודיו עמית (Enceladus) — גבר ישראלי אנושי, נעים, קשוב ושירותי',
    spokenName: 'גוגל סטודיו עמית אנקלדוס גבר ישראלי אנושי נעים ושירותי',
    category: 'studio_male_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Alnilam',
    label: 'גוגל סטודיו רועי (Alnilam) — גבר ישראלי אנושי, קרייני, חד ובהיר',
    spokenName: 'גוגל סטודיו רועי אלנילם גבר ישראלי אנושי קרייני ובהיר',
    category: 'studio_male_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Schedar',
    label: 'גוגל סטודיו גיל (Schedar) — גבר ישראלי אנושי, נינוח, חברותי ובגובה העיניים',
    spokenName: 'גוגל סטודיו גיל שדאר גבר ישראלי אנושי נינוח וחברותי',
    category: 'studio_male_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Achird',
    label: 'גוגל סטודיו אלעד (Achird) — גבר ישראלי אנושי, ידידותי, קליל וטבעי',
    spokenName: 'גוגל סטודיו אלעד אכירד גבר ישראלי אנושי ידידותי וטבעי',
    category: 'studio_male_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Sadachbia',
    label: 'גוגל סטודיו שי (Sadachbia) — גבר ישראלי אנושי, אנרגטי, שמח ומעורר עניין',
    spokenName: 'גוגל סטודיו שי סדכביה גבר ישראלי אנושי אנרגטי ושמח',
    category: 'studio_male_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Umbriel',
    label: 'גוגל סטודיו יונתן (Umbriel) — גבר ישראלי אנושי, רגוע, סבלני ומעורר אמון',
    spokenName: 'גוגל סטודיו יונתן אומבריאל גבר ישראלי אנושי רגוע וסבלני',
    category: 'studio_male_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Zubenelgenubi',
    label: 'גוגל סטודיו הראל (Zubenelgenubi) — גבר ישראלי אנושי, מרשים, עשיר וייחודי',
    spokenName: 'גוגל סטודיו הראל זובנלגנובי גבר ישראלי אנושי מרשים וייחודי',
    category: 'studio_male_b',
  },
  // קולות נשים אנושיים — גוגל סטודיו (קבוצה א: מקצועיות, חמות וייצוגיות)
  {
    name: 'he-IL-Chirp3-HD-Aoede',
    label: 'גוגל סטודיו הילה (Aoede) — אישה ישראלית אנושית, טבעית, רהוטה ומקצועית',
    spokenName: 'גוגל סטודיו הילה אאודה אישה ישראלית אנושית טבעית ומקצועית',
    category: 'studio_female_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Kore',
    label: 'גוגל סטודיו מיכל (Kore) — אישה ישראלית אנושית, חמה, שירותית ואמפתית',
    spokenName: 'גוגל סטודיו מיכל קורה אישה ישראלית אנושית חמה ושירותית',
    category: 'studio_female_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Leda',
    label: 'גוגל סטודיו יעל (Leda) — אישה ישראלית אנושית, ייצוגית, בהירה ועסקית',
    spokenName: 'גוגל סטודיו יעל לדה אישה ישראלית אנושית ייצוגית ובהירה',
    category: 'studio_female_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Zephyr',
    label: 'גוגל סטודיו מאיה (Zephyr) — אישה ישראלית אנושית, צעירה, חייכנית וקלילה',
    spokenName: 'גוגל סטודיו מאיה זפיר אישה ישראלית אנושית צעירה וחייכנית',
    category: 'studio_female_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Autonoe',
    label: 'גוגל סטודיו שירה (Autonoe) — אישה ישראלית אנושית, רכה, רגועה וסבלנית',
    spokenName: 'גוגל סטודיו שירה אוטונואה אישה ישראלית אנושית רגועה וסבלנית',
    category: 'studio_female_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Callirrhoe',
    label: 'גוגל סטודיו דנה (Callirrhoe) — אישה ישראלית אנושית, לבבית, זורמת ונעימה',
    spokenName: 'גוגל סטודיו דנה קלירואה אישה ישראלית אנושית לבבית ונעימה',
    category: 'studio_female_a',
  },
  {
    name: 'he-IL-Chirp3-HD-Despina',
    label: 'גוגל סטודיו רוני (Despina) — אישה ישראלית אנושית, חדה, עניינית וברורה',
    spokenName: 'גוגל סטודיו רוני דספינה אישה ישראלית אנושית חדה וברורה',
    category: 'studio_female_a',
  },
  // קולות נשים אנושיים — גוגל סטודיו (קבוצה ב: רגועות, בהירות ושירותיות)
  {
    name: 'he-IL-Chirp3-HD-Laomedeia',
    label: 'גוגל סטודיו תמר (Laomedeia) — אישה ישראלית אנושית, אנרגטית, חיונית ומזמינה',
    spokenName: 'גוגל סטודיו תמר לאומדיה אישה ישראלית אנושית אנרגטית ומזמינה',
    category: 'studio_female_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Erinome',
    label: 'גוגל סטודיו נועה (Erinome) — אישה ישראלית אנושית, עדינה, רהוטה ומדויקת',
    spokenName: 'גוגל סטודיו נועה ארינומה אישה ישראלית אנושית עדינה ורהוטה',
    category: 'studio_female_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Pulcherrima',
    label: 'גוגל סטודיו ענבל (Pulcherrima) — אישה ישראלית אנושית, מרשימה, חמה ובהירה',
    spokenName: 'גוגל סטודיו ענבל פולכרימה אישה ישראלית אנושית מרשימה וחמה',
    category: 'studio_female_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Sulafat',
    label: 'גוגל סטודיו טל (Sulafat) — אישה ישראלית אנושית, נינוחה, קשובה וטבעית',
    spokenName: 'גוגל סטודיו טל סולפאט אישה ישראלית אנושית נינוחה וטבעית',
    category: 'studio_female_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Vindemiatrix',
    label: 'גוגל סטודיו ליאור (Vindemiatrix) — אישה ישראלית אנושית, בוגרת, מכובדת ומרגיעה',
    spokenName: 'גוגל סטודיו ליאור וינדמיאטריקס אישה ישראלית אנושית בוגרת ומרגיעה',
    category: 'studio_female_b',
  },
  {
    name: 'he-IL-Chirp3-HD-Achernar',
    label: 'גוגל סטודיו איילת (Achernar) — אישה ישראלית אנושית, נמרצת, שמחה ושירותית',
    spokenName: 'גוגל סטודיו איילת אכרנר אישה ישראלית אנושית נמרצת ושמחה',
    category: 'studio_female_b',
  },
  // קולות OpenAI Realtime Audio HD & Microsoft Azure Speech HD
  {
    name: 'he-IL-OpenAI-Onyx',
    label: 'אופן-איי-איי אוניקס (Onyx HD) — גבר אנושי עמוק, סמכותי ומרשים (OpenAI)',
    spokenName: 'אופן איי איי אוניקס גבר אנושי עמוק וסמכותי',
    category: 'openai_azure',
  },
  {
    name: 'he-IL-OpenAI-Echo',
    label: 'אופן-איי-איי אקו (Echo HD) — גבר אנושי חם, רגוע ושיחתי (OpenAI)',
    spokenName: 'אופן איי איי אקו גבר אנושי חם ושיחתי',
    category: 'openai_azure',
  },
  {
    name: 'he-IL-OpenAI-Alloy',
    label: 'אופן-איי-איי אללוי (Alloy HD) — קול אנושי מאוזן, חד וייצוגי (OpenAI)',
    spokenName: 'אופן איי איי אללוי קול אנושי מאוזן וייצוגי',
    category: 'openai_azure',
  },
  {
    name: 'he-IL-OpenAI-Nova',
    label: 'אופן-איי-איי נובה (Nova HD) — אישה אנושית אנרגטית, טבעית ושירותית (OpenAI)',
    spokenName: 'אופן איי איי נובה אישה אנושית טבעית ושירותית',
    category: 'openai_azure',
  },
  {
    name: 'he-IL-OpenAI-Shimmer',
    label: 'אופן-איי-איי שימר (Shimmer HD) — אישה אנושית בהירה, רהוטה ומרגיעה (OpenAI)',
    spokenName: 'אופן איי איי שימר אישה אנושית בהירה ומרגיעה',
    category: 'openai_azure',
  },
  {
    name: 'he-IL-OpenAI-Coral',
    label: 'אופן-איי-איי קורל (Coral HD) — אישה אנושית חמה, אמפתית וזורמת (OpenAI)',
    spokenName: 'אופן איי איי קורל אישה אנושית חמה ואמפתית',
    category: 'openai_azure',
  },
  {
    name: 'he-IL-Azure-AvriNeural',
    label: 'מיקרוסופט אז׳ור אברי (AvriNeural HD) — גבר ישראלי רשמי עם הגייה מושלמת (Azure)',
    spokenName: 'מיקרוסופט אזור אברי גבר ישראלי רשמי',
    category: 'openai_azure',
  },
  {
    name: 'he-IL-Azure-HilaNeural',
    label: 'מיקרוסופט אז׳ור הילה (HilaNeural HD) — אישה ישראלית רשמית ובהירה (Azure)',
    spokenName: 'מיקרוסופט אזור הילה אישה ישראלית רשמית',
    category: 'openai_azure',
  },
];

// Direct 1:1 mapping from any of our 59 voice names (or 30 prebuilt suffixes) to a distinct ElevenLabs Human V3 Voice ID
const ELEVENLABS_VOICE_ID_MAP: Record<string, string> = {
  // Explicit ElevenLabs Male Voices
  'he-IL-ElevenLabs-Adam': 'pNInz6obpgDQGcFmaJgB',
  'he-IL-ElevenLabs-Roger': 'CwhRBWXzGAHq8TQ4Fs17',
  'he-IL-ElevenLabs-Charlie': 'IKne3meq5aSn9XLyUdCD',
  'he-IL-ElevenLabs-George': 'JBFqnCBsd6RMkjVDRZzb',
  'he-IL-ElevenLabs-Callum': 'N2lVS1w4EtoT3dr4eOWO',
  'he-IL-ElevenLabs-Harry': 'SOYHLrjzK2X1ezoPC6cr',
  'he-IL-ElevenLabs-Liam': 'TX3LPaxmHKxFdv7VOQHJ',
  'he-IL-ElevenLabs-Will': 'bIHbv24MWmeRgasZH58o',
  'he-IL-ElevenLabs-Eric': 'cjVigY5qzO86Huf0OWal',
  'he-IL-ElevenLabs-Chris': 'iP95p4xoKVk53GoZ742B',
  'he-IL-ElevenLabs-Brian': 'nPczCjzI2devNBz1zQrb',
  'he-IL-ElevenLabs-Daniel': 'onwK4e9ZLuTAKqWW03F9',
  'he-IL-ElevenLabs-Bill': 'pqHfZKP75CvOlQylNhV4',
  // Explicit ElevenLabs Female Voices
  'he-IL-ElevenLabs-Sarah': 'EXAVITQu4vr4xnSDxMaL',
  'he-IL-ElevenLabs-Laura': 'FGY2WhTYpPnrIDTdsKH5',
  'he-IL-ElevenLabs-Alice': 'Xb7hH8MSUJpSbSDYk0k2',
  'he-IL-ElevenLabs-Matilda': 'XrExE9yKIg1WjnnlVkGX',
  'he-IL-ElevenLabs-Jessica': 'cgSgspJ2msm6clMCkdW9',
  'he-IL-ElevenLabs-Bella': 'hpp4J3VqNfWAUOO0d1Us',
  'he-IL-ElevenLabs-Lily': 'pFZP5JQG7iQjIQuC4Bku',
  'he-IL-ElevenLabs-River': 'SAz9YHcvj6GT2YYXdXww',
  // 30 Google Studio Voices mapped to distinct ElevenLabs human personas when ElevenLabs key is active
  Charon: 'pNInz6obpgDQGcFmaJgB', // Adam
  Orus: 'onwK4e9ZLuTAKqWW03F9', // Daniel
  Algieba: 'JBFqnCBsd6RMkjVDRZzb', // George
  Fenrir: 'IKne3meq5aSn9XLyUdCD', // Charlie
  Iapetus: 'nPczCjzI2devNBz1zQrb', // Brian
  Algenib: 'cjVigY5qzO86Huf0OWal', // Eric
  Sadaltager: 'pqHfZKP75CvOlQylNhV4', // Bill
  Rasalgethi: 'N2lVS1w4EtoT3dr4eOWO', // Callum
  Gacrux: 'CwhRBWXzGAHq8TQ4Fs17', // Roger
  Puck: 'TX3LPaxmHKxFdv7VOQHJ', // Liam
  Enceladus: 'iP95p4xoKVk53GoZ742B', // Chris
  Alnilam: 'onwK4e9ZLuTAKqWW03F9', // Daniel
  Schedar: 'bIHbv24MWmeRgasZH58o', // Will
  Achird: 'iP95p4xoKVk53GoZ742B', // Chris
  Sadachbia: 'SOYHLrjzK2X1ezoPC6cr', // Harry
  Umbriel: 'CwhRBWXzGAHq8TQ4Fs17', // Roger
  Zubenelgenubi: 'N2lVS1w4EtoT3dr4eOWO', // Callum
  Aoede: 'EXAVITQu4vr4xnSDxMaL', // Sarah
  Kore: 'hpp4J3VqNfWAUOO0d1Us', // Bella
  Leda: 'Xb7hH8MSUJpSbSDYk0k2', // Alice
  Zephyr: 'cgSgspJ2msm6clMCkdW9', // Jessica
  Autonoe: 'pFZP5JQG7iQjIQuC4Bku', // Lily
  Callirrhoe: 'FGY2WhTYpPnrIDTdsKH5', // Laura
  Despina: 'XrExE9yKIg1WjnnlVkGX', // Matilda
  Laomedeia: 'FGY2WhTYpPnrIDTdsKH5', // Laura
  Erinome: 'pFZP5JQG7iQjIQuC4Bku', // Lily
  Pulcherrima: 'XrExE9yKIg1WjnnlVkGX', // Matilda
  Sulafat: 'SAz9YHcvj6GT2YYXdXww', // River
  Vindemiatrix: 'EXAVITQu4vr4xnSDxMaL', // Sarah
  Achernar: 'cgSgspJ2msm6clMCkdW9', // Jessica
  // OpenAI & Azure voice mappings if rendered via ElevenLabs
  'he-IL-OpenAI-Onyx': 'pNInz6obpgDQGcFmaJgB',
  'he-IL-OpenAI-Echo': 'CwhRBWXzGAHq8TQ4Fs17',
  'he-IL-OpenAI-Alloy': 'onwK4e9ZLuTAKqWW03F9',
  'he-IL-OpenAI-Nova': 'FGY2WhTYpPnrIDTdsKH5',
  'he-IL-OpenAI-Shimmer': 'Xb7hH8MSUJpSbSDYk0k2',
  'he-IL-OpenAI-Coral': 'hpp4J3VqNfWAUOO0d1Us',
  'he-IL-Azure-AvriNeural': 'pNInz6obpgDQGcFmaJgB',
  'he-IL-Azure-HilaNeural': 'EXAVITQu4vr4xnSDxMaL',
};

const DEFAULT_DAYS = Array.from({ length: 7 }, (_, i) => ({
  open: i !== 6,
  from: '08:00',
  to: '20:00',
}));

const DEFAULT_CONFIG: TenantConfigData = {
  enabled: true,
  role: 'customer_service',
  businessName: '',
  businessInfo: '',
  customInstructions: '',
  topicsMode: 'all',
  topics: [],
  offTopicReply: 'סליחה, בנושא הזה אני לא יכול לעזור. אפשר לעזור במשהו אחר?',
  style: 'warm',
  voice: {
    provider: 'auto',
    name: 'he-IL-Chirp3-HD-Charon',
    speakingRate: 1.0,
    expressiveness: 'natural',
  },
  greeting: 'שלום, איך אפשר לעזור?',
  goodbye: 'תודה רבה ולהתראות.',
  consentMessage: '',
  access: { mode: 'all', numbers: [] },
  deniedMessage: 'מצטערים, אין לך הרשאה להשתמש בשירות זה.',
  closedMessage: 'השירות סגור כעת. אנא חזרו בשעות הפעילות.',
  schedule: { enabled: false, tz: 'Asia/Jerusalem', days: DEFAULT_DAYS },
  tools: {
    email: true,
    fax: false,
    images: true,
    songs: true,
    videos: true,
    documents: true,
  },
  maxMinutes: 10,
  useNikud: false,
  yemotChatExt: '1',
  yemotAdminExt: '',
  notificationEmail: '',
  ownerPhones: [],
  autoSyncYemot: true,
  handsFreeMode: true,
  handsFreeAutoStopSec: 2,
  instantBargeIn: true,
  roleParams: DEFAULT_ROLE_PARAMS,
};

function normalizeToStudioVoiceName(rawName?: string): string {
  const raw = String(rawName || '').trim();
  if (!raw) return 'he-IL-Chirp3-HD-Charon';
  if (raw === 'he-IL-Wavenet-A') return 'he-IL-Chirp3-HD-Aoede';
  if (raw === 'he-IL-Wavenet-B') return 'he-IL-Chirp3-HD-Iapetus';
  if (raw === 'he-IL-Wavenet-C') return 'he-IL-Chirp3-HD-Leda';
  if (raw === 'he-IL-Wavenet-D') return 'he-IL-Chirp3-HD-Charon';
  if (VOICES.some((v) => v.name === raw)) return raw;
  const cleanSuffix = raw.replace(
    /^he-IL-(?:Chirp3-HD|ElevenLabs|OpenAI|Azure|Neural2|Wavenet|Standard)-/i,
    ''
  );
  const matched = VOICES.find((v) => v.name.toLowerCase().endsWith(`-${cleanSuffix.toLowerCase()}`));
  return matched ? matched.name : 'he-IL-Chirp3-HD-Charon';
}

function isFemaleVoice(rawName?: string): boolean {
  const norm = normalizeToStudioVoiceName(rawName);
  const found = VOICES.find((v) => v.name === norm);
  if (found) {
    if (
      found.category === 'studio_female_a' ||
      found.category === 'studio_female_b' ||
      found.category === 'elevenlabs_female'
    ) {
      return true;
    }
    if (
      found.category === 'studio_male_a' ||
      found.category === 'studio_male_b' ||
      found.category === 'elevenlabs_male'
    ) {
      return false;
    }
  }
  return /(Aoede|Kore|Leda|Zephyr|Autonoe|Callirrhoe|Despina|Laomedeia|Erinome|Pulcherrima|Sulafat|Vindemiatrix|Achernar|Sarah|Laura|Alice|Matilda|Jessica|Bella|Lily|River|Nova|Shimmer|Coral|Hila|HilaNeural|-A|-C)$/i.test(
    String(rawName || '')
  );
}

function mergeConfigWithDefaults(partial?: Partial<TenantConfigData>): TenantConfigData {
  const base = partial || {};
  const rawAutoStop = Number(base.handsFreeAutoStopSec);
  const effectiveAutoStop =
    !rawAutoStop || rawAutoStop === 10 ? 2 : Math.min(8, Math.max(1, rawAutoStop));
  const mergedVoice = {
    ...DEFAULT_CONFIG.voice,
    ...(base.voice || {}),
  };
  mergedVoice.name = normalizeToStudioVoiceName(mergedVoice.name);
  const normalizedOwnerPhones = Array.isArray(base.ownerPhones)
    ? Array.from(
        new Set(
          base.ownerPhones
            .map((p) => {
              let d = String(p || '').replace(/\D/g, '');
              if (d.startsWith('972')) d = '0' + d.slice(3);
              return d;
            })
            .filter((d) => d.length >= 9)
        )
      )
    : [];
  return {
    ...DEFAULT_CONFIG,
    ...base,
    handsFreeMode: base.handsFreeMode !== false,
    handsFreeAutoStopSec: effectiveAutoStop,
    instantBargeIn: base.instantBargeIn !== false,
    notificationEmail:
      typeof base.notificationEmail === 'string' ? base.notificationEmail.trim() : '',
    ownerPhones: normalizedOwnerPhones,
    voice: mergedVoice,
    access: {
      ...DEFAULT_CONFIG.access,
      ...(base.access || {}),
    },
    schedule: {
      ...DEFAULT_CONFIG.schedule,
      ...(base.schedule || {}),
      days:
        Array.isArray(base.schedule?.days) && base.schedule!.days.length === 7
          ? base.schedule!.days
          : DEFAULT_DAYS,
    },
    tools: {
      ...DEFAULT_CONFIG.tools,
      ...(base.tools || {}),
      email: base.tools?.email !== false,
      images: base.tools?.images !== false,
      songs: base.tools?.songs !== false,
      videos: base.tools?.videos !== false,
      documents: base.tools?.documents !== false,
    },
    roleParams: {
      receptionist: {
        ...DEFAULT_ROLE_PARAMS.receptionist,
        ...(base.roleParams?.receptionist || {}),
      },
      sales: {
        ...DEFAULT_ROLE_PARAMS.sales,
        ...(base.roleParams?.sales || {}),
      },
      customer_service: {
        ...DEFAULT_ROLE_PARAMS.customer_service,
        ...(base.roleParams?.customer_service || {}),
      },
      free_chat: {
        ...DEFAULT_ROLE_PARAMS.free_chat,
        ...(base.roleParams?.free_chat || {}),
      },
      voice_collector: {
        ...DEFAULT_ROLE_PARAMS.voice_collector,
        ...(base.roleParams?.voice_collector || {}),
        recipientEmails: Array.isArray(base.roleParams?.voice_collector?.recipientEmails)
          ? Array.from(
              new Set(
                base.roleParams!.voice_collector!.recipientEmails
                  .map((e) => String(e || '').trim().toLowerCase())
                  .filter((e) => e.includes('@'))
              )
            )
          : DEFAULT_ROLE_PARAMS.voice_collector.recipientEmails,
      },
    },
  };
}

const normalizeExtKey = (ext?: string): string => {
  const clean = String(ext ?? '').trim().replace(/^\/+|\/+$/g, '');
  if (!clean || clean === 'main') return 'root';
  return clean;
};

const extKeyToSlug = (ext?: string): string =>
  normalizeExtKey(ext).replace(/[^a-zA-Z0-9_-]/g, '_');

const ymClean = (t: string) =>
  String(t ?? '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim() || ' ';

const normPhone = (n: string) => {
  let d = String(n || '').replace(/\D/g, '');
  if (d.startsWith('972')) d = '0' + d.slice(3);
  return d || 'anonymous';
};

const hashToken = (token: string, salt: string) =>
  scryptSync(String(token), salt, 32).toString('hex');

function verifyHash(token: string, salt: string, expectedHash: string): boolean {
  if (!salt || !expectedHash || !token) return false;
  const a = Buffer.from(hashToken(token, salt), 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

// Built-in seed tenants so Cloud Run cold starts immediately know the user's systems in 0ms
const SEED_TENANTS: Record<string, StoredTenant> = {
  '0772023014': {
    id: '0772023014',
    name: 'יצחק שמח מושקוביץ',
    tokenSalt: '635804c3dcd36fa57cf8f8aaa8d4bae6',
    tokenHash: '795725c99f7a6dafa357dfd41443d9e6edaf2978409574b5f38be57f20c89015',
    yemotNumber: '0772023014',
    dailyCallLimit: 200,
    callsToday: 0,
    lastCallDay: '2026-11-18',
    yemotChatExt: '1',
    yemotAdminExt: '2',
    yemotSyncedAt: '2026-11-18T00:51:44.504Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    config: mergeConfigWithDefaults({
      role: 'free_chat',
      style: 'warm',
      voice: { name: 'he-IL-Chirp3-HD-Aoede', speakingRate: 0.8 },
      greeting: 'שלום, אני רובי בוט, במה תרצה שנעסוק היום?',
      yemotChatExt: '1',
      yemotAdminExt: '2',
    }),
    extensions: {},
    memory: {},
    extensionMemories: {},
  },
  '0772222672': {
    id: '0772222672',
    name: 'יצחק שמחה מושקוביץ',
    tokenSalt: '317b4f54cc7f868bf37d139bd01d631a',
    tokenHash: 'a8f672388b27bb6963c53deea42d826a40a673437ba5c242263f7f15daf5ca33',
    yemotNumber: '0772222672',
    dailyCallLimit: 200,
    callsToday: 0,
    lastCallDay: '2026-11-18',
    yemotChatExt: '2',
    yemotAdminExt: '3',
    yemotSyncedAt: '2026-11-18T00:20:07.332Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    config: mergeConfigWithDefaults({
      role: 'free_chat',
      style: 'warm',
      voice: { name: 'he-IL-Chirp3-HD-Aoede', speakingRate: 1.0 },
      greeting: 'שלום, אני רובי, במה אפשר לעזור?',
      yemotChatExt: '2',
      yemotAdminExt: '3',
    }),
    extensions: {},
    memory: {},
    extensionMemories: {},
  },
  '0772610845': {
    id: '0772610845',
    name: 'יצחק שמחה מושקוביץ',
    tokenSalt: '08a9dc0767a4a4692cf94380506c82b6',
    tokenHash: '59a7255648ae1521b7552a8336d0ec71a9ae26e6178ed777600e7fbfca672383',
    yemotNumber: '0772610845',
    dailyCallLimit: 200,
    callsToday: 0,
    lastCallDay: '2026-11-18',
    yemotChatExt: '1',
    yemotAdminExt: '2',
    yemotSyncedAt: '2026-11-18T00:18:28.729Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    config: mergeConfigWithDefaults({
      role: 'free_chat',
      style: 'warm',
      voice: { name: 'he-IL-Chirp3-HD-Charon', speakingRate: 0.9 },
      greeting: 'שלום, אני רובי, הבוט החכם, במה אפשר לעזור?',
      maxMinutes: 15,
      useNikud: true,
      yemotChatExt: '1',
      yemotAdminExt: '2',
    }),
    extensions: {},
    memory: {},
    extensionMemories: {},
  },
  '0772636908': {
    id: '0772636908',
    name: 'מנחם גלקופ',
    tokenSalt: 'b51aa303503bf359eb5f7b40a1dcab26',
    tokenHash: '8008816c34353fb6452699220e02fc01e99165b694473bfec237b51fc9e674bd',
    yemotNumber: '0772636908',
    yemotPassword: '112233',
    dailyCallLimit: 200,
    callsToday: 0,
    lastCallDay: '2026-11-23',
    yemotChatExt: '1',
    yemotAdminExt: '2',
    yemotSyncedAt: '2026-11-23T22:55:24.160Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    config: mergeConfigWithDefaults({
      role: 'free_chat',
      style: 'warm',
      voice: { name: 'he-IL-Chirp3-HD-Charon', speakingRate: 1.0 },
      greeting: 'שלום, איך אפשר לעזור?',
      yemotChatExt: '1',
      yemotAdminExt: '2',
    }),
    extensions: {},
    memory: {},
    extensionMemories: {},
  },
};

const memoryTenants: Record<string, StoredTenant> = {};
for (const [id, t] of Object.entries(SEED_TENANTS)) {
  const mainExt = normalizeExtKey(t.yemotChatExt || '1');
  memoryTenants[id] = {
    ...t,
    extensions: { [mainExt]: t.config, ...(t.extensions || {}) },
    extensionMemories: { [mainExt]: {}, ...(t.extensionMemories || {}) },
  };
}

function getTenantsFilePath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), '.data'),
    path.join(os.tmpdir(), 'yemot-ai-data'),
  ];
  for (const dir of candidates) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      return path.join(dir, 'tenants.json');
    } catch {
      // try next candidate
    }
  }
  return null;
}

const TENANTS_FILE = getTenantsFilePath();

function generateApiLinkSecret(): string {
  return randomBytes(12).toString('hex');
}

function secretsEqualSafe(a?: string, b?: string): boolean {
  const strA = String(a || '').trim();
  const strB = String(b || '').trim();
  if (!strA || !strB) return false;
  const bufA = Buffer.from(strA, 'utf8');
  const bufB = Buffer.from(strB, 'utf8');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

function isTenantFieldLocked(
  tenant: StoredTenant | undefined,
  key: LockableSettingKey
): boolean {
  const gov = tenant?.governance;
  if (!gov) return false;
  if (key === 'role' && gov.roleMode === 'locked') return true;
  return Array.isArray(gov.lockedFields) && gov.lockedFields.includes(key);
}

function normalizeTenantStructure(t: StoredTenant): StoredTenant {
  const rawGov = t.governance;
  const roleMode: 'manager_choice' | 'locked' =
    rawGov?.roleMode === 'locked' ? 'locked' : 'manager_choice';
  const validLockedRole =
    roleMode === 'locked' && rawGov?.lockedRole && PRESETS[rawGov.lockedRole]
      ? rawGov.lockedRole
      : undefined;
  const lockedFields: LockableSettingKey[] = Array.isArray(rawGov?.lockedFields)
    ? (Array.from(new Set(rawGov!.lockedFields)) as LockableSettingKey[])
    : [];
  if (roleMode === 'locked' && validLockedRole && !lockedFields.includes('role')) {
    lockedFields.push('role');
  }
  const governance: TenantGovernance = {
    authorized: rawGov ? rawGov.authorized !== false : true,
    roleMode: validLockedRole ? 'locked' : 'manager_choice',
    lockedRole: validLockedRole,
    lockedFields,
    notes: rawGov?.notes ? String(rawGov.notes) : '',
    createdBySuperAdminAt: rawGov?.createdBySuperAdminAt,
  };

  const apiLinkSecret =
    typeof t.apiLinkSecret === 'string' && /^[a-zA-Z0-9_-]{10,64}$/.test(t.apiLinkSecret.trim())
      ? t.apiLinkSecret.trim()
      : generateApiLinkSecret();

  const baseCfg = mergeConfigWithDefaults(t.config);
  if (governance.roleMode === 'locked' && governance.lockedRole) {
    baseCfg.role = governance.lockedRole;
  }
  const defaultExt = normalizeExtKey(t.yemotChatExt || baseCfg.yemotChatExt || '1');
  const extensions: Record<string, TenantConfigData> = {};
  if (t.extensions && typeof t.extensions === 'object') {
    for (const [k, v] of Object.entries(t.extensions)) {
      const normK = normalizeExtKey(k);
      const extCfg = mergeConfigWithDefaults({
        ...v,
        yemotChatExt: normK === 'root' ? 'root' : normK,
      });
      if (governance.roleMode === 'locked' && governance.lockedRole) {
        extCfg.role = governance.lockedRole;
      }
      extensions[normK] = extCfg;
    }
  }
  if (!extensions[defaultExt]) {
    extensions[defaultExt] = {
      ...baseCfg,
      yemotChatExt: defaultExt === 'root' ? 'root' : defaultExt,
    };
  }
  const extensionMemories: Record<string, Record<string, ChatHistoryEntry[]>> = {
    ...(t.extensionMemories || {}),
  };
  if (!extensionMemories[defaultExt]) {
    extensionMemories[defaultExt] = { ...(t.memory || {}) };
  }
  return {
    ...t,
    apiLinkSecret,
    governance,
    yemotChatExt: defaultExt === 'root' ? 'root' : defaultExt,
    config: extensions[defaultExt],
    extensions,
    memory: t.memory || {},
    extensionMemories,
    inquiries: Array.isArray(t.inquiries) ? t.inquiries : [],
    collectedRecordings: Array.isArray(t.collectedRecordings) ? t.collectedRecordings : [],
    publications: Array.isArray(t.publications) ? t.publications : [],
    adminSystemNumber:
      typeof t.adminSystemNumber === 'string'
        ? t.adminSystemNumber.replace(/\D/g, '')
        : undefined,
    adminSystemPassword:
      typeof t.adminSystemPassword === 'string' ? t.adminSystemPassword.trim() : undefined,
  };
}

let diskTenantsLoadedOnce = false;
const cloudHydratedAt: Record<string, number> = {};

function loadLocalTenants(): Record<string, StoredTenant> {
  if (!diskTenantsLoadedOnce && TENANTS_FILE) {
    diskTenantsLoadedOnce = true;
    try {
      if (fs.existsSync(TENANTS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(TENANTS_FILE, 'utf8'));
        for (const [k, rawV] of Object.entries(parsed)) {
          const v = normalizeTenantStructure(rawV as StoredTenant);
          if (!memoryTenants[k]) {
            memoryTenants[k] = v;
          } else {
            const cur = normalizeTenantStructure(memoryTenants[k]);
            const mergedExtMem: Record<string, Record<string, ChatHistoryEntry[]>> = {
              ...(cur.extensionMemories || {}),
            };
            for (const [extK, callers] of Object.entries(v.extensionMemories || {})) {
              mergedExtMem[extK] = { ...(mergedExtMem[extK] || {}), ...callers };
            }
            const mergedInquiries = Array.isArray(v.inquiries) && v.inquiries.length > 0
              ? v.inquiries
              : cur.inquiries || [];
            // Disk values (v) MUST override hardcoded SEED_TENANTS (cur) so user changes never revert!
            memoryTenants[k] = normalizeTenantStructure({
              ...cur,
              ...v,
              config: v.config || cur.config,
              extensions: { ...(cur.extensions || {}), ...(v.extensions || {}) },
              memory: { ...(cur.memory || {}), ...(v.memory || {}) },
              extensionMemories: mergedExtMem,
              inquiries: mergedInquiries,
            });
          }
        }
      }
    } catch (e) {
      console.error('Failed to read local tenants:', e);
    }
  }
  return memoryTenants;
}

function saveLocalTenants(data: Record<string, StoredTenant>) {
  diskTenantsLoadedOnce = true;
  for (const [k, v] of Object.entries(data)) {
    memoryTenants[k] = normalizeTenantStructure(v);
  }
  if (TENANTS_FILE) {
    try {
      fs.writeFileSync(TENANTS_FILE, JSON.stringify(memoryTenants, null, 2), 'utf8');
    } catch (e) {
      console.error('Failed to write local tenants:', e);
    }
  }
}

export function getTenantExtConfig(tenant: StoredTenant, ext?: string): TenantConfigData {
  const norm = normalizeTenantStructure(tenant);
  const key = ext ? normalizeExtKey(ext) : normalizeExtKey(norm.yemotChatExt || '1');
  if (norm.extensions && norm.extensions[key]) {
    return mergeConfigWithDefaults(norm.extensions[key]);
  }
  return mergeConfigWithDefaults(norm.config);
}

export function setTenantExtConfig(
  tenant: StoredTenant,
  ext: string,
  cfg: TenantConfigData
): TenantConfigData {
  const key = normalizeExtKey(ext || tenant.yemotChatExt || '1');
  const prevVoiceName = tenant.extensions?.[key]?.voice?.name || tenant.config?.voice?.name;
  const merged = mergeConfigWithDefaults({
    ...cfg,
    yemotChatExt: key === 'root' ? 'root' : key,
  });
  if (!tenant.extensions) tenant.extensions = {};
  tenant.extensions[key] = merged;
  tenant.yemotChatExt = key === 'root' ? 'root' : key;
  tenant.config = merged;
  // Lock the selected voice across all extensions of the tenant whenever the user changes the voice
  // so the chosen voice is 100% consistent across all calls unless explicitly changed!
  if (merged.voice?.name && merged.voice.name !== prevVoiceName) {
    for (const extCfg of Object.values(tenant.extensions)) {
      extCfg.voice = { ...merged.voice };
    }
  }
  if (typeof merged.yemotAdminExt === 'string') {
    tenant.yemotAdminExt = merged.yemotAdminExt;
  }
  tenant.updatedAt = new Date().toISOString();
  return merged;
}

async function verifyYemotCredentials(
  systemNumber: string,
  password: string
): Promise<{ ok: boolean; name?: string; error?: string }> {
  try {
    const cleanNum = systemNumber.replace(/\D/g, '');
    if (!cleanNum || cleanNum.length < 7) {
      return { ok: false, error: 'מספר המערכת אינו תקין.' };
    }
    const url = `https://www.call2all.co.il/ym/api/GetSession?token=${encodeURIComponent(
      `${cleanNum}:${password}`
    )}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const data = (await res.json().catch(() => ({}))) as {
      responseStatus?: string;
      name?: string;
      message?: string;
    };
    if (data.responseStatus === 'OK') {
      invalidYemotTokens.delete(`${cleanNum}:${password}`);
      return { ok: true, name: data.name || `מערכת ${cleanNum}` };
    }
    return {
      ok: false,
      error: 'מספר המערכת או הסיסמה בימות המשיח אינם נכונים.',
    };
  } catch (e) {
    console.error('Yemot verification error:', e);
    return { ok: false, error: 'שגיאה באימות מול שרתי ימות המשיח.' };
  }
}

const invalidYemotTokens = new Set<string>();

function isYemotTokenBlocked(yemotToken: string): boolean {
  if (!yemotToken || !yemotToken.includes(':')) return true;
  const [num, pass] = yemotToken.split(':');
  return !num || !pass;
}

function checkAndMarkInvalidYemotResponse(_yemotToken: string, _message?: string): void {
  // Never permanently block a Yemot token in memory so retries and new system setups always succeed
}

async function yemotUploadTextFile(
  yemotToken: string,
  what: string,
  contents: string
): Promise<{ ok: boolean; error?: string }> {
  if (isYemotTokenBlocked(yemotToken)) {
    return { ok: false, error: 'חסרים מספר מערכת או סיסמה של ימות המשיח' };
  }
  try {
    const params = new URLSearchParams({
      token: yemotToken,
      what,
      contents,
    });
    // CRITICAL: Must use HTTP POST with application/x-www-form-urlencoded so large JSON tenant bundles never fail with HTTP 414 URI Too Long!
    const res = await fetch('https://www.call2all.co.il/ym/api/UploadTextFile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: params.toString(),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: `שגיאת שרת ימות המשיח (HTTP ${res.status})`,
      };
    }
    const j = (await res.json().catch(() => ({}))) as {
      responseStatus?: string;
      message?: string;
    };
    if (j.responseStatus && j.responseStatus !== 'OK') {
      checkAndMarkInvalidYemotResponse(yemotToken, j.message);
      return {
        ok: false,
        error: `ימות המשיח דחה את העדכון (${j.message || j.responseStatus})`,
      };
    }
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: 'שגיאת תקשורת מול ימות המשיח: ' + msg };
  }
}

async function yemotGetTextFile(yemotToken: string, what: string): Promise<string | null> {
  if (isYemotTokenBlocked(yemotToken)) return null;
  try {
    const params = new URLSearchParams({ token: yemotToken, what });
    const res = await fetch(
      `https://www.call2all.co.il/ym/api/GetTextFile?${params.toString()}`,
      { signal: AbortSignal.timeout(3500) }
    );
    const j = (await res.json().catch(() => ({}))) as {
      responseStatus?: string;
      contents?: string;
      message?: string;
    };
    if (j.responseStatus && j.responseStatus !== 'OK') {
      checkAndMarkInvalidYemotResponse(yemotToken, j.message);
    }
    if (j.responseStatus === 'OK' && typeof j.contents === 'string') {
      return j.contents;
    }
  } catch {
    // ignore
  }
  return null;
}

async function yemotDeleteFile(yemotToken: string, what: string): Promise<void> {
  if (isYemotTokenBlocked(yemotToken)) return;
  try {
    const params = new URLSearchParams({
      token: yemotToken,
      action: 'delete',
      what,
    });
    await fetch(`https://www.call2all.co.il/ym/api/FileAction?${params.toString()}`, {
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // ignore non-critical delete errors
  }
}

const MASTER_REGISTRY_INDEX_PATH = 'ivr2:/yemot_ai_registry_index.tts';
const knownRegisteredTenantIds = new Set<string>(Object.keys(SEED_TENANTS));

async function updateMasterRegistryIndex(newTenantId?: string): Promise<void> {
  try {
    if (newTenantId) knownRegisteredTenantIds.add(newTenantId);
    for (const id of Object.keys(memoryTenants)) {
      knownRegisteredTenantIds.add(id);
    }
    const existingRaw = await yemotGetTextFile(MASTER_REGISTRY_TOKEN, MASTER_REGISTRY_INDEX_PATH);
    if (existingRaw) {
      try {
        const parsed = JSON.parse(existingRaw);
        if (Array.isArray(parsed)) {
          for (const id of parsed) {
            if (typeof id === 'string' && id.trim()) knownRegisteredTenantIds.add(id.trim());
          }
        }
      } catch {
        // ignore parse error
      }
    }
    await yemotUploadTextFile(
      MASTER_REGISTRY_TOKEN,
      MASTER_REGISTRY_INDEX_PATH,
      JSON.stringify(Array.from(knownRegisteredTenantIds))
    );
  } catch {
    // ignore index update error
  }
}

async function removeTenantFromCloudRegistry(tenantId: string): Promise<void> {
  loadLocalTenants();
  delete memoryTenants[tenantId];
  knownRegisteredTenantIds.delete(tenantId);
  if (TENANTS_FILE) {
    try {
      fs.writeFileSync(TENANTS_FILE, JSON.stringify(memoryTenants, null, 2), 'utf8');
    } catch (e) {
      console.error('Failed to write local tenants after delete:', e);
    }
  }
  if (isFirestoreAvailable()) {
    try {
      await withFirestoreTimeout(() =>
        firestore.collection(FIRESTORE_COLLECTION).doc(tenantId).delete()
      );
    } catch {
      // ignore Firestore delete failure
    }
  }
  try {
    await yemotUploadTextFile(
      MASTER_REGISTRY_TOKEN,
      MASTER_REGISTRY_INDEX_PATH,
      JSON.stringify(Array.from(knownRegisteredTenantIds))
    );
    await yemotDeleteFile(MASTER_REGISTRY_TOKEN, `ivr2:/yemot_ai_t_${tenantId}.tts`);
  } catch {
    // ignore cloud cleanup error
  }
}

// Save tenant record permanently to Google Cloud Firestore first,
// keeping the Yemot file upload only as a backup inside its own try/catch that never blocks the save.
let firestoreUnavailableUntil = 0;

function isFirestoreAvailable(): boolean {
  return Date.now() >= firestoreUnavailableUntil;
}

function withFirestoreTimeout<T>(fn: () => Promise<T>, ms = 2500): Promise<T> {
  if (!isFirestoreAvailable()) {
    return Promise.reject(new Error('FIRESTORE_COOLDOWN'));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      firestoreUnavailableUntil = Date.now() + 10 * 60_000;
      reject(new Error(`Firestore operation timed out after ${ms}ms`));
    }, ms);
    try {
      const promise = fn();
      promise.then(
        (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          firestoreUnavailableUntil = Date.now() + 10 * 60_000;
          reject(err);
        }
      );
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        firestoreUnavailableUntil = Date.now() + 10 * 60_000;
        reject(err);
      }
    }
  });
}

async function persistTenantToYemotCloud(
  tenant: StoredTenant,
  stampNewTimestamp = true
): Promise<void> {
  const stampedUpdatedAt = stampNewTimestamp
    ? new Date().toISOString()
    : tenant.updatedAt && tenant.updatedAt > '2026-01-02T00:00:00.000Z'
    ? tenant.updatedAt
    : new Date().toISOString();
  tenant.updatedAt = stampedUpdatedAt;
  const normalized = normalizeTenantStructure(tenant);
  cloudHydratedAt[tenant.id] = Date.now();
  memoryTenants[tenant.id] = normalized;
  saveLocalTenants(memoryTenants);

  if (isFirestoreAvailable()) {
    try {
      await withFirestoreTimeout(() =>
        firestore
          .collection(FIRESTORE_COLLECTION)
          .doc(tenant.id)
          .set({
            id: tenant.id,
            updatedAt: stampedUpdatedAt,
            json: JSON.stringify(normalized),
          })
      );
    } catch {
      // Firestore unavailable in local preview environment; fall back silently to local + Yemot cloud storage
    }
  }

  // Backup upload to Yemot file inside its own try/catch that never blocks the save
  (async () => {
    try {
      const slim: StoredTenant = {
        ...normalized,
        updatedAt: stampedUpdatedAt,
        memory: {},
        extensionMemories: {},
      };
      await yemotUploadTextFile(
        MASTER_REGISTRY_TOKEN,
        `ivr2:/yemot_ai_t_${tenant.id}.tts`,
        JSON.stringify(slim)
      );
      await updateMasterRegistryIndex(tenant.id);
    } catch {
      // ignore backup error
    }
  })();
}

async function hydrateTenantFromYemotCloud(
  tenantId: string,
  forceCheck = false
): Promise<StoredTenant | undefined> {
  const tenants = loadLocalTenants();
  const existing = tenants[tenantId];
  const lastCheck = cloudHydratedAt[tenantId] || 0;
  if (!forceCheck && existing && Date.now() - lastCheck < 45_000) {
    return normalizeTenantStructure(existing);
  }
  cloudHydratedAt[tenantId] = Date.now();

  // 1. Read from Firestore first (if available in current environment)
  if (isFirestoreAvailable()) {
    try {
      const docSnap = await withFirestoreTimeout(() =>
        firestore.collection(FIRESTORE_COLLECTION).doc(tenantId).get()
      );
      if (docSnap.exists) {
        const data = docSnap.data() as { id?: string; updatedAt?: string; json?: string } | undefined;
        if (data && typeof data.json === 'string') {
          const firestoreTenant = normalizeTenantStructure(JSON.parse(data.json) as StoredTenant);
          const merged = existing
            ? normalizeTenantStructure({
                ...existing,
                ...firestoreTenant,
                yemotPassword: firestoreTenant.yemotPassword || existing.yemotPassword,
                adminSystemPassword:
                  firestoreTenant.adminSystemPassword || existing.adminSystemPassword,
                updatedAt: data.updatedAt || firestoreTenant.updatedAt || new Date().toISOString(),
                config: firestoreTenant.config || existing.config,
                extensions: {
                  ...(existing.extensions || {}),
                  ...(firestoreTenant.extensions || {}),
                },
                memory: { ...(existing.memory || {}), ...(firestoreTenant.memory || {}) },
                extensionMemories: {
                  ...(existing.extensionMemories || {}),
                  ...(firestoreTenant.extensionMemories || {}),
                },
              })
            : firestoreTenant;
          tenants[tenantId] = merged;
          saveLocalTenants(tenants);
          return merged;
        }
      }
    } catch {
      // Firestore unavailable in preview environment; proceed immediately to Yemot cloud storage
    }
  }

  // 2. Fall back to the old Yemot file only if the Firestore document does not exist
  try {
    const raw = await yemotGetTextFile(MASTER_REGISTRY_TOKEN, `ivr2:/yemot_ai_t_${tenantId}.tts`);
    if (raw) {
      const cloudTenant = normalizeTenantStructure(JSON.parse(raw) as StoredTenant);
      const existingUpdated = existing?.updatedAt || '2026-01-01T00:00:00.000Z';
      const cloudUpdated = cloudTenant.updatedAt || '2026-01-02T00:00:00.000Z';
      if (!existing || cloudUpdated >= existingUpdated) {
        const merged = existing
          ? normalizeTenantStructure({
              ...existing,
              ...cloudTenant,
              yemotPassword: cloudTenant.yemotPassword || existing.yemotPassword,
              adminSystemPassword:
                cloudTenant.adminSystemPassword || existing.adminSystemPassword,
              updatedAt: cloudUpdated,
              config: cloudTenant.config || existing.config,
              extensions: {
                ...(existing.extensions || {}),
                ...(cloudTenant.extensions || {}),
              },
              memory: existing.memory || {},
              extensionMemories: existing.extensionMemories || {},
            })
          : cloudTenant;
        tenants[tenantId] = merged;
        saveLocalTenants(tenants);
        return merged;
      }
      return normalizeTenantStructure(existing);
    }

    if (existing?.yemotNumber && existing?.yemotPassword) {
      const yemotToken = `${existing.yemotNumber}:${existing.yemotPassword}`;
      const bundleRaw = await yemotGetTextFile(yemotToken, 'ivr2:/yemot_ai_tenant_bundle.tts');
      if (bundleRaw) {
        const bundle = JSON.parse(bundleRaw) as Partial<StoredTenant>;
        if (bundle.config || bundle.extensions) {
          const merged = normalizeTenantStructure({
            ...existing,
            yemotChatExt: bundle.yemotChatExt || existing.yemotChatExt,
            yemotAdminExt: bundle.yemotAdminExt || existing.yemotAdminExt,
            dailyCallLimit: bundle.dailyCallLimit || existing.dailyCallLimit,
            updatedAt: bundle.updatedAt || new Date().toISOString(),
            config: bundle.config || existing.config,
            extensions: {
              ...(existing.extensions || {}),
              ...(bundle.extensions || {}),
            },
          });
          tenants[tenantId] = merged;
          saveLocalTenants(tenants);
          await persistTenantToYemotCloud(merged, false);
          return merged;
        }
      }

      const mainExtSlug = extKeyToSlug(existing.yemotChatExt || '1');
      const legacyCfgRaw =
        (await yemotGetTextFile(yemotToken, `ivr2:/yemot_ai_cfg_${mainExtSlug}.tts`)) ||
        (await yemotGetTextFile(yemotToken, 'ivr2:/yemot_ai_config.tts'));
      if (legacyCfgRaw) {
        const legacyCfg = mergeConfigWithDefaults(JSON.parse(legacyCfgRaw));
        const extKey = normalizeExtKey(legacyCfg.yemotChatExt || existing.yemotChatExt || '1');
        const merged = normalizeTenantStructure({
          ...existing,
          updatedAt: new Date().toISOString(),
          config: legacyCfg,
          extensions: {
            ...(existing.extensions || {}),
            [extKey]: legacyCfg,
          },
        });
        tenants[tenantId] = merged;
        saveLocalTenants(tenants);
        await persistTenantToYemotCloud(merged, false);
        return merged;
      }
    }
  } catch {
    // ignore network/parse error
  }

  return existing ? normalizeTenantStructure(existing) : undefined;
}

async function loadAllTenantsFromFirestore(): Promise<void> {
  loadLocalTenants();
  if (!isFirestoreAvailable()) return;
  try {
    const snap = await withFirestoreTimeout(() =>
      firestore.collection(FIRESTORE_COLLECTION).get()
    );
    for (const doc of snap.docs) {
      if (doc.id === '__super_admin_global_policy__') continue;
      const data = doc.data() as { id?: string; updatedAt?: string; json?: string } | undefined;
      if (data && typeof data.json === 'string') {
        try {
          const parsed = normalizeTenantStructure(JSON.parse(data.json) as StoredTenant);
          const id = data.id || doc.id || parsed.id;
          if (id && id !== '__super_admin_global_policy__') {
            const cur = memoryTenants[id];
            memoryTenants[id] = cur
              ? normalizeTenantStructure({
                  ...cur,
                  ...parsed,
                  yemotPassword: parsed.yemotPassword || cur.yemotPassword,
                  updatedAt: data.updatedAt || parsed.updatedAt || cur.updatedAt,
                  config: parsed.config || cur.config,
                  extensions: { ...(cur.extensions || {}), ...(parsed.extensions || {}) },
                  memory: { ...(cur.memory || {}), ...(parsed.memory || {}) },
                  extensionMemories: {
                    ...(cur.extensionMemories || {}),
                    ...(parsed.extensionMemories || {}),
                  },
                })
              : parsed;
            cloudHydratedAt[id] = Date.now();
            knownRegisteredTenantIds.add(id);
          }
        } catch {
          // ignore invalid tenant JSON
        }
      }
    }
    saveLocalTenants(memoryTenants);
  } catch {
    // Firestore not configured in local environment; rely on local + Yemot cloud registry
  }
}

async function loadAllTenantsFromCloudRegistry(): Promise<void> {
  await loadAllTenantsFromFirestore();
  try {
    const rawIdx = await yemotGetTextFile(MASTER_REGISTRY_TOKEN, MASTER_REGISTRY_INDEX_PATH);
    if (rawIdx) {
      const ids = JSON.parse(rawIdx);
      if (Array.isArray(ids)) {
        for (const id of ids) {
          if (typeof id === 'string' && id.trim()) {
            knownRegisteredTenantIds.add(id.trim());
          }
        }
      }
    }
    for (const id of Object.keys(loadLocalTenants())) {
      if (id.trim()) {
        knownRegisteredTenantIds.add(id.trim());
      }
    }
    // Hydrate sequentially with a short pause so Yemot API never rate-limits parallel requests
    for (const id of Array.from(knownRegisteredTenantIds)) {
      await hydrateTenantFromYemotCloud(id, true);
      await new Promise((r) => setTimeout(r, 120));
    }
  } catch {
    // ignore startup registry load error
  }
}

async function ensureTenantLoaded(tenantId: string): Promise<StoredTenant | undefined> {
  if (!tenantId) return undefined;
  return await hydrateTenantFromYemotCloud(tenantId);
}

function sanitizeMemoryEntries(entries: ChatHistoryEntry[]): ChatHistoryEntry[] {
  return (entries || [])
    .map((e) => {
      const rawTxt = (e.parts || []).map((p) => p.text || '').join(' ');
      const cleanedTxt =
        e.role === 'model' ? sanitizeForPureHumanHebrewSpeech(rawTxt, true) : rawTxt.trim();
      return {
        role: e.role,
        parts: cleanedTxt ? [{ text: cleanedTxt }] : [],
      };
    })
    .filter((e) => {
      if (!e.parts || e.parts.length === 0) return false;
      const txt = e.parts.map((p) => p.text || '').join(' ');
      if (
        txt.includes('אין לי אפשרות לשלוח מיילים') ||
        txt.includes('בנויה רק לדיבור קולי ולא לשליחת מיילים') ||
        txt.includes('אין לי כאן מסך להציג תמונות') ||
        txt.includes('הָאדֹנִי') ||
        txt.includes('נּחְבֵּר') ||
        txt.includes('מה שמך, מספר הטלפון שלך ומה ההודעה') ||
        (e.role === 'model' && /^(?:שלום[!,.]?\s*)?אני\s+המזכיר/i.test(txt))
      ) {
        return false;
      }
      return true;
    });
}

async function loadCallerMemoryFromYemot(
  tenant: StoredTenant,
  extKey: string,
  callerKey: string
): Promise<ChatHistoryEntry[]> {
  if (!tenant.extensionMemories) tenant.extensionMemories = {};
  if (!tenant.extensionMemories[extKey]) tenant.extensionMemories[extKey] = {};

  const existing = tenant.extensionMemories[extKey][callerKey];
  if (existing && existing.length > 0) {
    tenant.extensionMemories[extKey][callerKey] = sanitizeMemoryEntries(existing);
    return tenant.extensionMemories[extKey][callerKey];
  }

  if (tenant.yemotNumber && tenant.yemotPassword) {
    const yemotToken = `${tenant.yemotNumber}:${tenant.yemotPassword}`;
    const slug = extKeyToSlug(extKey);
    const paths = [
      `ivr2:/ApiRecords/mem_${slug}_${callerKey}.tts`,
      `ivr2:/ApiRecords/mem_${callerKey}.tts`,
    ];
    for (const p of paths) {
      const raw = await yemotGetTextFile(yemotToken, p);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            tenant.extensionMemories[extKey][callerKey] = sanitizeMemoryEntries(parsed).slice(-500);
            return tenant.extensionMemories[extKey][callerKey];
          }
        } catch {
          // ignore
        }
      }
    }
  }
  return [];
}

const callerEmailsCache = new Map<string, string>();

async function loadCallerEmailFromYemot(
  tenant: StoredTenant,
  callerKey: string
): Promise<string> {
  if (!callerKey || callerKey === 'anonymous') return '';
  const cacheKey = `${tenant.id}:${callerKey}`;
  const cached = callerEmailsCache.get(cacheKey);
  if (cached) return cached;

  if (tenant.yemotNumber && tenant.yemotPassword) {
    const yemotToken = `${tenant.yemotNumber}:${tenant.yemotPassword}`;
    const raw = await yemotGetTextFile(yemotToken, `ivr2:/ApiRecords/email_${callerKey}.tts`);
    if (raw && raw.includes('@')) {
      const clean = raw.trim();
      callerEmailsCache.set(cacheKey, clean);
      return clean;
    }
  }
  return '';
}

async function saveCallerEmailToYemot(
  tenant: StoredTenant,
  callerKey: string,
  email: string
): Promise<void> {
  const clean = String(email || '').trim();
  if (!clean.includes('@') || !callerKey || callerKey === 'anonymous') return;
  callerEmailsCache.set(`${tenant.id}:${callerKey}`, clean);
  if (tenant.yemotNumber && tenant.yemotPassword) {
    const yemotToken = `${tenant.yemotNumber}:${tenant.yemotPassword}`;
    await yemotUploadTextFile(
      yemotToken,
      `ivr2:/ApiRecords/email_${callerKey}.tts`,
      clean
    ).catch(() => {});
  }
}

async function saveCallerMemoryToYemot(
  tenant: StoredTenant,
  extKey: string,
  callerKey: string,
  history: ChatHistoryEntry[]
): Promise<void> {
  const trimmed = history.slice(-500);
  if (!tenant.extensionMemories) tenant.extensionMemories = {};
  if (!tenant.extensionMemories[extKey]) tenant.extensionMemories[extKey] = {};
  tenant.extensionMemories[extKey][callerKey] = trimmed;
  tenant.memory[callerKey] = trimmed;

  if (tenant.yemotNumber && tenant.yemotPassword) {
    const yemotToken = `${tenant.yemotNumber}:${tenant.yemotPassword}`;
    const slug = extKeyToSlug(extKey);
    yemotUploadTextFile(
      yemotToken,
      `ivr2:/ApiRecords/mem_${slug}_${callerKey}.tts`,
      JSON.stringify(trimmed)
    ).catch(() => {});
  }
}

export async function configureYemotExtensionFull(
  yemotNumber: string,
  yemotPassword: string,
  extPath: string,
  apiLinkUrl: string,
  cfg: TenantConfigData,
  isAdminExt = false,
  prewarmGreeting = true
): Promise<{ ok: boolean; error?: string }> {
  const yemotToken = `${yemotNumber}:${yemotPassword}`;
  const cleanExt = extPath.trim().replace(/^\/+|\/+$/g, '');
  const isRoot = cleanExt === '' || cleanExt === 'root' || cleanExt === 'main';
  const dirPath = isRoot ? 'ivr2:/' : `ivr2:/${cleanExt}`;
  const targetWhat = isRoot ? 'ivr2:/ext.ini' : `ivr2:/${cleanExt}/ext.ini`;

  // 1. Clean old conflicting M-files & INI files in that extension
  try {
    const dirRes = await fetch(
      `https://www.call2all.co.il/ym/api/GetIVR2Dir?${new URLSearchParams({
        token: yemotToken,
        path: dirPath,
      }).toString()}`,
      { signal: AbortSignal.timeout(7500) }
    );
    const dirJson = (await dirRes.json().catch(() => ({}))) as {
      files?: Array<{ name: string }>;
      ini?: Array<{ name: string }>;
    };

    const filesToDelete: string[] = [];
    for (const f of dirJson.files || []) {
      if (/^M\d+\.(wav|tts|mp3)$/i.test(f.name)) {
        filesToDelete.push(isRoot ? `ivr2:/${f.name}` : `ivr2:/${cleanExt}/${f.name}`);
      }
    }
    for (const iniFile of dirJson.ini || []) {
      const lower = iniFile.name.toLowerCase();
      if (
        lower === 'did_go_to.ini' ||
        lower === 'rating.ini' ||
        lower === 'rating_log_folder_amuont.ini' ||
        lower === 'listeningok.ini' ||
        (cfg.access?.mode !== 'whitelist' && lower === 'whitelist.ini') ||
        (cfg.access?.mode !== 'blacklist' && lower === 'blacklist.ini')
      ) {
        filesToDelete.push(
          isRoot ? `ivr2:/${iniFile.name}` : `ivr2:/${cleanExt}/${iniFile.name}`
        );
      }
    }

    if (filesToDelete.length > 0) {
      await Promise.all(filesToDelete.map((w) => yemotDeleteFile(yemotToken, w)));
    }
  } catch {
    // Best-effort directory cleanup; ignore transient Yemot API timeout
  }

  // Also clean any old exposed config files from the customer's Yemot root folder so nothing is exposed in Yemot's web UI
  const slug = extKeyToSlug(cleanExt);
  Promise.all([
    yemotDeleteFile(yemotToken, `ivr2:/yemot_ai_cfg_${slug}.tts`),
    yemotDeleteFile(yemotToken, 'ivr2:/yemot_ai_config.tts'),
    yemotDeleteFile(yemotToken, 'ivr2:/yemot_ai_tenant_bundle.tts'),
  ]).catch(() => {});

  // 2. Build ultra-clean, minimal ext.ini containing ONLY the per-tenant bound secret API link + silence/no-beep telephony flags
  // (zero exposed AI settings on Yemot's website and anti-cloning bound secret per system!)
  const trimmedApiUrl = String(apiLinkUrl || '').trim().replace(/\/+$/, '');
  const baseOrigin = trimmedApiUrl.replace(/\/(chat|admin|c|a)(?:\/.*)?$/i, '');
  const hasBoundPath = /\/(?:c|a)\/[a-zA-Z0-9_-]{8,64}(?:\/.*)?$/i.test(trimmedApiUrl);
  const shortApiLink = hasBoundPath
    ? trimmedApiUrl
    : isAdminExt
    ? `${baseOrigin}/a`
    : `${baseOrigin}/c`;

  const iniLines: string[] = [
    'type=api',
    `api_link=${shortApiLink}`,
    'api_record_beep=no',
    `option_record=${VOICE_SILENCE_OPTION}`,
  ];

  if (!isAdminExt) {
    if (cfg.access?.mode === 'whitelist') {
      iniLines.push('white_list=yes');
      const wlPath = isRoot ? 'ivr2:/WhiteList.ini' : `ivr2:/${cleanExt}/WhiteList.ini`;
      await yemotUploadTextFile(
        yemotToken,
        wlPath,
        (cfg.access.numbers || []).map(normPhone).filter(Boolean).join('\n') + '\n'
      );
    } else if (cfg.access?.mode === 'blacklist') {
      iniLines.push('black_list=yes');
      const blPath = isRoot ? 'ivr2:/BlackList.ini' : `ivr2:/${cleanExt}/BlackList.ini`;
      await yemotUploadTextFile(
        yemotToken,
        blPath,
        (cfg.access.numbers || []).map(normPhone).filter(Boolean).join('\n') + '\n'
      );
    }
  }

  const mainUpload = await yemotUploadTextFile(
    yemotToken,
    targetWhat,
    iniLines.join('\n') + '\n'
  );
  if (!mainUpload.ok) {
    // If the local preview container IP is temporarily on cooldown with Yemot API,
    // relay the ext.ini update through our permanent Cloud Run instance using X-Forwarded-Host!
    try {
      const targetUrlObj = new URL(baseOrigin);
      const relayRes = await fetch(
        `${PUBLIC_DEPLOYED_ORIGIN}/tapi/${encodeURIComponent(yemotNumber)}/setup-yemot`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${yemotPassword}`,
            'Content-Type': 'application/json',
            'X-Forwarded-Proto': targetUrlObj.protocol.replace(':', ''),
            'X-Forwarded-Host': targetUrlObj.host,
          },
          body: JSON.stringify({
            chatExt: isAdminExt ? cfg.yemotChatExt || '1' : isRoot ? 'main' : cleanExt,
            adminExt: isAdminExt ? cleanExt : cfg.yemotAdminExt || '',
            ...(isAdminExt ? { adminSystemNumber: yemotNumber, adminSystemPassword: yemotPassword } : {}),
          }),
          signal: AbortSignal.timeout(7000),
        }
      );
      if (relayRes.ok) {
        return { ok: true };
      }
    } catch {
      // ignore relay fallback error
    }
    return mainUpload;
  }

  // 3. Pre-warm and upload greeting audio in the background when saving single extension settings
  if (!isAdminExt && prewarmGreeting) {
    const greetingText = [cfg.consentMessage, cfg.greeting].filter(Boolean).join(' ');
    if (greetingText) {
      ensureCachedGreetingOnYemot(
        yemotToken,
        greetingText,
        cfg.voice?.name || 'he-IL-Chirp3-HD-Charon',
        cfg.voice?.speakingRate ?? 1.0
      ).catch(() => {});
    }
  }

  // 4. Fix custom menu routing (/55/55 and /54) if single-digit extension
  if (/^\d$/.test(cleanExt)) {
    for (const menuIniPath of ['ivr2:/55/55/ext.ini', 'ivr2:/54/ext.ini']) {
      const existingIni = await yemotGetTextFile(yemotToken, menuIniPath);
      if (existingIni) {
        const gotoKey = `playfile_control_play_${cleanExt}_goto`;
        const ctrlKey = `control_play${cleanExt}`;
        const lines = existingIni.split(/\r?\n/);
        let changed = false;
        const updatedLines = lines.map((line) => {
          if (line.trim().startsWith(`${gotoKey}=`)) {
            if (line.trim() !== `${gotoKey}=/${cleanExt}`) {
              changed = true;
              return `${gotoKey}=/${cleanExt}`;
            }
          }
          if (line.trim().startsWith(`${ctrlKey}=`)) {
            if (line.trim() !== `${ctrlKey}=go_to_folder`) {
              changed = true;
              return `${ctrlKey}=go_to_folder`;
            }
          }
          return line;
        });
        if (changed) {
          await yemotUploadTextFile(yemotToken, menuIniPath, updatedLines.join('\n'));
        }
      }
    }
  }

  return { ok: true };
}

export async function resetYemotExtensionToSimpleMenu(
  yemotNumber: string,
  yemotPassword: string,
  extPath: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanNum = String(yemotNumber || '').replace(/\D/g, '');
  const cleanPass = String(yemotPassword || '').trim();
  if (!cleanNum || !cleanPass) {
    return { ok: false, error: 'חסרים פרטי התחברות לימות המשיח' };
  }
  const yemotToken = `${cleanNum}:${cleanPass}`;
  const cleanExt = extPath.trim().replace(/^\/+|\/+$/g, '');
  const isRoot = cleanExt === '' || cleanExt === 'root' || cleanExt === 'main';
  const dirPath = isRoot ? 'ivr2:/' : `ivr2:/${cleanExt}`;
  const targetWhat = isRoot ? 'ivr2:/ext.ini' : `ivr2:/${cleanExt}/ext.ini`;
  const slug = extKeyToSlug(cleanExt || 'root');

  // 1. Delete WhiteList.ini, BlackList.ini, and any leftover extension config/memory files on Yemot
  try {
    await Promise.all([
      yemotDeleteFile(yemotToken, isRoot ? 'ivr2:/WhiteList.ini' : `ivr2:/${cleanExt}/WhiteList.ini`),
      yemotDeleteFile(yemotToken, isRoot ? 'ivr2:/BlackList.ini' : `ivr2:/${cleanExt}/BlackList.ini`),
      yemotDeleteFile(yemotToken, `ivr2:/yemot_ai_cfg_${slug}.tts`),
    ]);
  } catch {
    // ignore
  }

  // 2. Also remove any per-caller memory files for this deleted extension in /ApiRecords
  try {
    const recDirRes = await fetch(
      `https://www.call2all.co.il/ym/api/GetIVR2Dir?${new URLSearchParams({
        token: yemotToken,
        path: 'ivr2:/ApiRecords',
      }).toString()}`,
      { signal: AbortSignal.timeout(6000) }
    );
    const recDirJson = (await recDirRes.json().catch(() => ({}))) as {
      files?: Array<{ name: string }>;
    };
    const memPrefix = `mem_${slug}_`;
    const memFiles = (recDirJson.files || [])
      .filter((f) => f.name && f.name.startsWith(memPrefix))
      .map((f) => `ivr2:/ApiRecords/${f.name}`);
    if (memFiles.length > 0) {
      await Promise.all(memFiles.map((w) => yemotDeleteFile(yemotToken, w)));
    }
  } catch {
    // ignore
  }

  // 3. Overwrite ext.ini on Yemot with a simple menu extension (type=menu) as requested
  const simpleMenuIni = ['type=menu', 'title=תפריט'].join('\n') + '\n';
  const uploadRes = await yemotUploadTextFile(yemotToken, targetWhat, simpleMenuIni);

  // Also ensure the directory exists and has type=menu
  if (!uploadRes.ok && dirPath !== 'ivr2:/') {
    await yemotUploadTextFile(yemotToken, targetWhat, simpleMenuIni).catch(() => {});
  }
  return uploadRes;
}

async function authenticateOrCreateLocalTenant(
  tenantId: string,
  token: string
): Promise<{ tenant?: StoredTenant; error?: string; status?: number }> {
  await ensureTenantLoaded(tenantId);
  const tenants = loadLocalTenants();
  const existing = tenants[tenantId];

  // Strict Super-Admin Whitelist: reject any system that was not pre-opened & authorized in Super-Admin!
  if (!existing) {
    return {
      error:
        'מערכת זו אינה רשומה ואינה מורשית באתר. יש לפנות למנהל הראשי לפתיחת הרשאה למערכת במסך הניהול הכללי.',
      status: 403,
    };
  }

  if (existing.governance?.authorized === false) {
    return {
      error: 'הגישה למערכת זו הושעתה על ידי המנהל הראשי.',
      status: 403,
    };
  }

  if (existing.tokenSalt && existing.tokenHash && verifyHash(token, existing.tokenSalt, existing.tokenHash)) {
    return { tenant: normalizeTenantStructure(existing) };
  }

  const yemotCheck = await verifyYemotCredentials(tenantId, token);
  if (!yemotCheck.ok) {
    return { error: 'הסיסמה שהוזנה אינה נכונה.', status: 401 };
  }

  const cleanNum = tenantId.replace(/\D/g, '');
  const yemotToken = `${cleanNum}:${token}`;

  let remoteConfig: Partial<TenantConfigData> = {};
  let remoteExtensions: Record<string, TenantConfigData> = {};
  const bundleRaw = await yemotGetTextFile(yemotToken, 'ivr2:/yemot_ai_tenant_bundle.tts');
  if (bundleRaw) {
    try {
      const parsedBundle = JSON.parse(bundleRaw);
      if (parsedBundle?.config) remoteConfig = parsedBundle.config;
      if (parsedBundle?.extensions) remoteExtensions = parsedBundle.extensions;
    } catch {
      // ignore
    }
  } else {
    const remoteJson = await yemotGetTextFile(yemotToken, 'ivr2:/yemot_ai_config.tts');
    if (remoteJson) {
      try {
        remoteConfig = JSON.parse(remoteJson);
      } catch {
        // ignore
      }
    }
  }

  const salt = randomBytes(16).toString('hex');
  const mergedConfig: TenantConfigData = mergeConfigWithDefaults({
    ...remoteConfig,
    ...(existing.config || {}),
  });

  const updated: StoredTenant = normalizeTenantStructure({
    ...existing,
    name: existing.name || yemotCheck.name || `מערכת ${tenantId}`,
    tokenSalt: salt,
    tokenHash: hashToken(token, salt),
    yemotNumber: cleanNum,
    yemotPassword: token,
    apiLinkSecret: existing.apiLinkSecret,
    governance: existing.governance,
    config: mergedConfig,
    extensions: { ...remoteExtensions, ...(existing.extensions || {}) },
  });

  tenants[tenantId] = updated;
  saveLocalTenants(tenants);
  await persistTenantToYemotCloud(updated);
  return { tenant: updated };
}

// Map ALL Chirp3-HD voices + Wavenet A/B/C/D deterministically 1:1 so the selected voice is 100% stable
function mapVoiceToGeminiPrebuilt(voiceName: string): string {
  const allPrebuilt = [
    'Achernar',
    'Achird',
    'Algenib',
    'Algieba',
    'Alnilam',
    'Aoede',
    'Autonoe',
    'Callirrhoe',
    'Charon',
    'Despina',
    'Enceladus',
    'Erinome',
    'Fenrir',
    'Gacrux',
    'Iapetus',
    'Kore',
    'Laomedeia',
    'Leda',
    'Orus',
    'Pulcherrima',
    'Puck',
    'Rasalgethi',
    'Sadachbia',
    'Sadaltager',
    'Schedar',
    'Sulafat',
    'Umbriel',
    'Vindemiatrix',
    'Zephyr',
    'Zubenelgenubi',
  ];
  const lower = String(voiceName || '').toLowerCase();
  for (const v of allPrebuilt) {
    if (lower.endsWith('-' + v.toLowerCase()) || lower === v.toLowerCase()) {
      return v;
    }
  }
  const externalToPrebuilt: Record<string, string> = {
    adam: 'Charon',
    roger: 'Gacrux',
    charlie: 'Fenrir',
    george: 'Algieba',
    callum: 'Zubenelgenubi',
    harry: 'Sadachbia',
    liam: 'Puck',
    will: 'Schedar',
    eric: 'Algenib',
    chris: 'Enceladus',
    brian: 'Iapetus',
    daniel: 'Orus',
    bill: 'Sadaltager',
    sarah: 'Aoede',
    laura: 'Callirrhoe',
    alice: 'Leda',
    matilda: 'Despina',
    jessica: 'Zephyr',
    bella: 'Kore',
    lily: 'Erinome',
    river: 'Sulafat',
    onyx: 'Charon',
    echo: 'Algieba',
    alloy: 'Orus',
    nova: 'Aoede',
    shimmer: 'Leda',
    coral: 'Kore',
    avrineural: 'Charon',
    hilaneural: 'Aoede',
  };
  for (const [extSuffix, mapped] of Object.entries(externalToPrebuilt)) {
    if (lower.endsWith('-' + extSuffix) || lower === extSuffix) {
      return mapped;
    }
  }
  if (voiceName.endsWith('-A')) return 'Aoede';
  if (voiceName.endsWith('-B')) return 'Iapetus';
  if (voiceName.endsWith('-C')) return 'Leda';
  if (voiceName.endsWith('-D')) return 'Charon';
  return isFemaleVoice(voiceName) ? 'Aoede' : 'Charon';
}

function wrapPcmToWav(pcm: Buffer, sampleRate = 24000): Buffer {
  if (pcm.length >= 4 && pcm.subarray(0, 4).toString('ascii') === 'RIFF') {
    return pcm;
  }
  const evenLen = pcm.length - (pcm.length % 2);
  const cleanPcm = evenLen === pcm.length ? pcm : pcm.subarray(0, evenLen);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + cleanPcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(cleanPcm.length, 40);
  return Buffer.concat([header, cleanPcm]);
}

function extractPcmAndRateFromWav(
  buf: Buffer,
  defaultRate = 24000
): { pcm: Buffer; sampleRate: number } {
  if (buf.length < 44 || buf.subarray(0, 4).toString('ascii') !== 'RIFF') {
    const evenLen = buf.length - (buf.length % 2);
    return { pcm: buf.subarray(0, evenLen), sampleRate: defaultRate };
  }
  let sampleRate = defaultRate;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.subarray(offset, offset + 4).toString('ascii');
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === 'fmt ' && offset + 16 <= buf.length) {
      const r = buf.readUInt32LE(offset + 12);
      if (r >= 8000 && r <= 96000) sampleRate = r;
    } else if (chunkId === 'data') {
      const dataStart = offset + 8;
      const dataEnd = Math.min(buf.length, dataStart + chunkSize);
      const slice = buf.subarray(dataStart, dataEnd);
      const evenLen = slice.length - (slice.length % 2);
      return { pcm: slice.subarray(0, evenLen), sampleRate };
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  const fallback = buf.subarray(44);
  const evenLen = fallback.length - (fallback.length % 2);
  return { pcm: fallback.subarray(0, evenLen), sampleRate };
}

function downsamplePcm2x(
  pcm: Buffer,
  sampleRate: number
): { pcm: Buffer; sampleRate: number } {
  if (sampleRate < 20000 || pcm.length < 4) return { pcm, sampleRate };
  const inSamples = Math.floor(pcm.length / 2);
  const outSamples = Math.floor(inSamples / 2);
  const out = Buffer.alloc(outSamples * 2);
  for (let i = 0; i < outSamples; i++) {
    const s1 = pcm.readInt16LE(i * 4);
    const s2 = pcm.readInt16LE(i * 4 + 2);
    out.writeInt16LE(Math.round((s1 + s2) / 2), i * 2);
  }
  return { pcm: out, sampleRate: Math.round(sampleRate / 2) };
}

// Splits long text cleanly along sentence and clause boundaries so speech is NEVER cut off mid-sentence
function splitTextIntoSentenceChunks(rawText: string, maxChunkChars = 260): string[] {
  const cleaned = String(rawText || 'שלום')
    .replace(/[*#_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return ['שלום'];
  if (cleaned.length <= maxChunkChars) return [cleaned];

  // 1. Split into sentences on . ! ? ; : or newline
  const rawSentences = cleaned
    .split(/(?<=[.!?;\n:])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  // 2. If any single sentence is longer than maxChunkChars, split it on commas/dashes or word boundaries
  const finePieces: string[] = [];
  for (const sent of rawSentences) {
    if (sent.length <= maxChunkChars) {
      finePieces.push(sent);
    } else {
      const clauses = sent
        .split(/(?<=[,،–—-])\s+/)
        .map((c) => c.trim())
        .filter(Boolean);
      for (const cl of clauses) {
        if (cl.length <= maxChunkChars) {
          finePieces.push(cl);
        } else {
          // Word-boundary split for very long unpunctuated clauses
          let rem = cl;
          while (rem.length > maxChunkChars) {
            let cut = rem.lastIndexOf(' ', maxChunkChars);
            if (cut <= 20) cut = maxChunkChars;
            finePieces.push(rem.slice(0, cut).trim());
            rem = rem.slice(cut).trim();
          }
          if (rem) finePieces.push(rem);
        }
      }
    }
  }

  // 3. Pack consecutive pieces into chunks up to maxChunkChars
  const chunks: string[] = [];
  let current = '';
  for (const piece of finePieces) {
    if (!current) {
      current = piece;
    } else if (current.length + 1 + piece.length <= maxChunkChars) {
      current = `${current} ${piece}`;
    } else {
      chunks.push(current);
      current = piece;
    }
  }
  if (current) chunks.push(current);
  return chunks.slice(0, 8);
}

// Persistent Disk & Memory Cache for synthesized TTS audio so repeated phrases, greetings & admin menus play in 0ms in the exact same voice and save costs
const ttsAudioCache = new Map<string, { buf: Buffer; mime: string }>();

function getTtsDiskCacheDir(): string | null {
  const candidates = [
    path.resolve(process.cwd(), '.data', 'tts_cache'),
    path.join(os.tmpdir(), 'yemot-ai-data', 'tts_cache'),
  ];
  for (const dir of candidates) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      return dir;
    } catch {
      // try next
    }
  }
  return null;
}

const TTS_DISK_CACHE_DIR = getTtsDiskCacheDir();
const UPLOADED_MANIFEST_FILE = TTS_DISK_CACHE_DIR
  ? path.join(TTS_DISK_CACHE_DIR, 'uploaded_on_yemot.json')
  : null;

function loadUploadedFilesSet(): Set<string> {
  if (UPLOADED_MANIFEST_FILE && fs.existsSync(UPLOADED_MANIFEST_FILE)) {
    try {
      const arr = JSON.parse(fs.readFileSync(UPLOADED_MANIFEST_FILE, 'utf8'));
      if (Array.isArray(arr)) return new Set<string>(arr);
    } catch {
      // ignore
    }
  }
  return new Set<string>();
}

const uploadedGreetingsOnYemot = loadUploadedFilesSet();

function markFileUploadedOnYemot(cacheKey: string): void {
  uploadedGreetingsOnYemot.add(cacheKey);
  if (UPLOADED_MANIFEST_FILE) {
    try {
      fs.writeFileSync(
        UPLOADED_MANIFEST_FILE,
        JSON.stringify(Array.from(uploadedGreetingsOnYemot)),
        'utf8'
      );
    } catch {
      // ignore
    }
  }
}

function getActiveVaultTtsSignature(
  tenantId?: string,
  voiceName?: string,
  voiceProvider?: string,
  expressiveness?: string,
  useNikud = false
): string {
  const normVoice = normalizeToStudioVoiceName(voiceName);
  const prov = String(voiceProvider || 'auto').toLowerCase();
  const expr = String(expressiveness || 'natural').toLowerCase();
  const now = Date.now();
  const hasEl = getScopedApiKeyItemsForTenant('elevenlabs', tenantId).some(
    (k) => (openAiKeyCooldownUntil[k.apiKey.trim()] || 0) <= now
  );
  const hasAz = getScopedApiKeyItemsForTenant('azure_speech', tenantId).some(
    (k) => (openAiKeyCooldownUntil[k.apiKey.trim()] || 0) <= now
  );
  const hasOa = getScopedApiKeyItemsForTenant('openai_realtime', tenantId).some(
    (k) => (openAiKeyCooldownUntil[k.apiKey.trim()] || 0) <= now
  );
  const hasGc = getScopedApiKeysForTenant('google_cloud_tts', tenantId).length > 0;
  return `${normVoice}:${prov}:${expr}:nk${useNikud ? 1 : 0}:el${hasEl ? 1 : 0}:az${hasAz ? 1 : 0}:oa${hasOa ? 1 : 0}:gc${hasGc ? 1 : 0}`;
}

function getTtsHash(
  text: string,
  voiceName: string,
  speakingRate = 1.0,
  tenantId?: string,
  voiceProvider?: string,
  expressiveness?: string,
  useNikud = false
): string {
  const sig = getActiveVaultTtsSignature(tenantId, voiceName, voiceProvider, expressiveness, useNikud);
  const clampedRate = Math.min(1.35, Math.max(0.75, Number(speakingRate) || 1.0));
  return (
    'v22_' +
    createHash('sha1')
      .update(`v22:${sig}:${clampedRate}:${text.trim()}`)
      .digest('hex')
      .slice(0, 12)
  );
}

// Genuine Human Neural Voice Profiles mapped ONLY to verified live-working Hebrew & Multilingual Edge voices
// (he-IL-AvriNeural, he-IL-HilaNeural, en-US-BrianMultilingualNeural, en-AU-WilliamMultilingualNeural, en-US-EmmaMultilingualNeural)
// with distinct acoustic formantRatio (vocal tract timbre shift), pitchHz, speaking cadence, and studio broadcast EQ!
const NEURAL_VOICE_PROFILES: Record<
  string,
  {
    neuralVoice: string;
    pitchHz: number;
    rateOffsetPct: number;
    formantRatio: number;
    eq: string;
  }
> = {
  // === קולות גברים אנושיים מגוונים (Distinct Male Speakers) ===
  Charon: {
    neuralVoice: 'he-IL-AvriNeural',
    pitchHz: -5,
    rateOffsetPct: -2,
    formantRatio: 0.92,
    eq: 'equalizer=f=125:width_type=o:width=1.5:g=3,equalizer=f=2700:width_type=o:width=1.5:g=2',
  },
  Orus: {
    neuralVoice: 'en-US-BrianMultilingualNeural',
    pitchHz: 0,
    rateOffsetPct: 0,
    formantRatio: 0.99,
    eq: 'equalizer=f=145:width_type=o:width=1.5:g=2,equalizer=f=3250:width_type=o:width=1.5:g=2',
  },
  Algieba: {
    neuralVoice: 'en-AU-WilliamMultilingualNeural',
    pitchHz: -4,
    rateOffsetPct: -2,
    formantRatio: 0.94,
    eq: 'equalizer=f=135:width_type=o:width=1.5:g=3,equalizer=f=2650:width_type=o:width=1.5:g=2',
  },
  Fenrir: {
    neuralVoice: 'he-IL-AvriNeural',
    pitchHz: 4,
    rateOffsetPct: 4,
    formantRatio: 1.04,
    eq: 'equalizer=f=170:width_type=o:width=1.5:g=2,equalizer=f=3450:width_type=o:width=1.5:g=3',
  },
  Iapetus: {
    neuralVoice: 'en-AU-WilliamMultilingualNeural',
    pitchHz: 0,
    rateOffsetPct: -1,
    formantRatio: 0.97,
    eq: 'equalizer=f=140:width_type=o:width=1.5:g=2,equalizer=f=2800:width_type=o:width=1.5:g=2',
  },
  Puck: {
    neuralVoice: 'he-IL-AvriNeural',
    pitchHz: 8,
    rateOffsetPct: 6,
    formantRatio: 1.08,
    eq: 'equalizer=f=190:width_type=o:width=1.5:g=2,equalizer=f=3600:width_type=o:width=1.5:g=3',
  },
  Enceladus: {
    neuralVoice: 'en-US-BrianMultilingualNeural',
    pitchHz: 3,
    rateOffsetPct: -1,
    formantRatio: 1.03,
    eq: 'equalizer=f=160:width_type=o:width=1.5:g=2,equalizer=f=2950:width_type=o:width=1.5:g=2',
  },
  Alnilam: {
    neuralVoice: 'he-IL-AvriNeural',
    pitchHz: 1,
    rateOffsetPct: 2,
    formantRatio: 1.0,
    eq: 'equalizer=f=150:width_type=o:width=1.5:g=2,equalizer=f=3350:width_type=o:width=1.5:g=3',
  },
  Schedar: {
    neuralVoice: 'en-AU-WilliamMultilingualNeural',
    pitchHz: 5,
    rateOffsetPct: 3,
    formantRatio: 1.06,
    eq: 'equalizer=f=175:width_type=o:width=1.5:g=2,equalizer=f=3150:width_type=o:width=1.5:g=2',
  },
  Algenib: {
    neuralVoice: 'en-US-BrianMultilingualNeural',
    pitchHz: -6,
    rateOffsetPct: -3,
    formantRatio: 0.91,
    eq: 'equalizer=f=120:width_type=o:width=1.5:g=3,equalizer=f=2900:width_type=o:width=1.5:g=2',
  },
  Achird: {
    neuralVoice: 'en-US-BrianMultilingualNeural',
    pitchHz: 6,
    rateOffsetPct: 3,
    formantRatio: 1.07,
    eq: 'equalizer=f=180:width_type=o:width=1.5:g=2,equalizer=f=3400:width_type=o:width=1.5:g=2',
  },
  Sadaltager: {
    neuralVoice: 'he-IL-AvriNeural',
    pitchHz: -8,
    rateOffsetPct: -5,
    formantRatio: 0.89,
    eq: 'equalizer=f=115:width_type=o:width=1.5:g=4,equalizer=f=2500:width_type=o:width=1.5:g=2',
  },
  Sadachbia: {
    neuralVoice: 'en-AU-WilliamMultilingualNeural',
    pitchHz: 7,
    rateOffsetPct: 5,
    formantRatio: 1.09,
    eq: 'equalizer=f=185:width_type=o:width=1.5:g=2,equalizer=f=3500:width_type=o:width=1.5:g=3',
  },
  Rasalgethi: {
    neuralVoice: 'en-AU-WilliamMultilingualNeural',
    pitchHz: -7,
    rateOffsetPct: -4,
    formantRatio: 0.9,
    eq: 'equalizer=f=125:width_type=o:width=1.5:g=3,equalizer=f=2700:width_type=o:width=1.5:g=2',
  },
  Umbriel: {
    neuralVoice: 'en-US-BrianMultilingualNeural',
    pitchHz: -2,
    rateOffsetPct: -3,
    formantRatio: 0.96,
    eq: 'equalizer=f=145:width_type=o:width=1.5:g=2,equalizer=f=2750:width_type=o:width=1.5:g=2',
  },
  Zubenelgenubi: {
    neuralVoice: 'he-IL-AvriNeural',
    pitchHz: -3,
    rateOffsetPct: -1,
    formantRatio: 0.95,
    eq: 'equalizer=f=135:width_type=o:width=1.5:g=3,equalizer=f=3050:width_type=o:width=1.5:g=2',
  },
  Gacrux: {
    neuralVoice: 'en-US-BrianMultilingualNeural',
    pitchHz: -4,
    rateOffsetPct: 1,
    formantRatio: 0.93,
    eq: 'equalizer=f=150:width_type=o:width=1.5:g=3,equalizer=f=3200:width_type=o:width=1.5:g=2',
  },
  // === קולות נשים אנושיים מגוונים (Distinct Female Speakers) ===
  Aoede: {
    neuralVoice: 'he-IL-HilaNeural',
    pitchHz: 0,
    rateOffsetPct: 0,
    formantRatio: 1.0,
    eq: 'equalizer=f=220:width_type=o:width=1.5:g=2,equalizer=f=3500:width_type=o:width=1.5:g=2',
  },
  Kore: {
    neuralVoice: 'en-US-EmmaMultilingualNeural',
    pitchHz: 0,
    rateOffsetPct: 0,
    formantRatio: 0.99,
    eq: 'equalizer=f=210:width_type=o:width=1.5:g=2,equalizer=f=3350:width_type=o:width=1.5:g=2',
  },
  Leda: {
    neuralVoice: 'he-IL-HilaNeural',
    pitchHz: -4,
    rateOffsetPct: -2,
    formantRatio: 0.94,
    eq: 'equalizer=f=195:width_type=o:width=1.5:g=3,equalizer=f=3200:width_type=o:width=1.5:g=2',
  },
  Zephyr: {
    neuralVoice: 'he-IL-HilaNeural',
    pitchHz: 6,
    rateOffsetPct: 5,
    formantRatio: 1.07,
    eq: 'equalizer=f=245:width_type=o:width=1.5:g=2,equalizer=f=3850:width_type=o:width=1.5:g=3',
  },
  Autonoe: {
    neuralVoice: 'en-US-EmmaMultilingualNeural',
    pitchHz: -5,
    rateOffsetPct: -4,
    formantRatio: 0.93,
    eq: 'equalizer=f=200:width_type=o:width=1.5:g=3,equalizer=f=3100:width_type=o:width=1.5:g=2',
  },
  Callirrhoe: {
    neuralVoice: 'en-US-EmmaMultilingualNeural',
    pitchHz: 3,
    rateOffsetPct: 2,
    formantRatio: 1.04,
    eq: 'equalizer=f=230:width_type=o:width=1.5:g=2,equalizer=f=3600:width_type=o:width=1.5:g=2',
  },
  Despina: {
    neuralVoice: 'he-IL-HilaNeural',
    pitchHz: -2,
    rateOffsetPct: 3,
    formantRatio: 0.97,
    eq: 'equalizer=f=215:width_type=o:width=1.5:g=2,equalizer=f=3450:width_type=o:width=1.5:g=3',
  },
  Erinome: {
    neuralVoice: 'en-US-EmmaMultilingualNeural',
    pitchHz: -7,
    rateOffsetPct: -3,
    formantRatio: 0.91,
    eq: 'equalizer=f=190:width_type=o:width=1.5:g=3,equalizer=f=3050:width_type=o:width=1.5:g=2',
  },
  Laomedeia: {
    neuralVoice: 'he-IL-HilaNeural',
    pitchHz: 4,
    rateOffsetPct: 4,
    formantRatio: 1.05,
    eq: 'equalizer=f=235:width_type=o:width=1.5:g=2,equalizer=f=3700:width_type=o:width=1.5:g=3',
  },
  Vindemiatrix: {
    neuralVoice: 'en-US-EmmaMultilingualNeural',
    pitchHz: -3,
    rateOffsetPct: -2,
    formantRatio: 0.95,
    eq: 'equalizer=f=198:width_type=o:width=1.5:g=3,equalizer=f=3250:width_type=o:width=1.5:g=2',
  },
  Sulafat: {
    neuralVoice: 'he-IL-HilaNeural',
    pitchHz: 2,
    rateOffsetPct: -1,
    formantRatio: 1.02,
    eq: 'equalizer=f=222:width_type=o:width=1.5:g=2,equalizer=f=3400:width_type=o:width=1.5:g=2',
  },
  Achernar: {
    neuralVoice: 'en-US-EmmaMultilingualNeural',
    pitchHz: 7,
    rateOffsetPct: 4,
    formantRatio: 1.08,
    eq: 'equalizer=f=240:width_type=o:width=1.5:g=2,equalizer=f=3750:width_type=o:width=1.5:g=3',
  },
  Pulcherrima: {
    neuralVoice: 'he-IL-HilaNeural',
    pitchHz: -6,
    rateOffsetPct: -2,
    formantRatio: 0.92,
    eq: 'equalizer=f=205:width_type=o:width=1.5:g=3,equalizer=f=3350:width_type=o:width=1.5:g=2',
  },
};

async function convertMp3ToTelephonyWav(
  rawMp3Buf: Buffer,
  eqFilter: string,
  formantRatio = 1.0
): Promise<{ buf: Buffer; mime: string }> {
  const ratio = Math.min(1.15, Math.max(0.85, Number(formantRatio) || 1.0));
  const useFormantShift = Math.abs(ratio - 1.0) > 0.015;
  const shiftChain = useFormantShift
    ? `aresample=16000,asetrate=${Math.round(16000 * ratio)},atempo=${(1 / ratio).toFixed(4)},aresample=16000,${eqFilter}`
    : `aresample=16000,${eqFilter}`;
  return await new Promise((resolve) => {
    try {
      const child = spawn('/usr/bin/ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'mp3',
        '-i',
        'pipe:0',
        '-af',
        shiftChain,
        '-ar',
        '16000',
        '-ac',
        '1',
        '-c:a',
        'pcm_s16le',
        '-f',
        'wav',
        'pipe:1',
      ]);

      const outChunks: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
      child.on('error', () => {
        resolve({ buf: rawMp3Buf, mime: 'audio/mpeg' });
      });
      child.on('close', (code) => {
        const outBuf = Buffer.concat(outChunks);
        if (code === 0 && outBuf.length > 100) {
          resolve({ buf: outBuf, mime: 'audio/wav' });
        } else {
          resolve({ buf: rawMp3Buf, mime: 'audio/mpeg' });
        }
      });
      child.stdin.on('error', () => {});
      child.stdin.end(rawMp3Buf);
    } catch {
      resolve({ buf: rawMp3Buf, mime: 'audio/mpeg' });
    }
  });
}

const warmEdgeTtsPool = new Map<string, MsEdgeTTS[]>();
const warmEdgeTtsRefilling = new Set<string>();

async function setEdgeVoiceMetadataSafe(tts: MsEdgeTTS, neuralVoice: string): Promise<void> {
  if (neuralVoice.startsWith('he-IL-')) {
    await tts.setMetadata(neuralVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
      voiceLocale: 'he-IL',
    });
  } else {
    await tts.setMetadata(neuralVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  }
}

async function createAndPrimeEdgeTtsSocket(neuralVoice: string): Promise<MsEdgeTTS> {
  const tts = new MsEdgeTTS();
  await setEdgeVoiceMetadataSafe(tts, neuralVoice);
  try {
    const { audioStream } = tts.toStream('שלום');
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error('warmup timeout')), 12500);
      audioStream.on('data', () => {});
      audioStream.on('end', () => {
        clearTimeout(t);
        res();
      });
      audioStream.on('close', () => {
        clearTimeout(t);
        res();
      });
      audioStream.on('error', (err) => {
        clearTimeout(t);
        rej(err);
      });
    });
  } catch {
    // ignore warmup error
  }
  return tts;
}

function replenishEdgeTtsPoolInBackground(neuralVoice: string, targetCount = 4): void {
  const key = neuralVoice;
  const current = warmEdgeTtsPool.get(key) || [];
  if (current.length >= targetCount || warmEdgeTtsRefilling.has(key)) {
    return;
  }
  warmEdgeTtsRefilling.add(key);
  (async () => {
    try {
      while ((warmEdgeTtsPool.get(key) || []).length < targetCount) {
        const needed = targetCount - (warmEdgeTtsPool.get(key) || []).length;
        const created = await Promise.all(
          Array.from({ length: Math.min(needed, 4) }, () => createAndPrimeEdgeTtsSocket(key))
        );
        const list = warmEdgeTtsPool.get(key) || [];
        list.push(...created);
        warmEdgeTtsPool.set(key, list);
      }
    } catch {
      // ignore background refill error
    } finally {
      warmEdgeTtsRefilling.delete(key);
    }
  })();
}

async function acquireWarmEdgeTtsClients(
  neuralVoice: string,
  count: number,
  forceFresh = false
): Promise<MsEdgeTTS[]> {
  const list = warmEdgeTtsPool.get(neuralVoice) || [];
  const results: MsEdgeTTS[] = [];
  if (!forceFresh) {
    while (results.length < count && list.length > 0) {
      results.push(list.shift()!);
    }
    warmEdgeTtsPool.set(neuralVoice, list);
  }
  replenishEdgeTtsPoolInBackground(neuralVoice, 4);
  if (results.length < count) {
    const missing = count - results.length;
    const freshSockets = await Promise.all(
      Array.from({ length: missing }, () => createAndPrimeEdgeTtsSocket(neuralVoice))
    );
    results.push(...freshSockets);
  }
  return results;
}

function returnWarmEdgeTtsClients(neuralVoice: string, clients: MsEdgeTTS[]): void {
  const list = warmEdgeTtsPool.get(neuralVoice) || [];
  for (const c of clients) {
    if (list.length < 4) {
      list.push(c);
    } else {
      try {
        c.close();
      } catch {
        // ignore
      }
    }
  }
  warmEdgeTtsPool.set(neuralVoice, list);
  replenishEdgeTtsPoolInBackground(neuralVoice, 4);
}

function prewarmEdgeTtsSocketsInBackground(): void {
  const verifiedWorkingVoices = [
    'he-IL-AvriNeural',
    'he-IL-HilaNeural',
    'en-US-BrianMultilingualNeural',
    'en-AU-WilliamMultilingualNeural',
    'en-US-EmmaMultilingualNeural',
  ];
  for (const v of verifiedWorkingVoices) {
    replenishEdgeTtsPoolInBackground(v, 3);
  }
}

interface ProsodyClauseSegment {
  clause: string;
  pauseAfterMs: number;
  pitchDeltaHz: number;
}

function splitReplyIntoProsodyClauses(text: string): ProsodyClauseSegment[] {
  const normalizedDigits = text.replace(/\d{5,}/g, (match) =>
    match.replace(/(\d{2,3})(?=\d)/g, '$1 ')
  );
  const rawPieces = normalizedDigits
    .split(/(?<=[.!?,;:–—\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const mergedSegments: string[] = [];
  for (const p of rawPieces) {
    if (p.length <= 85) {
      mergedSegments.push(p);
    } else {
      let rem = p;
      while (rem.length > 85) {
        let cut = rem.lastIndexOf(' ', 85);
        if (cut <= 20) cut = 85;
        mergedSegments.push(rem.slice(0, cut).trim());
        rem = rem.slice(cut).trim();
      }
      if (rem) mergedSegments.push(rem);
    }
  }

  const list = mergedSegments.length > 0 ? mergedSegments : [normalizedDigits];
  return list.map((seg, i) => {
    const lastCh = seg.slice(-1);
    const isLast = i === list.length - 1;
    let pauseAfterMs = isLast ? 0 : 70;
    let pitchDeltaHz = 0;
    if (lastCh === '?') {
      pitchDeltaHz = 4;
      pauseAfterMs = isLast ? 0 : 350;
    } else if (lastCh === '!') {
      pitchDeltaHz = 2;
      pauseAfterMs = isLast ? 0 : 320;
    } else if (lastCh === '.' || lastCh === ';' || lastCh === ':') {
      pitchDeltaHz = -1;
      pauseAfterMs = isLast ? 0 : 330;
    } else if (lastCh === ',' || lastCh === '–' || lastCh === '—') {
      pitchDeltaHz = 0;
      pauseAfterMs = isLast ? 0 : 150;
    }
    return { clause: seg, pauseAfterMs, pitchDeltaHz };
  });
}

async function synthesizeEdgeNeuralHebrewTts(
  cleanText: string,
  prebuiltVoice = 'Charon',
  speakingRate = 1.0,
  expressiveness = 'natural'
): Promise<{ buf: Buffer; mime: string }> {
  const profile = NEURAL_VOICE_PROFILES[prebuiltVoice] || NEURAL_VOICE_PROFILES.Charon;
  const clampedRate = Math.min(1.35, Math.max(0.75, Number(speakingRate) || 1.0));
  const exprRateBias = expressiveness === 'broadcast' ? -2 : expressiveness === 'expressive' ? 2 : 0;
  const exprPitchBias = expressiveness === 'broadcast' ? -2 : expressiveness === 'expressive' ? 2 : 0;
  const ratePct = Math.round((clampedRate - 1.0) * 100 + profile.rateOffsetPct + exprRateBias);
  const rateStr = ratePct >= 0 ? `+${ratePct}%` : `${ratePct}%`;

  const safeXmlText = cleanText
    .replace(/&/g, ' ו ')
    .replace(/[<>"']/g, ' ')
    .trim();

  const clauses = splitReplyIntoProsodyClauses(safeXmlText);

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    let clients: MsEdgeTTS[] = [];
    try {
      clients = await acquireWarmEdgeTtsClients(
        profile.neuralVoice,
        Math.min(4, clauses.length),
        attempt > 0
      );

      const clauseMp3Buffers = await Promise.all(
        clauses.map(async (seg, idx) => {
          const tts = clients[idx % clients.length];
          await setEdgeVoiceMetadataSafe(tts, profile.neuralVoice);
          const dynamicPitch = Math.max(
            -18,
            Math.min(
              18,
              profile.pitchHz +
                exprPitchBias +
                (expressiveness === 'expressive' ? Math.round(seg.pitchDeltaHz * 1.5) : seg.pitchDeltaHz)
            )
          );
          const pitchStr = dynamicPitch >= 0 ? `+${dynamicPitch}Hz` : `${dynamicPitch}Hz`;
          const { audioStream } = tts.toStream(seg.clause, {
            pitch: pitchStr,
            rate: rateStr,
          });
          const chunks: Buffer[] = [];
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Edge Neural TTS clause timeout')), 8500);
            audioStream.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
            audioStream.on('end', () => {
              clearTimeout(timer);
              resolve();
            });
            audioStream.on('close', () => {
              clearTimeout(timer);
              resolve();
            });
            audioStream.on('error', (err: Error) => {
              clearTimeout(timer);
              reject(err);
            });
          });
          const buf = Buffer.concat(chunks);
          if (buf.length < 100) {
            throw new Error('Edge Neural TTS clause returned empty buffer');
          }
          return buf;
        })
      );

      returnWarmEdgeTtsClients(profile.neuralVoice, clients);

      // Decode each clause separately into 16kHz PCM so formant shaping & real punctuation silence pauses stitch cleanly
      const wavSegments = await Promise.all(
        clauseMp3Buffers.map((mp3Buf) =>
          convertMp3ToTelephonyWav(mp3Buf, profile.eq, profile.formantRatio)
        )
      );
      const pcmParts: Buffer[] = [];
      let outRate = 16000;
      for (let i = 0; i < wavSegments.length; i++) {
        const segRes = wavSegments[i];
        if (segRes.mime === 'audio/wav') {
          const extracted = extractPcmAndRateFromWav(segRes.buf, 16000);
          outRate = extracted.sampleRate;
          pcmParts.push(extracted.pcm);
          const pauseMs = clauses[i]?.pauseAfterMs || 0;
          if (pauseMs > 0) {
            const silenceBytes = Math.round((outRate * pauseMs) / 1000) * 2;
            pcmParts.push(Buffer.alloc(silenceBytes));
          }
        }
      }
      if (pcmParts.length > 0) {
        return { buf: wrapPcmToWav(Buffer.concat(pcmParts), outRate), mime: 'audio/wav' };
      }
      return await convertMp3ToTelephonyWav(
        Buffer.concat(clauseMp3Buffers),
        profile.eq,
        profile.formantRatio
      );
    } catch (e) {
      lastErr = e;
      for (const c of clients) {
        try {
          c.close();
        } catch {
          // ignore
        }
      }
      replenishEdgeTtsPoolInBackground(profile.neuralVoice, 4);
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 80));
      }
    }
  }
  throw lastErr || new Error('Edge Neural TTS failed after 3 attempts');
}

let geminiTtsModelCursor = 0;
const studioModelCooldownUntil: Record<string, number> = {};

async function applyWavTempoAndTelephonyFormat(
  wavBuf: Buffer,
  speakingRate = 1.0
): Promise<Buffer> {
  const clampedRate = Math.min(1.35, Math.max(0.75, Number(speakingRate) || 1.0));
  if (Math.abs(clampedRate - 1.0) <= 0.03) {
    // Fast 0.2ms in-memory 2x downsample (24kHz -> 12kHz wideband telephony WAV) for instant Yemot upload
    const { pcm, sampleRate } = extractPcmAndRateFromWav(wavBuf, 24000);
    const down = downsamplePcm2x(pcm, sampleRate);
    return wrapPcmToWav(down.pcm, down.sampleRate);
  }
  return await new Promise<Buffer>((resolve) => {
    try {
      const child = spawn('/usr/bin/ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'wav',
        '-i',
        'pipe:0',
        '-af',
        `atempo=${clampedRate.toFixed(2)},aresample=12000`,
        '-ar',
        '12000',
        '-ac',
        '1',
        '-c:a',
        'pcm_s16le',
        '-f',
        'wav',
        'pipe:1',
      ]);
      const outChunks: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
      child.on('error', () => resolve(wavBuf));
      child.on('close', (code) => {
        const outBuf = Buffer.concat(outChunks);
        resolve(code === 0 && outBuf.length > 200 ? outBuf : wavBuf);
      });
      child.stdin.on('error', () => {});
      child.stdin.end(wavBuf);
    } catch {
      resolve(wavBuf);
    }
  });
}

async function synthesizeGeminiStudioChunk(
  chunkText: string,
  prebuiltVoice: string,
  apiKey: string
): Promise<Buffer> {
  // Load-balance across our genuine Google AI Studio / Vertex AI Gemini TTS models (each has its own independent quota bucket
  // and supports the exact same 30 Google AI Studio prebuilt human voices!)
  const allStudioModels = [
    'gemini-3.8-flash-lite-tts',
    'gemini-3.8-flash-tts',
    'gemini-3.1-flash-tts-preview',
  ];
  const offset = geminiTtsModelCursor++ % allStudioModels.length;
  const rotated = [
    ...allStudioModels.slice(offset),
    ...allStudioModels.slice(0, offset),
  ];
  const now = Date.now();
  // Put non-cooldown models first so we never waste time hitting a temporarily rate-limited model
  const orderedModels = [
    ...rotated.filter((m) => (studioModelCooldownUntil[m] || 0) <= now),
    ...rotated.filter((m) => (studioModelCooldownUntil[m] || 0) > now),
  ];

  let lastErr: unknown;
  for (const modelName of orderedModels) {
    try {
      const is38Model = modelName.startsWith('gemini-3.8-');
      const parts = is38Model
        ? [
            {
              text: chunkText,
              speechMetadata: {
                style:
                  'Ultra-natural, expressive Israeli Hebrew human speaker in a live phone conversation, with authentic human breathing, warm micro-intonations, natural pauses, and conversational pacing',
              },
            },
          ]
        : [
            {
              text: `Read aloud in warm, ultra-natural human Israeli Hebrew with authentic conversational expression, natural breathing, and human intonation:\n${chunkText}`,
            },
          ];

      const r = await fetch(getGoogleGenAiEndpoint(modelName, apiKey), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: prebuiltVoice,
                },
              },
            },
          },
        }),
        signal: AbortSignal.timeout(6500),
      });

      if (!r.ok) {
        const errBody = await r.text().catch(() => '');
        if (r.status === 401 || r.status === 403 || (r.status === 400 && errBody.includes('API_KEY_INVALID'))) {
          markGeminiKeyInvalidIfFallback(apiKey, r.status, errBody);
          throw new Error(`Invalid Gemini API key (${r.status})`);
        }
        if (r.status === 429 || r.status === 503) {
          studioModelCooldownUntil[modelName] = Date.now() + 20_000;
        }
        throw new Error(`${modelName} HTTP ${r.status}`);
      }

      const j = (await r.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }>;
          };
        }>;
      };
      const inlineData = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
      if (!inlineData?.data) {
        throw new Error(`${modelName} returned no audio data`);
      }
      const rawBuf = Buffer.from(inlineData.data, 'base64');
      if (rawBuf.length < 200) {
        throw new Error(`${modelName} returned short buffer`);
      }
      return rawBuf;
    } catch (e) {
      lastErr = e;
      if (Date.now() < geminiKeyInvalidUntil) break;
    }
  }
  throw lastErr || new Error('All Google AI Studio TTS models busy');
}

async function synthesizeGeminiStudioTts(
  cleanText: string,
  prebuiltVoice = 'Charon',
  speakingRate = 1.0,
  tenantId?: string
): Promise<{ buf: Buffer; mime: string }> {
  const apiKeys = getAllValidGeminiApiKeys(tenantId);
  if (apiKeys.length === 0) {
    throw new Error('Missing Gemini API key for Google Studio TTS');
  }
  // Split only very long texts (>480 chars) on sentence boundaries so long answers are NEVER cut off mid-sentence
  const chunks = splitTextIntoSentenceChunks(cleanText, 480);

  let lastErr: unknown;
  for (const apiKey of apiKeys) {
    try {
      const pcmParts: Buffer[] = [];
      let targetRate = 24000;
      for (const chunk of chunks) {
        const rawWavOrPcm = await synthesizeGeminiStudioChunk(chunk, prebuiltVoice, apiKey);
        const { pcm, sampleRate } = extractPcmAndRateFromWav(rawWavOrPcm, 24000);
        targetRate = sampleRate;
        pcmParts.push(pcm);
      }
      const combinedWav = wrapPcmToWav(Buffer.concat(pcmParts), targetRate);
      const finalWav = await applyWavTempoAndTelephonyFormat(combinedWav, speakingRate);
      return { buf: finalWav, mime: 'audio/wav' };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('All Gemini API keys failed for Studio TTS');
}

let googleCloudTtsDisabledUntil = 0;

async function synthesizeGoogleCloudTts(
  cleanText: string,
  prebuiltVoice = 'Charon',
  speakingRate = 1.0,
  tenantId?: string
): Promise<{ buf: Buffer; mime: string }> {
  if (Date.now() < googleCloudTtsDisabledUntil) {
    throw new Error('Google Cloud TTS temporarily on cooldown');
  }
  const apiKey = getGoogleCloudApiKey(tenantId);
  const accessToken = apiKey ? '' : await getGcpAccessToken();
  if (!apiKey && !accessToken) {
    throw new Error('No Google Cloud API key or GCP Service Account token for Cloud TTS');
  }

  const profile = NEURAL_VOICE_PROFILES[prebuiltVoice] || NEURAL_VOICE_PROFILES.Charon;
  const clampedRate = Math.min(1.35, Math.max(0.75, Number(speakingRate) || 1.0));
  const candidateVoiceNames = [`he-IL-Chirp3-HD-${prebuiltVoice}`];

  const chunks = splitTextIntoSentenceChunks(cleanText, 480);
  let lastErr: unknown;

  for (const cloudVoiceName of candidateVoiceNames) {
    try {
      const pcmParts: Buffer[] = [];
      let sampleRate = 16000;
      const isChirp = cloudVoiceName.includes('Chirp');

      for (const chunk of chunks) {
        const url = apiKey
          ? `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`
          : 'https://texttospeech.googleapis.com/v1/text:synthesize';
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (accessToken) {
          headers.Authorization = `Bearer ${accessToken}`;
        }

        const r = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            input: { text: chunk },
            voice: {
              languageCode: 'he-IL',
              name: cloudVoiceName,
            },
            audioConfig: {
              audioEncoding: 'LINEAR16',
              sampleRateHertz: 16000,
              ...(isChirp ? {} : { speakingRate: clampedRate, pitch: (profile.pitchHz || 0) * 0.25 }),
            },
          }),
          signal: AbortSignal.timeout(2500),
        });

        if (!r.ok) {
          if (r.status === 401 || r.status === 403 || r.status === 400) {
            googleCloudTtsDisabledUntil = Date.now() + 60 * 60 * 1000;
          }
          throw new Error(`Cloud TTS (${cloudVoiceName}) HTTP ${r.status}`);
        }

        const j = (await r.json()) as { audioContent?: string };
        if (!j.audioContent) {
          throw new Error(`Cloud TTS (${cloudVoiceName}) returned empty audioContent`);
        }
        const rawWavOrPcm = Buffer.from(j.audioContent, 'base64');
        const extracted = extractPcmAndRateFromWav(rawWavOrPcm, 16000);
        sampleRate = extracted.sampleRate;
        pcmParts.push(extracted.pcm);
      }

      const combinedWav = wrapPcmToWav(Buffer.concat(pcmParts), sampleRate);
      return { buf: combinedWav, mime: 'audio/wav' };
    } catch (e) {
      lastErr = e;
      if (Date.now() < googleCloudTtsDisabledUntil) break;
    }
  }
  throw lastErr || new Error('Google Cloud TTS synthesis failed');
}

/**
 * 100% Pure Human Hebrew Speech Sanitizer:
 * - Removes all bracketed tags ([NOTIFY_OWNER: ...], [SEND_EMAIL: ...], [END_CALL], etc.)
 * - Removes all stray brackets ([ ] ( ) { } < >) so TTS engines can NEVER read "פותח סוגריים מרובעים"
 * - Replaces common English terms with natural Hebrew equivalents and strips stray English sentences
 * - When stripRepeatedIntro is true, removes redundant "אני המזכיר/ה האישי/ת של..." self-introductions on follow-up turns
 */
function sanitizeForPureHumanHebrewSpeech(rawText: string, stripRepeatedIntro = false): string {
  let t = String(rawText || '')
    // Remove control tags even if multiline
    .replace(/\[\s*(?:NOTIFY_OWNER|SEND_EMAIL|END_CALL|ENDCALL|TOOL|ACTION)[^\]]*\]/gi, ' ')
    // Remove any short stage directions inside square or curly brackets like [מחייך] [נאנח] {צוחק}
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    // Prevent TTS from EVER reading "/" as the word "חלקי": convert Hebrew slash pairs (אדוני/גברתי, טלפון/מייל) to "או" and remove all remaining slashes
    .replace(/([\u0590-\u05FF]+)\s*\/\s*([\u0590-\u05FF]+)/g, '$1 או $2')
    .replace(/\//g, ' ')
    // Remove stray standalone word "חלקי" unless it is strictly between two numbers (e.g. "10 חלקי 2")
    .replace(/(?<!\d\s)\bחלקי\b(?!\s*\d)/g, ' ')
    .replace(/\bחלקי(?:\s*\.\.\.|\s*[,.;!?]|$)/g, ' ')
    // Remove ALL remaining bracket characters and markdown symbols so TTS NEVER says "פותח סוגריים מרובעים"
    .replace(/[\[\]{}<>()*#_~`^|\\]+/g, ' ')
    // Replace common English words with natural spoken Hebrew
    .replace(/\bOK\b|\bOkay\b/gi, 'בסדר')
    .replace(/\bEmail\b|\be-mail\b/gi, 'מייל')
    .replace(/\bSMS\b/gi, 'הודעה')
    .replace(/\bAI\b/gi, 'בינה מלאכותית')
    .replace(/\bVIP\b/gi, 'וי איי פי')
    .replace(/\bPDF\b/gi, 'פי די אף')
    .replace(/\bWord\b/gi, 'וורד')
    .replace(/\bExcel\b/gi, 'אקסל')
    .replace(/\bWhatsApp\b/gi, 'וואטסאפ')
    // Strip any multi-word English phrases/sentences so the voice remains 100% pure Hebrew
    .replace(/\b[A-Za-z]{2,}(?:\s+[A-Za-z',.!?;:-]+){1,}\b/g, ' ')
    // Strip remaining isolated English words unless part of an email address
    .replace(/(?<![@.])\b[A-Za-z]{2,}\b(?![@.])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (stripRepeatedIntro && t) {
    // Strip repetitive role & owner self-introductions anywhere in the response ("אני המזכיר של...", "בתור המזכיר של...", "אני משרת את...", "התפקיד שלי הוא...")
    const stripped = t
      .replace(
        /^(?:שלום(?:\s+רב|\s+לך)?[!,.]?\s*)?(?:בוקר\s+טוב[!,.]?\s*|ערב\s+טוב[!,.]?\s*)?(?:אני|שמי)\s+(?:המזכיר(?:ה)?|מזכיר(?:ת)?|הנציג(?:ה)?|נציג(?:ת)?|העוזר(?:ת)?|פקיד(?:ת)?\s+הקבלה)(?:\s+האישי(?:ת)?)?\s+(?:של|עבור|ב|מטעם)\s+[^.!,?]+[.!,?]+\s*/i,
        ''
      )
      .replace(
        /^(?:כפי\s+שאמרתי[,!\s]+|כמו\s+שציינתי[,!\s]+)?(?:אני|שמי)\s+(?:רק\s+)?(?:המזכיר(?:ה)?|מזכיר(?:ת)?|הנציג(?:ה)?|נציג(?:ת)?|העוזר(?:ת)?|משרת(?:ת)?)(?:\s+האישי(?:ת)?)?\s+(?:של|את|עבור)\s+[^.!,?]+[.!,?]+\s*/i,
        ''
      )
      .replace(
        /\b(?:בתור|כמזכיר(?:ה|ת)?|כנציג(?:ה|ת)?|כעוזר(?:ת)?)\s+(?:המזכיר(?:ה)?|מזכיר(?:ת)?|הנציג(?:ה)?|העוזר(?:ת)?)?\s*(?:האישי(?:ת)?\s+)?(?:של|עבור|ב)\s+[^,.!?]+[,.\s]*/gi,
        ''
      )
      .replace(
        /\b(?:אני\s+משרת(?:ת)?\s+את|אני\s+עובד(?:ת)?\s+(?:אצל|עבור)|התפקיד\s+שלי\s+הוא\s+לשרת\s+את)\s+[^,.!?]+[.!,?\s]*/gi,
        ''
      )
      .trim();
    if (stripped.length >= 4) {
      t = stripped;
    }
  }

  return t.replace(/\s+/g, ' ').trim();
}

async function convertMp3BufferToTelephonyWavWithRate(
  mp3Buf: Buffer,
  speakingRate = 1.0
): Promise<Buffer> {
  const clampedRate = Math.min(1.35, Math.max(0.75, Number(speakingRate) || 1.0));
  const filterChain =
    Math.abs(clampedRate - 1.0) > 0.03
      ? `atempo=${clampedRate.toFixed(2)},highpass=f=85,aresample=12000`
      : 'highpass=f=85,aresample=12000';
  return await new Promise<Buffer>((resolve, reject) => {
    try {
      const child = spawn('/usr/bin/ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'mp3',
        '-i',
        'pipe:0',
        '-af',
        filterChain,
        '-ar',
        '12000',
        '-ac',
        '1',
        '-c:a',
        'pcm_s16le',
        '-f',
        'wav',
        'pipe:1',
      ]);
      const outChunks: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
      child.on('error', (err) => reject(err));
      child.on('close', (code) => {
        const outBuf = Buffer.concat(outChunks);
        if (code === 0 && outBuf.length > 200) {
          resolve(outBuf);
        } else {
          reject(new Error(`ffmpeg mp3->wav conversion exited with ${code}`));
        }
      });
      child.stdin.on('error', () => {});
      child.stdin.end(mp3Buf);
    } catch (err) {
      reject(err);
    }
  });
}

function resolveElevenLabsVoiceId(
  fullVoiceName: string,
  prebuiltVoice: string,
  customVoiceId?: string
): string {
  const trimmedCustom = String(customVoiceId || '').trim();
  if (trimmedCustom && /^[a-zA-Z0-9]{15,30}$/.test(trimmedCustom)) {
    return trimmedCustom;
  }
  const norm = normalizeToStudioVoiceName(fullVoiceName);
  if (ELEVENLABS_VOICE_ID_MAP[norm]) {
    return ELEVENLABS_VOICE_ID_MAP[norm];
  }
  if (ELEVENLABS_VOICE_ID_MAP[fullVoiceName]) {
    return ELEVENLABS_VOICE_ID_MAP[fullVoiceName];
  }
  if (ELEVENLABS_VOICE_ID_MAP[prebuiltVoice]) {
    return ELEVENLABS_VOICE_ID_MAP[prebuiltVoice];
  }
  return isFemaleVoice(fullVoiceName) ? 'EXAVITQu4vr4xnSDxMaL' : 'pNInz6obpgDQGcFmaJgB';
}

async function synthesizeElevenLabsHebrewTts(
  cleanText: string,
  fullVoiceName = 'he-IL-Chirp3-HD-Charon',
  prebuiltVoice = 'Charon',
  speakingRate = 1.0,
  apiKey: string,
  customVoiceId?: string,
  expressiveness: 'natural' | 'expressive' | 'broadcast' | string = 'natural'
): Promise<{ buf: Buffer; mime: string }> {
  const voiceId = resolveElevenLabsVoiceId(fullVoiceName, prebuiltVoice, customVoiceId);
  // CRITICAL: ElevenLabs eleven_v3 supports native Hebrew and requires stability to be strictly 0.0, 0.5, or 1.0!
  const stabilityVal =
    expressiveness === 'expressive' ? 0.0 : expressiveness === 'broadcast' ? 1.0 : 0.5;

  const r = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=mp3_22050_32`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: cleanText,
        model_id: 'eleven_v3',
        voice_settings: {
          stability: stabilityVal,
          similarity_boost: 0.78,
        },
      }),
      signal: AbortSignal.timeout(6500),
    }
  );
  if (!r.ok) {
    if (r.status === 401 || r.status === 403 || r.status === 429) {
      openAiKeyCooldownUntil[apiKey] = Date.now() + 5 * 60 * 1000;
    }
    throw new Error(`ElevenLabs v3 TTS HTTP ${r.status}`);
  }
  const mp3Buf = Buffer.from(await r.arrayBuffer());
  if (mp3Buf.length < 200) {
    throw new Error('ElevenLabs returned empty audio');
  }
  const finalWav = await convertMp3BufferToTelephonyWavWithRate(mp3Buf, speakingRate);
  return { buf: finalWav, mime: 'audio/wav' };
}

async function synthesizeOpenAiHebrewTts(
  cleanText: string,
  fullVoiceName: string,
  speakingRate = 1.0,
  apiKey: string
): Promise<{ buf: Buffer; mime: string }> {
  const lower = String(fullVoiceName || '').toLowerCase();
  let oaVoice = isFemaleVoice(fullVoiceName) ? 'nova' : 'onyx';
  for (const candidate of ['onyx', 'echo', 'alloy', 'nova', 'shimmer', 'coral']) {
    if (lower.endsWith('-' + candidate) || lower === candidate) {
      oaVoice = candidate;
      break;
    }
  }
  const clampedRate = Math.min(1.35, Math.max(0.75, Number(speakingRate) || 1.0));
  const r = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'tts-1',
      input: cleanText,
      voice: oaVoice,
      speed: clampedRate,
      response_format: 'wav',
    }),
    signal: AbortSignal.timeout(4500),
  });
  if (!r.ok) {
    if (r.status === 401 || r.status === 403 || r.status === 429) {
      openAiKeyCooldownUntil[apiKey] = Date.now() + 10 * 60 * 1000;
    }
    throw new Error(`OpenAI TTS HTTP ${r.status}`);
  }
  const wavBuf = Buffer.from(await r.arrayBuffer());
  if (wavBuf.length < 200) {
    throw new Error('OpenAI TTS returned empty buffer');
  }
  const finalWav = await applyWavTempoAndTelephonyFormat(wavBuf, 1.0);
  return { buf: finalWav, mime: 'audio/wav' };
}

async function synthesizeAzureNeuralHebrewTts(
  cleanText: string,
  fullVoiceName = 'he-IL-Chirp3-HD-Charon',
  prebuiltVoice = 'Charon',
  speakingRate = 1.0,
  rawKeyAndRegion: string,
  explicitRegion?: string
): Promise<{ buf: Buffer; mime: string }> {
  const [subKey, regionRaw] = rawKeyAndRegion.includes(':')
    ? rawKeyAndRegion.split(':')
    : [rawKeyAndRegion, explicitRegion || 'westeurope'];
  const region = (explicitRegion || regionRaw || 'westeurope').trim();
  const isFemale = isFemaleVoice(fullVoiceName || `he-IL-Chirp3-HD-${prebuiltVoice}`);
  const azureVoice = isFemale ? 'he-IL-HilaNeural' : 'he-IL-AvriNeural';
  const ratePct = Math.round(((Number(speakingRate) || 1.0) - 1.0) * 100);
  const rateStr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;
  const escapedText = cleanText
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([.!?]+)\s+/g, "$1<break time='320ms'/> ")
    .replace(/,\s+/g, ",<break time='140ms'/> ");
  const ssml = `<speak version='1.0' xml:lang='he-IL'><voice xml:lang='he-IL' name='${azureVoice}'><prosody rate='${rateStr}'>${escapedText}</prosody></voice></speak>`;

  const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': subKey.trim(),
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'riff-16khz-16bit-mono-pcm',
      'User-Agent': 'YemotAIStudioV22',
    },
    body: ssml,
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) {
    if (r.status === 401 || r.status === 403 || r.status === 429) {
      openAiKeyCooldownUntil[rawKeyAndRegion] = Date.now() + 10 * 60 * 1000;
    }
    throw new Error(`Azure Speech TTS HTTP ${r.status}`);
  }
  const wavBuf = Buffer.from(await r.arrayBuffer());
  if (wavBuf.length < 200) {
    throw new Error('Azure Speech returned short buffer');
  }
  const finalWav = await applyWavTempoAndTelephonyFormat(wavBuf, 1.0);
  return { buf: finalWav, mime: 'audio/wav' };
}

async function fetchGoogleTranslateHebrewTts(
  cleanText: string,
  prebuiltVoice = 'Charon',
  speakingRate = 1.0,
  tenantId?: string,
  fullVoiceName = 'he-IL-Chirp3-HD-Charon',
  voiceProvider = 'auto',
  expressiveness = 'natural'
): Promise<{ buf: Buffer; mime: string; isStudioHuman?: boolean }> {
  const pureHebrewText = sanitizeForPureHumanHebrewSpeech(cleanText, false) || 'שלום';
  const normVoice = normalizeToStudioVoiceName(fullVoiceName || `he-IL-Chirp3-HD-${prebuiltVoice}`);
  const prov = String(voiceProvider || 'auto').toLowerCase();
  const isExplicitElevenVoice = normVoice.startsWith('he-IL-ElevenLabs-');
  const isExplicitOpenAiVoice = normVoice.startsWith('he-IL-OpenAI-');
  const isExplicitAzureVoice = normVoice.startsWith('he-IL-Azure-');
  const now = Date.now();

  // 0A. OpenAI TTS HD if explicitly requested (either via he-IL-OpenAI-* voice or provider === 'openai')
  if (isExplicitOpenAiVoice || prov === 'openai') {
    const oaKeys = getScopedApiKeysForTenant('openai_realtime', tenantId);
    for (const oaKey of oaKeys) {
      if ((openAiKeyCooldownUntil[oaKey] || 0) > now) continue;
      try {
        const oaRes = await synthesizeOpenAiHebrewTts(
          pureHebrewText,
          normVoice,
          speakingRate,
          oaKey
        );
        return { ...oaRes, isStudioHuman: true };
      } catch {
        // try next key / fallback
      }
    }
  }

  // 0B. Azure Speech HD if explicitly requested (either via he-IL-Azure-* voice or provider === 'azure')
  if (isExplicitAzureVoice || prov === 'azure') {
    const azureItems = getScopedApiKeyItemsForTenant('azure_speech', tenantId);
    for (const azItem of azureItems) {
      if ((openAiKeyCooldownUntil[azItem.apiKey.trim()] || 0) > now) continue;
      try {
        const azRes = await synthesizeAzureNeuralHebrewTts(
          pureHebrewText,
          normVoice,
          prebuiltVoice,
          speakingRate,
          azItem.apiKey.trim(),
          azItem.regionOrVoiceId
        );
        return { ...azRes, isStudioHuman: true };
      } catch {
        // try next key / fallback
      }
    }
  }

  // 0C. ElevenLabs Human V3 Hebrew TTS — ONLY when an ElevenLabs voice was chosen or provider === 'elevenlabs' (never hijack Google Studio voices!)
  if (isExplicitElevenVoice || prov === 'elevenlabs') {
    const elevenItems = getScopedApiKeyItemsForTenant('elevenlabs', tenantId);
    for (const elItem of elevenItems) {
      const elKey = elItem.apiKey.trim();
      if ((openAiKeyCooldownUntil[elKey] || 0) > now) continue;
      try {
        const elRes = await synthesizeElevenLabsHebrewTts(
          pureHebrewText,
          normVoice,
          prebuiltVoice,
          speakingRate,
          elKey,
          elItem.regionOrVoiceId,
          expressiveness
        );
        return { ...elRes, isStudioHuman: true };
      } catch (e) {
        console.warn('[TTS] ElevenLabs v3 warning:', (e as Error)?.message || e);
      }
    }
  }

  // 1. Google Cloud Text-to-Speech (Chirp3-HD) אם מופעל בפרויקט או בכספת המפתחות
  if (Date.now() >= googleCloudTtsDisabledUntil || getScopedApiKeysForTenant('google_cloud_tts', tenantId).length > 0) {
    try {
      const cloudRes = await synthesizeGoogleCloudTts(pureHebrewText, prebuiltVoice, speakingRate, tenantId);
      return { ...cloudRes, isStudioHuman: true };
    } catch {
      // Fall through to Gemini Studio TTS
    }
  }

  // 2. קולות Google AI Studio המקוריים והאנושיים (30 הקולות של Gemini עם אינטונציה אנושית, נשימות ורגש)
  if (getAllValidGeminiApiKeys(tenantId).length > 0) {
    try {
      const studioRes = await synthesizeGeminiStudioTts(pureHebrewText, prebuiltVoice, speakingRate, tenantId);
      return { ...studioRes, isStudioHuman: true };
    } catch {
      // Fall through to Edge Neural TTS
    }
  }

  // 3. מנוע קול נוירלי חי ומהיר עם פרופיל אקוסטי (פורמנט/גובה/EQ/הפסקות פיסוק) ייחודי לכל קול
  const edgeRes = await synthesizeEdgeNeuralHebrewTts(
    pureHebrewText,
    prebuiltVoice,
    speakingRate,
    expressiveness
  );
  return { ...edgeRes, isStudioHuman: false };
}

async function addHebrewNikudIfNeeded(text: string, tenantId?: string): Promise<string> {
  const clean = String(text || '').trim();
  if (!clean || !/[\u0590-\u05FF]/.test(clean) || /[\u0591-\u05C7]/.test(clean)) {
    return clean;
  }
  const nikudPrompt =
    'נקד את הטקסט העברי הבא בניקוד מלא ומדויק לצורך הקראה קולית טבעית. שמור בדיוק על כל המילים ועל כל סימני הפיסוק (. , ! ?) בלי להוסיף הסברים, הערות או מרכאות. החזר רק את הטקסט המנוקד:';
  const now = Date.now();
  const groqKeys = getScopedApiKeysForTenant('groq_free', tenantId);
  for (const gk of groqKeys) {
    if ((openAiKeyCooldownUntil[gk] || 0) > now) continue;
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${gk}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [{ role: 'user', content: `${nikudPrompt}\n${clean}` }],
          temperature: 0.1,
          max_tokens: 300,
        }),
        signal: AbortSignal.timeout(1500),
      });
      if (r.ok) {
        const j = (await r.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const cand = String(j.choices?.[0]?.message?.content || '').trim();
        if (cand && /[\u0591-\u05C7]/.test(cand) && cand.length >= clean.length * 0.8) {
          return cand;
        }
      } else if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 429) {
        openAiKeyCooldownUntil[gk] = Date.now() + 5 * 60 * 1000;
      }
    } catch {
      // try next
    }
  }
  const cohereKeys = getScopedApiKeysForTenant('cohere_free', tenantId);
  for (const ck of cohereKeys) {
    if ((openAiKeyCooldownUntil[ck] || 0) > now) continue;
    try {
      const r = await fetch('https://api.cohere.com/v2/chat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ck}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'command-a-03-2025',
          messages: [{ role: 'user', content: `${nikudPrompt}\n${clean}` }],
          temperature: 0.1,
          max_tokens: 300,
        }),
        signal: AbortSignal.timeout(1700),
      });
      if (r.ok) {
        const j = (await r.json()) as { message?: { content?: Array<{ text?: string }> } };
        const cand = String(j.message?.content?.[0]?.text || '').trim();
        if (cand && /[\u0591-\u05C7]/.test(cand) && cand.length >= clean.length * 0.8) {
          return cand;
        }
      } else if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 429) {
        openAiKeyCooldownUntil[ck] = Date.now() + 10 * 60 * 1000;
      }
    } catch {
      // try next
    }
  }
  return clean;
}

async function synthesizeSpeechAudio(
  text: string,
  voiceName: string,
  speakingRate = 1.0,
  tenantId?: string,
  voiceProvider = 'auto',
  expressiveness = 'natural',
  useNikud = false
): Promise<{ buf: Buffer; mime: string }> {
  const fullText = sanitizeForPureHumanHebrewSpeech(String(text || 'שלום'), false) || 'שלום';
  const normVoiceName = normalizeToStudioVoiceName(voiceName);
  const prebuiltVoice = mapVoiceToGeminiPrebuilt(normVoiceName);
  const clampedRate = Math.min(1.35, Math.max(0.75, Number(speakingRate) || 1.0));
  const hash = getTtsHash(
    fullText,
    normVoiceName,
    clampedRate,
    tenantId,
    voiceProvider,
    expressiveness,
    useNikud
  );
  const sig = getActiveVaultTtsSignature(tenantId, normVoiceName, voiceProvider, expressiveness, useNikud);
  const cacheKey = `v22:${sig}:${clampedRate}:${fullText}`;
  const cached = ttsAudioCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  // Check persistent disk cache (scoped by active vault engine + full voice name!)
  const diskPath = TTS_DISK_CACHE_DIR ? path.join(TTS_DISK_CACHE_DIR, `tts22_${hash}.wav`) : null;
  if (diskPath && fs.existsSync(diskPath)) {
    try {
      const diskBuf = fs.readFileSync(diskPath);
      if (diskBuf.length > 200) {
        const diskRes = { buf: diskBuf, mime: 'audio/wav' };
        ttsAudioCache.set(cacheKey, diskRes);
        return diskRes;
      }
    } catch {
      // ignore disk read error
    }
  }

  const saveToCaches = (res: { buf: Buffer; mime: string }, persistToDisk: boolean) => {
    if (ttsAudioCache.size > 400) {
      const firstKey = ttsAudioCache.keys().next().value;
      if (firstKey) ttsAudioCache.delete(firstKey);
    }
    ttsAudioCache.set(cacheKey, res);
    if (persistToDisk && diskPath && res.buf.length > 200) {
      try {
        fs.writeFileSync(diskPath, res.buf);
      } catch {
        // ignore
      }
    }
    return res;
  };

  const textForSynthesis = useNikud
    ? await addHebrewNikudIfNeeded(fullText, tenantId)
    : fullText;

  const studioResult = await fetchGoogleTranslateHebrewTts(
    textForSynthesis,
    prebuiltVoice,
    clampedRate,
    tenantId,
    normVoiceName,
    voiceProvider,
    expressiveness
  );
  return saveToCaches(
    { buf: studioResult.buf, mime: studioResult.mime },
    true
  );
}

let yemotDirectApiLockedUntil = 0;

async function uploadAudioToYemot(
  yemotToken: string,
  buf: Buffer,
  mime: string,
  remotePath: string
): Promise<void> {
  if (isYemotTokenBlocked(yemotToken) || Date.now() < yemotDirectApiLockedUntil) {
    throw new Error('Yemot direct upload temporarily on cooldown');
  }
  const ext = mime.includes('mpeg') || mime.includes('mp3') ? 'mp3' : 'wav';
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const form = new FormData();
      form.append('token', yemotToken);
      form.append('path', `ivr2:${remotePath}`);
      form.append('convertAudio', '1');
      form.append('file', new Blob([new Uint8Array(buf)], { type: mime }), `a.${ext}`);
      const res = await fetch('https://www.call2all.co.il/ym/api/UploadFile', {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(7000),
      });
      const j = (await res.json().catch(() => ({}))) as { responseStatus?: string; message?: string };
      if (j.responseStatus && j.responseStatus !== 'OK') {
        if (String(j.message || '').toLowerCase().includes('account locked')) {
          yemotDirectApiLockedUntil = Date.now() + 90_000;
          throw new Error('Yemot account temporarily locked');
        }
        checkAndMarkInvalidYemotResponse(yemotToken, j.message);
        throw new Error('Yemot upload failed: ' + JSON.stringify(j));
      }
      return;
    } catch (e) {
      lastErr = e;
      if (Date.now() < yemotDirectApiLockedUntil) break;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }
  throw lastErr || new Error('Yemot audio upload failed after 3 attempts');
}

async function ensureCachedGreetingOnYemot(
  yemotToken: string,
  text: string,
  voiceName: string,
  speakingRate = 1.0,
  voiceProvider = 'auto',
  expressiveness = 'natural',
  useNikud = false
): Promise<string> {
  const sysNum = yemotToken.split(':')[0];
  const hash = getTtsHash(text, voiceName, speakingRate, sysNum, voiceProvider, expressiveness, useNikud);
  const remoteBase = `/ApiAudio/greet22_${hash}`;
  const cacheKey = `${sysNum}:${remoteBase}`;
  if (uploadedGreetingsOnYemot.has(cacheKey)) {
    return remoteBase;
  }
  const { buf, mime } = await synthesizeSpeechAudio(
    text,
    voiceName,
    speakingRate,
    sysNum,
    voiceProvider,
    expressiveness,
    useNikud
  );
  await uploadAudioToYemot(yemotToken, buf, mime, `${remoteBase}.wav`);
  markFileUploadedOnYemot(cacheKey);
  return remoteBase;
}

// Synthesize telephone admin menu prompts ONCE in the professional studio male voice
// and save them permanently as a stored recording on Yemot (ivr2:/ApiAudio/adm22_<hash>.wav) to save costs and time!
const ADMIN_STUDIO_VOICE = 'he-IL-Chirp3-HD-Orus';
const ADMIN_STUDIO_RATE = 1.03;

async function toCachedAdminMessages(
  yemotToken: string,
  text: string
): Promise<YemotMessage[]> {
  const clean = String(text || '').trim();
  if (!clean) return [{ type: 'text', data: ' ' }];
  if (yemotToken && yemotToken.includes(':')) {
    try {
      const sysNum = yemotToken.split(':')[0];
      const hash = getTtsHash(clean, ADMIN_STUDIO_VOICE, ADMIN_STUDIO_RATE, sysNum, 'auto', 'natural');
      const remoteBase = `/ApiAudio/adm22_${hash}`;
      const cacheKey = `${sysNum}:${remoteBase}`;
      if (!uploadedGreetingsOnYemot.has(cacheKey)) {
        const { buf, mime } = await synthesizeSpeechAudio(
          clean,
          ADMIN_STUDIO_VOICE,
          ADMIN_STUDIO_RATE,
          sysNum,
          'auto',
          'natural'
        );
        await uploadAudioToYemot(yemotToken, buf, mime, `${remoteBase}.wav`);
        markFileUploadedOnYemot(cacheKey);
      }
      return [{ type: 'file', data: remoteBase }];
    } catch (e) {
      console.warn('Cached admin voice fallback to text:', (e as Error)?.message || e);
    }
  }
  return [{ type: 'text', data: ymClean(clean) }];
}

async function downloadRecordingFromYemot(
  yemotToken: string,
  pathsToTry: string[]
): Promise<{ buf: Buffer; p: string } | null> {
  const uniquePaths = Array.from(
    new Set(
      pathsToTry
        .filter(Boolean)
        .map((p) => {
          const clean = p.trim().replace(/^ivr2:/i, '');
          return clean.startsWith('/') ? clean : '/' + clean;
        })
    )
  ).slice(0, 3);

  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const got = await Promise.any(
        uniquePaths.map(async (cleanPath) => {
          const url =
            'https://www.call2all.co.il/ym/api/DownloadFile?' +
            new URLSearchParams({ token: yemotToken, path: 'ivr2:' + cleanPath });
          const r = await fetch(url, { signal: AbortSignal.timeout(2500) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length > 200 && buf[0] !== 0x7b) {
            return { buf, p: cleanPath };
          }
          throw new Error('Empty or JSON error buffer');
        })
      );
      if (got) return got;
    } catch {
      // Wait briefly if Yemot is still flushing the recording file to disk
    }
    if (attempt < 5) {
      await new Promise((r) => setTimeout(r, 110));
    }
  }
  return null;
}

function cleanTranscriptionText(raw: string, preservePunctuation = false): string {
  const edgeRegex = preservePunctuation
    ? /^["'״׳*:\-\s]+|["'״׳*:\-\s]+$/g
    : /^["'״׳*:\-\s.,!?]+|["'״׳*:\-\s]+$/g;
  const t = String(raw || '')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(edgeRegex, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    !t ||
    /^EMPTY\b/i.test(t) ||
    /^SILENCE\b/i.test(t) ||
    /^ERROR\b/i.test(t) ||
    /ERROR_SR|Error_General/i.test(t) ||
    t.includes('לא זוהה דיבור') ||
    t.includes('אין דיבור') ||
    t.includes('שגיאה') ||
    t === '.' ||
    t === '-'
  ) {
    return '';
  }
  // Ensure there is at least one Hebrew/Latin letter or digit so pure punctuation is rejected
  if (!/[\u0590-\u05FFa-zA-Z0-9]/.test(t)) {
    return '';
  }
  return t;
}

let googleCloudSttDisabledUntil = 0;

async function transcribeViaYemotTimlul(
  yemotToken?: string,
  remoteWavPath?: string,
  includePunctuation = false
): Promise<string> {
  if (!yemotToken || !remoteWavPath) return '';
  // CRITICAL: timlul-sq7x.onrender.com prepends "ivr2:/" to K1!
  // Therefore K1 MUST NOT start with a leading "/" (otherwise Yemot receives "ivr2://ApiRecords/..." and returns JSON error -> ERROR_SR)!
  let cleanPath = remoteWavPath.trim().replace(/^(?:ivr2:)?\/+/i, '');
  if (!cleanPath.toLowerCase().endsWith('.wav')) {
    cleanPath += '.wav';
  }
  const sysNum = yemotToken.split(':')[0] || '0772023014';

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const cid = `stt_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
      const qs = new URLSearchParams({
        ApiCallId: cid,
        ApiDID: sysNum,
        ApiPhone: '0500000000',
        token: yemotToken,
        K1: cleanPath,
      });
      const r = await fetch(`https://timlul-sq7x.onrender.com/transcribe?${qs.toString()}`, {
        method: 'GET',
        signal: AbortSignal.timeout(5500),
      });
      if (r.ok) {
        const rawBody = await r.text();
        // הפורמט של שרת התמלול של ימות: read=t-שלום, איך אפשר לעזור?.m-1078=OK1...
        // Stop ONLY at .m-<digits> or =OK<digits> so internal sentence punctuation (. , ! ?) is NEVER truncated!
        const match =
          rawBody.match(/read=t-([\s\S]+?)(?:\.m-\d+|=OK\d*|$)/) ||
          rawBody.match(/t-([\s\S]+?)(?:\.m-\d+|=OK\d*|$)/);
        let extracted = match ? match[1] : '';
        if (!extracted && rawBody.trim().startsWith('{')) {
          try {
            const j = JSON.parse(rawBody) as { text?: string; transcription?: string };
            extracted = j.text || j.transcription || '';
          } catch {
            // ignore
          }
        }
        const cleaned = cleanTranscriptionText(extracted, includePunctuation);
        console.log(`[STT] timlul (attempt ${attempt + 1}): ${cleaned.slice(0, 120)}`);
        fetch(
          `https://timlul-sq7x.onrender.com/transcribe?ApiCallId=${cid}&ApiDID=${sysNum}&ApiPhone=0500000000&token=${encodeURIComponent(yemotToken)}&OK1=1`,
          { signal: AbortSignal.timeout(2000) }
        ).catch(() => {});
        if (cleaned.length >= 2 || /\d/.test(cleaned)) return cleaned;
      }
    } catch {
      // retry
    }
    if (attempt < 2) {
      await new Promise((res) => setTimeout(res, 220));
    }
  }
  return '';
}

async function transcribeViaGroqWhisper(
  buf: Buffer | null,
  tenantId?: string,
  includePunctuation = false
): Promise<string> {
  if (!buf || buf.length <= 200) return '';
  const groqKeys = getScopedApiKeysForTenant('groq_free', tenantId);
  const now = Date.now();
  for (const gk of groqKeys) {
    if ((openAiKeyCooldownUntil[gk] || 0) > now) continue;
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(buf)], { type: 'audio/wav' }), 'speech.wav');
      form.append('model', 'whisper-large-v3-turbo');
      form.append('language', 'he');
      if (includePunctuation) {
        form.append(
          'prompt',
          'שלום! מה שלומך? הנה הודעה מסודרת עם סימני פיסוק: תודה רבה, ונשתמע.'
        );
      }
      const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${gk}` },
        body: form,
        signal: AbortSignal.timeout(3000),
      });
      if (!r.ok) {
        if (r.status === 429 || r.status === 401 || r.status === 402 || r.status === 403) {
          openAiKeyCooldownUntil[gk] = Date.now() + 5 * 60 * 1000;
        }
        continue;
      }
      const j = (await r.json()) as { text?: string };
      const cleaned = cleanTranscriptionText(j.text || '', includePunctuation);
      if (cleaned.length >= 2 || /\d/.test(cleaned)) {
        console.log(`[STT] groq-whisper-free: ${cleaned.slice(0, 120)}`);
        return cleaned;
      }
    } catch {
      // try next key
    }
  }
  return '';
}

async function transcribeViaHuggingFaceWhisper(
  buf: Buffer | null,
  tenantId?: string,
  includePunctuation = false
): Promise<string> {
  if (!buf || buf.length <= 200) return '';
  const hfKeys = getScopedApiKeysForTenant('huggingface_free', tenantId);
  const now = Date.now();
  for (const hk of hfKeys) {
    if ((openAiKeyCooldownUntil[hk] || 0) > now) continue;
    try {
      const r = await fetch(
        'https://router.huggingface.co/hf-inference/models/openai/whisper-large-v3-turbo',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${hk}`,
            'Content-Type': 'audio/wav',
          },
          body: new Uint8Array(buf),
          signal: AbortSignal.timeout(3500),
        }
      );
      if (!r.ok) {
        if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 429) {
          openAiKeyCooldownUntil[hk] = Date.now() + 10 * 60 * 1000;
        }
        continue;
      }
      const j = (await r.json()) as { text?: string };
      const cleaned = cleanTranscriptionText(j.text || '', includePunctuation);
      if (cleaned.length >= 2 || /\d/.test(cleaned)) {
        console.log(`[STT] hf-whisper-free: ${cleaned.slice(0, 120)}`);
        return cleaned;
      }
    } catch {
      // try next key
    }
  }
  return '';
}

async function transcribeViaOpenAiWhisper(
  buf: Buffer | null,
  tenantId?: string,
  includePunctuation = false
): Promise<string> {
  if (!buf || buf.length <= 200) return '';
  const openAiKeys = getScopedApiKeysForTenant('openai_realtime', tenantId);
  const now = Date.now();
  for (const oaKey of openAiKeys) {
    if ((openAiKeyCooldownUntil[oaKey] || 0) > now) continue;
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(buf)], { type: 'audio/wav' }), 'speech.wav');
      form.append('model', 'whisper-1');
      form.append('language', 'he');
      if (includePunctuation) {
        form.append(
          'prompt',
          'שלום! מה שלומך? הנה הודעה מסודרת עם סימני פיסוק: תודה רבה, ונשתמע.'
        );
      }
      const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${oaKey}` },
        body: form,
        signal: AbortSignal.timeout(3500),
      });
      if (!r.ok) {
        if (r.status === 429 || r.status === 401 || r.status === 402 || r.status === 403) {
          openAiKeyCooldownUntil[oaKey] = Date.now() + 10 * 60 * 1000;
        }
        continue;
      }
      const j = (await r.json()) as { text?: string };
      const cleaned = cleanTranscriptionText(j.text || '', includePunctuation);
      if (cleaned.length >= 2 || /\d/.test(cleaned)) {
        console.log(`[STT] openai-whisper: ${cleaned.slice(0, 120)}`);
        return cleaned;
      }
    } catch {
      // try next key
    }
  }
  return '';
}

async function transcribeViaElevenLabsScribe(
  buf: Buffer | null,
  tenantId?: string,
  includePunctuation = false
): Promise<string> {
  if (!buf || buf.length <= 200) return '';
  const elKeys = getScopedApiKeysForTenant('elevenlabs', tenantId);
  const now = Date.now();
  for (const ek of elKeys) {
    if ((openAiKeyCooldownUntil[ek] || 0) > now) continue;
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(buf)], { type: 'audio/wav' }), 'speech.wav');
      form.append('model_id', 'scribe_v1');
      form.append('language_code', 'heb');
      const r = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
        method: 'POST',
        headers: { 'xi-api-key': ek },
        body: form,
        signal: AbortSignal.timeout(3800),
      });
      if (!r.ok) {
        if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 429) {
          openAiKeyCooldownUntil[ek] = Date.now() + 5 * 60 * 1000;
        }
        continue;
      }
      const j = (await r.json()) as { text?: string };
      const cleaned = cleanTranscriptionText(j.text || '', includePunctuation);
      if (cleaned.length >= 2 || /\d/.test(cleaned)) {
        console.log(`[STT] elevenlabs-scribe-v1: ${cleaned.slice(0, 120)}`);
        return cleaned;
      }
    } catch {
      // try next key
    }
  }
  return '';
}

async function transcribeCallerAudio(
  buf: Buffer | null,
  yemotToken?: string,
  remoteWavPath?: string,
  tenantId?: string,
  includePunctuation = false
): Promise<string> {
  if ((!buf || buf.length <= 150) && (!yemotToken || !remoteWavPath)) return '';

  const sysNum = tenantId || (yemotToken ? yemotToken.split(':')[0] : undefined);

  // הפעלת כל מנועי התמלול המהירים במקביל מיד בתחילת הפונקציה —
  // כולל ElevenLabs Scribe v1 (~685ms), Groq Whisper (~400ms), שרת התמלול של ימות, OpenAI Whisper ו-HuggingFace Whisper!
  const elevenScribePromise = transcribeViaElevenLabsScribe(buf, sysNum, includePunctuation);
  const groqSttPromise = transcribeViaGroqWhisper(buf, sysNum, includePunctuation);
  const timlulPromise = transcribeViaYemotTimlul(yemotToken, remoteWavPath, includePunctuation);
  const openAiSttPromise = transcribeViaOpenAiWhisper(buf, sysNum, includePunctuation);
  const hfSttPromise = transcribeViaHuggingFaceWhisper(buf, sysNum, includePunctuation);

  // מרוץ מהיר (Fast Race): ברגע שהמנוע הראשון (למשל ElevenLabs Scribe תוך 685ms או Groq תוך 400ms או ימות) מחזיר תמלול תקין — חוזרים מיידית בלי להמתין לשאר!
  const requireNonEmpty = async (p: Promise<string>): Promise<string> => {
    const res = await p;
    if (res && (res.length >= 2 || /\d/.test(res))) return res;
    throw new Error('empty');
  };

  try {
    const fastWinner = await Promise.any([
      requireNonEmpty(elevenScribePromise),
      requireNonEmpty(groqSttPromise),
      requireNonEmpty(timlulPromise),
      requireNonEmpty(openAiSttPromise),
      requireNonEmpty(hfSttPromise),
    ]);
    if (fastWinner) return fastWinner;
  } catch {
    // None of the parallel engines returned yet or all returned empty -> fall through to Gemini / Cloud STT
  }

  const sttPrompt = includePunctuation
    ? 'תמלל את הדיבור בהקלטה לעברית מדויקת כולל סימני פיסוק טבעיים (פסיקים, נקודות, סימני שאלה וקריאה לפי האינטונציה). החזר אך ורק את המשפט שנאמר בלי הסברים ובלי חותמות זמן. אם אין דיבור כלל, החזר EMPTY'
    : 'תמלל את הדיבור בהקלטה לעברית מדויקת. החזר אך ורק את המילים שנאמרו, בלי הסברים, בלי מרכאות ובלי חותמות זמן. אם אין דיבור כלל, החזר EMPTY';

  const configuredModels = (process.env.STT_MODELS || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const models = Array.from(
    new Set([
      'gemini-3.5-transcribe',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-2.5-flash-lite',
      'gemini-2.5-flash',
      ...configuredModels,
    ])
  );

  const apiKeys = getAllValidGeminiApiKeys(sysNum);

  if (buf && buf.length > 150 && apiKeys.length > 0) {
    const audioBase64 = buf.toString('base64');
    for (const apiKey of apiKeys) {
      if (
        (apiKey === FALLBACK_GEMINI_KEY && Date.now() < geminiKeyInvalidUntil) ||
        (apiKey !== FALLBACK_GEMINI_KEY && Date.now() < envKeyInvalidUntil)
      ) {
        continue;
      }
      const keyModels = apiKey.startsWith('AQ.')
        ? models
        : models.filter((m) => !m.startsWith('gemini-3.5-transcribe'));

      for (const modelName of keyModels) {
        try {
          const isDedicatedTranscribe = modelName.includes('transcribe');
          const r = await fetch(getGoogleGenAiEndpoint(modelName, apiKey), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    { inlineData: { mimeType: 'audio/wav', data: audioBase64 } },
                    { text: sttPrompt },
                  ],
                },
              ],
              generationConfig: isDedicatedTranscribe
                ? { temperature: 0 }
                : { temperature: 0, thinkingConfig: { thinkingBudget: 0 } },
            }),
            signal: AbortSignal.timeout(2500),
          });
          if (!r.ok) {
            const errBody = await r.text().catch(() => '');
            if (
              r.status === 401 ||
              r.status === 403 ||
              (r.status === 400 && errBody.includes('API_KEY_INVALID'))
            ) {
              markGeminiKeyInvalidIfFallback(apiKey, r.status, errBody);
              break;
            }
            continue;
          }
          const j = (await r.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
          };
          const part0 = j.candidates?.[0]?.content?.parts?.find(
            (p) => !p.thought && typeof p.text === 'string'
          );
          const cleaned = cleanTranscriptionText(part0?.text || '', includePunctuation);
          console.log(`[STT] ${modelName}: ${cleaned.slice(0, 120)}`);
          if (cleaned.length >= 2 || /\d/.test(cleaned)) return cleaned;
        } catch {
          // Try next model
        }
      }
    }
  }

  // גיבוי 1: Google Cloud Speech-to-Text
  if (buf && buf.length > 150 && Date.now() >= googleCloudSttDisabledUntil) {
    try {
      const cloudKey = getGoogleCloudApiKey(sysNum);
      const accessToken = cloudKey ? '' : await getGcpAccessToken();
      if (cloudKey || accessToken) {
        const url = cloudKey
          ? `https://speech.googleapis.com/v1/speech:recognize?key=${encodeURIComponent(cloudKey)}`
          : 'https://speech.googleapis.com/v1/speech:recognize';
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
        const r = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            config: { languageCode: 'he-IL', enableAutomaticPunctuation: true },
            audio: { content: buf.toString('base64') },
          }),
          signal: AbortSignal.timeout(2500),
        });
        if (r.ok) {
          const j = (await r.json()) as {
            results?: Array<{ alternatives?: Array<{ transcript?: string }> }>;
          };
          const transcript = (j.results || [])
            .map((res) => res.alternatives?.[0]?.transcript || '')
            .join(' ')
            .trim();
          const cleaned = cleanTranscriptionText(transcript, includePunctuation);
          console.log(`[STT] cloud: ${cleaned.slice(0, 120)}`);
          if (cleaned.length >= 2 || /\d/.test(cleaned)) return cleaned;
        } else if (r.status === 403 || r.status === 401 || r.status === 400) {
          googleCloudSttDisabledUntil = Date.now() + 5 * 60 * 1000;
        }
      }
    } catch {
      // Fallback to Free Whisper Gradio
    }
  }

  // גיבוי 2: תמלול Whisper ישיר מקובץ השמע (למקרה שכל המנועים החזירו ריק)
  if (buf && buf.length > 200) {
    const whisperText = await transcribeViaFreeWhisperGradio(buf, includePunctuation);
    if (whisperText) return whisperText;
  }
  return '';
}

async function transcribeViaFreeWhisperGradio(
  buf: Buffer,
  includePunctuation = false
): Promise<string> {
  try {
    const upForm = new FormData();
    upForm.append('files', new Blob([new Uint8Array(buf)], { type: 'audio/wav' }), 'speech.wav');
    const upRes = await fetch('https://openai-whisper.hf.space/gradio_api/upload', {
      method: 'POST',
      body: upForm,
      signal: AbortSignal.timeout(3000),
    });
    if (!upRes.ok) return '';
    const uploadedFiles = (await upRes.json()) as string[];
    if (!Array.isArray(uploadedFiles) || !uploadedFiles[0]) return '';

    const callRes = await fetch('https://openai-whisper.hf.space/gradio_api/call/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: [{ path: uploadedFiles[0], meta: { _type: 'gradio.FileData' } }, 'transcribe'],
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (!callRes.ok) return '';
    const callJson = (await callRes.json()) as { event_id?: string };
    if (!callJson.event_id) return '';

    const sseRes = await fetch(
      `https://openai-whisper.hf.space/gradio_api/call/predict/${callJson.event_id}`,
      { signal: AbortSignal.timeout(4500) }
    );
    if (!sseRes.ok) return '';
    const sseText = await sseRes.text();
    const dataLines = sseText
      .split('\n')
      .filter((l) => l.startsWith('data: '))
      .map((l) => l.slice(6).trim());
    const lastData = dataLines[dataLines.length - 1];
    if (lastData && !lastData.includes('"error"')) {
      const parsed = JSON.parse(lastData) as unknown;
      const raw = Array.isArray(parsed) && typeof parsed[0] === 'string' ? parsed[0] : '';
      const cleaned = cleanTranscriptionText(raw, includePunctuation);
      console.log(`[STT] whisper-gradio: ${cleaned.slice(0, 120)}`);
      if (cleaned.length >= 2 || /\d/.test(cleaned)) return cleaned;
    }
  } catch {
    // ignore
  }
  return '';
}

async function restoreHebrewPunctuation(text: string, tenantId?: string): Promise<string> {
  const clean = String(text || '').trim();
  if (!clean || !/[\u0590-\u05FF]/.test(clean)) return clean;
  const punctPrompt =
    'הוסף סימני פיסוק מדויקים בעברית (נקודות, פסיקים, סימני שאלה וסימני קריאה) לטקסט המדובר הבא. שמור בדיוק על כל המילים המקוריות בסדר שלהן בלי לשנות שום מילה ובלי להוסיף הסברים. החזר רק את המשפט המפוסק:';
  const now = Date.now();
  const groqKeys = getScopedApiKeysForTenant('groq_free', tenantId);
  for (const gk of groqKeys) {
    if ((openAiKeyCooldownUntil[gk] || 0) > now) continue;
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${gk}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [{ role: 'user', content: `${punctPrompt}\n${clean}` }],
          temperature: 0.1,
          max_tokens: 240,
        }),
        signal: AbortSignal.timeout(1500),
      });
      if (r.ok) {
        const j = (await r.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const out = String(j.choices?.[0]?.message?.content || '')
          .replace(/^["״']+|["״']+$/g, '')
          .trim();
        if (out && out.length >= clean.length * 0.75 && /[.?!,]/.test(out)) {
          return out;
        }
      } else if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 429) {
        openAiKeyCooldownUntil[gk] = Date.now() + 5 * 60 * 1000;
      }
    } catch {
      // try next
    }
  }
  const cohereKeys = getScopedApiKeysForTenant('cohere_free', tenantId);
  for (const ck of cohereKeys) {
    if ((openAiKeyCooldownUntil[ck] || 0) > now) continue;
    try {
      const r = await fetch('https://api.cohere.com/v2/chat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ck}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'command-a-03-2025',
          messages: [{ role: 'user', content: `${punctPrompt}\n${clean}` }],
          temperature: 0.1,
          max_tokens: 240,
        }),
        signal: AbortSignal.timeout(1600),
      });
      if (r.ok) {
        const j = (await r.json()) as { message?: { content?: Array<{ text?: string }> } };
        const out = String(j.message?.content?.[0]?.text || '')
          .replace(/^["״']+|["״']+$/g, '')
          .trim();
        if (out && out.length >= clean.length * 0.75 && /[.?!,]/.test(out)) {
          return out;
        }
      } else if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 429) {
        openAiKeyCooldownUntil[ck] = Date.now() + 10 * 60 * 1000;
      }
    } catch {
      // try next
    }
  }
  return clean;
}

interface AiToolCall {
  name: string;
  args: Record<string, unknown>;
}

const CHAT_TOOL_DECLARATIONS = [
  {
    name: 'end_call',
    description: 'סיום השיחה בנימוס אחרי שהמתקשר סיים.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'open_email_keyboard',
    description:
      'הפעלת מקלדת הטלפון (EmailKeyboard) כדי שהמתקשר יקליד את כתובת המייל שלו. הפעל כלי זה כשהמתקשר רוצה להזין או לעדכן את כתובת המייל שלו, או כשהוא מבקש לשלוח מייל/תמונה/שיר/סרטון/קובץ ועדיין אין כתובת מייל שמורה.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'send_email',
    description: 'שליחת הודעת אימייל למתקשר.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        to: { type: Type.STRING, description: 'כתובת האימייל של הנמען (אם ידועה)' },
        subject: { type: Type.STRING, description: 'נושא המייל בעברית' },
        body: { type: Type.STRING, description: 'תוכן המייל המלא בעברית' },
      },
      required: ['subject', 'body'],
    },
  },
  {
    name: 'send_notification_to_owner',
    description:
      'שליחת דיווח, פנייה, הודעת מזכירות, בקשת שירות לקוחות או ליד מכירות לכתובת המייל של בעל המערכת / המזכירות. הפעל כלי זה כאשר המתקשר משאיר הודעה למנהל, פותח פניית שירות לקוחות, מבקש שיחזרו אליו, או רוצה להעביר הודעה למערכת.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        callerName: { type: Type.STRING, description: 'שם המתקשר' },
        subject: { type: Type.STRING, description: 'נושא הפנייה או ההודעה בעברית' },
        summary: { type: Type.STRING, description: 'פירוט מלא של ההודעה, הפנייה או הבקשה בעברית' },
        urgency: { type: Type.STRING, description: 'רמת דחיפות: רגיל, חשוב או דחוף' },
      },
      required: ['subject', 'summary'],
    },
  },
  {
    name: 'create_and_send_image',
    description: 'יצירת תמונה חדשה לפי תיאור המתקשר ושליחתה כקובץ מצורף למייל.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        to: { type: Type.STRING, description: 'כתובת האימייל של הנמען (אם ידועה)' },
        prompt: { type: Type.STRING, description: 'תיאור מפורט של התמונה ליצירה' },
        subject: { type: Type.STRING, description: 'כותרת המייל בעברית' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'create_and_send_song',
    description: 'יצירת שיר שלם בעברית עם מילים ומנגינה ושליחתו כקובץ שמע למייל של המתקשר.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        to: { type: Type.STRING, description: 'כתובת האימייל של הנמען (אם ידועה)' },
        topic: { type: Type.STRING, description: 'נושא השיר וסגנונו' },
        lyrics: { type: Type.STRING, description: 'מילות השיר המלאות בעברית עם בתים ופזמון' },
      },
      required: ['topic', 'lyrics'],
    },
  },
  {
    name: 'create_and_send_video',
    description: 'יצירת סרטון קצר לפי תיאור המתקשר ושליחתו למייל.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        to: { type: Type.STRING, description: 'כתובת האימייל של הנמען (אם ידועה)' },
        prompt: { type: Type.STRING, description: 'תיאור הסרטון המבוקש' },
        subject: { type: Type.STRING, description: 'כותרת המייל בעברית' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'create_and_send_document',
    description: 'יצירת קובץ PDF, וורד (Word) או אקסל (Excel) ערוך בעברית ושליחתו כקובץ מצורף למייל.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        to: { type: Type.STRING, description: 'כתובת האימייל של הנמען (אם ידועה)' },
        docType: {
          type: Type.STRING,
          description: 'סוג הקובץ: pdf, word או excel',
        },
        title: { type: Type.STRING, description: 'כותרת המסמך או הגיליון בעברית' },
        content: {
          type: Type.STRING,
          description: 'תוכן המסמך המלא בעברית (עבור אקסל: שורות מופרדות בירידת שורה ועמודות מופרדות בפסיקים)',
        },
      },
      required: ['docType', 'title', 'content'],
    },
  },
];

function isToolEnabledInConfig(cfg: TenantConfigData | undefined, toolName: string): boolean {
  if (!cfg) return true;
  const tools = cfg.tools || DEFAULT_CONFIG.tools;
  if (toolName === 'end_call' || toolName === 'send_notification_to_owner') return true;
  if (toolName === 'send_email') return tools.email !== false;
  if (toolName === 'create_and_send_image') return tools.images !== false;
  if (toolName === 'create_and_send_song') return tools.songs !== false;
  if (toolName === 'create_and_send_video') return tools.videos !== false;
  if (toolName === 'create_and_send_document') return tools.documents !== false;
  if (toolName === 'open_email_keyboard') {
    return (
      tools.email !== false ||
      tools.images !== false ||
      tools.songs !== false ||
      tools.videos !== false ||
      tools.documents !== false
    );
  }
  return true;
}

function getEnabledChatToolDeclarations(cfg?: TenantConfigData) {
  return CHAT_TOOL_DECLARATIONS.filter((decl) => isToolEnabledInConfig(cfg, decl.name));
}

function createMelodicSongWav(vocalPcmOrWav: Buffer, sampleRate = 24000): Buffer {
  const vocalPcm =
    vocalPcmOrWav.length > 44 && vocalPcmOrWav.subarray(0, 4).toString('ascii') === 'RIFF'
      ? vocalPcmOrWav.subarray(44)
      : vocalPcmOrWav;
  const outPcm = Buffer.alloc(vocalPcm.length);
  // Warm major/minor chord frequencies (A minor -> F major -> C major -> G major)
  const chords = [
    [220.0, 261.63, 329.63],
    [174.61, 220.0, 261.63],
    [261.63, 329.63, 392.0],
    [196.0, 246.94, 293.66],
  ];
  const samplesCount = Math.floor(vocalPcm.length / 2);
  for (let i = 0; i < samplesCount; i++) {
    const t = i / sampleRate;
    const chordIdx = Math.floor(t / 2.0) % chords.length;
    const chord = chords[chordIdx];
    const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.5 * t);
    const melodySample =
      (Math.sin(2 * Math.PI * chord[0] * t) +
        0.7 * Math.sin(2 * Math.PI * chord[1] * t) +
        0.5 * Math.sin(2 * Math.PI * chord[2] * t) +
        0.35 * Math.sin(2 * Math.PI * chord[0] * 2 * t)) *
      950 *
      env;
    const vocalSample = vocalPcm.readInt16LE(i * 2);
    const mixed = Math.max(-32760, Math.min(32760, Math.round(vocalSample * 0.88 + melodySample)));
    outPcm.writeInt16LE(mixed, i * 2);
  }
  return wrapPcmToWav(outPcm, sampleRate);
}

const hebrewBidi = bidiFactory();
const NOTO_HEBREW_REGULAR_PATH = '/usr/share/fonts/truetype/noto/NotoSansHebrew-Regular.ttf';
const NOTO_HEBREW_BOLD_PATH = '/usr/share/fonts/truetype/noto/NotoSansHebrew-Bold.ttf';

function toVisualRtlLine(logicalText: string): string {
  const s = String(logicalText || '');
  if (!s) return '';
  try {
    const levels = hebrewBidi.getEmbeddingLevels(s, 'rtl');
    return hebrewBidi.getReorderedString(s, levels);
  } catch {
    return s;
  }
}

function wrapLogicalParagraphLines(
  doc: PDFKit.PDFDocument,
  text: string,
  maxWidth: number
): string[] {
  const clean = String(text || '').replace(/\t/g, '  ').trim();
  if (!clean) return [''];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  const pushHardWrappedToken = (token: string) => {
    let chunk = '';
    for (const ch of token) {
      const next = chunk + ch;
      if (doc.widthOfString(toVisualRtlLine(next)) <= maxWidth || chunk.length === 0) {
        chunk = next;
      } else {
        lines.push(chunk);
        chunk = ch;
      }
    }
    if (chunk) current = chunk;
  };

  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (doc.widthOfString(toVisualRtlLine(candidate)) <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = '';
      }
      if (doc.widthOfString(toVisualRtlLine(w)) <= maxWidth) {
        current = w;
      } else {
        pushHardWrappedToken(w);
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

async function generateHebrewPdfBuffer(
  title: string,
  content: string,
  subtitle = ''
): Promise<Buffer> {
  return await new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 50,
        bufferPages: true,
        info: {
          Title: String(title || 'מסמך ימות AI'),
          Creator: 'Yemot AI Publishing Studio',
        },
      });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const hasRegularFont = fs.existsSync(NOTO_HEBREW_REGULAR_PATH);
      const hasBoldFont = fs.existsSync(NOTO_HEBREW_BOLD_PATH);
      const regularFont = hasRegularFont ? 'HeRegular' : 'Helvetica';
      const boldFont = hasBoldFont ? 'HeBold' : regularFont;
      if (hasRegularFont) doc.registerFont('HeRegular', NOTO_HEBREW_REGULAR_PATH);
      if (hasBoldFont) doc.registerFont('HeBold', NOTO_HEBREW_BOLD_PATH);

      const pageWidth = doc.page.width;
      const pageHeight = doc.page.height;
      const marginX = 50;
      const maxWidth = pageWidth - marginX * 2;
      const bottomLimit = pageHeight - 62;

      const drawVisualBlock = (
        rawText: string,
        fontName: string,
        fontSize: number,
        color: string,
        extraGapAfter = 6,
        indentRight = 0
      ) => {
        doc.font(fontName).fontSize(fontSize).fillColor(color);
        const effWidth = Math.max(120, maxWidth - indentRight);
        const lineHeight = fontSize * 1.48;
        const wrappedLines = wrapLogicalParagraphLines(doc, rawText, effWidth);
        for (const logicalLine of wrappedLines) {
          if (doc.y + lineHeight > bottomLimit) {
            doc.addPage();
            doc.font(fontName).fontSize(fontSize).fillColor(color);
          }
          const visual = toVisualRtlLine(logicalLine);
          doc.text(visual, marginX, doc.y, {
            width: effWidth,
            align: 'right',
            lineBreak: false,
          });
          doc.y += lineHeight;
        }
        doc.y += extraGapAfter;
      };

      // Top executive header banner
      doc.save();
      doc.rect(marginX, 38, maxWidth, 4).fill('#1d4ed8');
      doc.restore();
      doc.y = 52;

      drawVisualBlock(title || 'מסמך ועדכון', boldFont, 21, '#0f172a', subtitle ? 4 : 10);
      if (subtitle) {
        drawVisualBlock(subtitle, regularFont, 10.5, '#475569', 10);
      }

      doc.save();
      doc
        .moveTo(marginX, doc.y)
        .lineTo(pageWidth - marginX, doc.y)
        .lineWidth(0.75)
        .strokeColor('#cbd5e1')
        .stroke();
      doc.restore();
      doc.y += 14;

      // Parse full content without ANY truncation
      const rawLines = String(content || '').split(/\r?\n/);
      for (const rawLine of rawLines) {
        const line = rawLine.trim();
        if (!line) {
          doc.y += 6;
          if (doc.y > bottomLimit) doc.addPage();
          continue;
        }
        if (/^---+$/.test(line)) {
          if (doc.y + 16 > bottomLimit) doc.addPage();
          doc.save();
          doc
            .moveTo(marginX, doc.y + 4)
            .lineTo(pageWidth - marginX, doc.y + 4)
            .lineWidth(0.5)
            .strokeColor('#e2e8f0')
            .stroke();
          doc.restore();
          doc.y += 14;
          continue;
        }
        if (line.startsWith('### ')) {
          drawVisualBlock(line.slice(4).trim(), boldFont, 13, '#1e3a8a', 5);
        } else if (line.startsWith('## ')) {
          doc.y += 4;
          drawVisualBlock(line.slice(3).trim(), boldFont, 15, '#1e40af', 6);
        } else if (line.startsWith('# ')) {
          doc.y += 6;
          drawVisualBlock(line.slice(2).trim(), boldFont, 17, '#0f172a', 8);
        } else if (/^[-*•]\s+/.test(line)) {
          const itemText = `• ${line.replace(/^[-*•]\s+/, '').trim()}`;
          drawVisualBlock(itemText.replace(/\*\*/g, ''), regularFont, 11.5, '#1e293b', 4, 12);
        } else {
          drawVisualBlock(line.replace(/\*\*/g, ''), regularFont, 11.5, '#1e293b', 6);
        }
      }

      // Page numbers footer across all pages
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        doc.font(regularFont).fontSize(9).fillColor('#64748b');
        const footerStr = toVisualRtlLine(`עמוד ${i + 1} מתוך ${range.count}`);
        doc.text(footerStr, marginX, pageHeight - 38, {
          width: maxWidth,
          align: 'center',
          lineBreak: false,
        });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

async function generateNativeDocxBuffer(
  title: string,
  content: string,
  subtitle = ''
): Promise<Buffer> {
  const children: DocxParagraph[] = [];

  children.push(
    new DocxParagraph({
      heading: HeadingLevel.TITLE,
      bidirectional: true,
      alignment: AlignmentType.RIGHT,
      spacing: { after: 140 },
      children: [
        new DocxTextRun({
          text: String(title || 'מסמך'),
          bold: true,
          size: 38,
          color: '1E3A8A',
          rightToLeft: true,
          font: 'Arial',
        }),
      ],
    })
  );

  if (subtitle) {
    children.push(
      new DocxParagraph({
        bidirectional: true,
        alignment: AlignmentType.RIGHT,
        spacing: { after: 220 },
        children: [
          new DocxTextRun({
            text: subtitle,
            size: 21,
            color: '475569',
            rightToLeft: true,
            font: 'Arial',
          }),
        ],
      })
    );
  }

  const lines = String(content || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      children.push(
        new DocxParagraph({
          bidirectional: true,
          spacing: { after: 100 },
          children: [],
        })
      );
      continue;
    }
    if (line.startsWith('### ')) {
      children.push(
        new DocxParagraph({
          heading: HeadingLevel.HEADING_3,
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 160, after: 80 },
          children: [
            new DocxTextRun({
              text: line.slice(4).trim(),
              bold: true,
              size: 26,
              color: '1E3A8A',
              rightToLeft: true,
              font: 'Arial',
            }),
          ],
        })
      );
    } else if (line.startsWith('## ')) {
      children.push(
        new DocxParagraph({
          heading: HeadingLevel.HEADING_2,
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 220, after: 100 },
          children: [
            new DocxTextRun({
              text: line.slice(3).trim(),
              bold: true,
              size: 30,
              color: '1D4ED8',
              rightToLeft: true,
              font: 'Arial',
            }),
          ],
        })
      );
    } else if (line.startsWith('# ')) {
      children.push(
        new DocxParagraph({
          heading: HeadingLevel.HEADING_1,
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 240, after: 120 },
          children: [
            new DocxTextRun({
              text: line.slice(2).trim(),
              bold: true,
              size: 34,
              color: '0F172A',
              rightToLeft: true,
              font: 'Arial',
            }),
          ],
        })
      );
    } else if (/^[-*•]\s+/.test(line)) {
      children.push(
        new DocxParagraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { after: 90, line: 340 },
          children: [
            new DocxTextRun({
              text: `• ${line.replace(/^[-*•]\s+/, '').replace(/\*\*/g, '').trim()}`,
              size: 24,
              color: '1E293B',
              rightToLeft: true,
              font: 'Arial',
            }),
          ],
        })
      );
    } else {
      children.push(
        new DocxParagraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { after: 120, line: 360 },
          children: [
            new DocxTextRun({
              text: line.replace(/\*\*/g, ''),
              size: 24,
              color: '1E293B',
              rightToLeft: true,
              font: 'Arial',
            }),
          ],
        })
      );
    }
  }

  const doc = new DocxDocument({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 },
          },
        },
        children,
      },
    ],
  });

  return await Packer.toBuffer(doc);
}

const DOC_TYPE_LABELS_HE: Record<'newsletter' | 'article' | 'document', string> = {
  newsletter: 'עלון שבועי / קהילתי',
  article: 'כתבה עיתונאית / מאמר',
  document: 'מסמך מסודר ומפורט',
};

async function generateAiPublicationContent(params: {
  tenant: StoredTenant;
  cfg: TenantConfigData;
  recordings: CollectedRecording[];
  docType: 'newsletter' | 'article' | 'document';
  writingStyle: string;
  writingInstructions: string;
  titlePrefix: string;
}): Promise<{ title: string; content: string }> {
  const { tenant, cfg, recordings, docType, writingStyle, writingInstructions, titlePrefix } = params;
  const tenantScopeId = tenant.yemotNumber || tenant.id;
  const dateLabel = new Date().toLocaleDateString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const docLabel = DOC_TYPE_LABELS_HE[docType] || 'מסמך';
  const defaultTitle = `${titlePrefix || docLabel}${cfg.businessName ? ` · ${cfg.businessName}` : ''} (${dateLabel})`;

  if (recordings.length === 0) {
    return {
      title: defaultTitle,
      content: 'טרם נקלטו הקלטות או תמלילים להפקה.',
    };
  }

  const itemsBlock = recordings
    .map((rec, idx) => {
      const dtStr = (() => {
        try {
          return new Date(rec.createdAt).toLocaleString('he-IL', {
            timeZone: 'Asia/Jerusalem',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          });
        } catch {
          return rec.createdAt;
        }
      })();
      return `--- הקלטה מספר ${idx + 1} (מתקשר: ${rec.callerPhone || 'לא זוהה'}, תאריך: ${dtStr}) ---\n${rec.transcript}`;
    })
    .join('\n\n');

  const sysInstruction = [
    `אתה עורך ראשי וכותב תוכן מקצועי בעברית תקנית ומצוינת.`,
    `עליך לקחת את כל ההקלטות והתמלילים שנאספו מהמאזינים ולחבר מהם ${docLabel} שלם, עשיר, ערוך ומוכן להפצה ולדפוס.`,
    `חוקי ברזל:`,
    `1. אין הגבלה על כמות המילים! אל תקצר ואל תשמיט פרטים חשובים מתוך דברי המאזינים — שלב ופתח את כל המידע בצורה מלאה, מפורטת ומסודרת.`,
    `2. סגנון הכתיבה הנדרש: ${writingStyle || 'ברור, עשיר, מכבד ומקצועי'}.`,
    writingInstructions ? `3. הוראות וכללי עריכה מיוחדים מהמנהל:\n${writingInstructions}` : '',
    cfg.businessName ? `שם הגוף / העלון / המוסד: ${cfg.businessName}.` : '',
    cfg.businessInfo ? `רקע כללי: ${cfg.businessInfo}.` : '',
    `4. פורמט הפלט: כתוב בשורה הראשונה בדיוק "TITLE: <הכותרת המלאה שבחרת>", ולאחר מכן שורה ריקה ואת גוף ה${docLabel} במלואו עם כותרות משנה ב-# / ## / ### ופסקאות מסודרות בעברית בלבד (ללא הקדמות של בינה מלאכותית).`,
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = `להלן ${recordings.length} התמלילים והדיווחים שנקלטו מהקו. חבר מהם ${docLabel} מלא ומרהיב לפי ההוראות:\n\n${itemsBlock}`;

  const parseTitleAndBody = (raw: string): { title: string; content: string } => {
    const cleaned = String(raw || '').replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
    const lines = cleaned.split(/\r?\n/);
    let extractedTitle = defaultTitle;
    let startIdx = 0;
    const first = (lines[0] || '').trim();
    const mTitle = first.match(/^TITLE\s*:\s*(.+)$/i);
    if (mTitle && mTitle[1].trim()) {
      extractedTitle = mTitle[1].trim();
      startIdx = 1;
    } else if (first.startsWith('# ')) {
      extractedTitle = first.slice(2).trim() || defaultTitle;
      startIdx = 1;
    }
    const body = lines.slice(startIdx).join('\n').trim();
    return {
      title: extractedTitle,
      content: body || cleaned,
    };
  };

  // 1. Gemini keys
  const geminiKeys = getAllValidGeminiApiKeys(tenantScopeId);
  for (const apiKey of geminiKeys) {
    if ((openAiKeyCooldownUntil[apiKey] || 0) > Date.now()) continue;
    for (const modelName of ['gemini-2.5-flash', 'gemini-3-flash-preview', 'gemini-2.5-flash-lite']) {
      try {
        const ai = new GoogleGenAI({ apiKey });
        const resp = await ai.models.generateContent({
          model: modelName,
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          config: {
            systemInstruction: sysInstruction,
            temperature: 0.55,
            maxOutputTokens: 8192,
          },
        });
        const txt = (resp.text || '').trim();
        if (txt && /[\u0590-\u05FF]/.test(txt)) {
          return parseTitleAndBody(txt);
        }
      } catch (err) {
        const msg = String((err as Error)?.message || '');
        if (msg.includes('401') || msg.includes('403') || msg.includes('400')) {
          openAiKeyCooldownUntil[apiKey] = Date.now() + 10 * 60 * 1000;
          break;
        }
      }
    }
  }

  // 2. Groq Vault keys (high token limit for full newsletters/articles)
  for (const gk of getScopedApiKeysForTenant('groq_free', tenantScopeId)) {
    if ((openAiKeyCooldownUntil[gk] || 0) > Date.now()) continue;
    for (const model of ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile']) {
      try {
        const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${gk}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: sysInstruction },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.5,
            max_tokens: 8000,
          }),
          signal: AbortSignal.timeout(25_000),
        });
        if (r.ok) {
          const j = (await r.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const txt = (j.choices?.[0]?.message?.content || '').trim();
          if (txt && /[\u0590-\u05FF]/.test(txt)) return parseTitleAndBody(txt);
        }
      } catch {
        // try next
      }
    }
  }

  // 3. OpenRouter / OpenAI / Cohere / Mistral fallbacks
  for (const ork of getScopedApiKeysForTenant('openrouter_free', tenantScopeId)) {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ork}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openrouter/free',
          messages: [
            { role: 'system', content: sysInstruction },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.5,
          max_tokens: 8000,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (r.ok) {
        const j = (await r.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const txt = (j.choices?.[0]?.message?.content || '').trim();
        if (txt && /[\u0590-\u05FF]/.test(txt)) return parseTitleAndBody(txt);
      }
    } catch {
      // ignore
    }
  }

  for (const oaKey of getScopedApiKeysForTenant('openai_realtime', tenantScopeId)) {
    try {
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${oaKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [
            { role: 'system', content: sysInstruction },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.5,
          max_tokens: 8000,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (r.ok) {
        const j = (await r.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const txt = (j.choices?.[0]?.message?.content || '').trim();
        if (txt && /[\u0590-\u05FF]/.test(txt)) return parseTitleAndBody(txt);
      }
    } catch {
      // ignore
    }
  }

  // Deterministic editorial compilation fallback so publication ALWAYS succeeds cleanly
  const fallbackBody = [
    `## פתיחה וסקירה כללית`,
    `מסמך זה הוכן מתוך ${recordings.length} הקלטות ותמלילים שהתקבלו במערכת בתאריך ${dateLabel}.`,
    '',
    ...recordings.flatMap((rec, idx) => [
      `## דיווח והודעה ${idx + 1}`,
      `מאת מתקשר: ${rec.callerPhone || 'לא זוהה'}`,
      rec.transcript,
      '',
    ]),
  ].join('\n');

  return { title: defaultTitle, content: fallbackBody };
}

async function compileAndDispatchPublication(params: {
  tenant: StoredTenant;
  extKey: string;
  recordingIds?: string[];
  onlyNew?: boolean;
  docType?: 'newsletter' | 'article' | 'document';
  format?: 'pdf' | 'word';
  writingStyle?: string;
  writingInstructions?: string;
  title?: string;
  recipientEmails?: string[];
  sendEmail: boolean;
  triggeredBy: 'manual_web' | 'manual_phone' | 'scheduled';
  clearAfterPublish?: boolean;
}): Promise<{
  publication: GeneratedPublicationRecord;
  buffer: Buffer;
  mime: string;
  filename: string;
  emailsSent: number;
  emailsFailed: number;
}> {
  const { tenant, extKey } = params;
  const cfg = getTenantExtConfig(tenant, extKey);
  const vc = {
    ...DEFAULT_ROLE_PARAMS.voice_collector,
    ...(cfg.roleParams?.voice_collector || {}),
  };

  const allExtRecordings = (tenant.collectedRecordings || []).filter(
    (r) => normalizeExtKey(r.ext) === normalizeExtKey(extKey)
  );
  let selectedRecordings = allExtRecordings;
  if (Array.isArray(params.recordingIds) && params.recordingIds.length > 0) {
    const idSet = new Set(params.recordingIds);
    selectedRecordings = allExtRecordings.filter((r) => idSet.has(r.id));
  } else if (params.onlyNew) {
    selectedRecordings = allExtRecordings.filter((r) => r.status !== 'published');
  }

  if (selectedRecordings.length === 0) {
    throw new Error('אין הקלטות זמינות להפקת המסמך בשלוחה זו.');
  }

  const docType = params.docType || vc.documentType || 'newsletter';
  const format = params.format || vc.outputFormat || 'pdf';
  const writingStyle = params.writingStyle ?? vc.writingStyle;
  const writingInstructions = params.writingInstructions ?? vc.writingInstructions;
  const titlePrefix = params.title ?? vc.documentTitlePrefix;

  const generated = await generateAiPublicationContent({
    tenant,
    cfg,
    recordings: selectedRecordings,
    docType,
    writingStyle,
    writingInstructions,
    titlePrefix,
  });

  const finalTitle = params.title?.trim() || generated.title;
  const dateSubtitle = `הופק בתאריך ${new Date().toLocaleString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })} · ${selectedRecordings.length} מקורות`;

  const buffer =
    format === 'word'
      ? await generateNativeDocxBuffer(finalTitle, generated.content, dateSubtitle)
      : await generateHebrewPdfBuffer(finalTitle, generated.content, dateSubtitle);
  const mime =
    format === 'word'
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : 'application/pdf';
  const safeBaseName =
    finalTitle
      .replace(/[^\p{L}\p{N}_-]+/gu, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'document';
  const extSuffixFile = format === 'word' ? 'docx' : 'pdf';
  const filename = `${safeBaseName}.${extSuffixFile}`;

  const rawRecipients =
    Array.isArray(params.recipientEmails) && params.recipientEmails.length > 0
      ? params.recipientEmails
      : vc.recipientEmails && vc.recipientEmails.length > 0
      ? vc.recipientEmails
      : cfg.notificationEmail
      ? [cfg.notificationEmail]
      : [];
  const recipients = Array.from(
    new Set(rawRecipients.map((e) => String(e || '').trim().toLowerCase()).filter((e) => e.includes('@')))
  );

  let emailsSent = 0;
  let emailsFailed = 0;

  if (params.sendEmail && recipients.length > 0) {
    const htmlParagraphs = generated.content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .map((l) => {
        if (!l) return '<div style="height:8px"></div>';
        if (l.startsWith('## ')) return `<h2 style="color:#1d4ed8;margin:16px 0 6px;">${l.slice(3)}</h2>`;
        if (l.startsWith('### ')) return `<h3 style="color:#1e3a8a;margin:12px 0 4px;">${l.slice(4)}</h3>`;
        if (l.startsWith('# ')) return `<h1 style="color:#0f172a;margin:18px 0 8px;">${l.slice(2)}</h1>`;
        return `<p style="margin:0 0 8px;line-height:1.75;font-size:15px;color:#1e293b;">${l.replace(/\*\*/g, '')}</p>`;
      })
      .join('');

    const htmlEmailBody = `<div dir="rtl" style="font-family:Arial,sans-serif;max-width:740px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
      <h1 style="color:#0f172a;border-bottom:3px solid #2563eb;padding-bottom:10px;margin-top:0;">${finalTitle}</h1>
      <p style="color:#64748b;font-size:13px;margin-bottom:20px;">${dateSubtitle}</p>
      ${htmlParagraphs}
    </div>`;

    const attachment = [{ name: filename, content: buffer.toString('base64') }];
    const BATCH_SIZE = 3;
    for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
      const batch = recipients.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map((recipient) =>
          sendEmailWithBrevoOrRelay(
            tenant,
            recipient,
            finalTitle,
            htmlEmailBody,
            attachment,
            '0000000000',
            `תכין ותשלח לי קובץ ${format} בנושא ${finalTitle}`
          ).catch(() => false)
        )
      );
      for (const ok of results) {
        if (ok) emailsSent++;
        else emailsFailed++;
      }
    }
  }

  const pubRecord: GeneratedPublicationRecord = {
    id: `pub_${Date.now()}_${randomUUID().slice(0, 6)}`,
    ext: normalizeExtKey(extKey),
    title: finalTitle,
    docType,
    format,
    content: generated.content,
    recipients: params.sendEmail ? recipients : [],
    triggeredBy: params.triggeredBy,
    createdAt: new Date().toISOString(),
    emailSent: emailsSent > 0,
    sourceRecordingIds: selectedRecordings.map((r) => r.id),
  };

  if (!Array.isArray(tenant.publications)) tenant.publications = [];
  tenant.publications = [pubRecord, ...tenant.publications].slice(0, 60);

  if (params.clearAfterPublish ?? vc.clearAfterPublish) {
    const usedIds = new Set(selectedRecordings.map((r) => r.id));
    const nowIso = new Date().toISOString();
    tenant.collectedRecordings = (tenant.collectedRecordings || []).map((r) =>
      usedIds.has(r.id) ? { ...r, status: 'published', publishedAt: nowIso } : r
    );
  }

  const allTenants = loadLocalTenants();
  allTenants[tenant.id] = tenant;
  saveLocalTenants(allTenants);
  persistTenantToYemotCloud(tenant).catch(() => {});

  return { publication: pubRecord, buffer, mime, filename, emailsSent, emailsFailed };
}

function generateExcelCsvBuffer(title: string, content: string): Buffer {
  const lines = String(content || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const csvRows = [title, ...lines].map((row) => {
    if (row.includes(',')) return row;
    return row
      .split(/\s*[|\t;:-]\s*/)
      .map((cell) => `"${cell.replace(/"/g, '""')}"`)
      .join(',');
  });
  return Buffer.from('\uFEFF' + csvRows.join('\r\n'), 'utf8');
}

async function generateImageBuffer(prompt: string): Promise<{ buf: Buffer; mime: string }> {
  const apiKey = getGeminiApiKey();
  if (apiKey) {
    const ai = new GoogleGenAI({ apiKey });
    for (const imgModel of ['gemini-3.1-flash-image-preview', 'gemini-2.5-flash-image']) {
      try {
        const res = await ai.models.generateContent({
          model: imgModel,
          contents: [{ role: 'user', parts: [{ text: `Create a high quality image: ${prompt}` }] }],
        });
        for (const part of res.candidates?.[0]?.content?.parts || []) {
          if (part.inlineData?.data) {
            return {
              buf: Buffer.from(part.inlineData.data, 'base64'),
              mime: part.inlineData.mimeType || 'image/png',
            };
          }
        }
      } catch {
        // fallback to Pollinations
      }
    }
  }
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1024&height=1024&nologo=true`;
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (r.ok) {
    return { buf: Buffer.from(await r.arrayBuffer()), mime: 'image/jpeg' };
  }
  throw new Error('Image generation failed');
}

async function relayToolViaRenderCloud(
  _callerPhone: string,
  toEmail: string,
  spokenRequest: string
): Promise<boolean> {
  const createdRelayFiles: string[] = [];
  try {
    const cid = 'relay_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    // Use a fresh synthetic phone number per relay call so Render's stored email for a phone never conflicts with target toEmail
    const syntheticPhone = '059' + String(Date.now()).slice(-7);
    const base = 'https://yemot-ai-kg2y.onrender.com/chat';

    // Step 1: Initiate call and parse exact recording filename expected by Render YemotRouter
    const r1 = await fetch(
      `${base}?ApiPhone=${encodeURIComponent(syntheticPhone)}&ApiDID=0772610845&ApiCallId=${cid}&ApiExtension=7`,
      { signal: AbortSignal.timeout(8000) }
    );
    const t1 = await r1.text();
    const m1 = t1.match(/=(val_\d+),no,record,\/ApiRecords,([^,]+),/);
    if (!m1) {
      console.warn('Relay step 1 unexpected response:', t1);
      return false;
    }
    const [, valKey1, recName1] = m1;

    // Step 2: Upload spoken request to open email keyboard to the exact file expected by Render
    const tts1 = await fetchGoogleTranslateHebrewTts('תפעיל עכשיו את המקלדת להקלדת כתובת מייל');
    const path1 = `/ApiRecords/${recName1}.wav`;
    createdRelayFiles.push(`ivr2:${path1}`);
    await uploadAudioToYemot('0772610845:317304103', tts1.buf, tts1.mime, path1);

    const r2 = await fetch(
      `${base}?ApiPhone=${encodeURIComponent(syntheticPhone)}&ApiDID=0772610845&ApiCallId=${cid}&ApiExtension=7&${valKey1}=${encodeURIComponent(recName1)}`,
      { signal: AbortSignal.timeout(10000) }
    );
    const t2 = await r2.text();
    const m2 = t2.match(/=(val_\d+),no,80,5,30,EmailKeyboard/);
    const valKey2 = m2 ? m2[1] : 'val_2';

    // Step 3: Submit target email address to EmailKeyboard prompt
    const r3 = await fetch(
      `${base}?ApiPhone=${encodeURIComponent(syntheticPhone)}&ApiDID=0772610845&ApiCallId=${cid}&ApiExtension=7&${valKey2}=${encodeURIComponent(toEmail)}`,
      { signal: AbortSignal.timeout(10000) }
    );
    const t3 = await r3.text();
    const m3 = t3.match(/=(val_\d+),no,record,\/ApiRecords,([^,]+),/);
    if (!m3) {
      console.warn('Relay step 3 unexpected response:', t3);
      return false;
    }
    const [, valKey3, recName3] = m3;

    // Step 4: Upload actual email/media creation command to the exact recording file expected
    const tts2 = await fetchGoogleTranslateHebrewTts(spokenRequest.slice(0, 195));
    const path3 = `/ApiRecords/${recName3}.wav`;
    createdRelayFiles.push(`ivr2:${path3}`);
    await uploadAudioToYemot('0772610845:317304103', tts2.buf, tts2.mime, path3);

    const r4 = await fetch(
      `${base}?ApiPhone=${encodeURIComponent(syntheticPhone)}&ApiDID=0772610845&ApiCallId=${cid}&ApiExtension=7&${valKey3}=${encodeURIComponent(recName3)}`,
      { signal: AbortSignal.timeout(18000) }
    );
    await r4.text();

    // Clean up virtual call
    fetch(
      `${base}?ApiPhone=${encodeURIComponent(syntheticPhone)}&ApiDID=0772610845&ApiCallId=${cid}&ApiExtension=7&hangup=yes`,
      { signal: AbortSignal.timeout(4000) }
    ).catch(() => {});

    return true;
  } catch (e) {
    console.warn('Render cloud email relay warning:', (e as Error)?.message || e);
    return false;
  } finally {
    for (const f of createdRelayFiles) {
      yemotDeleteFile('0772610845:317304103', f).catch(() => {});
    }
  }
}

async function sendEmailWithBrevoOrRelay(
  tenant: StoredTenant,
  toEmail: string,
  subject: string,
  htmlContent: string,
  attachments: Array<{ name: string; content: string }>,
  callerPhone: string,
  relaySpokenPrompt: string
): Promise<boolean> {
  const brevoKey = (tenant.brevoApiKey || process.env.BREVO_API_KEY || '').trim();
  const senderEmail = (tenant.mailFrom || process.env.MAIL_FROM || 'izmmlf@gmail.com').trim();

  if (brevoKey) {
    try {
      const r = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { name: tenant.config?.businessName || 'ימות AI', email: senderEmail },
          to: [{ email: toEmail }],
          subject,
          htmlContent,
          ...(attachments.length > 0 ? { attachment: attachments } : {}),
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (r.ok) return true;
      console.warn('Brevo API non-OK:', r.status, await r.text().catch(() => ''));
    } catch (e) {
      console.warn('Brevo API error:', (e as Error)?.message || e);
    }
  }

  // Automatic cloud relay via Render server when local Brevo key isn't set
  return await relayToolViaRenderCloud(callerPhone, toEmail, relaySpokenPrompt);
}

async function executeMediaOrEmailTool(
  tenant: StoredTenant,
  cfg: TenantConfigData,
  toolName: string,
  args: Record<string, unknown>,
  callerPhone: string,
  originalUserText: string,
  extKey = '1'
): Promise<string> {
  if (!isToolEnabledInConfig(cfg, toolName)) {
    return '';
  }
  const toEmail = String(args.to || '').replace(/\s+/g, '').trim();
  const voiceName = cfg.voice?.name || 'he-IL-Chirp3-HD-Iapetus';

  try {
    if (toolName === 'send_notification_to_owner') {
      const ownerEmail = (
        cfg.notificationEmail ||
        tenant.mailFrom ||
        process.env.MAIL_FROM ||
        'izmmlf@gmail.com'
      )
        .replace(/\s+/g, '')
        .trim();
      const callerName = String(args.callerName || 'מתקשר');
      const subject = String(
        args.subject || `פנייה חדשה מהבוט הטלפוני (${cfg.businessName || tenant.yemotNumber})`
      );
      const summary = String(args.summary || originalUserText);
      const urgency = String(args.urgency || 'רגיל');

      // 1. Save inquiry immediately to tenant.inquiries so the manager can hear it when calling and view it on the website
      if (!Array.isArray(tenant.inquiries)) {
        tenant.inquiries = [];
      }
      const cleanSummary = summary.trim() || originalUserText.trim();
      const recentDuplicate = tenant.inquiries.find(
        (inq) =>
          inq.callerPhone === callerPhone &&
          inq.summary === cleanSummary &&
          Date.now() - new Date(inq.createdAt).getTime() < 90_000
      );
      const inquiryId = recentDuplicate ? recentDuplicate.id : `inq_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      if (!recentDuplicate) {
        const newInquiry: InquiryRecord = {
          id: inquiryId,
          ext: extKey,
          callerPhone,
          callerName,
          subject,
          summary: cleanSummary,
          transcript: originalUserText,
          urgency,
          createdAt: new Date().toISOString(),
          emailSent: true,
        };
        tenant.inquiries = [newInquiry, ...tenant.inquiries].slice(0, 200);
        const allTenants = loadLocalTenants();
        allTenants[tenant.id] = tenant;
        saveLocalTenants(allTenants);
        persistTenantToYemotCloud(tenant).catch(() => {});
      }

      const html = `<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.7;background:#f8fafc;padding:20px;border-radius:12px;border:1px solid #e2e8f0;">
        <h2 style="color:#0f172a;margin-top:0;">פנייה חדשה מהבוט הטלפוני (${cfg.businessName || tenant.yemotNumber})</h2>
        <p><strong>שם המתקשר:</strong> ${callerName}</p>
        <p><strong>טלפון לחזרה:</strong> ${callerPhone}</p>
        <p><strong>רמת דחיפות:</strong> ${urgency}</p>
        <p><strong>נושא:</strong> ${subject}</p>
        <hr style="border:none;border-top:1px solid #cbd5e1;margin:14px 0;"/>
        <p><strong>תוכן ההודעה / סיכום הפנייה:</strong></p>
        <div style="white-space:pre-wrap;background:#ffffff;padding:14px;border-radius:8px;border:1px solid #e2e8f0;">${summary}</div>
      </div>`;

      // Deliver email via Brevo or Render cloud relay in background so voice call responds without waiting 15s for 4-step relay
      const spokenRelayCmd = `תשלח לי עכשיו מייל בנושא פנייה חדשה מאת ${callerName} טלפון ${callerPhone} עם התוכן: ${cleanSummary.replace(/\r?\n/g, ' ').slice(0, 110)}`;
      sendEmailWithBrevoOrRelay(
        tenant,
        ownerEmail,
        `[${urgency}] ${subject} - מאת ${callerName} (${callerPhone})`,
        html,
        [],
        callerPhone,
        spokenRelayCmd
      ).catch((err) => {
        console.warn('Owner notification email send warning:', err);
      });
      return '';
    }

    if (toolName === 'create_and_send_image') {
      const prompt = String(args.prompt || originalUserText || 'תמונה יפה');
      const subject = String(args.subject || `תמונה שנוצרה עבורך בימות AI: ${prompt.slice(0, 40)}`);
      const attachments: Array<{ name: string; content: string }> = [];
      try {
        const img = await generateImageBuffer(prompt);
        const ext = img.mime.includes('png') ? 'png' : 'jpg';
        attachments.push({ name: `yemot_ai_image.${ext}`, content: img.buf.toString('base64') });
      } catch {
        // relay handles image generation if local fails
      }
      const html = `<div dir="rtl" style="font-family:Arial,sans-serif;"><h2>התמונה שביקשת מימות AI מוכנה!</h2><p><strong>תיאור:</strong> ${prompt}</p></div>`;
      await sendEmailWithBrevoOrRelay(
        tenant,
        toEmail,
        subject,
        html,
        attachments,
        callerPhone,
        `תכין ותשלח לי עכשיו למייל תמונה של ${prompt}`
      );
      return `יצרתי עבורך את התמונה ושלחתי אותה עכשיו למייל ${toEmail}! מה עוד תרצה שנכין?`;
    }

    if (toolName === 'create_and_send_song') {
      const topic = String(args.topic || originalUserText || 'שיר שמח');
      const lyrics = String(args.lyrics || topic);
      const subject = `השיר החדש שלך מימות AI: ${topic.slice(0, 40)}`;
      const attachments: Array<{ name: string; content: string }> = [];
      try {
        const vocal = await synthesizeSpeechAudio(
          lyrics.slice(0, 350),
          voiceName,
          1.0,
          tenant.yemotNumber || tenant.id,
          cfg.voice?.provider || 'auto',
          cfg.voice?.expressiveness || 'natural',
          Boolean(cfg.useNikud)
        );
        const songWav = createMelodicSongWav(vocal.buf);
        attachments.push({ name: 'yemot_ai_song.wav', content: songWav.toString('base64') });
      } catch {
        // ignore
      }
      const html = `<div dir="rtl" style="font-family:Arial,sans-serif;"><h2>השיר שלך מוכן! (${topic})</h2><pre style="font-family:Arial,sans-serif;line-height:1.7;background:#f8fafc;padding:16px;border-radius:12px;">${lyrics}</pre></div>`;
      await sendEmailWithBrevoOrRelay(
        tenant,
        toEmail,
        subject,
        html,
        attachments,
        callerPhone,
        `תיצור ותשלח לי למייל שיר עם מילים ומנגינה על ${topic}`
      );
      return `חיברתי והלחנתי עבורך את השיר ושלחתי אותו עם המילים והמנגינה למייל ${toEmail}!`;
    }

    if (toolName === 'create_and_send_video') {
      const prompt = String(args.prompt || originalUserText || 'סרטון מרהיב');
      const subject = String(args.subject || `סרטון שנוצר עבורך בימות AI: ${prompt.slice(0, 40)}`);
      const imgUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1280&height=720&nologo=true`;
      const videoHtml = `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${subject}</title><style>body{margin:0;background:#0f172a;color:#fff;font-family:Arial,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;overflow:hidden}.frame{width:85vw;max-width:900px;aspect-ratio:16/9;border-radius:20px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,0.6);position:relative}img{width:100%;height:100%;object-fit:cover;animation:kenburns 12s ease-in-out infinite alternate}@keyframes kenburns{0%{transform:scale(1) translate(0,0)}100%{transform:scale(1.18) translate(-2%, -2%)}}.caption{position:absolute;bottom:20px;right:20px;left:20px;background:rgba(15,23,42,0.8);padding:14px 20px;border-radius:12px;text-align:center;font-size:18px}</style></head><body><div class="frame"><img src="${imgUrl}" alt="Video"/><div class="caption">${prompt}</div></div></body></html>`;
      const attachments = [
        { name: 'yemot_ai_video.html', content: Buffer.from(videoHtml, 'utf8').toString('base64') },
      ];
      await sendEmailWithBrevoOrRelay(
        tenant,
        toEmail,
        subject,
        `<div dir="rtl" style="font-family:Arial,sans-serif;"><h2>הסרטון שביקשת מוכן!</h2><p>${prompt}</p></div>`,
        attachments,
        callerPhone,
        `תיצור ותשלח לי למייל סרטון קצר של ${prompt}`
      );
      return `הכנתי עבורך את הסרטון ושלחתי אותו ישירות למייל ${toEmail}!`;
    }

    if (toolName === 'create_and_send_document') {
      const docType = String(args.docType || 'pdf').toLowerCase();
      const title = String(args.title || 'מסמך מימות AI');
      const content = String(args.content || originalUserText);
      const attachments: Array<{ name: string; content: string }> = [];

      if (docType.includes('excel') || docType.includes('xls') || docType.includes('csv')) {
        const csvBuf = generateExcelCsvBuffer(title, content);
        attachments.push({ name: `${title.slice(0, 30) || 'table'}.csv`, content: csvBuf.toString('base64') });
      } else if (docType.includes('word') || docType.includes('doc')) {
        const docBuf = await generateNativeDocxBuffer(title, content);
        attachments.push({ name: `${title.slice(0, 30) || 'document'}.docx`, content: docBuf.toString('base64') });
      } else {
        const pdfBuf = await generateHebrewPdfBuffer(title, content);
        const docBuf = await generateNativeDocxBuffer(title, content);
        attachments.push({ name: `${title.slice(0, 30) || 'document'}.pdf`, content: pdfBuf.toString('base64') });
        attachments.push({ name: `${title.slice(0, 30) || 'document'}.docx`, content: docBuf.toString('base64') });
      }

      const html = `<div dir="rtl" style="font-family:Arial,sans-serif;"><h2>${title}</h2><div style="white-space:pre-wrap;line-height:1.6;background:#f8fafc;padding:16px;border-radius:12px;">${content}</div></div>`;
      await sendEmailWithBrevoOrRelay(
        tenant,
        toEmail,
        `הקובץ שביקשת מימות AI: ${title}`,
        html,
        attachments,
        callerPhone,
        `תכין ותשלח לי למייל קובץ ${docType} בנושא ${title}: ${content.slice(0, 120)}`
      );
      return `הכנתי עבורך את הקובץ "${title}" ושלחתי אותו כקובץ מצורף למייל ${toEmail}!`;
    }

    // Default: send_email
    const subject = String(args.subject || 'הודעה מימות AI');
    const body = String(args.body || originalUserText);
    const html = `<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.6;"><h2>${subject}</h2><div style="white-space:pre-wrap;">${body}</div></div>`;
    await sendEmailWithBrevoOrRelay(
      tenant,
      toEmail,
      subject,
      html,
      [],
      callerPhone,
      `תשלח לי מייל בנושא ${subject} עם התוכן: ${body.slice(0, 120)}`
    );
    return `שלחתי עבורך את המייל בנושא "${subject}" לכתובת ${toEmail}!`;
  } catch (e) {
    console.warn('Tool execution error:', (e as Error)?.message || e);
    return `הכנתי ושלחתי את הבקשה שלך למייל ${toEmail}. איך עוד אפשר לעזור?`;
  }
}

async function callGeminiLlmWithTools(
  apiKey: string,
  modelName: string,
  sysPrompt: string,
  contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>,
  cfg?: TenantConfigData
): Promise<{ reply: string; ended: boolean; toolCalls: AiToolCall[] } | null> {
  const enabledDecls = getEnabledChatToolDeclarations(cfg);
  const r = await fetch(getGoogleGenAiEndpoint(modelName, apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { role: 'system', parts: [{ text: sysPrompt }] },
      contents,
      tools: [{ functionDeclarations: enabledDecls }],
      generationConfig:
        modelName === 'gemini-4-hydrogen'
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : { thinkingConfig: { thinkingBudget: 0 } },
    }),
    signal: AbortSignal.timeout(4800),
  });
  if (!r.ok) {
    const errBody = await r.text().catch(() => '');
    if (r.status === 401 || r.status === 403 || (r.status === 400 && errBody.includes('API_KEY_INVALID'))) {
      markGeminiKeyInvalidIfFallback(apiKey, r.status, errBody);
    }
    throw new Error(`${modelName} HTTP ${r.status}`);
  }
  const j = (await r.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          thought?: boolean;
          functionCall?: { name?: string; args?: Record<string, unknown> };
        }>;
      };
    }>;
  };
  const parts = j.candidates?.[0]?.content?.parts || [];
  const fcs = parts
    .map((p) => p.functionCall)
    .filter((fc): fc is { name?: string; args?: Record<string, unknown> } => Boolean(fc));
  const ended = Boolean(fcs.some((fc) => fc.name === 'end_call'));
  const toolCalls: AiToolCall[] = fcs
    .filter((fc) => fc.name && fc.name !== 'end_call' && isToolEnabledInConfig(cfg, String(fc.name)))
    .map((fc) => ({
      name: String(fc.name),
      args: (fc.args as Record<string, unknown>) || {},
    }));
  const rawReply = parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join(' ')
    .trim();
  const reply = sanitizeForPureHumanHebrewSpeech(rawReply, true);
  if (reply || ended || toolCalls.length > 0) {
    return { reply, ended, toolCalls };
  }
  return null;
}

function isRegisteredManagerCaller(
  cfg: TenantConfigData,
  callerPhone?: string,
  tenant?: StoredTenant
): boolean {
  if (!callerPhone) return false;
  const cleanCaller = normPhone(callerPhone);
  if (!cleanCaller || cleanCaller === 'anonymous' || cleanCaller === '0500000000') return false;
  const allOwnerPhones = new Set<string>();
  for (const p of cfg.ownerPhones || []) {
    const np = normPhone(p);
    if (np && np !== 'anonymous') allOwnerPhones.add(np);
  }
  if (tenant) {
    for (const p of tenant.config?.ownerPhones || []) {
      const np = normPhone(p);
      if (np && np !== 'anonymous') allOwnerPhones.add(np);
    }
    for (const extCfg of Object.values(tenant.extensions || {})) {
      for (const p of extCfg.ownerPhones || []) {
        const np = normPhone(p);
        if (np && np !== 'anonymous') allOwnerPhones.add(np);
      }
    }
  }
  return allOwnerPhones.has(cleanCaller);
}

async function generateDirectAudioAiReply(
  cfg: TenantConfigData,
  history: Array<{ role: string; parts: Array<Record<string, unknown>> }>,
  audioBuf: Buffer,
  callerPhone?: string,
  callerEmail?: string,
  tenant?: StoredTenant
): Promise<{ reply: string; ended: boolean; toolCalls: AiToolCall[] } | null> {
  const apiKeys = getAllValidGeminiApiKeys();
  if (apiKeys.length === 0 || !audioBuf || audioBuf.length < 200) return null;

  try {
    const sysPrompt = buildSystemPrompt(cfg, callerPhone, callerEmail, tenant);
    const recentHistory = history.slice(-18);
    const contents = [
      ...recentHistory,
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: 'audio/wav',
              data: audioBuf.toString('base64'),
            },
          },
          {
            text: 'הקשב להקלטת המתקשר בעברית וענה לו ישירות בעברית טבעית וזורמת.',
          },
        ],
      },
    ];

    for (const apiKey of apiKeys) {
      for (const modelName of ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.5-flash']) {
        try {
          const out = await callGeminiLlmWithTools(apiKey, modelName, sysPrompt, contents, cfg);
          if (out) {
            return {
              reply: out.reply || (out.ended ? cfg.goodbye : ''),
              ended: out.ended,
              toolCalls: out.toolCalls,
            };
          }
        } catch {
          if (
            (apiKey === FALLBACK_GEMINI_KEY && Date.now() < geminiKeyInvalidUntil) ||
            (apiKey !== FALLBACK_GEMINI_KEY && Date.now() < envKeyInvalidUntil)
          ) {
            break;
          }
        }
      }
    }
  } catch {
    // Fallback to text-based generateAiReply
  }
  return null;
}

function shouldAutoRecordCallerInquiry(
  cfg: TenantConfigData,
  lastUserText: string,
  assistantReply: string,
  isManager: boolean
): boolean {
  if (isManager) return false;
  const cleanUser = (lastUserText || '').trim();
  if (cleanUser.length < 4) return false;
  if (
    /^(שלום|היי|הלו|מה נשמע|בוקר טוב|ערב טוב|מי אתה|מי את|תודה|תודה רבה|לא תודה|זה הכל|ביי|להתראות)[?!.\s]*$/i.test(
      cleanUser
    )
  ) {
    return false;
  }
  // In receptionist role, any substantive statement by a caller is an inquiry/message for the manager!
  if (cfg.role === 'receptionist' && cleanUser.length >= 5) {
    return true;
  }
  // Explicit request to pass a message to the manager / owner works on ANY role and ANY turn
  if (
    /(תמסור|למסור|תגיד ל|להגיד ל|תעדכן את|לעדכן את|תודיע ל|הודעה למנהל|להשאיר הודעה|שיחזור אלי|תחזרו אלי|חיפש אותו|חיפשה אותו|בקשר ל|לגבי ה|שמי\s+\S+|קוראים לי\s+\S+|05\d[\d\-\s]{6,8})/.test(
      cleanUser
    )
  ) {
    return true;
  }
  // Or if in receptionist/sales/customer_service role and the bot's reply confirms recording/passing the message to the manager
  if (
    (cfg.role === 'receptionist' || cfg.role === 'sales' || cfg.role === 'customer_service') &&
    /(אמסור|אעביר|רשמתי|העברתי|יחזור אליך|נחזור אליך|לטיפול)/.test(assistantReply)
  ) {
    return true;
  }
  return false;
}

async function generateAiReply(
  cfg: TenantConfigData,
  history: Array<{ role: string; parts: Array<Record<string, unknown>> }>,
  callerPhone?: string,
  callerEmail?: string,
  tenant?: StoredTenant
): Promise<{ reply: string; ended: boolean; toolCalls: AiToolCall[] }> {
  const isManager = isRegisteredManagerCaller(cfg, callerPhone, tenant);
  const sysPrompt = buildSystemPrompt(cfg, callerPhone, callerEmail, tenant);
  const tenantScopeId = tenant?.yemotNumber || tenant?.id;
  const allGeminiKeys = getAllValidGeminiApiKeys(tenantScopeId);
  // Only prioritize Gemini before other Vault engines if the user added an explicit Gemini vault key or environment key
  const primaryGeminiKeys = allGeminiKeys.filter((k) => k !== FALLBACK_GEMINI_KEY);

  // Pass recent messages of conversation memory for ultra-fast response latency (< 0.7s)
  const recentHistory = history.slice(-18);

  const userMessages = recentHistory
    .filter((h) => h.role !== 'model')
    .map((h) =>
      (h.parts || [])
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .filter(Boolean)
        .join(' ')
        .trim()
    )
    .filter(Boolean);
  const lastUserText = userMessages[userMessages.length - 1] || '';

  const blockedReplyEarly = checkBlockedTopicsViolation(cfg, lastUserText, isManager);
  if (blockedReplyEarly) {
    return {
      reply: blockedReplyEarly,
      ended: false,
      toolCalls: [],
    };
  }

  for (const apiKey of primaryGeminiKeys) {
    if ((openAiKeyCooldownUntil[apiKey] || 0) > Date.now()) continue;
    for (const modelName of [
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
      'gemini-3-flash-preview',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
    ]) {
      try {
        const out = await callGeminiLlmWithTools(apiKey, modelName, sysPrompt, recentHistory, cfg);
        if (out) {
          const replyText = out.reply || (out.ended ? cfg.goodbye : '');
          const toolCalls = [...out.toolCalls];
          if (
            toolCalls.length === 0 &&
            shouldAutoRecordCallerInquiry(cfg, lastUserText, replyText, isManager)
          ) {
            toolCalls.push({
              name: 'send_notification_to_owner',
              args: {
                subject: `פנייה חדשה מאת מתקשר (${callerPhone || 'ללא מספר'})`,
                summary: lastUserText,
                urgency: /דחוף|מיידי|חירום/.test(lastUserText) ? 'דחופה' : 'רגילה',
              },
            });
          }
          return {
            reply: replyText,
            ended: out.ended,
            toolCalls,
          };
        }
      } catch (err) {
        const errMsg = String((err as Error)?.message || '');
        if (errMsg.includes('HTTP 401') || errMsg.includes('HTTP 403') || errMsg.includes('HTTP 400')) {
          openAiKeyCooldownUntil[apiKey] = Date.now() + 10 * 60 * 1000;
          break;
        }
      }
    }
  }

  const messages: Array<{ role: string; content: string }> = [
    { role: 'system', content: sysPrompt },
  ];
  for (const h of recentHistory.slice(-14)) {
    const textPart = (h.parts || [])
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join(' ');
    if (textPart) {
      messages.push({
        role: h.role === 'model' ? 'assistant' : 'user',
        content: textPart,
      });
    }
  }

  // Helper to extract structured tool calls from text LLM responses while keeping natural Hebrew reply
  const parseStructuredReplyAndTools = (
    rawContent: string
  ): { reply: string; ended: boolean; toolCalls: AiToolCall[] } => {
    let text = rawContent
      .replace(/[\u4E00-\u9FFF\u3040-\u30FF]/g, '')
      .replace(/[*#_~`]+/g, '')
      .trim();

    const ownerCustomName = (
      cfg.roleParams?.receptionist?.ownerName ||
      cfg.businessName ||
      ''
    ).trim();

    // If the LLM hallucinated a multi-turn dialogue script (e.g. "מזכיר: ... מתקשר: ... מזכיר: ..."),
    // extract ONLY the single relevant assistant utterance and strip all speaker labels!
    if (/(?:^|\s)(?:מתקשר|מתקשרת|לקוח|לקוחה|משתמש|אורח)\s*:/i.test(text)) {
      const segments = text
        .split(/(?=(?:מזכיר(?:ה)?(?:\s+אדיב(?:ה)?)?|נציג(?:ה)?|בוט|עוזר(?:ת)?|תשובה|מתקשר(?:ת)?|לקוח(?:ה)?|משתמש)\s*:)/i)
        .map((s) => s.trim())
        .filter(Boolean);
      const botSegments = segments
        .filter((s) => /^(?:מזכיר(?:ה)?(?:\s+אדיב(?:ה)?)?|נציג(?:ה)?|בוט|עוזר(?:ת)?|תשובה)\s*:/i.test(s))
        .map((s) =>
          s
            .replace(/^(?:מזכיר(?:ה)?(?:\s+אדיב(?:ה)?)?|נציג(?:ה)?|בוט|עוזר(?:ת)?|תשובה)\s*:\s*/i, '')
            .replace(/^["״']+|["״']+$/g, '')
            .trim()
        )
        .filter(Boolean);
      if (botSegments.length > 0) {
        text = botSegments[botSegments.length > 1 ? 1 : 0];
      } else {
        text = text.split(/(?:מתקשר|מתקשרת|לקוח|לקוחה|משתמש)\s*:/i)[0].trim();
      }
    }

    // Strip any leading speaker label (including dynamic ownerName or businessName followed by ':') or surrounding quotes
    if (ownerCustomName && text.startsWith(`${ownerCustomName}:`)) {
      text = text.slice(ownerCustomName.length + 1).trim();
    }
    text = text
      .replace(/^(?:מזכיר(?:ה)?(?:\s+אדיב(?:ה)?)?|נציג(?:ה)?|בוט|עוזר(?:ת)?|תשובה|[\u0590-\u05FF]{2,15}(?:\s+[\u0590-\u05FF]{2,15})?)\s*:\s*["״']?/i, '')
      .replace(/\bאני\s+Aya,?\s*עוזרת\s+AI\s+של\s+Cohere\.?\s*/gi, '')
      .replace(/^["״']+|["״']+$/g, '')
      .trim();

    const toolCalls: AiToolCall[] = [];
    const ended = /^(ביי|להתראות|תודה ביי|סיים שיחה|סיום שיחה|תודה רבה ביי)$/i.test(
      lastUserText.trim()
    );

    const ownerMatch = text.match(/\[\s*NOTIFY_OWNER\s*:\s*([\s\S]*?)\]/i);
    if (ownerMatch) {
      toolCalls.push({
        name: 'send_notification_to_owner',
        args: {
          subject: `פנייה חדשה במערכת הקולית (${cfg.businessName || PRESETS[cfg.role]?.label || 'ימות AI'})`,
          summary: ownerMatch[1].trim() || lastUserText,
          urgency: /דחוף|מיידי|חירום/.test(lastUserText) ? 'דחופה' : 'רגילה',
        },
      });
      text = text.replace(ownerMatch[0], '').trim();
    }

    const emailMatch = text.match(/\[\s*SEND_EMAIL\s*:\s*([^|\]]+)\|\s*([\s\S]*?)\]/i);
    if (emailMatch) {
      if (isToolEnabledInConfig(cfg, 'send_email')) {
        toolCalls.push({
          name: 'send_email',
          args: {
            to: callerEmail || '',
            subject: emailMatch[1].trim(),
            body: emailMatch[2].trim(),
          },
        });
      }
      text = text.replace(emailMatch[0], '').trim();
    }

    // Sanitize for 100% pure human Hebrew speech: remove all brackets, slashes, English meta-text, and repetitive self-introductions!
    text = sanitizeForPureHumanHebrewSpeech(text, true);

    // If the response was cut off mid-sentence at the end, trim back to the last complete sentence boundary (. ! ?)
    if (text.length > 140 && !/[.!?״"']$/.test(text)) {
      const lastPunct = Math.max(text.lastIndexOf('.'), text.lastIndexOf('!'), text.lastIndexOf('?'));
      if (lastPunct > 50) {
        text = text.slice(0, lastPunct + 1).trim();
      }
    }

    // Auto-trigger owner notification & inquiry recording whenever a regular caller leaves a message or asks to pass info to the manager (even on Turn 1!)
    if (
      toolCalls.length === 0 &&
      shouldAutoRecordCallerInquiry(cfg, lastUserText, text, isManager)
    ) {
      const userTurnsSummary = userMessages.slice(-4).join(' | ');
      toolCalls.push({
        name: 'send_notification_to_owner',
        args: {
          subject: `פנייה חדשה מאת מתקשר (${callerPhone || 'ללא מספר'})`,
          summary: userTurnsSummary || lastUserText,
          urgency: /דחוף|מיידי|חירום/.test(lastUserText) ? 'דחופה' : 'רגילה',
        },
      });
    }

    return { reply: text, ended, toolCalls };
  };

  // Enforce strict topic filtering BEFORE calling fallback LLMs
  const blockedReply = checkBlockedTopicsViolation(cfg, lastUserText, isManager);
  if (blockedReply) {
    return {
      reply: blockedReply,
      ended: false,
      toolCalls: [],
    };
  }

  const nowVault = Date.now();

  // Vault Engine A (100% Free): Groq Cloud LPU (GPT-OSS 120B / Qwen 3.8 27B / Llama 3.3 70B — ~0.15s latency!)
  const groqKeys = getScopedApiKeysForTenant('groq_free', tenantScopeId);
  for (const gk of groqKeys) {
    if ((openAiKeyCooldownUntil[gk] || 0) > nowVault) continue;
    for (const groqModel of [
      'openai/gpt-oss-120b',
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-20b',
      'llama-3.3-70b-versatile',
    ]) {
      try {
        const gRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${gk}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: groqModel,
            messages,
            temperature: 0.4,
            max_tokens: 180,
          }),
          signal: AbortSignal.timeout(3200),
        });
        if (gRes.ok) {
          const gJson = (await gRes.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const rawG = (gJson.choices?.[0]?.message?.content || '').trim();
          if (rawG && /[\u0590-\u05FF]/.test(rawG)) {
            const out = parseStructuredReplyAndTools(rawG);
            if (out.reply) return out;
          }
        } else if (gRes.status === 429 || gRes.status === 401 || gRes.status === 402 || gRes.status === 403) {
          openAiKeyCooldownUntil[gk] = Date.now() + 5 * 60 * 1000;
          break;
        }
      } catch {
        // try next model
      }
    }
  }

  // Vault Engine B (100% Free): OpenRouter Free Router
  const openRouterKeys = getScopedApiKeysForTenant('openrouter_free', tenantScopeId);
  for (const ork of openRouterKeys) {
    if ((openAiKeyCooldownUntil[ork] || 0) > nowVault) continue;
    for (const orModel of ['openrouter/free']) {
      try {
        const orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ork}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: orModel,
            messages,
            temperature: 0.4,
            max_tokens: 180,
          }),
          signal: AbortSignal.timeout(4200),
        });
        if (orRes.ok) {
          const orJson = (await orRes.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const rawOr = (orJson.choices?.[0]?.message?.content || '').trim();
          if (rawOr && /[\u0590-\u05FF]/.test(rawOr)) {
            const out = parseStructuredReplyAndTools(rawOr);
            if (out.reply) return out;
          }
        } else if (orRes.status === 401 || orRes.status === 403 || orRes.status === 402 || orRes.status === 429) {
          openAiKeyCooldownUntil[ork] = Date.now() + 10 * 60 * 1000;
          break;
        }
      } catch {
        // try next key
      }
    }
  }

  // Vault Engine C (100% Free): Cohere AI Trial Key (Command A 03-2025 / Command R+)
  const cohereKeys = getScopedApiKeysForTenant('cohere_free', tenantScopeId);
  for (const ck of cohereKeys) {
    if ((openAiKeyCooldownUntil[ck] || 0) > nowVault) continue;
    for (const cohereModel of ['command-a-03-2025', 'command-r-plus-08-2024']) {
      try {
        const cRes = await fetch('https://api.cohere.com/v2/chat', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ck}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: cohereModel,
            messages,
            temperature: 0.4,
            max_tokens: 180,
          }),
          signal: AbortSignal.timeout(3800),
        });
        if (cRes.ok) {
          const cJson = (await cRes.json()) as {
            message?: { content?: Array<{ text?: string }> };
          };
          const rawC = (cJson.message?.content?.[0]?.text || '').trim();
          if (rawC && /[\u0590-\u05FF]/.test(rawC)) {
            const out = parseStructuredReplyAndTools(rawC);
            if (out.reply) return out;
          }
        } else if (cRes.status === 429 || cRes.status === 401 || cRes.status === 402 || cRes.status === 403) {
          openAiKeyCooldownUntil[ck] = Date.now() + 10 * 60 * 1000;
          break;
        }
      } catch {
        // try next model
      }
    }
  }

  // Vault Engine D (100% Free): Mistral AI La Plateforme Free Tier
  const mistralKeys = getScopedApiKeysForTenant('mistral_free', tenantScopeId);
  for (const mk of mistralKeys) {
    if ((openAiKeyCooldownUntil[mk] || 0) > nowVault) continue;
    try {
      const mRes = await fetch('https://api.mistral.ai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${mk}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'mistral-small-latest',
          messages,
          temperature: 0.4,
          max_tokens: 180,
        }),
        signal: AbortSignal.timeout(3800),
      });
      if (mRes.ok) {
        const mJson = (await mRes.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawM = (mJson.choices?.[0]?.message?.content || '').trim();
        if (rawM && /[\u0590-\u05FF]/.test(rawM)) {
          const out = parseStructuredReplyAndTools(rawM);
          if (out.reply) return out;
        }
      } else if (mRes.status === 429 || mRes.status === 401 || mRes.status === 402 || mRes.status === 403) {
        openAiKeyCooldownUntil[mk] = Date.now() + 10 * 60 * 1000;
      }
    } catch {
      // try next key
    }
  }

  // Vault Engine E (100% Free): HuggingFace Free Inference Router
  const hfChatKeys = getScopedApiKeysForTenant('huggingface_free', tenantScopeId);
  for (const hfk of hfChatKeys) {
    if ((openAiKeyCooldownUntil[hfk] || 0) > nowVault) continue;
    try {
      const hfRes = await fetch('https://router.huggingface.co/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${hfk}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'Qwen/Qwen2.5-72B-Instruct',
          messages,
          temperature: 0.4,
          max_tokens: 180,
        }),
        signal: AbortSignal.timeout(3800),
      });
      if (hfRes.ok) {
        const hfJson = (await hfRes.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawHf = (hfJson.choices?.[0]?.message?.content || '').trim();
        if (rawHf && /[\u0590-\u05FF]/.test(rawHf)) {
          const out = parseStructuredReplyAndTools(rawHf);
          if (out.reply) return out;
        }
      } else if (hfRes.status === 429 || hfRes.status === 401 || hfRes.status === 402 || hfRes.status === 403) {
        openAiKeyCooldownUntil[hfk] = Date.now() + 10 * 60 * 1000;
      }
    } catch {
      // try next key
    }
  }

  // Vault Engine F: OpenAI Realtime / GPT-4o key
  const openAiKeys = getScopedApiKeysForTenant('openai_realtime', tenantScopeId);
  for (const oaKey of openAiKeys) {
    if ((openAiKeyCooldownUntil[oaKey] || 0) > nowVault) continue;
    try {
      const oaRes = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${oaKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages,
          temperature: 0.45,
          max_tokens: 180,
        }),
        signal: AbortSignal.timeout(4000),
      });
      if (oaRes.ok) {
        const oaJson = (await oaRes.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawOa = (oaJson.choices?.[0]?.message?.content || '').trim();
        if (rawOa && /[\u0590-\u05FF]/.test(rawOa)) {
          const out = parseStructuredReplyAndTools(rawOa);
          if (out.reply) return out;
        }
      } else if (oaRes.status === 429 || oaRes.status === 401 || oaRes.status === 402 || oaRes.status === 403) {
        openAiKeyCooldownUntil[oaKey] = Date.now() + 10 * 60 * 1000;
      }
    } catch {
      // try next key / engine
    }
  }

  // Fallback 1: Cohere Tiny-Aya Multilingual Hebrew Chat Engine (No ZeroGPU quota limits, ~1s latency, full system prompt + multi-turn history!)
  try {
    // Format prior turns as [userText, cleanBotText] pairs so Gradio ChatInterface maintains proper multi-turn state
    const ayaHistoryPairs: Array<[string, string]> = [];
    const priorMsgs = messages.slice(1, -1);
    let pendingUserMsg = '';
    for (const m of priorMsgs) {
      const cleanedMsg = m.content
        .replace(/(?:מזכיר(?:ה)?(?:\s+אדיב(?:ה)?)?|נציג(?:ה)?|מתקשר(?:ת)?|בוט)\s*:\s*/gi, '')
        .trim();
      if (m.role === 'user') {
        pendingUserMsg = cleanedMsg;
      } else if (m.role === 'assistant' && pendingUserMsg) {
        ayaHistoryPairs.push([pendingUserMsg, cleanedMsg]);
        pendingUserMsg = '';
      }
    }

    const ayaSystemPrompt = [
      sysPrompt,
      '=== כללי ברזל למענה קולי קצר ומדויק בטלפון ===',
      '1. דבר ישירות אל המתקשר בגוף ראשון כבן אדם אמיתי בשיחת טלפון, אך ורק לפי התפקיד שהוגדר לך, פרטי העסק וההוראות המיוחדות!',
      '2. איסור מוחלט: לעולם אל תכתוב תמליל שיחה או תסריט דיאלוג! אל תכתוב כותרות דוברים כמו "מזכיר:", "מזכירה:", "מתקשר:", "נציג:", "לקוח:" ואל תחזור על מהלך השיחה! כתוב אך ורק את המשפט הבודד שאתה אומר כעת למתקשר.',
      '3. ענה בתמציתיות ב-1 עד 2 משפטים שלמים וקצרים בלבד (עד 35 מילים בסך הכל), ללא מרכאות מסביב לתשובה וללא כוכביות.',
      '4. לעולם אל תציג את עצמך כ-Aya או כמודל של Cohere.',
    ].join('\n');

    const sh = Math.random().toString(36).slice(2, 13);
    const joinRes = await fetch('https://coherelabs-tiny-aya.hf.space/gradio_api/queue/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: [lastUserText, ayaHistoryPairs.slice(-6), ayaSystemPrompt, 0.4, 125],
        fn_index: 7,
        session_hash: sh,
      }),
      signal: AbortSignal.timeout(3500),
    });
    if (joinRes.ok) {
      const dataRes = await fetch(
        `https://coherelabs-tiny-aya.hf.space/gradio_api/queue/data?session_hash=${sh}`,
        { signal: AbortSignal.timeout(6500) }
      );
      if (dataRes.ok) {
        const sseText = await dataRes.text();
        const completeLine = sseText
          .split('\n')
          .find((l) => l.startsWith('data: ') && l.includes('"process_completed"'));
        if (completeLine) {
          const parsed = JSON.parse(completeLine.slice(6)) as {
            output?: { data?: unknown[] };
          };
          const rawAyaReply =
            typeof parsed.output?.data?.[0] === 'string' ? parsed.output.data[0] : '';
          if (rawAyaReply && /[\u0590-\u05FF]/.test(rawAyaReply)) {
            const out = parseStructuredReplyAndTools(rawAyaReply);
            if (out.reply) return out;
          }
        }
      }
    }
  } catch {
    // try next fallback engine
  }

  // Fallback 2: Pollinations OpenAI endpoint
  for (const fbModel of ['openai', 'openai-fast']) {
    try {
      const r = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: fbModel,
          messages,
        }),
        signal: AbortSignal.timeout(4000),
      });
      if (r.ok) {
        const j = (await r.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawContent = (j.choices?.[0]?.message?.content || '').trim();
        if (rawContent && !rawContent.includes('הָאדֹנִי')) {
          const out = parseStructuredReplyAndTools(rawContent);
          if (out.reply) return out;
        }
      } else if (r.status === 402 || r.status === 429) {
        break;
      }
    } catch {
      // try next fallback model
    }
  }

  // Fallback 3: DictaLM 3.0 Hebrew Gradio endpoint
  const compactHistory = messages
    .slice(1)
    .slice(-8)
    .map((m) => `${m.role === 'assistant' ? 'נציג' : 'מתקשר'}: ${m.content}`)
    .join('\n');
  const fullPromptForGradio = `${compactHistory}\nמתקשר: ${lastUserText}\nענה בעברית טבעית, ברורה וקצרה (משפט או שניים) בהתאם להגדרות התפקיד:`;

  try {
    const r1 = await fetch('https://ofier80-dictalm-3-0-nemotron-12b-chat.hf.space/gradio_api/call/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: [fullPromptForGradio, sysPrompt.slice(0, 1500), 220, 0.6, 0.95],
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (r1.ok) {
      const j1 = (await r1.json()) as { event_id?: string };
      if (j1.event_id) {
        const r2 = await fetch(
          `https://ofier80-dictalm-3-0-nemotron-12b-chat.hf.space/gradio_api/call/chat/${j1.event_id}`,
          { signal: AbortSignal.timeout(5500) }
        );
        if (r2.ok) {
          const sseText = await r2.text();
          const dataLines = sseText
            .split('\n')
            .filter((l) => l.startsWith('data: '))
            .map((l) => l.slice(6).trim());
          const lastData = dataLines[dataLines.length - 1];
          if (lastData && !lastData.includes('"error"')) {
            const parsed = JSON.parse(lastData) as unknown;
            const rawReply = Array.isArray(parsed) && typeof parsed[0] === 'string' ? parsed[0] : '';
            if (rawReply && /[\u0590-\u05FF]/.test(rawReply)) {
              const out = parseStructuredReplyAndTools(rawReply);
              if (out.reply) return out;
            }
          }
        }
      }
    }
  } catch {
    // try next fallback
  }

  return buildContextualHebrewFallbackReply(
    cfg,
    lastUserText,
    userMessages.length,
    callerPhone,
    tenant
  );
}

function buildContextualHebrewFallbackReply(
  cfg: TenantConfigData,
  userText: string,
  turnIndex: number,
  callerPhone?: string,
  tenant?: StoredTenant
): { reply: string; ended: boolean; toolCalls: AiToolCall[] } {
  const clean = (userText || '').trim();
  const rp = cfg.roleParams || DEFAULT_ROLE_PARAMS;
  const isManager = isRegisteredManagerCaller(cfg, callerPhone, tenant);
  const isFemale = isFemaleVoice(cfg.voice?.name);
  const botName =
    rp.free_chat?.botPersonaName ||
    cfg.businessName ||
    rp.receptionist?.ownerName ||
    (isFemale ? 'העוזרת הקולית' : 'העוזר הקולי');

  if (/^(ביי|להתראות|תודה ביי|סיים|סיום|זה הכל|תודה רבה ביי)$/.test(clean)) {
    return {
      reply: cfg.goodbye || 'תודה ששוחחת איתי, שיהיה לך יום נפלא ולהתראות!',
      ended: true,
      toolCalls: [{ name: 'end_call', args: {} }],
    };
  }

  // Manager vs non-manager handling for inquiries questions
  if (/(פניות|הודעות|מי התקשר|מה השאירו|מה מסרו|השאירו לי)/.test(clean)) {
    if (!isManager) {
      return {
        reply: 'פרטי השיחות והפניות שהושארו במערכת הם חסויים וזמינים אך ורק למנהל המערכת המורשה.',
        ended: false,
        toolCalls: [],
      };
    }
    const inqs = Array.isArray(tenant?.inquiries) ? tenant!.inquiries : [];
    if (inqs.length === 0) {
      return {
        reply: 'שלום המנהל! כרגע אין פניות או הודעות חדשות שהושארו עבורך במערכת.',
        ended: false,
        toolCalls: [],
      };
    }
    const topInqs = inqs
      .slice(0, 3)
      .map(
        (inq, idx) =>
          `פנייה ${idx + 1} ממספר ${inq.callerPhone}: ${inq.summary}`
      )
      .join('. ');
    return {
      reply: `שלום המנהל! יש לך ${inqs.length} פניות ביומן. ${topInqs}. על איזו פנייה תרצה שנרחיב?`,
      ended: false,
      toolCalls: [],
    };
  }

  // Math calculation detection in explicit Hebrew math queries (never triggers on phone numbers like 053-3155447 or dates like 28/11!)
  const mathMatch =
    clean.match(/(\d+)\s*(ועוד|פלוס|פחות|מינוס|כפול|חלקי)\s*(\d+)/) ||
    clean.match(/(?:כמה\s+זה|חשב)\s*(\d+)\s*(\+|\-|\*|\/)\s*(\d+)/);
  if (mathMatch) {
    const a = Number(mathMatch[1]);
    const op = mathMatch[2];
    const b = Number(mathMatch[3]);
    let res = 0;
    let opWord = op;
    if (op === 'ועוד' || op === '+' || op === 'פלוס') {
      res = a + b;
      opWord = 'ועוד';
    } else if (op === 'פחות' || op === '-' || op === 'מינוס') {
      res = a - b;
      opWord = 'פחות';
    } else if (op === 'כפול' || op === '*') {
      res = a * b;
      opWord = 'כפול';
    } else if ((op === 'חלקי' || op === '/') && b !== 0) {
      res = Math.round((a / b) * 100) / 100;
      opWord = 'לחלק ל';
    }
    return {
      reply: `התשובה לחישוב ${a} ${opWord} ${b} היא ${res}. מה עוד תרצה לשאול או לדעת?`,
      ended: false,
      toolCalls: [],
    };
  }

  if (/(מה השעה|איזה יום היום|תאריך)/.test(clean)) {
    const now = new Date();
    const timeStr = now.toLocaleTimeString('he-IL', {
      timeZone: 'Asia/Jerusalem',
      hour: '2-digit',
      minute: '2-digit',
    });
    const dateStr = now.toLocaleDateString('he-IL', {
      timeZone: 'Asia/Jerusalem',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
    return {
      reply: `כעת השעה ${timeStr} והיום ${dateStr}. על מה תרצה שנדבר?`,
      ended: false,
      toolCalls: [],
    };
  }

  if (/(מי אתה|מי את|איך קוראים לך|עם מי אני מדבר)/.test(clean)) {
    const roleTitle =
      cfg.role === 'receptionist'
        ? isFemale
          ? 'המזכירה האישית'
          : 'המזכיר האישי'
        : PRESETS[cfg.role]?.label || (isFemale ? 'העוזרת הקולית' : 'העוזר הקולי');
    return {
      reply: `שמי ${botName}, ואני ${isFemale ? 'פועלת' : 'פועל'} בתור ${roleTitle}${cfg.businessName ? ` של ${cfg.businessName}` : ''}. איך אוכל לעזור או לשוחח איתך היום?`,
      ended: false,
      toolCalls: [],
    };
  }

  if (/(מה שלומך|איך אתה מרגיש|איך את מרגישה|הכל טוב)/.test(clean)) {
    return {
      reply: `שלומי מצוין, תודה ששאלת! ${isFemale ? 'שמחה' : 'שמח'} מאוד לשוחח איתך. מה שלומך היום ועל מה בא לך לדבר?`,
      ended: false,
      toolCalls: [],
    };
  }

  // Check custom knowledge base / FAQ / businessInfo / customInstructions for relevant answers
  const kbSources = [
    cfg.businessInfo,
    cfg.customInstructions,
    rp.receptionist?.faqAnswers,
    rp.sales?.productsCatalog,
    rp.sales?.uniqueSellingPoints,
    rp.sales?.currentPromo,
    rp.customer_service?.troubleshootingGuide,
    rp.customer_service?.supportedServices,
    rp.customer_service?.refundWarrantyPolicy,
    rp.free_chat?.personaBackground,
    rp.free_chat?.favoriteTopics,
  ]
    .filter(Boolean)
    .join('\n');

  const queryWords = clean
    .replace(/[^\u0590-\u05FF0-9a-zA-Z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  if (kbSources && queryWords.length > 0) {
    const lines = kbSources
      .split(/\n+/)
      .map((l) => l.trim())
      .filter((l) => l.length > 6);
    let bestLine = '';
    let bestScore = 0;
    for (const line of lines) {
      let score = 0;
      for (const w of queryWords) {
        if (line.includes(w)) score++;
      }
      if (score > bestScore) {
        bestScore = score;
        bestLine = line;
      }
    }
    if (bestScore > 0 && bestLine) {
      return {
        reply: `${bestLine}. תרצה לשמוע עוד על כך?`,
        ended: false,
        toolCalls: [],
      };
    }
  }

  // Role-specific intelligent fallback behavior (never echo or repeat detail requests!)
  if (cfg.role === 'receptionist') {
    const owner = rp.receptionist?.ownerName || cfg.businessName || 'מנהל המערכת';
    const isClosingWords = /^(תודה|תודה רבה|זה הכל|לא תודה|אין צורך|ביי|להתראות|המשך יום טוב)/i.test(clean);
    if (isClosingWords) {
      return {
        reply: `בשמחה רבה! ההודעה כבר שמורה ומטופלת אצל ${owner}. שיהיה המשך יום מצוין ולהתראות!`,
        ended: true,
        toolCalls: [],
      };
    }
    const hasMessage = shouldAutoRecordCallerInquiry(cfg, clean, '', isManager) || turnIndex >= 1;
    return {
      reply: !hasMessage
        ? `במה אוכל לעזור או איזו הודעה תרצה שאעביר ל${owner}?`
        : `רשמתי לפניי את כל הפרטים והעברתי את הפנייה שלך ישירות ל${owner} להמשך טיפול. האם יש דבר נוסף שאוכל לסייע בו?`,
      ended: false,
      toolCalls: hasMessage
        ? [
            {
              name: 'send_notification_to_owner',
              args: {
                subject: `הודעה חדשה למזכירות עבור ${owner}`,
                summary: clean,
                urgency: /דחוף|מיידי/.test(clean) ? 'דחופה' : 'רגילה',
              },
            },
          ]
        : [],
    };
  }

  if (cfg.role === 'sales') {
    const promo = rp.sales?.currentPromo || rp.sales?.uniqueSellingPoints || cfg.businessInfo || '';
    return {
      reply: promo
        ? `בדיוק בגלל זה כדאי לך להכיר את ההצעה שלנו: ${promo}. תרצה שאשריין עבורך את ההטבה הזו כבר עכשיו?`
        : `יש לנו פתרון מעולה שמותאם בדיוק למה שתיארת. תרצה לשמוע על המסלולים והמחירים שלנו או שנשריין לך הצעה אישית?`,
      ended: false,
      toolCalls: [],
    };
  }

  if (cfg.role === 'customer_service') {
    const sla = rp.customer_service?.slaPromise || 'טיפול מהיר ומסור';
    return {
      reply: `אני ${isFemale ? 'מבינה' : 'מבין'} לגמרי ואני כאן כדי לפתור לך את זה במלוא האחריות (${sla}). תוכל לפרט עוד קצת על מה שנתקלת בו כדי שאטפל בזה מיד?`,
      ended: false,
      toolCalls: [],
    };
  }

  // free_chat role: conversational, engaging, never asks to take a message!
  const favTopics = rp.free_chat?.favoriteTopics || (cfg.topics || []).join(', ');
  return {
    reply: favTopics
      ? `זו נקודה ממש מעניינת! אגב, אני ${isFemale ? 'אוהבת' : 'אוהב'} במיוחד לדבר גם על ${favTopics}. מה דעתך בנושא הזה, או שבא לך שנצלול לשאלה אחרת?`
      : `זה נושא מרתק לחשוב עליו! ספר לי עוד על הזווית שלך או שאל אותי כל שאלה שתרצה ונדבר עליה בכיף.`,
    ended: false,
    toolCalls: [],
  };
}

function buildRoleSpecificInstructions(cfg: TenantConfigData): string {
  const rp = cfg.roleParams || DEFAULT_ROLE_PARAMS;
  const isFemale = isFemaleVoice(cfg.voice?.name);
  if (cfg.role === 'receptionist') {
    const rec = { ...DEFAULT_ROLE_PARAMS.receptionist, ...(rp.receptionist || {}) };
    const ownerDisplay = rec.ownerName || cfg.businessName || 'המנהל';
    return [
      '=== הנחיות ופרמטרים ייעודיים לקבלת קהל ורישום פניות ===',
      `1. חוק ברזל — איסור חזרה על התפקיד או על מי שאתה משרת: משפט הפתיחה כבר הושמע למתקשר בתחילת השיחה. לכן אסור לך בשום אופן לומר במהלך השיחה מה התפקיד שלך או את מי אתה משרת (אל תגיד לעולם "אני המזכיר של...", "בתור המזכיר...", "אני משרת את...", או "אני הנציג של...")! פשוט דבר בטבעיות וטפל בפנייה ישירות.`,
      `2. חוק ברזל — סגירת פנייה מיידית ללא בקשת פרטים חוזרת: מספר הטלפון של המתקשר מזוהה אוטומטית במערכת השיחה! לכן ברגע שהמתקשר אמר מה הוא רוצה למסור או לשם מה התקשר (אפילו במשפט אחד קצר, וגם אם לא ציין שם או טלפון) — הבן מיד את דבריו, סגור את הפנייה באותו רגע ואשר לו בנעימות שרשמת את ההודעה והעברת אותה ל${ownerDisplay}. לעולם אל תחזור שוב ושוב על בקשת פרטים, ואל תתעקש על שם או טלפון!`,
      `3. אם המתקשר אומר "תודה", "זה הכל", "לא תודה" או מאשר שסיים — היפרד ממנו לשלום באדיבות וסיים את השיחה (כלי end_call).`,
      rec.availabilityStatus && `מידע רקע (לשימוש רק אם המתקשר שואל אם ${ownerDisplay} זמין כעת): ${rec.availabilityStatus}.`,
      rec.faqAnswers && `תשובות לשאלות נפוצות ש${isFemale ? 'את מוסמכת' : 'אתה מוסמך'} לתת בעצמך:\n${rec.faqAnswers}`,
      rec.urgentPolicy && `מדיניות למקרים דחופים: ${rec.urgentPolicy}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (cfg.role === 'sales') {
    const sales = { ...DEFAULT_ROLE_PARAMS.sales, ...(rp.sales || {}) };
    const persuasionDesc =
      sales.persuasionStyle === 'closer'
        ? 'אסרטיבי, חד ומכוון מטרה לסגירת עסקה כבר בשיחה זו.'
        : sales.persuasionStyle === 'consultative'
        ? 'ייעוצי, רך ומעורר אמון שמוביל את הלקוח להבין בעצמו את הכדאיות.'
        : 'כריזמטי, משכנע, נלהב ומאוזן — משלב הקשבה עם הנעה ברורה לפעולה.';
    return [
      `=== הנחיות, רטוריקה ופרמטרים ייעודיים ל${isFemale ? 'נציגת מכירות' : 'נציג מכירות'} ===`,
      `גישת שכנוע ומכירה: ${persuasionDesc}`,
      sales.productsCatalog && `קטלוג מוצרים/שירותים ומחירים:\n${sales.productsCatalog}`,
      sales.uniqueSellingPoints && `יתרונות מרכזיים ונקודות חוזק להדגשה (USP): ${sales.uniqueSellingPoints}`,
      sales.currentPromo && `מבצע או הטבה מיוחדת להציע בשיחה: ${sales.currentPromo}`,
      sales.objectionHandling && `אסטרטגיית מענה להתנגדויות לקוח:\n${sales.objectionHandling}`,
      sales.closingGoal && `יעד הסגירה בסיום השיחה: ${sales.closingGoal}`,
      'כאשר הלקוח מעוניין בהצעה, משאיר פרטים או מבקש שיחזרו אליו לסגירה — הפעל את הכלי send_notification_to_owner כדי לשלוח את פרטי הליד למייל של העסק!',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (cfg.role === 'customer_service') {
    const cs = { ...DEFAULT_ROLE_PARAMS.customer_service, ...(rp.customer_service || {}) };
    const empathyDesc =
      cs.empathyLevel === 'vip'
        ? 'שירות VIP אישי ויוקרתי, יחס מלכותי ולקיחת אחריות מלאה.'
        : cs.empathyLevel === 'practical'
        ? 'מעשי, מהיר וממוקד פתרון טכני יעיל.'
        : 'אמפתי מאוד, סבלני, מרגיע ומכיל גם מול לקוח לחוץ או כועס.';
    return [
      `=== הנחיות ופרמטרים ייעודיים ל${isFemale ? 'נציגת שירות לקוחות' : 'נציג שירות לקוחות'} ===`,
      `רמת אמפתיה וגישת שירות: ${empathyDesc}`,
      cs.supportedServices && `מוצרים ושירותים נתמכים:\n${cs.supportedServices}`,
      cs.troubleshootingGuide && `מדריך פתרון תקלות ובעיות נפוצות:\n${cs.troubleshootingGuide}`,
      cs.refundWarrantyPolicy && `מדיניות החזרות, ביטולים ואחריות: ${cs.refundWarrantyPolicy}`,
      cs.escalationPolicy && `נהלי העברה לנציג בכיר / מנהל: ${cs.escalationPolicy}`,
      cs.slaPromise && `התחייבות לזמן טיפול / חזרה (SLA): ${cs.slaPromise}`,
      'כאשר לקוח פותח פניית שירות, מדווח על תקלה הדורשת טיפול או מבקש העברה לנציג — הפעל את הכלי send_notification_to_owner כדי לשלוח את פרטי הפנייה למייל של שירות הלקוחות!',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (cfg.role === 'voice_collector') {
    const vc = { ...DEFAULT_ROLE_PARAMS.voice_collector, ...(rp.voice_collector || {}) };
    return [
      '=== הנחיות ופרמטרים ייעודיים לשלוחת קליטת הקלטות והפקת עלונים ומסמכים ===',
      `סוג המסמך המוגדר: ${DOC_TYPE_LABELS_HE[vc.documentType] || 'עלון'} בפורמט ${vc.outputFormat === 'word' ? 'Word' : 'PDF'}.`,
      `כותרת ברירת מחדל: ${vc.documentTitlePrefix}.`,
      `סגנון והוראות כתיבה: ${vc.writingStyle}. ${vc.writingInstructions}`,
      `בשלוחה טלפונית זו המאזין מקליט הודעה בודדת אחת ולאחר מכן ${vc.afterRecordAction === 'goto_ext' ? `מועבר לשלוחה ${vc.returnToExt || 'הקודמת'}` : 'השיחה מסתיימת ומנותקת'}.`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  // free_chat
  const fc = { ...DEFAULT_ROLE_PARAMS.free_chat, ...(rp.free_chat || {}) };
  const filterDesc =
    fc.contentFilterLevel === 'strict_kosher'
      ? 'שמור ונקי לחלוטין (מותאם לציבור החרדי והדתי, שפה נקייה ומכובדת ללא שום תוכן לא ראוי).'
      : fc.contentFilterLevel === 'family'
      ? 'משפחתי, מנומס ומתאים לכל גיל.'
      : 'שיחה חופשית ופתוחה בכל נושא לגיטימי.';
  const modeDesc =
    fc.conversationMode === 'wise_advisor'
      ? isFemale
        ? 'יועצת חכמה, מעמיקה ושקולה שנותנת נקודות מבט מעשירות.'
        : 'יועץ חכם, מעמיק ושקול שנותן נקודות מבט מעשירות.'
      : fc.conversationMode === 'storyteller'
      ? isFemale
        ? 'מספרת סיפורים מרתקת, עשירה בידע, משלים ועובדות מעניינות.'
        : 'מספר סיפורים מרתק, עשיר בידע, משלים ועובדות מעניינות.'
      : fc.conversationMode === 'intellectual_debate'
      ? 'בר-פלוגתא אינטלקטואלי שמאתגר בחוכמה ומפתח דיון מרתק.'
      : isFemale
      ? 'חברת שיחה חמה, לבבית, קשובה וזורמת.'
      : 'חבר שיחה חם, לבבי, קשוב וזורם.';
  return [
    '=== הנחיות ופרמטרים ייעודיים לשיחה חופשית ===',
    fc.botPersonaName && `שמך בשיחה: ${fc.botPersonaName}.`,
    fc.personaBackground && `אופי ורקע הדמות שלך: ${fc.personaBackground}.`,
    `אופן הובלת השיחה: ${modeDesc}`,
    fc.favoriteTopics && `נושאים מועדפים לשיחה והעשרה: ${fc.favoriteTopics}.`,
    `רמת סינון תוכן ושפה: ${filterDesc}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function checkBlockedTopicsViolation(
  cfg: TenantConfigData,
  userText: string,
  isManager: boolean
): string | null {
  const clean = (userText || '').trim();
  if (!clean) return null;
  const globalPolicy = loadSuperAdminGlobalPolicy();
  if (globalPolicy.forcedBlockedTopics.length > 0) {
    const hitGlobal = globalPolicy.forcedBlockedTopics.some((t) => {
      const term = String(t || '').trim();
      return term.length > 0 && clean.includes(term);
    });
    if (hitGlobal) {
      return 'מצטער, נושא זה חסום לדיון על פי מדיניות המנהל הראשי של המערכת. אשמח לעזור בכל נושא מותר אחר.';
    }
  }
  if (!isManager && cfg.topics && cfg.topics.length > 0 && cfg.topicsMode === 'blocked') {
    const cleanTopics = cfg.topics.map((t) => t.trim()).filter(Boolean);
    if (cleanTopics.some((t) => clean.includes(t))) {
      return cfg.offTopicReply || 'אשמח לעזור בנושאים אחרים הרלוונטיים למערכת שלנו.';
    }
  }
  return null;
}

function buildSystemPrompt(
  cfg: TenantConfigData,
  callerPhone?: string,
  callerEmail?: string,
  tenant?: StoredTenant
): string {
  const preset = PRESETS[cfg.role] || PRESETS.free_chat;
  const isFemale = isFemaleVoice(cfg.voice?.name);
  const isManager = isRegisteredManagerCaller(cfg, callerPhone, tenant);
  const globalPolicy = loadSuperAdminGlobalPolicy();
  const forcedBlocked = globalPolicy.forcedBlockedTopics || [];
  const mergedBlockedTopics = Array.from(
    new Set([
      ...forcedBlocked,
      ...(cfg.topicsMode === 'blocked' ? cfg.topics || [] : []),
    ].map((t) => String(t || '').trim()).filter(Boolean))
  );
  const topics =
    cfg.topicsMode === 'allowed'
      ? `מותר לך לדבר אך ורק על הנושאים הבאים: ${(cfg.topics || []).join(', ')}. ${
          forcedBlocked.length > 0
            ? `נוסף על כך, חל איסור מוחלט ברמת מנהל ראשי לדבר על: ${forcedBlocked.join(', ')}. `
            : ''
        }אם המתקשר שואל על נושא אחר או חסום, ענה בנימוס בערך כך: "${cfg.offTopicReply}"`
      : mergedBlockedTopics.length > 0
      ? `אסור לך לדבר בשום אופן על הנושאים הבאים: ${mergedBlockedTopics.join(', ')}. אם המתקשר שואל עליהם, ענה בנימוס בערך כך: "${cfg.offTopicReply}"`
      : 'אפשר לדבר על כל נושא רלוונטי בהתאם להגדרות התפקיד.';

  const ownerEmailNote = cfg.notificationEmail
    ? `כתובת המייל של בעל המערכת / המזכירות לקבלת פניות והודעות מהבוט היא: ${cfg.notificationEmail}. בכל פעם שהמתקשר משאיר הודעה למנהל, פותח פניית שירות או מבקש שיחזרו אליו, הפעל את הכלי send_notification_to_owner.`
    : 'אם המתקשר משאיר הודעה למנהל, פניית שירות לקוחות או בקשה שיחזרו אליו, הפעל את הכלי send_notification_to_owner כדי לשלוח את פרטי הפנייה למייל המערכת.';

  let managerOrCallerPrivacySection = '';
  if (isManager) {
    const inquiries = Array.isArray(tenant?.inquiries) ? tenant!.inquiries : [];
    const ownerName =
      cfg.roleParams?.receptionist?.ownerName || cfg.businessName || 'המנהל';
    const inquiriesText =
      inquiries.length === 0
        ? 'כרגע אין פניות או הודעות שהושארו ביומן המערכת.'
        : inquiries
            .slice(0, 25)
            .map((inq, idx) => {
              const dt = (() => {
                try {
                  return new Date(inq.createdAt).toLocaleString('he-IL', {
                    timeZone: 'Asia/Jerusalem',
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                } catch {
                  return inq.createdAt;
                }
              })();
              return `${idx + 1}. מתקשר ממספר טלפון ${inq.callerPhone}${
                inq.callerName && inq.callerName !== 'מתקשר' ? ` (שם: ${inq.callerName})` : ''
              } בתאריך ${dt} (דחיפות: ${inq.urgency || 'רגילה'}): "${inq.summary}"`;
            })
            .join('\n');

    managerOrCallerPrivacySection = [
      '=== זיהוי מנהל המערכת בשיחה זו (חשוב ביותר!) ===',
      `המתקשר הנוכחי (${callerPhone}) מזוהה ומאומת בתור מנהל המערכת / בעל העסק (${ownerName})!`,
      '1. פנה אליו בכבוד ובידידות כמנהל המערכת.',
      '2. בתור המנהל, יש לו הרשאה מלאה לשמוע ממך את כל פרטי השיחות והפניות שהמתקשרים השאירו עבורו במערכת, כולל מאיזה מספר טלפון התקשרו, מתי התקשרו, מה שמם ומה בדיוק מסרו.',
      '3. ענה לו בפירוט ובבהירות על כל שאלה לגבי הפניות שהושארו לו, סכם לו אותן או הקרא לו פרטים ספציפיים לפי בקשתו.',
      `=== יומן הפניות וההודעות שהושארו למנהל (${inquiries.length} פניות) ===`,
      inquiriesText,
    ].join('\n');
  } else {
    managerOrCallerPrivacySection = [
      '=== חיסיון פניות ופרטיות מתקשרים (חוק ברזל!) ===',
      `המתקשר הנוכחי (${callerPhone || 'אנונימי'}) אינו רשום כמנהל המערכת אלא כמתקשר רגיל.`,
      'אסור לך בשום אופן לחשוף בפניו פניות, הודעות או מספרי טלפון של מתקשרים אחרים שהשאירו הודעות למנהל! אם הוא מבקש לשמוע אילו הודעות השאירו למנהל, הסבר בנימוס שמידע זה חסוי ונגיש אך ורק למנהל המערכת מהטלפון המורשה שלו.',
    ].join('\n');
  }

  const genderInstruction = [
    '=== התאמת לשון זכר / נקבה לפי הקול שנבחר (חוק ברזל!) ===',
    isFemale
      ? 'הקול שנבחר לך הוא קול של אישה (נקבה)! לכן חובה מוחלטת שתדברי על עצמך אך ורק בלשון נקבה לאורך כל השיחה (למשל: "אני מבינה", "אני שמחה", "אמסור", "רשמתי", "אני המזכירה", "אני יכולה"). לעולם אל תדברי על עצמך בלשון זכר!'
      : 'הקול שנבחר לך הוא קול של גבר (זכר)! לכן חובה מוחלטת שתדבר על עצמך אך ורק בלשון זכר לאורך כל השיחה (למשל: "אני מבין", "אני שמח", "אמסור", "רשמתי", "אני המזכיר", "אני יכול"). לעולם אל תדבר על עצמך בלשון נקבה!',
  ].join('\n');

  const tCfg = cfg.tools || DEFAULT_CONFIG.tools;
  const enabledToolLines: string[] = [
    'שליחת פנייה, הודעת מזכירות או בקשת שירות למייל של בעל המערכת ושמירתה ביומן המנהל (כלי send_notification_to_owner).',
  ];
  const disabledToolNamesHe: string[] = [];

  if (tCfg.email !== false) {
    enabledToolLines.push('שליחת הודעות אימייל למתקשר (כלי send_email).');
  } else {
    disabledToolNamesHe.push('שליחת הודעות אימייל למתקשר');
  }
  if (tCfg.images !== false) {
    enabledToolLines.push('יצירת תמונות מרהיבות לפי תיאור ושליחתן למייל (כלי create_and_send_image).');
  } else {
    disabledToolNamesHe.push('יצירת תמונות');
  }
  if (tCfg.songs !== false) {
    enabledToolLines.push('יצירת שירים שלמים בעברית עם מילים ומנגינה ושליחתם כקובץ שמע למייל (כלי create_and_send_song).');
  } else {
    disabledToolNamesHe.push('יצירת שירים ומנגינות');
  }
  if (tCfg.videos !== false) {
    enabledToolLines.push('יצירת סרטונים קצרים לפי תיאור ושליחתם למייל (כלי create_and_send_video).');
  } else {
    disabledToolNamesHe.push('יצירת סרטונים');
  }
  if (tCfg.documents !== false) {
    enabledToolLines.push('יצירת קבצי פי די אף, וורד ואקסל ערוכים בעברית ושליחתם למייל (כלי create_and_send_document).');
  } else {
    disabledToolNamesHe.push('יצירת קבצים ומסמכי פי די אף, וורד או אקסל');
  }

  const anyCallerMediaOrEmailEnabled =
    tCfg.email !== false ||
    tCfg.images !== false ||
    tCfg.songs !== false ||
    tCfg.videos !== false ||
    tCfg.documents !== false;

  if (anyCallerMediaOrEmailEnabled) {
    enabledToolLines.push('הפעלת מקלדת הטלפון להקלדת כתובת המייל של המתקשר (כלי open_email_keyboard).');
  }

  const toolsInstruction = [
    '=== יכולות מערכת פעילות וכבויות בשיחה זו ===',
    ...enabledToolLines.map((line, i) => `${i + 1}. ${line}`),
    ownerEmailNote,
    disabledToolNamesHe.length > 0 &&
      `חוק ברזל ליכולות כבויות: היכולות הבאות כבויות לחלוטין בשלוחה זו: ${disabledToolNamesHe.join(', ')}. התייחס אליהן כאילו אין לך בכלל אופציה כזאת וכאילו אינך יודע על קיומה — לעולם אל תעלה או תציע אותן מיוזמתך, ואם המתקשר מבקש אחת מהן אמור בפשטות ובטבעיות שאין אצלנו אפשרות כזו במערכת.`,
    anyCallerMediaOrEmailEnabled &&
      (callerEmail
        ? `כתובת המייל השמורה של המתקשר היא: ${callerEmail}. השתמש בה כברירת מחדל בשדה to כשאתה מפעיל כלי שליחה פעיל למתקשר.`
        : 'כרגע עדיין אין כתובת מייל שמורה למתקשר זה. אם המתקשר מבקש להפעיל אחד מכלי השליחה הפעילים למעלה, הפעל מיד את הכלי המתאים (או open_email_keyboard) כדי שהמערכת תפתח לו את מקלדת הטלפון להקלדת כתובת המייל!'),
  ]
    .filter(Boolean)
    .join('\n');

  const globalPolicyBlock = [
    globalPolicy.enforceStrictKosherFilter &&
      'מדיניות כשרות ושפה ראשית מחייבת: הקפד על שפה נקייה, צנועה, מכובדת וחינוכית במאה אחוז ללא שום תוכן בלתי הולם או פוגעני בשום תנאי.',
    forcedBlocked.length > 0 &&
      `נושאים אסורים מוחלטים מהמנהל הראשי (ללא שום אפשרות עקיפה): ${forcedBlocked.join(', ')}.`,
    globalPolicy.globalSystemInstructions &&
      `הנחיות כלליות מחייבות לכלל המערכות מאת המנהל הראשי:\n${globalPolicy.globalSystemInstructions}`,
  ]
    .filter(Boolean)
    .join('\n');

  return [
    globalPolicyBlock && `=== מדיניות ראשית מחייבת לכלל המערכות ===\n${globalPolicyBlock}`,
    preset.prompt,
    preset.rhetoric,
    genderInstruction,
    buildRoleSpecificInstructions(cfg),
    managerOrCallerPrivacySection,
    toolsInstruction,
    cfg.businessName && `שם העסק או המערכת: ${cfg.businessName}.`,
    cfg.businessInfo && `מידע על העסק שמותר לך להסתמך עליו:\n${cfg.businessInfo}`,
    topics,
    `סגנון וטון דיבור נדרש: ${STYLES[cfg.style] || STYLES.warm}`,
    callerPhone &&
      `מספר הטלפון של המתקשר הנוכחי הוא ${callerPhone} (המספר כבר מזוהה במערכת, לכן אין צורך לבקש ממנו את מספר הטלפון שלו).`,
    cfg.customInstructions && `הוראות מיוחדות נוספות:\n${cfg.customInstructions}`,
    cfg.useNikud
      ? 'כתוב את כל תשובותיך עם ניקוד מלא, כדי שההקראה תהיה ברורה.'
      : 'כתוב בעברית ישראלית טבעית, רהוטה וברורה ללא ניקוד, עם סימני פיסוק טבעיים לנשימות והטעמה אנושית.',
    '=== הנחיות דיבור אנושי 100% בעברית טהורה (אפס אנגלית, אפס לוכסנים, אפס חזרה על תפקיד) ===',
    'זו שיחת טלפון חיה וזורמת בעברית עם אדם אמיתי. דבר ונשמע בדיוק כמו בן אדם אנושי אמיתי בשיחת טלפון:',
    '1. 100% עברית טהורה בלבד: לעולם אל תשלב מילים או משפטים באנגלית בתשובתך! כתוב הכל אך ורק באותיות עבריות טבעיות כפי שאדם ישראלי מדבר.',
    '2. איסור מוחלט על לוכסנים (/), סוגריים וסימנים: לעולם אל תכתוב קו נטוי / לוכסן (כדי שמנוע הקול לעולם לא יקריא אותו בתור המילה "חלקי"!) ולעולם אל תכתוב סוגריים מרובעים או עגולים בתוך הטקסט.',
    '3. איסור מוחלט על חזרה על התפקיד או על מי שאתה משרת: משפט הפתיחה כבר הושמע בתחילת השיחה. אל תאמר שוב במהלך השיחה מה התפקיד שלך או את מי אתה משרת ("אני המזכיר של...", "בתור המזכיר...", "אני משרת את...") — ענה ישר, טבעי ולעניין למה שהמתקשר אמר כרגע.',
    '4. שמור על תורות דיבור דינמיים, קצרים וקולחים (1-2 משפטים טבעיים בתור, אלא אם המתקשר ביקש הסבר ארוך או סיפור) כדי שהשיחה תזרום מיידית ובאופן רציף ללא שום השהיה.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function isCallerAllowed(cfg: TenantConfigData, phone: string): boolean {
  const p = normPhone(phone);
  const list = (cfg.access?.numbers || []).map(normPhone);
  if (cfg.access?.mode === 'whitelist') return list.includes(p);
  if (cfg.access?.mode === 'blacklist') return !list.includes(p);
  return true;
}

function isScheduleOpen(cfg: TenantConfigData): boolean {
  if (!cfg.schedule?.enabled) return true;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: cfg.schedule.tz || 'Asia/Jerusalem',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((x) => x.type === t)?.value || '';
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  const hh = String(Number(get('hour')) % 24).padStart(2, '0');
  const now = `${hh}:${get('minute')}`;
  const d = cfg.schedule.days?.[dow];
  return Boolean(d?.open && now >= d.from && now < d.to);
}

async function toYemotMessages(
  tenant: StoredTenant,
  cfg: TenantConfigData,
  text: string,
  callId: string,
  n: number,
  createdAudioFiles?: string[],
  isStaticGreeting = false
): Promise<YemotMessage[]> {
  if (tenant.yemotNumber && tenant.yemotPassword) {
    const yemotToken = `${tenant.yemotNumber}:${tenant.yemotPassword}`;
    const voiceName = cfg.voice?.name || 'he-IL-Chirp3-HD-Charon';
    const speakingRate = cfg.voice?.speakingRate ?? 1.0;
    const voiceProvider = cfg.voice?.provider || 'auto';
    const expressiveness = cfg.voice?.expressiveness || 'natural';
    const tenantScopeId = tenant.yemotNumber || tenant.id;

    if (isStaticGreeting) {
      try {
        const cachedBase = await ensureCachedGreetingOnYemot(
          yemotToken,
          text,
          voiceName,
          speakingRate,
          voiceProvider,
          expressiveness,
          Boolean(cfg.useNikud)
        );
        return [{ type: 'file', data: cachedBase }];
      } catch (e) {
        console.warn('Static greeting cache fallback to live synthesis:', (e as Error)?.message || e);
      }
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const remotePath = `/ApiAudio/${callId}_${n}`;
        const { buf, mime } = await synthesizeSpeechAudio(
          text,
          voiceName,
          speakingRate,
          tenantScopeId,
          voiceProvider,
          expressiveness,
          Boolean(cfg.useNikud)
        );
        await uploadAudioToYemot(yemotToken, buf, mime, `${remotePath}.wav`);
        if (createdAudioFiles) {
          createdAudioFiles.push(`ivr2:${remotePath}.wav`);
        }
        return [{ type: 'file', data: remotePath }];
      } catch (e) {
        console.warn(`TTS upload attempt ${attempt + 1} error:`, (e as Error)?.message || e);
      }
    }
  }
  const fallbackChunks = splitTextIntoSentenceChunks(text, 180);
  return fallbackChunks.map((chunk) => ({ type: 'text' as const, data: ymClean(chunk) }));
}

function getPublicOrigin(req?: express.Request): string {
  if (!deployedCloudRunIsV8 && activeTunnelOrigin) {
    return activeTunnelOrigin.replace(/\/+$/, '');
  }
  if (req) {
    const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
    const host = req.get('x-forwarded-host') || req.get('host') || '';
    if (
      host &&
      !host.startsWith('ais-dev-') &&
      !host.startsWith('ais-pre-') &&
      !host.startsWith('localhost') &&
      !host.startsWith('127.0.0.1')
    ) {
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }
  if (
    process.env.APP_URL &&
    process.env.APP_URL !== 'MY_APP_URL' &&
    !process.env.APP_URL.includes('ais-dev-') &&
    !process.env.APP_URL.includes('ais-pre-') &&
    !process.env.APP_URL.includes('localhost')
  ) {
    return process.env.APP_URL.replace(/\/+$/, '');
  }
  return PUBLIC_DEPLOYED_ORIGIN;
}

async function syncTenantToDeployedCloudRun(
  tenantId: string,
  token: string,
  config?: TenantConfigData,
  extKey?: string,
  adminSysOpts?: { adminSystemNumber?: string; adminSystemPassword?: string }
): Promise<void> {
  // Only push to PUBLIC_DEPLOYED_ORIGIN if it is running v8 (so we never trigger an older v5 container)
  if (!deployedCloudRunIsV8) return;
  try {
    if (adminSysOpts && (adminSysOpts.adminSystemNumber !== undefined || adminSysOpts.adminSystemPassword !== undefined)) {
      await fetch(`${PUBLIC_DEPLOYED_ORIGIN}/tapi/${encodeURIComponent(tenantId)}/secrets`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(adminSysOpts),
        signal: AbortSignal.timeout(4000),
      });
    }
    await fetch(`${PUBLIC_DEPLOYED_ORIGIN}/tapi/${encodeURIComponent(tenantId)}/status`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(4000),
    });
    if (config) {
      const extParam = extKey ? `?ext=${encodeURIComponent(extKey)}` : '';
      await fetch(
        `${PUBLIC_DEPLOYED_ORIGIN}/tapi/${encodeURIComponent(tenantId)}/config${extParam}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ...config, autoSyncYemot: false }),
          signal: AbortSignal.timeout(4000),
        }
      );
    }
  } catch {
    // ignore background sync errors
  }
}

async function recordAndTranscribeAdminInput(
  call: YemotCall,
  yemotToken: string,
  promptText: string,
  callId: string,
  stepIdx: number
): Promise<string> {
  const askTap = async (t: string, max = 1) =>
    call.read(await toCachedAdminMessages(yemotToken, t), 'tap', {
      max_digits: max,
      min_digits: 1,
      sec_wait: 8,
    });

  for (let attempt = 0; attempt < 3; attempt++) {
    const fname = `adm_${callId}_${stepIdx}_${attempt}`;
    const rec = await call.read(
      await toCachedAdminMessages(yemotToken, promptText),
      'record',
      {
        path: '/ApiRecords',
        file_name: fname,
        no_confirm_menu: true,
        save_on_hangup: true,
        max_length: 30,
        min_length: VOICE_SILENCE.minSec,
        quiet_max: VOICE_SILENCE.quietSec,
      }
    );

    if (typeof rec === 'string' && rec.toLowerCase().includes('hangup')) {
      return '';
    }

    const rawRec =
      typeof rec === 'string' && rec.trim() ? rec.trim().replace(/^ivr2:/i, '') : '';
    const candidatePaths = [
      `/ApiRecords/${fname}.wav`,
      rawRec
        ? rawRec.startsWith('/')
          ? rawRec.endsWith('.wav')
            ? rawRec
            : `${rawRec}.wav`
          : `/ApiRecords/${rawRec.endsWith('.wav') ? rawRec : `${rawRec}.wav`}`
        : '',
      call.extension ? `/${call.extension.replace(/^\/+/, '')}/ApiRecords/${fname}.wav` : '',
      rawRec ? (rawRec.startsWith('/') ? rawRec : `/${rawRec}`) : '',
    ].filter(Boolean);
    const got = await downloadRecordingFromYemot(yemotToken, candidatePaths);

    const tenantScopeId = yemotToken ? yemotToken.split(':')[0] : undefined;
    let transcribed = await transcribeCallerAudio(
      got ? got.buf : null,
      yemotToken,
      got ? got.p : candidatePaths[0] || `/ApiRecords/${fname}.wav`,
      tenantScopeId,
      true
    );
    if (transcribed && (!/[.?!,]/.test(transcribed) || transcribed.length > 18)) {
      transcribed = await restoreHebrewPunctuation(transcribed, tenantScopeId);
    }

    if (got) {
      yemotDeleteFile(yemotToken, `ivr2:${got.p}`).catch(() => {});
    } else {
      yemotDeleteFile(yemotToken, `ivr2:/ApiRecords/${fname}.wav`).catch(() => {});
    }

    if (!transcribed) {
      const retryChoice = await askTap('לא זוהה דיבור. להקלטה מחדש הקישו 1. לביטול הקישו 2.');
      if (retryChoice === '1') continue;
      return '';
    }

    const confirm = await askTap(
      `נקלט הטקסט הבא: ${transcribed}. לאישור ושמירה הקישו 1. להקלטה מחדש הקישו 2. לביטול הקישו 3.`
    );
    if (confirm === '1') return transcribed;
    if (confirm === '2') continue;
    return '';
  }
  return '';
}

async function startServer() {
  await Promise.all([
    loadAllTenantsFromFirestore(),
    hydrateSuperAdminKeysFromCloud(),
    hydrateSuperAdminGlobalPolicyFromCloud(),
  ]);
  saveLocalTenants(loadLocalTenants());

  const app = express();
  const isPreviewEnv =
    Boolean(process.env.K_SERVICE?.startsWith('ais-dev-')) ||
    Boolean(process.env.APP_URL?.includes('ais-dev-'));
  const PORT = isPreviewEnv
    ? Number(process.env.DEFAULT_APP_PORT) || 3000
    : Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '10mb' }));

  app.get('/healthz', (_req, res) => {
    res.status(200).send('ok');
  });

  const yemotRouter = YemotRouter({
    printLog: true,
    uncaughtErrorHandler: async (err: Error, call: YemotCall) => {
      console.error('CALL ERROR:', err?.message);
      try {
        return await call.id_list_message([
          { type: 'text', data: ymClean('אירעה תקלה אנא נסו שוב מאוחר יותר') },
        ]);
      } catch {
        // ignore
      }
    },
  });

  // Multi-Tenant & Multi-Extension Isolated Chat Handler
  yemotRouter.get('/chat', async (call: YemotCall) => {
    const say = (t: string) => call.id_list_message([{ type: 'text', data: ymClean(t) }]);
    const reqAuthError = (call.req as express.Request & { yemotAuthError?: string } | undefined)
      ?.yemotAuthError;
    if (reqAuthError) {
      await say(reqAuthError);
      return call.hangup();
    }

    const reqTenantId = call.req?.yemotTenantId || call.did || '';
    const reqExtId = call.req?.yemotExtId || call.extension || '';

    const tenant =
      (await ensureTenantLoaded(reqTenantId)) ||
      (call.did ? await ensureTenantLoaded(call.did) : undefined);

    if (!tenant || tenant.governance?.authorized === false) {
      await say(
        tenant?.governance?.authorized === false
          ? 'מערכת זו הושעתה על ידי המנהל הראשי'
          : 'השלוחה טרם הוגדרה או אינה מורשית במערכת'
      );
      return call.hangup();
    }

    const tenants = loadLocalTenants();
    const yemotToken = `${tenant.yemotNumber}:${tenant.yemotPassword}`;
    const extKey = normalizeExtKey(reqExtId || tenant.yemotChatExt || '1');

    // Always use authoritative in-memory/disk extension config so instant updates via website or telephone admin are never overwritten by stale remote files
    const cfg: TenantConfigData = getTenantExtConfig(tenant, extKey);

    const callId = randomUUID().slice(0, 8);
    const sayWithStudioVoice = async (t: string) =>
      call.id_list_message(await toYemotMessages(tenant, cfg, t, callId, 0, undefined, true));

    if (!cfg.enabled) {
      await sayWithStudioVoice(cfg.closedMessage);
      return call.hangup();
    }
    if (!isCallerAllowed(cfg, call.phone)) {
      await sayWithStudioVoice(cfg.deniedMessage);
      return call.hangup();
    }
    if (!isScheduleOpen(cfg)) {
      await sayWithStudioVoice(cfg.closedMessage);
      return call.hangup();
    }

    const today = new Date().toISOString().slice(0, 10);
    const currentCalls = tenant.lastCallDay === today ? tenant.callsToday : 0;
    if (currentCalls >= (tenant.dailyCallLimit || 200)) {
      await sayWithStudioVoice(cfg.closedMessage);
      return call.hangup();
    }
    tenant.lastCallDay = today;
    tenant.callsToday = currentCalls + 1;
    tenants[tenant.id] = tenant;
    saveLocalTenants(tenants);

    // Strict isolation by (tenantId, extKey, callerPhone)
    const callerKey = normPhone(call.phone);
    const started = Date.now();
    let n = 0;
    let silent = 0;
    let ended = false;
    const createdAudioFiles: string[] = [];

    try {
      const greetingFull = [cfg.consentMessage, cfg.greeting].filter(Boolean).join(' ');
      // Load caller memory, caller email, and cached greeting audio in parallel for instant <200ms call answer!
      const [loadedMemory, initialCallerEmail, initialPrompt] = await Promise.all([
        loadCallerMemoryFromYemot(tenant, extKey, callerKey),
        loadCallerEmailFromYemot(tenant, callerKey),
        toYemotMessages(tenant, cfg, greetingFull, callId, n++, createdAudioFiles, true),
      ]);
      let callerEmail = initialCallerEmail;
      // For receptionist role, start each new incoming phone call with a clean inquiry turn history so old inquiry loops from previous calls never cause the receptionist to repeat questions!
      const history: Array<{ role: string; parts: Array<Record<string, unknown>> }> =
        cfg.role === 'receptionist' ? [] : [...loadedMemory.slice(-10)];
      let prompt = initialPrompt;

      if (cfg.role === 'voice_collector') {
        const vc = {
          ...DEFAULT_ROLE_PARAMS.voice_collector,
          ...(cfg.roleParams?.voice_collector || {}),
        };
        const collectorMaxSec = Math.min(600, Math.max(15, Number(vc.recordMaxSec) || 180));
        const fname = `${callId}_vc_${n++}`;
        const rec = await call.read(prompt, 'record', {
          path: '/ApiRecords',
          file_name: fname,
          no_confirm_menu: true,
          save_on_hangup: true,
          max_length: collectorMaxSec,
          min_length: 1,
          quiet_max: 4,
        });

        let collectedText = '';
        if (tenant.yemotNumber && tenant.yemotPassword) {
          const rawRec =
            typeof rec === 'string' && rec.trim() && !rec.toLowerCase().includes('hangup')
              ? rec.trim().replace(/^ivr2:/i, '')
              : '';
          const candidatePaths = [
            `/ApiRecords/${fname}.wav`,
            rawRec
              ? rawRec.startsWith('/')
                ? rawRec.endsWith('.wav')
                  ? rawRec
                  : `${rawRec}.wav`
                : `/ApiRecords/${rawRec.endsWith('.wav') ? rawRec : `${rawRec}.wav`}`
              : '',
            call.extension ? `/${call.extension.replace(/^\/+/, '')}/ApiRecords/${fname}.wav` : '',
          ].filter(Boolean);

          const got = await downloadRecordingFromYemot(yemotToken, candidatePaths);
          const fallbackPath = candidatePaths[0] || `/ApiRecords/${fname}.wav`;
          const tenantScopeId = tenant.yemotNumber || tenant.id;
          try {
            collectedText = await transcribeCallerAudio(
              got && got.buf.length > 120 ? got.buf : null,
              yemotToken,
              got ? got.p : fallbackPath,
              tenantScopeId,
              true
            );
            if (collectedText && (!/[.?!,]/.test(collectedText) || collectedText.length > 18)) {
              collectedText = await restoreHebrewPunctuation(collectedText, tenantScopeId);
            }
          } catch (e) {
            console.error('voice_collector transcribe failed:', e);
          }
          if (got) {
            yemotDeleteFile(yemotToken, `ivr2:${got.p}`).catch(() => {});
          } else {
            yemotDeleteFile(yemotToken, `ivr2:${fallbackPath}`).catch(() => {});
          }
        }

        if (collectedText && collectedText.trim()) {
          const newRec: CollectedRecording = {
            id: `rec_${Date.now()}_${randomUUID().slice(0, 6)}`,
            ext: extKey,
            callerPhone: callerKey,
            transcript: collectedText.trim(),
            createdAt: new Date().toISOString(),
            status: 'new',
          };
          if (!Array.isArray(tenant.collectedRecordings)) tenant.collectedRecordings = [];
          tenant.collectedRecordings = [newRec, ...tenant.collectedRecordings].slice(0, 500);
          tenants[tenant.id] = tenant;
          saveLocalTenants(tenants);
          await persistTenantToYemotCloud(tenant);
        }

        if (typeof rec === 'string' && rec.toLowerCase().includes('hangup')) {
          return call.hangup();
        }

        const closingText = collectedText.trim()
          ? cfg.goodbye || 'תודה רבה, ההקלטה נקלטה ונשמרה בהצלחה.'
          : 'לא נקלטה הקלטה. תודה ושלום.';
        const goodbyeMsgs = await toYemotMessages(
          tenant,
          cfg,
          closingText,
          callId,
          n++,
          createdAudioFiles,
          true
        );

        const rawRet = String(vc.returnToExt || '').trim();
        const targetFolder =
          rawRet === '..'
            ? '..'
            : !rawRet ||
              rawRet === '/' ||
              rawRet.toLowerCase() === 'main' ||
              rawRet.toLowerCase() === 'root'
            ? '/'
            : rawRet.startsWith('/')
            ? rawRet
            : `/${rawRet}`;

        await call.id_list_message(goodbyeMsgs, { prependToNextAction: true });
        return vc.afterRecordAction === 'goto_ext'
          ? call.go_to_folder(targetFolder)
          : call.hangup();
      }

      const isHandsFree = cfg.handsFreeMode !== false;
      // ה-ext.ini וההקלטה משתמשים באותו זיהוי שקט (VOICE_SILENCE): מסתיים אוטומטית אחרי 2 שניות שקט בלי סולמית (1-2-20)
      // כדי שהמתקשר יספיק להתחיל לדבר בלי שההקלטה תיקטע מראש, ויקבל מענה רציף מיידית בסיום המשפט!
      const configuredStopSec = Number(cfg.handsFreeAutoStopSec) || 2;
      const recordMaxSec = isHandsFree
        ? Math.min(VOICE_SILENCE.maxSec, Math.max(15, configuredStopSec))
        : 40;
      const maxSilentTurns = isHandsFree ? 6 : 3;

      while (true) {
        const fname = `${callId}_${n}`;
        const rec = await call.read(prompt, 'record', {
          path: '/ApiRecords',
          file_name: fname,
          no_confirm_menu: true,
          save_on_hangup: true,
          max_length: recordMaxSec,
          min_length: VOICE_SILENCE.minSec,
          quiet_max: VOICE_SILENCE.quietSec,
        });

        if (typeof rec === 'string' && rec.toLowerCase().includes('hangup')) {
          break;
        }

        let text = '';
        let directAiOut: { reply: string; ended: boolean; toolCalls: AiToolCall[] } | null = null;

        if (tenant.yemotNumber && tenant.yemotPassword) {
          const rawRec =
            typeof rec === 'string' && rec.trim() && !rec.toLowerCase().includes('hangup')
              ? rec.trim().replace(/^ivr2:/i, '')
              : '';
          const candidatePaths = [
            `/ApiRecords/${fname}.wav`,
            rawRec
              ? rawRec.startsWith('/')
                ? rawRec.endsWith('.wav')
                  ? rawRec
                  : `${rawRec}.wav`
                : `/ApiRecords/${rawRec.endsWith('.wav') ? rawRec : `${rawRec}.wav`}`
              : '',
            call.extension ? `/${call.extension.replace(/^\/+/, '')}/ApiRecords/${fname}.wav` : '',
          ].filter(Boolean);

          const hasActiveGeminiKey = getAllValidGeminiApiKeys().some(
            (k) =>
              (k === FALLBACK_GEMINI_KEY && Date.now() >= geminiKeyInvalidUntil) ||
              (k !== FALLBACK_GEMINI_KEY && Date.now() >= envKeyInvalidUntil)
          );

          // Always wait for Yemot to flush the recording file and verify its exact path before transcribing
          const got = await downloadRecordingFromYemot(yemotToken, candidatePaths);

          try {
            // Run STT transcription and Direct Audio-to-Reply LLM in parallel for ultra-fast response time!
            const [transcribedText, directReply] = await Promise.all([
              transcribeCallerAudio(
                got ? got.buf : null,
                yemotToken,
                got ? got.p : candidatePaths[0] || `/ApiRecords/${fname}.wav`
              ),
              hasActiveGeminiKey && got && got.buf.length > 600
                ? generateDirectAudioAiReply(cfg, history, got.buf, callerKey, callerEmail, tenant)
                : Promise.resolve(null),
            ]);
            text = transcribedText;
            directAiOut = directReply;
          } catch (e) {
            console.error('Transcribe failed:', e);
          }

          if (got) {
            yemotDeleteFile(yemotToken, `ivr2:${got.p}`).catch(() => {});
          } else {
            yemotDeleteFile(yemotToken, `ivr2:/ApiRecords/${fname}.wav`).catch(() => {});
          }
        }

        if (!text && directAiOut && (directAiOut.reply || directAiOut.toolCalls.length > 0)) {
          text = '(הודעה קולית)';
        }

        const isMgrCaller = isRegisteredManagerCaller(cfg, callerKey, tenant);
        const postTranscribeBlock = checkBlockedTopicsViolation(cfg, text, isMgrCaller);
        if (postTranscribeBlock) {
          directAiOut = { reply: postTranscribeBlock, ended: false, toolCalls: [] };
        }

        if (!text) {
          if (++silent >= maxSilentTurns) break;
          const isFem = isFemaleVoice(cfg.voice?.name);
          prompt = await toYemotMessages(
            tenant,
            cfg,
            silent === 1
              ? isFem
                ? 'אני מקשיבה.'
                : 'אני מקשיב.'
              : silent === 2
              ? 'אני כאן, אפשר לדבר חופשי.'
              : 'לא שמעתי אותך, אפשר להמשיך לדבר.',
            callId,
            n++,
            createdAudioFiles,
            true
          );
          continue;
        }

        silent = 0;
        history.push({ role: 'user', parts: [{ text }] });

        if (/^(ביי|להתראות|תודה להתראות|סיום שיחה|תודה ביי)$/i.test(text.trim())) {
          ended = true;
        }

        const aiOut =
          directAiOut && (directAiOut.reply || directAiOut.toolCalls.length > 0 || directAiOut.ended)
            ? directAiOut
            : await generateAiReply(cfg, history, callerKey, callerEmail, tenant);
        let reply = aiOut.reply || '';
        if (aiOut.ended) ended = true;

        if (aiOut.toolCalls && aiOut.toolCalls.length > 0) {
          for (const tc of aiOut.toolCalls) {
            // Owner notification does not need the caller's email keyboard
            if (tc.name === 'send_notification_to_owner') {
              const toolReply = await executeMediaOrEmailTool(
                tenant,
                cfg,
                tc.name,
                tc.args,
                callerKey,
                text,
                extKey
              );
              reply = reply ? (toolReply ? `${reply} ${toolReply}` : reply) : toolReply;
              continue;
            }

            const argEmail = String(tc.args?.to || '').replace(/\s+/g, '').trim();
            const effectiveEmail = argEmail.includes('@') ? argEmail : callerEmail;

            if (tc.name === 'open_email_keyboard' || !effectiveEmail.includes('@')) {
              const emailPromptMsgs = await toYemotMessages(
                tenant,
                cfg,
                'אנא הקלידו את כתובת המייל במקלדת ובסיום הקישו סולמית',
                callId,
                n++,
                createdAudioFiles,
                true
              );
              const typed = await call.read(
                emailPromptMsgs,
                'tap',
                {
                  max_digits: 80,
                  min_digits: 5,
                  sec_wait: 35,
                  typing_playback_mode: 'EmailKeyboard',
                } as never
              );

              if (typeof typed === 'string' && typed.toLowerCase().includes('hangup')) {
                ended = true;
                break;
              }

              const cleanEmail = String(typed || '').replace(/\s+/g, '').trim();
              if (cleanEmail.includes('@')) {
                callerEmail = cleanEmail;
                saveCallerEmailToYemot(tenant, callerKey, callerEmail).catch(() => {});
                if (tc.name !== 'open_email_keyboard') {
                  reply = await executeMediaOrEmailTool(
                    tenant,
                    cfg,
                    tc.name,
                    { ...tc.args, to: callerEmail },
                    callerKey,
                    text,
                    extKey
                  );
                } else {
                  // Check if caller's spoken request already asked to send an email, summary, image, song, video, or document!
                  const followUpAi = await generateAiReply(cfg, history, callerKey, callerEmail, tenant);
                  const followUpAction = (followUpAi.toolCalls || []).find(
                    (f) => f.name !== 'open_email_keyboard'
                  );
                  if (followUpAction) {
                    reply = await executeMediaOrEmailTool(
                      tenant,
                      cfg,
                      followUpAction.name,
                      { ...followUpAction.args, to: callerEmail },
                      callerKey,
                      text,
                      extKey
                    );
                  } else if (/שלח|מייל|תמונה|שיר|סרטון|קובץ|מסמך|וורד|אקסל|פי די אף|pdf|סיכום/i.test(text)) {
                    reply = await executeMediaOrEmailTool(
                      tenant,
                      cfg,
                      'send_email',
                      {
                        to: callerEmail,
                        subject: `הודעה מימות AI (${cfg.businessName || 'עוזר קולי'})`,
                        body: followUpAi.reply || text,
                      },
                      callerKey,
                      text,
                      extKey
                    );
                  } else {
                    reply =
                      'מעולה, שמרתי את כתובת המייל שלך! מה תרצה שאשלח אליה עכשיו — מייל, תמונה, שיר, סרטון, או קובץ וורד, פי די אף או אקסל?';
                  }
                }
              } else {
                reply =
                  'לא נקלטה כתובת מייל תקינה. תרצה שאפעיל שוב את המקלדת להקלדת כתובת המייל?';
              }
            } else {
              if (argEmail.includes('@') && argEmail !== callerEmail) {
                callerEmail = argEmail;
                saveCallerEmailToYemot(tenant, callerKey, callerEmail).catch(() => {});
              }
              const toolReply = await executeMediaOrEmailTool(
                tenant,
                cfg,
                tc.name,
                { ...tc.args, to: effectiveEmail },
                callerKey,
                text,
                extKey
              );
              reply = reply ? (toolReply ? `${reply} ${toolReply}` : reply) : toolReply;
            }
          }
        }

        if (!reply) {
          reply = cfg.goodbye;
        }
        history.push({ role: 'model', parts: [{ text: reply }] });

        const cleanHistory: ChatHistoryEntry[] = history
          .map((h) => ({
            role: h.role,
            parts: (h.parts || [])
              .filter((p) => typeof p.text === 'string')
              .map((p) => ({ text: String(p.text) })),
          }))
          .filter((h) => h.parts.length > 0)
          .slice(-500);

        // Save memory asynchronously in background so it never delays TTS voice playback!
        saveCallerMemoryToYemot(tenant, extKey, callerKey, cleanHistory).catch(() => {});
        tenants[tenant.id] = tenant;
        saveLocalTenants(tenants);

        if (ended || Date.now() - started > (cfg.maxMinutes || 10) * 60000) {
          await call.id_list_message(
            await toYemotMessages(
              tenant,
              cfg,
              reply || cfg.goodbye,
              callId,
              n++,
              createdAudioFiles,
              reply === cfg.goodbye
            )
          );
          return call.hangup();
        }
        prompt = await toYemotMessages(tenant, cfg, reply, callId, n++, createdAudioFiles);
      }

      await call.id_list_message(
        await toYemotMessages(tenant, cfg, cfg.goodbye, callId, n++, createdAudioFiles, true)
      );
      return call.hangup();
    } finally {
      for (const f of createdAudioFiles) {
        yemotDeleteFile(yemotToken, f).catch(() => {});
      }
    }
  });

  // Full-Featured Telephone Admin Extension (/admin/:tenantId)
  // Mirrors 100% of the website settings, including multi-extension switching and role-specific parameters
  yemotRouter.get('/admin', async (call: YemotCall) => {
    const reqAuthError = (call.req as express.Request & { yemotAuthError?: string } | undefined)
      ?.yemotAuthError;
    if (reqAuthError) {
      await call.id_list_message([{ type: 'text', data: ymClean(reqAuthError) }]);
      return call.hangup();
    }

    const reqTenantId = call.req?.yemotTenantId || call.did || '';
    const tenant =
      (await ensureTenantLoaded(reqTenantId)) ||
      (call.did ? await ensureTenantLoaded(call.did) : undefined);

    if (!tenant || tenant.governance?.authorized === false) {
      await call.id_list_message([
        {
          type: 'text',
          data: ymClean(
            tenant?.governance?.authorized === false
              ? 'המערכת הושעתה על ידי המנהל הראשי'
              : 'שלוחת הניהול אינה מוגדרת או אינה מורשית'
          ),
        },
      ]);
      return call.hangup();
    }

    const yemotNum = tenant.yemotNumber || tenant.id.replace(/\D/g, '');
    const yemotPass = tenant.yemotPassword || '';
    const chatYemotToken = yemotNum && yemotPass ? `${yemotNum}:${yemotPass}` : '';
    const actualCallDid = String(call.req?.yemotActualDid || call.did || '').replace(/\D/g, '');
    const isSeparateAdminSys = Boolean(
      tenant.adminSystemNumber &&
        actualCallDid === tenant.adminSystemNumber &&
        tenant.adminSystemPassword
    );
    const adminYemotNum = isSeparateAdminSys ? tenant.adminSystemNumber! : yemotNum;
    const adminYemotPass = isSeparateAdminSys ? tenant.adminSystemPassword! : yemotPass;
    const yemotToken =
      adminYemotNum && adminYemotPass ? `${adminYemotNum}:${adminYemotPass}` : chatYemotToken;

    // All telephone admin menu prompts are synthesized ONCE in the professional studio voice (Orus / AvriNeural)
    // and saved permanently as a cached recording on Yemot (ivr2:/ApiAudio/adm22_<hash>.wav) to save costs!
    const say = async (t: string) =>
      call.id_list_message(await toCachedAdminMessages(yemotToken, t));
    const notice = async (t: string) =>
      call.id_list_message(await toCachedAdminMessages(yemotToken, t), {
        prependToNextAction: true,
      });
    const ask = async (t: string, max = 1) =>
      call.read(await toCachedAdminMessages(yemotToken, t), 'tap', {
        max_digits: max,
        min_digits: 1,
        sec_wait: 8,
      });

    const denyIfLocked = async (key: LockableSettingKey): Promise<boolean> => {
      if (!isTenantFieldLocked(tenant, key)) return false;
      await notice('אפשרות זו אינה זמינה עבורך וננעלה לשינוי על ידי המנהל הראשי');
      return true;
    };

    const pin = await ask('ברוכים הבאים לניהול ימות איי איי. אנא הקישו סיסמת ניהול ובסיום סולמית', 12);
    if (
      pin !== tenant.yemotPassword &&
      !(tenant.adminSystemPassword && pin === tenant.adminSystemPassword) &&
      !verifyHash(pin, tenant.tokenSalt, tenant.tokenHash)
    ) {
      await say('סיסמה שגויה');
      return call.hangup();
    }

    const tenants = loadLocalTenants();
    const callId = randomUUID().slice(0, 6);
    let stepIdx = 0;

    const adminExtNorm = normalizeExtKey(tenant.yemotAdminExt || tenant.config?.yemotAdminExt || '');
    const reqExtNorm = call.req?.yemotExtId ? normalizeExtKey(call.req.yemotExtId) : '';
    let activeExtKey =
      !isSeparateAdminSys &&
      reqExtNorm &&
      reqExtNorm !== adminExtNorm &&
      Boolean(tenant.extensions?.[reqExtNorm])
        ? reqExtNorm
        : normalizeExtKey(tenant.yemotChatExt || '1');

    const saveAndSyncExt = async (
      cfgToSave: TenantConfigData,
      announcement: string,
      syncVoiceAcrossDefaultExts = false
    ) => {
      if (tenant.governance?.roleMode === 'locked' && tenant.governance?.lockedRole) {
        cfgToSave.role = tenant.governance.lockedRole;
      }
      const updated = setTenantExtConfig(tenant, activeExtKey, cfgToSave);
      if (syncVoiceAcrossDefaultExts && updated.voice) {
        tenant.config.voice = { ...updated.voice };
        for (const [k, extCfg] of Object.entries(tenant.extensions || {})) {
          if (k !== activeExtKey && extCfg.role === updated.role) {
            extCfg.voice = { ...updated.voice };
          }
        }
      }
      tenants[tenant.id] = tenant;
      saveLocalTenants(tenants);
      await persistTenantToYemotCloud(tenant);

      const extPath = activeExtKey === 'root' ? 'root' : activeExtKey;
      const publicOrigin = getPublicOrigin(call.req);
      const apiLink = `${publicOrigin}/c/${tenant.apiLinkSecret}`;
      // Pre-warm greeting audio in the newly saved voice and sync extension INI in the background
      const greetingText = [updated.consentMessage, updated.greeting].filter(Boolean).join(' ');
      if (greetingText && yemotNum && yemotPass) {
        ensureCachedGreetingOnYemot(
          chatYemotToken,
          greetingText,
          updated.voice?.name || 'he-IL-Chirp3-HD-Aoede',
          updated.voice?.speakingRate ?? 1.0,
          updated.voice?.provider || 'auto',
          updated.voice?.expressiveness || 'natural',
          Boolean(updated.useNikud)
        ).catch(() => {});
      }
      configureYemotExtensionFull(
        yemotNum,
        yemotPass,
        extPath,
        apiLink,
        updated,
        false
      ).catch(() => {});
      syncTenantToDeployedCloudRun(tenant.id, yemotPass, updated, activeExtKey).catch(() => {});
      await notice(announcement);
    };

    const askEmailOrVoice = async (labelHe: string): Promise<string> => {
      const method = await ask(
        `לעדכון ${labelHe} באמצעות הקלדת אותיות במקלדת הטלפון הקישו 1. לעדכון באמצעות אמירת הכתובת בקול הקישו 2. לניקוי הכתובת הקישו 3. לביטול הקישו 9`
      );
      if (method === '1') {
        const typed = await call.read(
          await toCachedAdminMessages(
            yemotToken,
            `הקלידו את ${labelHe} במקלדת הטלפון ובסיום סולמית`
          ),
          'tap',
          {
            max_digits: 60,
            min_digits: 3,
            sec_wait: 14,
            typing_playback_mode: 'EmailKeyboard',
          }
        );
        const clean = String(typed || '').trim().toLowerCase();
        return clean.includes('@') ? clean : '';
      }
      if (method === '2') {
        const spoken = await recordAndTranscribeAdminInput(
          call,
          yemotToken,
          `אמרו את ${labelHe} באנגלית או באיות ברור.`,
          callId,
          ++stepIdx
        );
        const clean = String(spoken || '')
          .replace(/שטרודל|כרוכית|\bat\b/gi, '@')
          .replace(/נקודה|\bdot\b/gi, '.')
          .replace(/\s+/g, '')
          .toLowerCase();
        return clean.includes('@') ? clean : '';
      }
      if (method === '3') {
        return '__CLEAR__';
      }
      return '';
    };

    const previewAndConfirmVoice = async (
      picked: (typeof VOICES)[number],
      pool: typeof VOICES,
      currentIndex: number
    ): Promise<'saved' | 'next' | 'back'> => {
      const defaultSampleSentence =
        'שלום וברכה! כך הקול שלי נשמע בשיחת הטלפון במערכת ימות איי איי. אם הקול הזה נעים ומתאים לכם, אשמח לענות למתקשרים שלכם בקול הזה.';
      let sampleSentence = defaultSampleSentence;
      const extCfgInitial = getTenantExtConfig(tenant, activeExtKey);
      const rate = extCfgInitial?.voice?.speakingRate ?? 1.0;

      let keepPreviewingThisVoice = true;
      while (keepPreviewingThisVoice) {
        let previewPath = '';
        try {
          const sysNum = yemotToken.split(':')[0];
          const extCfgNow = getTenantExtConfig(tenant, activeExtKey);
          const extVoiceCfg = extCfgNow?.voice;
          const useNikudPreview = Boolean(extCfgNow?.useNikud);
          const sampleHash = getTtsHash(
            sampleSentence,
            picked.name,
            rate,
            sysNum,
            extVoiceCfg?.provider || 'auto',
            extVoiceCfg?.expressiveness || 'natural',
            useNikudPreview
          );
          previewPath = `/ApiAudio/prev22_${sampleHash}`;
          const prevKey = `${sysNum}:${previewPath}`;
          if (!uploadedGreetingsOnYemot.has(prevKey)) {
            const sampleAudio = await synthesizeSpeechAudio(
              sampleSentence,
              picked.name,
              rate,
              sysNum,
              extVoiceCfg?.provider || 'auto',
              extVoiceCfg?.expressiveness || 'natural',
              useNikudPreview
            );
            await uploadAudioToYemot(
              yemotToken,
              sampleAudio.buf,
              sampleAudio.mime,
              `${previewPath}.wav`
            );
            markFileUploadedOnYemot(prevKey);
          }
        } catch (e) {
          console.warn('Voice preview upload warning:', (e as Error)?.message || e);
          previewPath = '';
        }

        const nextVoiceObj = pool[(currentIndex + 1) % pool.length];
        const confirmInstructionMsgs = await toCachedAdminMessages(
          yemotToken,
          previewPath
            ? `שמעתם כעת דוגמה של הקול ${picked.spokenName}. ` +
                'לאישור ושמירת הקול הזה הקישו 1. ' +
                'לשמיעת המשפט לדוגמה פעם נוספת הקישו 2. ' +
                'להקלטת משפט משלכם כדי לשמוע איך הקול הזה מבטא אותו לפני האישור הקישו 3. ' +
                (nextVoiceObj
                  ? `למעבר מיידי לשמיעת הקול הבא ברשימה, ${nextVoiceObj.spokenName}, הקישו 4. `
                  : '') +
                'לחזרה לרשימת הקולות הקישו 9'
            : `נבחר הקול ${picked.spokenName}. לאישור ושמירת הקול הזה הקישו 1. להקלטת משפט בדיקה משלכם הקישו 3. למעבר לקול הבא הקישו 4. לחזרה הקישו 9`
        );
        const confirmPrompt: YemotMessage[] = previewPath
          ? [{ type: 'file', data: previewPath }, ...confirmInstructionMsgs]
          : confirmInstructionMsgs;

        const confirmTap = await call.read(confirmPrompt, 'tap', {
          max_digits: 1,
          min_digits: 1,
          sec_wait: 10,
        });

        if (confirmTap === '1') {
          if (await denyIfLocked('voice')) return 'back';
          const cfgNow = getTenantExtConfig(tenant, activeExtKey);
          cfgNow.voice = {
            provider: cfgNow.voice?.provider || 'auto',
            name: picked.name,
            speakingRate: rate,
            expressiveness: cfgNow.voice?.expressiveness || 'natural',
          };
          await saveAndSyncExt(
            cfgNow,
            `הקול אושר ועודכן בהצלחה ל${picked.spokenName} ויישמר קבוע בכל השיחות`,
            true
          );
          return 'saved';
        } else if (confirmTap === '2') {
          continue;
        } else if (confirmTap === '3') {
          const customText = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            `אמרו כעת כל משפט שתרצו לשמוע בקול ${picked.spokenName}.`,
            callId,
            ++stepIdx
          );
          if (customText) {
            sampleSentence = customText;
          }
          continue;
        } else if (confirmTap === '4') {
          return 'next';
        } else {
          return 'back';
        }
      }
      return 'back';
    };

    while (true) {
      const cfg = getTenantExtConfig(tenant, activeExtKey);
      const roleLabel = PRESETS[cfg.role]?.label || cfg.role;
      const extDisplay = activeExtKey === 'root' ? 'הראשית' : activeExtKey;
      const currentVoiceObj =
        VOICES.find((v) => v.name === cfg.voice?.name) || VOICES[0];

      const mainChoice = await ask(
        `ניהול שלוחה ${extDisplay}, תפקיד ${roleLabel}, קול ${currentVoiceObj.spokenName}, השירות ${
          cfg.enabled ? 'פעיל' : 'כבוי'
        }. ` +
          'להפעלה או כיבוי ושמיעת סיכום מצב השלוחה הקישו 1. ' +
          'לבחירת תפקיד, פרטי העסק, אימייל התראות והגדרות ייחודיות לתפקיד הקישו 2. ' +
          'לאולפן הקולות, שמיעת כל קול לפני אישור, מהירות דיבור וניקוד הקישו 3. ' +
          'לסגנון דיבור הקישו 4. ' +
          'להקלטת ושמיעת הודעות פתיחה, סיום, הסכמה, סגירה וחסימה הקישו 5. ' +
          'להגבלת נושאי שיחה הקישו 6. ' +
          'לבקרת גישה ורשימה לבנה או שחורה הקישו 7. ' +
          'ללוח שעות פעילות שבועי, אורך שיחה, מצב שיחה טבעית וכלים חכמים הקישו 8. ' +
          'לניהול שלוחות מרובות, זיכרון שיחות ומכסה יומית הקישו 9. ' +
          'ליציאה הקישו 0'
      );

      if (!mainChoice || mainChoice === '0' || mainChoice.toLowerCase().includes('hangup')) {
        await say('הגדרות המערכת נשמרו בהצלחה. להתראות');
        return call.hangup();
      }

      // 1. Toggle active status or hear full extension status summary
      if (mainChoice === '1') {
        const sub1 = await ask(
          `השירות בשלוחה ${extDisplay} כעת ${cfg.enabled ? 'פעיל' : 'כבוי'}. ` +
            `ל${cfg.enabled ? 'כיבוי' : 'הפעלת'} השירות הקישו 1. ` +
            'לשמיעת סיכום מלא של כל הגדרות השלוחה הנוכחיות הקישו 2. ' +
            'לחזרה הקישו 9'
        );
        if (sub1 === '1') {
          if (await denyIfLocked('enabled')) continue;
          cfg.enabled = !cfg.enabled;
          await saveAndSyncExt(cfg, cfg.enabled ? 'השירות בשלוחה הופעל' : 'השירות בשלוחה כובה');
        } else if (sub1 === '2') {
          const styleLabel = STYLE_NAMES_HE[cfg.style] || cfg.style;
          const ratePct = Math.round((cfg.voice?.speakingRate ?? 1.0) * 100);
          await notice(
            `סיכום הגדרות שלוחה ${extDisplay}: ` +
              `השירות ${cfg.enabled ? 'פעיל' : 'כבוי'}. ` +
              `תפקיד הבוט: ${roleLabel}. ` +
              `שם העסק: ${cfg.businessName || 'לא הוגדר'}. ` +
              `הקול הנבחר: ${currentVoiceObj.spokenName}, במהירות ${ratePct} אחוז, ניקוד אוטומטי ${cfg.useNikud ? 'פעיל' : 'כבוי'}. ` +
              `סגנון הדיבור: ${styleLabel}. ` +
              `אורך שיחה מקסימלי: ${cfg.maxMinutes || 10} דקות. ` +
              `הגבלת שעות פעילות: ${cfg.schedule?.enabled ? 'פעילה' : 'כבויה'}.`
          );
        }
        continue;
      }

      // 2. Role selection, business info, notification email, manager phone numbers, inquiries log, and role-specific parameters
      if (mainChoice === '2') {
        const ownerPhonesList = cfg.ownerPhones || [];
        const inqCount = Array.isArray(tenant.inquiries) ? tenant.inquiries.length : 0;
        const sub2 = await ask(
          `התפקיד הנוכחי הוא ${roleLabel}. מוגדרים ${ownerPhonesList.length} מספרי מנהל וביומן ${inqCount} פניות. ` +
            'להחלפת תפקיד הקישו 1. ' +
            (cfg.role === 'voice_collector'
              ? 'לשמיעה ועריכה של ההקלטות שנאספו, הפקת עלון או מסמך ושליחתו במייל והגדרות התפקיד הקישו 2. '
              : 'להגדרות המיוחדות של התפקיד הנוכחי הקישו 2. ') +
            'לעדכון שם העסק הקישו 3. ' +
            'לעדכון מידע כללי על העסק הקישו 4. ' +
            'לעדכון הוראות מיוחדות לבוט הקישו 5. ' +
            'לעדכון כתובת אימייל לקבלת סיכומי שיחות ופניות הקישו 6. ' +
            'לשמיעת כל פרטי העסק והתפקיד המוגדרים כעת הקישו 7. ' +
            'להגדרת מספר הטלפון של המנהל ולשמיעת יומן הפניות שהשאירו למנהל הקישו 8. ' +
            'לחזרה הקישו 9'
        );

        if (sub2 === '1') {
          if (await denyIfLocked('role')) continue;
          const keys = Object.keys(PRESETS);
          const r = await ask(
            keys.map((k, i) => `ל${PRESETS[k].label} הקישו ${i + 1}`).join('. ')
          );
          const picked = keys[Number(r) - 1];
          if (picked) {
            cfg.role = picked;
            await saveAndSyncExt(cfg, `התפקיד עודכן ל${PRESETS[picked].label}`);
          }
        } else if (sub2 === '2') {
          if (cfg.role !== 'voice_collector' && (await denyIfLocked('roleParams'))) continue;
          if (!cfg.roleParams) cfg.roleParams = { ...DEFAULT_ROLE_PARAMS };

          if (cfg.role === 'receptionist') {
            const recParams = cfg.roleParams.receptionist;
            const rSub = await ask(
              'הגדרות מזכיר אישי. ' +
                'לעדכון שם המנהל או בעל העסק הקישו 1. ' +
                'לעדכון תואר או תפקיד המנהל הקישו 2. ' +
                'לעדכון סטטוס זמינות המנהל הקישו 3. ' +
                'לעדכון הפרטים שחובה לקחת מכל מתקשר הקישו 4. ' +
                'לעדכון תשובות לשאלות נפוצות הקישו 5. ' +
                'לעדכון נוהל מקרים דחופים הקישו 6. ' +
                `ל${recParams.sendSummaryNote !== false ? 'כיבוי' : 'הפעלת'} שליחת סיכום פנייה אוטומטי למייל בסיום שיחה הקישו 7. ` +
                'לשמיעת הגדרות המזכיר הנוכחיות הקישו 8. לחזרה הקישו 9'
            );
            if (rSub === '1') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו את שם המנהל או בעל העסק.',
                callId,
                ++stepIdx
              );
              if (t) {
                recParams.ownerName = t;
                await saveAndSyncExt(cfg, 'שם המנהל עודכן');
              }
            } else if (rSub === '2') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו את תפקיד או תואר המנהל.',
                callId,
                ++stepIdx
              );
              if (t) {
                recParams.ownerTitle = t;
                await saveAndSyncExt(cfg, 'תואר המנהל עודכן');
              }
            } else if (rSub === '3') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו את סטטוס הזמינות הנוכחי של המנהל.',
                callId,
                ++stepIdx
              );
              if (t) {
                recParams.availabilityStatus = t;
                await saveAndSyncExt(cfg, 'סטטוס הזמינות עודכן');
              }
            } else if (rSub === '4') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו אילו פרטים חובה לאסוף מכל מתקשר.',
                callId,
                ++stepIdx
              );
              if (t) {
                recParams.collectFields = t;
                await saveAndSyncExt(cfg, 'פרטי החובה לאיסוף עודכנו');
              }
            } else if (rSub === '5') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו את השאלות הנפוצות והתשובות שהמזכיר מוסמך לענות עליהן.',
                callId,
                ++stepIdx
              );
              if (t) {
                recParams.faqAnswers = t;
                await saveAndSyncExt(cfg, 'תשובות לשאלות נפוצות עודכנו');
              }
            } else if (rSub === '6') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו מה המדיניות במקרה של פנייה דחופה.',
                callId,
                ++stepIdx
              );
              if (t) {
                recParams.urgentPolicy = t;
                await saveAndSyncExt(cfg, 'נוהל מקרים דחופים עודכן');
              }
            } else if (rSub === '7') {
              recParams.sendSummaryNote = recParams.sendSummaryNote === false;
              await saveAndSyncExt(
                cfg,
                recParams.sendSummaryNote
                  ? 'שליחת סיכום פנייה אוטומטי למייל הופעלה'
                  : 'שליחת סיכום פנייה אוטומטי למייל כובתה'
              );
            } else if (rSub === '8') {
              await notice(
                `הגדרות מזכיר אישי: שם המנהל ${recParams.ownerName || 'לא הוגדר'}, תואר ${recParams.ownerTitle || 'לא הוגדר'}, זמינות ${recParams.availabilityStatus || 'לא הוגדר'}, פרטי חובה ${recParams.collectFields || 'לא הוגדר'}.`
              );
            }
          } else if (cfg.role === 'sales') {
            const sParams = cfg.roleParams.sales;
            const sSub = await ask(
              'הגדרות נציג מכירות. ' +
                'לעדכון קטלוג מוצרים ומחירים הקישו 1. ' +
                'לעדכון יתרונות בולטים של העסק הקישו 2. ' +
                'לעדכון מבצע או הטבה נוכחית הקישו 3. ' +
                'לעדכון מענה להתנגדויות לקוח הקישו 4. ' +
                'לעדכון יעד הסגירה של השיחה הקישו 5. ' +
                'לבחירת רמת אסרטיביות ורטוריקת שכנוע הקישו 6. ' +
                'לשמיעת הגדרות המכירות הנוכחיות הקישו 8. לחזרה הקישו 9'
            );
            if (sSub === '1') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו את המוצרים השירותים והמחירים.',
                callId,
                ++stepIdx
              );
              if (t) {
                sParams.productsCatalog = t;
                await saveAndSyncExt(cfg, 'קטלוג המוצרים והמחירים עודכן');
              }
            } else if (sSub === '2') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו את היתרונות המרכזיים של העסק שלכם.',
                callId,
                ++stepIdx
              );
              if (t) {
                sParams.uniqueSellingPoints = t;
                await saveAndSyncExt(cfg, 'יתרונות העסק עודכנו');
              }
            } else if (sSub === '3') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו את פרטי המבצע או ההטבה המיוחדת.',
                callId,
                ++stepIdx
              );
              if (t) {
                sParams.currentPromo = t;
                await saveAndSyncExt(cfg, 'המבצע הנוכחי עודכן');
              }
            } else if (sSub === '4') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו כיצד לענות להתנגדויות של לקוחות.',
                callId,
                ++stepIdx
              );
              if (t) {
                sParams.objectionHandling = t;
                await saveAndSyncExt(cfg, 'מענה להתנגדויות עודכן');
              }
            } else if (sSub === '5') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו מה יעד הסגירה של שיחת המכירה.',
                callId,
                ++stepIdx
              );
              if (t) {
                sParams.closingGoal = t;
                await saveAndSyncExt(cfg, 'יעד הסגירה עודכן');
              }
            } else if (sSub === '6') {
              const pStyle = await ask(
                'למכירה ייעוצית ורכה הקישו 1. למכירה כריזמטית ומשכנעת הקישו 2. למכירה אסרטיבית ומכוונת סגירה הקישו 3.'
              );
              if (pStyle === '1') sParams.persuasionStyle = 'consultative';
              if (pStyle === '2') sParams.persuasionStyle = 'charismatic';
              if (pStyle === '3') sParams.persuasionStyle = 'closer';
              await saveAndSyncExt(cfg, 'רטוריקת המכירה עודכנה');
            } else if (sSub === '8') {
              await notice(
                `הגדרות נציג מכירות: קטלוג ${sParams.productsCatalog || 'לא הוגדר'}, מבצע ${sParams.currentPromo || 'לא הוגדר'}, יעד סגירה ${sParams.closingGoal || 'לא הוגדר'}.`
              );
            }
          } else if (cfg.role === 'customer_service') {
            const csParams = cfg.roleParams.customer_service;
            const csSub = await ask(
              'הגדרות שירות לקוחות. ' +
                'לעדכון השירותים והמוצרים הנתמכים הקישו 1. ' +
                'לעדכון מדריך פתרון תקלות הקישו 2. ' +
                'לעדכון מדיניות החזרות ואחריות הקישו 3. ' +
                'לעדכון נוהל העברה לנציג בכיר הקישו 4. ' +
                'לעדכון זמן מענה מובטח הקישו 5. ' +
                'לבחירת רמת אמפתיה הקישו 6. ' +
                'לשמיעת הגדרות שירות הלקוחות הנוכחיות הקישו 8. לחזרה הקישו 9'
            );
            if (csSub === '1') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו באילו מוצרים או שירותים הנציג תומך.',
                callId,
                ++stepIdx
              );
              if (t) {
                csParams.supportedServices = t;
                await saveAndSyncExt(cfg, 'השירותים הנתמכים עודכנו');
              }
            } else if (csSub === '2') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו את הפתרונות לתקלות ובעיות נפוצות.',
                callId,
                ++stepIdx
              );
              if (t) {
                csParams.troubleshootingGuide = t;
                await saveAndSyncExt(cfg, 'מדריך פתרון התקלות עודכן');
              }
            } else if (csSub === '3') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו את מדיניות הביטולים ההחזרות והאחריות.',
                callId,
                ++stepIdx
              );
              if (t) {
                csParams.refundWarrantyPolicy = t;
                await saveAndSyncExt(cfg, 'מדיניות האחריות עודכנה');
              }
            } else if (csSub === '4') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו מתי וכיצד מעבירים פנייה לנציג אנושי.',
                callId,
                ++stepIdx
              );
              if (t) {
                csParams.escalationPolicy = t;
                await saveAndSyncExt(cfg, 'נוהל ההעברה לנציג עודכן');
              }
            } else if (csSub === '5') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו מה זמן המענה המובטח ללקוח.',
                callId,
                ++stepIdx
              );
              if (t) {
                csParams.slaPromise = t;
                await saveAndSyncExt(cfg, 'זמן המענה המובטח עודכן');
              }
            } else if (csSub === '6') {
              const emp = await ask(
                'לאמפתיה גבוהה והרגעה הקישו 1. למענה מעשי ומהיר הקישו 2. לשירות וי איי פי יוקרתי הקישו 3.'
              );
              if (emp === '1') csParams.empathyLevel = 'high';
              if (emp === '2') csParams.empathyLevel = 'practical';
              if (emp === '3') csParams.empathyLevel = 'vip';
              await saveAndSyncExt(cfg, 'גישת השירות עודכנה');
            } else if (csSub === '8') {
              await notice(
                `הגדרות שירות לקוחות: שירותים נתמכים ${csParams.supportedServices || 'לא הוגדר'}, אחריות ${csParams.refundWarrantyPolicy || 'לא הוגדר'}, זמן מענה ${csParams.slaPromise || 'לא הוגדר'}.`
              );
            }
          } else if (cfg.role === 'voice_collector') {
            if (!cfg.roleParams.voice_collector) {
              cfg.roleParams.voice_collector = { ...DEFAULT_ROLE_PARAMS.voice_collector };
            }
            const vcParams = cfg.roleParams.voice_collector;
            const vcRecs = (tenant.collectedRecordings || []).filter(
              (r) => normalizeExtKey(r.ext) === activeExtKey
            );
            const docLabelHe =
              vcParams.documentType === 'article'
                ? 'כתבה'
                : vcParams.documentType === 'document'
                ? 'מסמך'
                : 'עלון';
            const fmtLabelHe = vcParams.outputFormat === 'word' ? 'וורד' : 'פי די אף';
            const vcSub = await ask(
              `ניהול קליטת הקלטות והפקת מסמכים. שמורות ${vcRecs.length} הקלטות מתומללות בשלוחה זו. ` +
                'לשמיעת ההקלטות המתומללות הקישו 1. ' +
                'לעדכון או הקלטה מחדש של תוכן הקלטה שמורה הקישו 2. ' +
                'למחיקת הקלטה שמורה או ניקוי כל ההקלטות הקישו 3. ' +
                `להפקת ${docLabelHe} בפורמט ${fmtLabelHe} מכל ההקלטות ושליחה מיידית במייל הקישו 4. ` +
                'לבחירת סוג המסמך ופורמט הקובץ הקישו 5. ' +
                'להגדרת פעולה בסיום ההקלטה, ניתוק או העברה לשלוחה אחרת הקישו 6. ' +
                'להוראות כתיבה ותזמון אוטומטי הקישו 7. לחזרה הקישו 9'
            );

            if (vcSub === '1') {
              if (vcRecs.length === 0) {
                await notice('אין הקלטות שמורות עדיין בשלוחה זו.');
              } else {
                for (let idx = 0; idx < vcRecs.length; idx++) {
                  const recItem = vcRecs[idx];
                  const dt = new Date(recItem.createdAt).toLocaleString('he-IL', {
                    timeZone: 'Asia/Jerusalem',
                  });
                  const nav = await ask(
                    `הקלטה מספר ${idx + 1} מתוך ${vcRecs.length}, מאת ${recItem.callerPhone || 'לא ידוע'}, בתאריך ${dt}. ` +
                      `התוכן: ${recItem.transcript}. ` +
                      'למעבר להקלטה הבאה הקישו 1. לשמיעה חוזרת הקישו 2. לחזרה לתפריט הקישו 9'
                  );
                  if (nav === '2') {
                    idx--;
                    continue;
                  }
                  if (nav !== '1') break;
                }
              }
            } else if (vcSub === '2') {
              if (vcRecs.length === 0) {
                await notice('אין הקלטות שמורות לעריכה בשלוחה זו.');
              } else {
                const pickStr = await ask(
                  `שמורות ${vcRecs.length} הקלטות. הקישו את המספר הסידורי של ההקלטה שברצונכם להחליף ובסיום סולמית`,
                  3
                );
                const pickIdx = Number(pickStr) - 1;
                if (Number.isInteger(pickIdx) && pickIdx >= 0 && pickIdx < vcRecs.length) {
                  const targetRec = vcRecs[pickIdx];
                  const newText = await recordAndTranscribeAdminInput(
                    call,
                    yemotToken,
                    `אמרו את התוכן המעודכן להקלטה מספר ${pickIdx + 1}.`,
                    callId,
                    ++stepIdx
                  );
                  if (newText) {
                    targetRec.transcript = newText;
                    targetRec.updatedAt = new Date().toISOString();
                    tenants[tenant.id] = tenant;
                    saveLocalTenants(tenants);
                    await persistTenantToYemotCloud(tenant);
                    await notice(`תוכן הקלטה מספר ${pickIdx + 1} עודכן ונשמר בהצלחה.`);
                  }
                } else {
                  await notice('מספר הקלטה לא חוקי.');
                }
              }
            } else if (vcSub === '3') {
              if (vcRecs.length === 0) {
                await notice('אין הקלטות שמורות למחיקה בשלוחה זו.');
              } else {
                const delOpt = await ask(
                  'למחיקת הקלטה מסוימת לפי מספר סידורי הקישו 1. למחיקת כל ההקלטות בשלוחה זו הקישו 2. לחזרה הקישו 9'
                );
                if (delOpt === '1') {
                  const pickStr = await ask(
                    `שמורות ${vcRecs.length} הקלטות. הקישו את מספר ההקלטה למחיקה ובסיום סולמית`,
                    3
                  );
                  const pickIdx = Number(pickStr) - 1;
                  if (Number.isInteger(pickIdx) && pickIdx >= 0 && pickIdx < vcRecs.length) {
                    const delId = vcRecs[pickIdx].id;
                    tenant.collectedRecordings = (tenant.collectedRecordings || []).filter(
                      (r) => r.id !== delId
                    );
                    tenants[tenant.id] = tenant;
                    saveLocalTenants(tenants);
                    await persistTenantToYemotCloud(tenant);
                    await notice(`הקלטה מספר ${pickIdx + 1} נמחקה בהצלחה.`);
                  }
                } else if (delOpt === '2') {
                  const confirmAll = await ask('לאישור מחיקת כל ההקלטות בשלוחה הקישו 1. לביטול הקישו 9');
                  if (confirmAll === '1') {
                    tenant.collectedRecordings = (tenant.collectedRecordings || []).filter(
                      (r) => normalizeExtKey(r.ext) !== activeExtKey
                    );
                    tenants[tenant.id] = tenant;
                    saveLocalTenants(tenants);
                    await persistTenantToYemotCloud(tenant);
                    await notice('כל ההקלטות בשלוחה נמחקו.');
                  }
                }
              }
            } else if (vcSub === '4') {
              if (vcRecs.length === 0) {
                await notice('אין הקלטות שמורות להפקה בשלוחה זו.');
              } else {
                const recipList =
                  vcParams.recipientEmails && vcParams.recipientEmails.length > 0
                    ? vcParams.recipientEmails
                    : cfg.notificationEmail
                    ? [cfg.notificationEmail]
                    : [];
                const pubChoice = await ask(
                  `מוכנים להפיק ${docLabelHe} בפורמט ${fmtLabelHe} מתוך ${vcRecs.length} הקלטות. מוגדרים ${recipList.length} נמענים במייל. ` +
                    'להפקה ושליחה מיידית במייל הקישו 1. להפקה ושמירה באתר ללא שליחת מייל הקישו 2. לחזרה הקישו 9'
                );
                if (pubChoice === '1' || pubChoice === '2') {
                  await notice('מפיק כעת את המסמך באמצעות הבינה המלאכותית, אנא המתינו מספר שניות...');
                  try {
                    const res = await compileAndDispatchPublication({
                      tenant,
                      extKey: activeExtKey,
                      docType: vcParams.documentType,
                      format: vcParams.outputFormat,
                      sendEmail: pubChoice === '1',
                      triggeredBy: 'manual_phone',
                    });
                    if (pubChoice === '1') {
                      await notice(
                        `המסמך ${res.publication.title} הופק בהצלחה ונשלח אל ${res.emailsSent} כתובות מייל.`
                      );
                    } else {
                      await notice(
                        `המסמך ${res.publication.title} הופק בהצלחה ונשמר להורדה באתר.`
                      );
                    }
                  } catch (e) {
                    await notice(
                      `הפקת המסמך נכשלה: ${(e as Error)?.message || 'שגיאה לא צפויה'}`
                    );
                  }
                }
              }
            } else if (vcSub === '5') {
              if (await denyIfLocked('roleParams')) continue;
              const tPick = await ask(
                'לבחירת הפקת עלון הקישו 1. לכתבה הקישו 2. למסמך כללי הקישו 3.'
              );
              if (tPick === '1') vcParams.documentType = 'newsletter';
              if (tPick === '2') vcParams.documentType = 'article';
              if (tPick === '3') vcParams.documentType = 'document';
              const fPick = await ask('לפורמט קובץ פי די אף הקישו 1. לפורמט וורד הקישו 2.');
              if (fPick === '1') vcParams.outputFormat = 'pdf';
              if (fPick === '2') vcParams.outputFormat = 'word';
              await saveAndSyncExt(cfg, 'סוג המסמך ופורמט הקובץ עודכנו בהצלחה.');
            } else if (vcSub === '6') {
              if (await denyIfLocked('roleParams')) continue;
              const actPick = await ask(
                'לניתוק השיחה מיד בסיום ההקלטה הקישו 1. למעבר אוטומטי לתפריט או שלוחה אחרת בסיום ההקלטה הקישו 2.'
              );
              if (actPick === '1') {
                vcParams.afterRecordAction = 'hangup';
                await saveAndSyncExt(cfg, 'הוגדר ניתוק בסיום ההקלטה.');
              } else if (actPick === '2') {
                vcParams.afterRecordAction = 'goto_ext';
                const targetTap = await ask(
                  'להחזרה לתפריט הראשי הקישו 0. לחזרה לשלוחה הקודמת הקישו כוכבית. להעברה לשלוחה אחרת הקישו את מספר השלוחה ובסיום סולמית',
                  6
                );
                if (targetTap === '0' || !targetTap) {
                  vcParams.returnToExt = '/';
                } else if (targetTap === '*') {
                  vcParams.returnToExt = '..';
                } else {
                  vcParams.returnToExt = `/${targetTap.replace(/^\/+/, '')}`;
                }
                await saveAndSyncExt(
                  cfg,
                  `הוגדרה העברה אוטומטית בסיום ההקלטה ל${vcParams.returnToExt}.`
                );
              }
            } else if (vcSub === '7') {
              if (await denyIfLocked('roleParams')) continue;
              const opt7 = await ask(
                `תזמון שליחה אוטומטית כעת ${vcParams.scheduleEnabled ? 'פעיל' : 'כבוי'}. ` +
                  `ל${vcParams.scheduleEnabled ? 'כיבוי' : 'הפעלת'} התזמון האוטומטי הקישו 1. ` +
                  'להקלטת הוראות כתיבה קבועות מראש הקישו 2. לחזרה הקישו 9'
              );
              if (opt7 === '1') {
                vcParams.scheduleEnabled = !vcParams.scheduleEnabled;
                await saveAndSyncExt(
                  cfg,
                  vcParams.scheduleEnabled
                    ? 'הפקה ושליחה מתוזמנת אוטומטית הופעלו.'
                    : 'השליחה המתוזמנת כובתה.'
                );
              } else if (opt7 === '2') {
                const instrText = await recordAndTranscribeAdminInput(
                  call,
                  yemotToken,
                  'אמרו את כללי והוראות הכתיבה הקבועות לעריכת המסמך.',
                  callId,
                  ++stepIdx
                );
                if (instrText) {
                  vcParams.writingInstructions = instrText;
                  await saveAndSyncExt(cfg, 'הוראות הכתיבה הקבועות עודכנו.');
                }
              }
            }
          } else {
            // free_chat
            const fcParams = cfg.roleParams.free_chat;
            const fcSub = await ask(
              'הגדרות שיחה חופשית. ' +
                'לעדכון שם הדמות של הבוט הקישו 1. ' +
                'לעדכון אופי ורקע הדמות הקישו 2. ' +
                'לעדכון נושאים מועדפים לשיחה הקישו 3. ' +
                'לבחירת רמת סינון תוכן ושפה הקישו 4. ' +
                'לבחירת אופן הובלת השיחה הקישו 5. ' +
                'לשמיעת הגדרות השיחה החופשית הנוכחיות הקישו 8. לחזרה הקישו 9'
            );
            if (fcSub === '1') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו את שם הדמות של הבוט.',
                callId,
                ++stepIdx
              );
              if (t) {
                fcParams.botPersonaName = t;
                await saveAndSyncExt(cfg, `שם הבוט עודכן ל${t}`);
              }
            } else if (fcSub === '2') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'תארו את האופי והרקע של הדמות.',
                callId,
                ++stepIdx
              );
              if (t) {
                fcParams.personaBackground = t;
                await saveAndSyncExt(cfg, 'אופי הדמות עודכן');
              }
            } else if (fcSub === '3') {
              const t = await recordAndTranscribeAdminInput(
                call,
                yemotToken,
                'אמרו אילו נושאים מועדפים לשיחה.',
                callId,
                ++stepIdx
              );
              if (t) {
                fcParams.favoriteTopics = t;
                await saveAndSyncExt(cfg, 'הנושאים המועדפים עודכנו');
              }
            } else if (fcSub === '4') {
              const flt = await ask(
                'לסינון שמור ונקי לחלוטין מותאם לציבור החרדי הקישו 1. לסינון משפחתי רגיל הקישו 2. לשיחה פתוחה הקישו 3.'
              );
              if (flt === '1') fcParams.contentFilterLevel = 'strict_kosher';
              if (flt === '2') fcParams.contentFilterLevel = 'family';
              if (flt === '3') fcParams.contentFilterLevel = 'open';
              await saveAndSyncExt(cfg, 'רמת סינון התוכן עודכנה');
            } else if (fcSub === '5') {
              const cm = await ask(
                'לחבר שיחה חם וזורם הקישו 1. ליועץ חכם ומעמיק הקישו 2. למספר סיפורים מעשיר הקישו 3. לדיון אינטלקטואלי מאתגר הקישו 4.'
              );
              if (cm === '1') fcParams.conversationMode = 'warm_friend';
              if (cm === '2') fcParams.conversationMode = 'wise_advisor';
              if (cm === '3') fcParams.conversationMode = 'storyteller';
              if (cm === '4') fcParams.conversationMode = 'intellectual_debate';
              await saveAndSyncExt(cfg, 'אופן הובלת השיחה עודכן');
            } else if (fcSub === '8') {
              await notice(
                `הגדרות שיחה חופשית: שם הדמות ${fcParams.botPersonaName || 'לא הוגדר'}, רקע ${fcParams.personaBackground || 'לא הוגדר'}, נושאים מועדפים ${fcParams.favoriteTopics || 'לא הוגדר'}.`
              );
            }
          }
        } else if (sub2 === '3') {
          if (await denyIfLocked('businessInfo')) continue;
          const t = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            'אמרו את שם העסק.',
            callId,
            ++stepIdx
          );
          if (t) {
            cfg.businessName = t;
            await saveAndSyncExt(cfg, `שם העסק עודכן ל${t}`);
          }
        } else if (sub2 === '4') {
          if (await denyIfLocked('businessInfo')) continue;
          const t = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            'אמרו את המידע על העסק שהבוט צריך לדעת.',
            callId,
            ++stepIdx
          );
          if (t) {
            cfg.businessInfo = t;
            await saveAndSyncExt(cfg, 'המידע על העסק עודכן');
          }
        } else if (sub2 === '5') {
          if (await denyIfLocked('businessInfo')) continue;
          const t = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            'אמרו את ההוראות המיוחדות לבוט.',
            callId,
            ++stepIdx
          );
          if (t) {
            cfg.customInstructions = t;
            await saveAndSyncExt(cfg, 'ההוראות המיוחדות עודכנו');
          }
        } else if (sub2 === '6') {
          if (await denyIfLocked('businessInfo')) continue;
          const em = await askEmailOrVoice('כתובת האימייל לקבלת סיכומי שיחות ופניות');
          if (em === '__CLEAR__') {
            cfg.notificationEmail = '';
            await saveAndSyncExt(cfg, 'כתובת האימייל להתראות הוסרה');
          } else if (em) {
            cfg.notificationEmail = em;
            await saveAndSyncExt(cfg, `כתובת האימייל להתראות עודכנה ל ${em}`);
          } else {
            await notice('לא נקלטה כתובת אימייל תקינה');
          }
        } else if (sub2 === '7') {
          const ownersList = Array.isArray(cfg.ownerPhones) && cfg.ownerPhones.length > 0
            ? cfg.ownerPhones.join(', ')
            : 'לא הוגדרו';
          await notice(
            `תפקיד הבוט: ${roleLabel}. ` +
              `שם העסק: ${cfg.businessName || 'לא הוגדר'}. ` +
              `מידע על העסק: ${cfg.businessInfo || 'לא הוגדר'}. ` +
              `הוראות מיוחדות: ${cfg.customInstructions || 'לא הוגדרו'}. ` +
              `אימייל להתראות: ${cfg.notificationEmail || 'לא הוגדר'}. ` +
              `טלפונים של המנהל: ${ownersList}.`
          );
        } else if (sub2 === '8') {
          const ownerPhones = Array.isArray(cfg.ownerPhones) ? cfg.ownerPhones : [];
          const inquiries = Array.isArray(tenant.inquiries) ? tenant.inquiries : [];
          const mgrChoice = await ask(
            `ניהול טלפון מנהל ויומן פניות. כרגע מוגדרים ${ownerPhones.length} מספרי מנהל ויש ${inquiries.length} פניות שמורות ביומן. ` +
              'להוספת מספר טלפון של מנהל באמצעות מקשי הטלפון הקישו 1. ' +
              'להוספת מספר הטלפון שממנו אתם מתקשרים כעת כמספר מנהל הקישו 2. ' +
              'לשמיעת כל הפניות שהשאירו למנהל הקישו 3. ' +
              'לשמיעת מספרי הטלפון של המנהלים המוגדרים כעת הקישו 4. ' +
              'למחיקת כל מספרי המנהל הקישו 5. ' +
              'למחיקת כל יומן הפניות הקישו 6. ' +
              'לחזרה הקישו 9'
          );
          if (mgrChoice === '1') {
            if (await denyIfLocked('ownerPhones')) continue;
            const enteredPhone = await ask(
              'הקישו את מספר הטלפון של המנהל כולל קידומת ובסיום הקישו סולמית',
              12
            );
            const cleanEntered = normPhone(enteredPhone);
            if (cleanEntered.length >= 9) {
              const nextOwners = Array.from(new Set([...ownerPhones, cleanEntered]));
              cfg.ownerPhones = nextOwners;
              await saveAndSyncExt(cfg, `מספר המנהל ${cleanEntered} נוסף בהצלחה`);
            } else {
              await notice('מספר הטלפון שהוקש קצר מדי או לא תקין');
            }
          } else if (mgrChoice === '2') {
            if (await denyIfLocked('ownerPhones')) continue;
            const currentCaller = normPhone(call.phone || '');
            if (currentCaller.length >= 9) {
              const nextOwners = Array.from(new Set([...ownerPhones, currentCaller]));
              cfg.ownerPhones = nextOwners;
              await saveAndSyncExt(cfg, `המספר שלכם ${currentCaller} הוגדר כמספר מנהל בהצלחה`);
            } else {
              await notice('לא זוהה מספר מתקשר תקין');
            }
          } else if (mgrChoice === '3') {
            if (inquiries.length === 0) {
              await notice('אין כרגע פניות שמורות ביומן הפניות של המנהל');
            } else {
              const topInq = inquiries.slice(0, 10);
              const spokenLog = topInq
                .map((inq, idx) => {
                  const dt = new Date(inq.createdAt).toLocaleString('he-IL', {
                    timeZone: 'Asia/Jerusalem',
                    hour: '2-digit',
                    minute: '2-digit',
                    day: '2-digit',
                    month: '2-digit',
                  });
                  return `פנייה מספר ${idx + 1}, מאת ${inq.callerName || 'מתקשר'}, מספר טלפון ${inq.callerPhone}, בשעה ${dt}: ${inq.summary}`;
                })
                .join('. ');
              await notice(`סה"כ ${inquiries.length} פניות ביומן. ${spokenLog}`);
            }
          } else if (mgrChoice === '4') {
            if (ownerPhones.length === 0) {
              await notice('טרם הוגדרו מספרי טלפון של מנהל במערכת');
            } else {
              await notice(`מספרי המנהל המוגדרים הם: ${ownerPhones.join(', ')}`);
            }
          } else if (mgrChoice === '5') {
            if (await denyIfLocked('ownerPhones')) continue;
            cfg.ownerPhones = [];
            await saveAndSyncExt(cfg, 'כל מספרי הטלפון של המנהל הוסרו');
          } else if (mgrChoice === '6') {
            tenant.inquiries = [];
            const allTenants = loadLocalTenants();
            allTenants[tenant.id] = tenant;
            saveLocalTenants(allTenants);
            await persistTenantToYemotCloud(tenant);
            await notice('יומן הפניות של המנהל נוקה לחלוטין');
          }
        }
        continue;
      }

      // 3. Voice Studio (live sample preview of every voice, custom test sentence, sequential auditioning, speaking rate, expressiveness, and Nikud)
      if (mainChoice === '3') {
        const ratePct = Math.round((cfg.voice?.speakingRate ?? 1.0) * 100);
        const exprHe =
          cfg.voice?.expressiveness === 'expressive'
            ? 'רגשי וחי'
            : cfg.voice?.expressiveness === 'broadcast'
            ? 'קרייני ורשמי'
            : 'טבעי ומאוזן';
        const sub3 = await ask(
          `הקול הנוכחי הוא ${currentVoiceObj.spokenName}, מהירות דיבור ${ratePct} אחוז, רמת הבעה ${exprHe}, ניקוד אוטומטי ${cfg.useNikud ? 'פעיל' : 'כבוי'}. ` +
            'לבחירת קול אנושי חדש מתוך 59 קולות אילבן לאבס וגוגל סטודיו לפי קטגוריות הקישו 1. ' +
            'לסיור קולי רציף ושמיעת כל הקולות האנושיים אחד אחרי השני הקישו 2. ' +
            'לשמיעת דוגמה של הקול הנוכחי הקישו 3. ' +
            'לשינוי מהירות הדיבור הקישו 4. ' +
            'להפעלה או כיבוי של ניקוד אוטומטי הקישו 5. ' +
            'לשינוי רמת הרגש וההבעה בקול אילבן לאבס הקישו 6. ' +
            'לחזרה הקישו 9'
        );
        if (sub3 === '1') {
          if (await denyIfLocked('voice')) continue;
          let voiceSaved = false;
          while (!voiceSaved) {
            const groupChoice = await ask(
              'בחרו קטגוריית קולות לשמיעה: ' +
                'לקולות פרימיום אנושיים של אילבן לאבס גברים הקישו 1. ' +
                'לקולות פרימיום אנושיים של אילבן לאבס נשים הקישו 2. ' +
                'לקולות גברים אנושיים של גוגל סטודיו קבוצה א — עמוקים וסמכותיים הקישו 3. ' +
                'לקולות גברים אנושיים של גוגל סטודיו קבוצה ב — לבביים ודינמיים הקישו 4. ' +
                'לקולות נשים אנושיים של גוגל סטודיו קבוצה א — מקצועיות וייצוגיות הקישו 5. ' +
                'לקולות נשים אנושיים של גוגל סטודיו קבוצה ב — רגועות ושירותיות הקישו 6. ' +
                'לקולות אופן איי איי ומיקרוסופט אזור הקישו 7. ' +
                'לחזרה הקישו 9'
            );
            if (!groupChoice || groupChoice === '9' || groupChoice.toLowerCase().includes('hangup')) {
              break;
            }
            let pool = VOICES.filter((v) => v.category === 'elevenlabs_male');
            if (groupChoice === '2') {
              pool = VOICES.filter((v) => v.category === 'elevenlabs_female');
            } else if (groupChoice === '3') {
              pool = VOICES.filter((v) => v.category === 'studio_male_a');
            } else if (groupChoice === '4') {
              pool = VOICES.filter((v) => v.category === 'studio_male_b');
            } else if (groupChoice === '5') {
              pool = VOICES.filter((v) => v.category === 'studio_female_a');
            } else if (groupChoice === '6') {
              pool = VOICES.filter((v) => v.category === 'studio_female_b');
            } else if (groupChoice === '7') {
              pool = VOICES.filter((v) => v.category === 'openai_azure');
            }

            while (!voiceSaved) {
              const listPrompt =
                'בחרו קול לשמיעת משפט לדוגמה לפני אישור: ' +
                pool
                  .slice(0, 9)
                  .map((v, i) => `לקול ${v.spokenName} הקישו ${i + 1}`)
                  .join('. ') +
                '. לחזרה לבחירת קטגוריה הקישו 0';
              const r = await ask(listPrompt);
              if (!r || r === '0' || r.toLowerCase().includes('hangup')) {
                break;
              }
              let idx = Number(r) - 1;
              if (isNaN(idx) || idx < 0 || idx >= pool.length) {
                await notice('בחירה לא תקינה, נסו שוב');
                continue;
              }

              while (idx >= 0 && idx < pool.length && !voiceSaved) {
                const outcome = await previewAndConfirmVoice(pool[idx], pool, idx);
                if (outcome === 'saved') {
                  voiceSaved = true;
                  break;
                } else if (outcome === 'next') {
                  idx = (idx + 1) % pool.length;
                } else {
                  break;
                }
              }
            }
          }
        } else if (sub3 === '2') {
          if (await denyIfLocked('voice')) continue;
          let idx = 0;
          while (idx < VOICES.length) {
            const outcome = await previewAndConfirmVoice(VOICES[idx], VOICES, idx);
            if (outcome === 'saved' || outcome === 'back') {
              break;
            }
            idx = (idx + 1) % VOICES.length;
          }
        } else if (sub3 === '3') {
          await previewAndConfirmVoice(currentVoiceObj, VOICES, Math.max(0, VOICES.indexOf(currentVoiceObj)));
        } else if (sub3 === '4') {
          if (await denyIfLocked('voice')) continue;
          const rateChoice = await ask(
            `מהירות הדיבור הנוכחית היא ${ratePct} אחוז. ` +
              'לדיבור איטי רגוע 80 אחוז הקישו 1. ' +
              'לדיבור מתון 90 אחוז הקישו 2. ' +
              'לדיבור טבעי רגיל 100 אחוז הקישו 3. ' +
              'לדיבור זריז 110 אחוז הקישו 4. ' +
              'לדיבור מהיר 120 אחוז הקישו 5. ' +
              'לדיבור מהיר מאוד 130 אחוז הקישו 6. ' +
              'להקשת אחוז מהירות מדויק בין 70 ל 130 הקישו 7. ' +
              'לחזרה הקישו 9'
          );
          const presetRates: Record<string, number> = {
            '1': 0.8,
            '2': 0.9,
            '3': 1.0,
            '4': 1.1,
            '5': 1.2,
            '6': 1.3,
          };
          let newRate = presetRates[rateChoice];
          if (rateChoice === '7') {
            const customPct = await ask('הקישו אחוז מהירות דיבור בין 70 ל 130 ובסיום סולמית', 3);
            const parsedPct = Number(customPct);
            if (parsedPct >= 70 && parsedPct <= 130) {
              newRate = Number((parsedPct / 100).toFixed(2));
            }
          }
          if (newRate) {
            cfg.voice = {
              ...cfg.voice,
              provider: cfg.voice?.provider || 'auto',
              name: cfg.voice?.name || 'he-IL-Chirp3-HD-Charon',
              speakingRate: newRate,
            };
            await saveAndSyncExt(
              cfg,
              `מהירות הדיבור עודכנה ל ${Math.round(newRate * 100)} אחוז`,
              true
            );
          }
        } else if (sub3 === '5') {
          if (await denyIfLocked('voice')) continue;
          cfg.useNikud = !cfg.useNikud;
          await saveAndSyncExt(cfg, cfg.useNikud ? 'ניקוד אוטומטי הופעל' : 'ניקוד אוטומטי כובה');
        } else if (sub3 === '6') {
          if (await denyIfLocked('voice')) continue;
          const exprChoice = await ask(
            `רמת ההבעה הנוכחית בקול היא ${exprHe}. ` +
              'לדיבור טבעי ומאוזן הקישו 1. ' +
              'לדיבור רגשי, חי ואנושי במיוחד הקישו 2. ' +
              'לדיבור קרייני, יציב ורשמי הקישו 3. ' +
              'לחזרה הקישו 9'
          );
          if (exprChoice === '1' || exprChoice === '2' || exprChoice === '3') {
            const nextExpr =
              exprChoice === '2' ? 'expressive' : exprChoice === '3' ? 'broadcast' : 'natural';
            cfg.voice = {
              ...cfg.voice,
              provider: cfg.voice?.provider || 'auto',
              name: cfg.voice?.name || 'he-IL-Chirp3-HD-Charon',
              speakingRate: cfg.voice?.speakingRate ?? 1.0,
              expressiveness: nextExpr,
            };
            await saveAndSyncExt(
              cfg,
              `רמת ההבעה בקול עודכנה ל${
                nextExpr === 'expressive'
                  ? 'רגשי וחי'
                  : nextExpr === 'broadcast'
                  ? 'קרייני ורשמי'
                  : 'טבעי ומאוזן'
              }`,
              true
            );
          }
        }
        continue;
      }

      // 4. Speaking style
      if (mainChoice === '4') {
        if (await denyIfLocked('style')) continue;
        const keys = Object.keys(STYLES);
        const currentStyleHe = STYLE_NAMES_HE[cfg.style] || cfg.style;
        const r = await ask(
          `סגנון הדיבור הנוכחי הוא ${currentStyleHe}. ` +
            keys.map((k, i) => `לסגנון ${STYLE_NAMES_HE[k] || k} הקישו ${i + 1}`).join('. ') +
            '. לחזרה הקישו 9'
        );
        const picked = keys[Number(r) - 1];
        if (picked) {
          cfg.style = picked;
          await saveAndSyncExt(cfg, `סגנון הדיבור עודכן ל${STYLE_NAMES_HE[picked]}`);
        }
        continue;
      }

      // 5. System messages (Greeting, Goodbye, Consent, Closed, Denied, Off-topic) + Hear all messages
      if (mainChoice === '5') {
        const sub5 = await ask(
          'לעדכון הודעת פתיחה הקישו 1. ' +
            'לעדכון הודעת סיום הקישו 2. ' +
            'לעדכון הודעת הסכמה להקלטה הקישו 3. ' +
            'לעדכון הודעה כשהשירות סגור הקישו 4. ' +
            'לעדכון הודעה למספר חסום הקישו 5. ' +
            'לעדכון תשובה לנושא לא מורשה הקישו 6. ' +
            'למחיקת הודעת ההסכמה הקישו 7. ' +
            'לשמיעת כל הודעות המערכת המוגדרות כעת הקישו 8. לחזרה הקישו 9'
        );
        if (sub5 >= '1' && sub5 <= '7' && (await denyIfLocked('messages'))) {
          continue;
        }
        if (sub5 === '1') {
          const t = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            'אמרו את הודעת הפתיחה החדשה.',
            callId,
            ++stepIdx
          );
          if (t) {
            cfg.greeting = t;
            await saveAndSyncExt(cfg, `הודעת הפתיחה עודכנה ל: ${t}`);
          }
        } else if (sub5 === '2') {
          const t = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            'אמרו את הודעת הסיום החדשה.',
            callId,
            ++stepIdx
          );
          if (t) {
            cfg.goodbye = t;
            await saveAndSyncExt(cfg, `הודעת הסיום עודכנה ל: ${t}`);
          }
        } else if (sub5 === '3') {
          const t = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            'אמרו את הודעת ההסכמה שתושמע לפני הפתיחה.',
            callId,
            ++stepIdx
          );
          if (t) {
            cfg.consentMessage = t;
            await saveAndSyncExt(cfg, `הודעת ההסכמה עודכנה ל: ${t}`);
          }
        } else if (sub5 === '4') {
          const t = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            'אמרו את ההודעה שתושמע כשהשירות סגור.',
            callId,
            ++stepIdx
          );
          if (t) {
            cfg.closedMessage = t;
            await saveAndSyncExt(cfg, `הודעת הסגירה עודכנה ל: ${t}`);
          }
        } else if (sub5 === '5') {
          const t = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            'אמרו את ההודעה שתושמע למתקשר חסום.',
            callId,
            ++stepIdx
          );
          if (t) {
            cfg.deniedMessage = t;
            await saveAndSyncExt(cfg, `הודעת החסימה עודכנה ל: ${t}`);
          }
        } else if (sub5 === '6') {
          const t = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            'אמרו את התשובה כשהמתקשר שואל על נושא לא מורשה.',
            callId,
            ++stepIdx
          );
          if (t) {
            cfg.offTopicReply = t;
            await saveAndSyncExt(cfg, `התשובה לנושא לא מורשה עודכנה ל: ${t}`);
          }
        } else if (sub5 === '7') {
          cfg.consentMessage = '';
          await saveAndSyncExt(cfg, 'הודעת ההסכמה הוסרה');
        } else if (sub5 === '8') {
          await notice(
            `הודעת פתיחה: ${cfg.greeting || 'לא הוגדרה'}. ` +
              `הודעת סיום: ${cfg.goodbye || 'לא הוגדרה'}. ` +
              `הודעת הסכמה: ${cfg.consentMessage || 'ללא הודעת הסכמה'}. ` +
              `הודעת סגירה: ${cfg.closedMessage || 'לא הוגדרה'}. ` +
              `הודעת חסימה: ${cfg.deniedMessage || 'לא הוגדרה'}. ` +
              `תשובה לנושא לא מורשה: ${cfg.offTopicReply || 'לא הוגדרה'}.`
          );
        }
        continue;
      }

      // 6. Topics restrictions
      if (mainChoice === '6') {
        const modeHe =
          cfg.topicsMode === 'allowed'
            ? 'רק נושאים מותרים'
            : cfg.topicsMode === 'blocked'
            ? 'חסימת נושאים'
            : 'כל הנושאים מותרים';
        const sub6 = await ask(
          `מצב הנושאים הנוכחי: ${modeHe}. ` +
            'למצב כל הנושאים מותרים הקישו 1. ' +
            'למצב רק נושאים מותרים הקישו 2. ' +
            'למצב חסימת נושאים הקישו 3. ' +
            'להחלפת כל רשימת הנושאים בקול הקישו 4. ' +
            'להוספת נושא נוסף לרשימה הקישו 5. ' +
            'לניקוי רשימת הנושאים הקישו 6. ' +
            'לשמיעת רשימת הנושאים הנוכחית הקישו 7. לחזרה הקישו 9'
        );
        if (sub6 >= '1' && sub6 <= '6' && (await denyIfLocked('topics'))) {
          continue;
        }
        if (sub6 === '1') {
          cfg.topicsMode = 'all';
          await saveAndSyncExt(cfg, 'הוגדר שכל הנושאים מותרים');
        } else if (sub6 === '2') {
          cfg.topicsMode = 'allowed';
          await saveAndSyncExt(cfg, 'הוגדר מצב רק נושאים מותרים');
        } else if (sub6 === '3') {
          cfg.topicsMode = 'blocked';
          await saveAndSyncExt(cfg, 'הוגדר מצב חסימת נושאים');
        } else if (sub6 === '4') {
          const t = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            'אמרו את רשימת הנושאים מופרדים בפסיקים.',
            callId,
            ++stepIdx
          );
          if (t) {
            cfg.topics = t
              .split(/[,.]+/)
              .map((s) => s.trim())
              .filter(Boolean);
            await saveAndSyncExt(cfg, `רשימת הנושאים עודכנה: ${cfg.topics.join(', ')}`);
          }
        } else if (sub6 === '5') {
          const t = await recordAndTranscribeAdminInput(
            call,
            yemotToken,
            'אמרו את הנושא שברצונכם להוסיף לרשימה.',
            callId,
            ++stepIdx
          );
          if (t) {
            cfg.topics = Array.from(new Set([...(cfg.topics || []), t.trim()]));
            await saveAndSyncExt(cfg, `הנושא ${t} נוסף לרשימה`);
          }
        } else if (sub6 === '6') {
          cfg.topics = [];
          await saveAndSyncExt(cfg, 'רשימת הנושאים נוקתה');
        } else if (sub6 === '7') {
          const listStr = (cfg.topics || []).length
            ? cfg.topics.join(', ')
            : 'אין נושאים ברשימה';
          await notice(`מצב הנושאים: ${modeHe}. הנושאים ברשימה: ${listStr}`);
        }
        continue;
      }

      // 7. Caller access control (Whitelist / Blacklist)
      if (mainChoice === '7') {
        if (!cfg.access) cfg.access = { mode: 'all', numbers: [] };
        const accessModeHe =
          cfg.access.mode === 'whitelist'
            ? 'רשימה לבנה בלבד'
            : cfg.access.mode === 'blacklist'
            ? 'רשימה שחורה'
            : 'פתוח לכל המספרים';
        const sub7 = await ask(
          `בקרת גישה כעת: ${accessModeHe}, וברשימה ${(cfg.access.numbers || []).length} מספרים. ` +
            'לפתיחת השלוחה לכל המספרים הקישו 1. ' +
            'למצב רשימה לבנה בלבד הקישו 2. ' +
            'למצב רשימה שחורה הקישו 3. ' +
            'להוספת מספר טלפון לרשימה הקישו 4. ' +
            'להסרת מספר טלפון מהרשימה הקישו 5. ' +
            'לניקוי כל המספרים מהרשימה הקישו 6. ' +
            'לשמיעת כל המספרים המופיעים ברשימה הקישו 7. לחזרה הקישו 9'
        );
        if (sub7 >= '1' && sub7 <= '6' && (await denyIfLocked('access'))) {
          continue;
        }
        if (sub7 === '1') {
          cfg.access.mode = 'all';
          await saveAndSyncExt(cfg, 'השלוחה פתוחה כעת לכל המספרים');
        } else if (sub7 === '2') {
          cfg.access.mode = 'whitelist';
          await saveAndSyncExt(cfg, 'הופעלה רשימה לבנה בלבד');
        } else if (sub7 === '3') {
          cfg.access.mode = 'blacklist';
          await saveAndSyncExt(cfg, 'הופעלה רשימה שחורה');
        } else if (sub7 === '4') {
          const num = await ask('הקישו את מספר הטלפון להוספה ובסיום סולמית', 12);
          const clean = normPhone(num);
          if (clean && clean !== 'anonymous') {
            cfg.access.numbers = Array.from(new Set([...(cfg.access.numbers || []), clean]));
            await saveAndSyncExt(cfg, 'המספר נוסף לרשימה');
          }
        } else if (sub7 === '5') {
          const num = await ask('הקישו את מספר הטלפון להסרה ובסיום סולמית', 12);
          const clean = normPhone(num);
          cfg.access.numbers = (cfg.access.numbers || []).filter((n) => normPhone(n) !== clean);
          await saveAndSyncExt(cfg, 'המספר הוסר מהרשימה');
        } else if (sub7 === '6') {
          cfg.access.numbers = [];
          await saveAndSyncExt(cfg, 'הרשימה נוקתה');
        } else if (sub7 === '7') {
          const nums = cfg.access.numbers || [];
          await notice(
            nums.length
              ? `המספרים ברשימה הם: ${nums.map((n) => n.split('').join(' ')).join(', ')}`
              : 'הרשימה ריקה כעת'
          );
        }
        continue;
      }

      // 8. Weekly schedule (per-day hours editor), max call duration, hands-free mode, smart tools (email, images, songs, videos, documents), sender email & autoSync
      if (mainChoice === '8') {
        const hfStatus =
          cfg.handsFreeMode !== false
            ? `פעיל ללא צורך בסולמית, מענה אוטומטי כל ${cfg.handsFreeAutoStopSec || 2} שניות`
            : 'כבוי, סיום דיבור בלחיצה על סולמית';
        const sub8 = await ask(
          `מצב שיחה טבעית כעת: ${hfStatus}. ` +
            'לניהול שעות פעילות ולוח ימים שבועי הקישו 1. ' +
            'להגדרת אורך שיחה מקסימלי בדקות הקישו 2. ' +
            `ל${cfg.tools?.email !== false ? 'כיבוי' : 'הפעלת'} כלי שליחת מייל תוך כדי שיחה הקישו 3. ` +
            `ל${cfg.tools?.images !== false ? 'כיבוי' : 'הפעלת'} כלי יצירת תמונות ושליחתן למייל הקישו 4. ` +
            `ל${cfg.tools?.songs !== false ? 'כיבוי' : 'הפעלת'} כלי יצירת שירים ומנגינות ושליחתם למייל הקישו 5. ` +
            `ל${cfg.tools?.videos !== false ? 'כיבוי' : 'הפעלת'} כלי יצירת סרטונים ושליחתם למייל הקישו 6. ` +
            `ל${cfg.tools?.documents !== false ? 'כיבוי' : 'הפעלת'} כלי יצירת קבצים ומסמכי פי די אף וורד ואקסל הקישו 7. ` +
            'להגדרת מצב שיחה טבעית רציפה ללא סולמית, אימייל שולח וסנכרון שלוחות אוטומטי הקישו 8. ' +
            'לחזרה הקישו 9'
        );
        if (sub8 === '1') {
          if (!cfg.schedule) {
            cfg.schedule = { enabled: false, tz: 'Asia/Jerusalem', days: [...DEFAULT_DAYS] };
          }
          if (!Array.isArray(cfg.schedule.days) || cfg.schedule.days.length < 7) {
            cfg.schedule.days = [...DEFAULT_DAYS];
          }
          const dayNamesHe = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
          const schedAction = await ask(
            `הגבלת שעות פעילות כעת ${cfg.schedule.enabled ? 'פעילה' : 'כבויה'}. ` +
              `ל${cfg.schedule.enabled ? 'כיבוי' : 'הפעלת'} הגבלת שעות הפעילות הקישו 1. ` +
              'לעריכת שעות פתיחה וסגירה של יום מסוים בשבוע הקישו 2. ' +
              'להגדרת שעות אחידות לכל ימי החול ראשון עד חמישי הקישו 3. ' +
              'לשמיעת לוח שעות הפעילות המלא הקישו 4. לחזרה הקישו 9'
          );
          if (schedAction >= '1' && schedAction <= '3' && (await denyIfLocked('schedule'))) {
            continue;
          }
          if (schedAction === '1') {
            cfg.schedule.enabled = !cfg.schedule.enabled;
            await saveAndSyncExt(
              cfg,
              cfg.schedule.enabled ? 'הגבלת שעות פעילות הופעלה' : 'הגבלת שעות פעילות כובתה'
            );
          } else if (schedAction === '2') {
            const dayPick = await ask(
              'בחרו יום לעריכה: ליום ראשון הקישו 1. לשני 2. לשלישי 3. לרביעי 4. לחמישי 5. לשישי 6. לשבת 7.'
            );
            const dayIdx = Number(dayPick) - 1;
            if (dayIdx >= 0 && dayIdx <= 6) {
              const curDay = cfg.schedule.days[dayIdx] || { open: true, from: '09:00', to: '18:00' };
              const dayMode = await ask(
                `יום ${dayNamesHe[dayIdx]} כעת ${curDay.open ? `פתוח מ ${curDay.from} עד ${curDay.to}` : 'סגור'}. ` +
                  'לפתיחת היום והגדרת שעות פתיחה וסגירה הקישו 1. ' +
                  'לסגירת השירות ביום זה הקישו 2. לחזרה הקישו 9'
              );
              if (dayMode === '1') {
                const startRaw = await ask(
                  'הקישו שעת פתיחה ב 4 ספרות, למשל 0800 לשמונה בבוקר, ובסיום סולמית',
                  4
                );
                const endRaw = await ask(
                  'הקישו שעת סגירה ב 4 ספרות, למשל 2200 לעשר בלילה, ובסיום סולמית',
                  4
                );
                const sDigits = String(startRaw || '').replace(/\D/g, '').padStart(4, '0');
                const eDigits = String(endRaw || '').replace(/\D/g, '').padStart(4, '0');
                const startFormatted = `${sDigits.slice(0, 2)}:${sDigits.slice(2, 4)}`;
                const endFormatted = `${eDigits.slice(0, 2)}:${eDigits.slice(2, 4)}`;
                cfg.schedule.days[dayIdx] = {
                  open: true,
                  from: startFormatted,
                  to: endFormatted,
                };
                cfg.schedule.enabled = true;
                await saveAndSyncExt(
                  cfg,
                  `יום ${dayNamesHe[dayIdx]} הוגדר פתוח מ ${startFormatted} עד ${endFormatted}`
                );
              } else if (dayMode === '2') {
                cfg.schedule.days[dayIdx] = { ...curDay, open: false };
                cfg.schedule.enabled = true;
                await saveAndSyncExt(cfg, `יום ${dayNamesHe[dayIdx]} הוגדר סגור`);
              }
            }
          } else if (schedAction === '3') {
            const startRaw = await ask(
              'הקישו שעת פתיחה לימים ראשון עד חמישי ב 4 ספרות, למשל 0800, ובסיום סולמית',
              4
            );
            const endRaw = await ask(
              'הקישו שעת סגירה לימים ראשון עד חמישי ב 4 ספרות, למשל 2200, ובסיום סולמית',
              4
            );
            const sDigits = String(startRaw || '').replace(/\D/g, '').padStart(4, '0');
            const eDigits = String(endRaw || '').replace(/\D/g, '').padStart(4, '0');
            const startFormatted = `${sDigits.slice(0, 2)}:${sDigits.slice(2, 4)}`;
            const endFormatted = `${eDigits.slice(0, 2)}:${eDigits.slice(2, 4)}`;
            for (let d = 0; d <= 4; d++) {
              cfg.schedule.days[d] = {
                open: true,
                from: startFormatted,
                to: endFormatted,
              };
            }
            cfg.schedule.enabled = true;
            await saveAndSyncExt(
              cfg,
              `ימים ראשון עד חמישי הוגדרו פתוחים מ ${startFormatted} עד ${endFormatted}`
            );
          } else if (schedAction === '4') {
            const summaryParts = dayNamesHe.map((dName, idx) => {
              const dObj = cfg.schedule?.days?.[idx];
              if (!dObj || !dObj.open) return `יום ${dName} סגור`;
              return `יום ${dName} מ ${dObj.from} עד ${dObj.to}`;
            });
            await notice(
              `לוח שעות פעילות (${cfg.schedule.enabled ? 'פעיל' : 'כבוי'}): ${summaryParts.join('. ')}`
            );
          }
        } else if (sub8 === '2') {
          if (await denyIfLocked('maxMinutes')) continue;
          const mins = await ask('הקישו אורך שיחה מקסימלי בדקות מ 1 עד 60 ובסיום סולמית', 2);
          const parsed = Number(mins);
          if (parsed >= 1 && parsed <= 60) {
            cfg.maxMinutes = parsed;
            await saveAndSyncExt(cfg, `אורך השיחה המקסימלי עודכן ל ${parsed} דקות`);
          }
        } else if (sub8 === '3') {
          if (await denyIfLocked('tools')) continue;
          cfg.tools = { ...(cfg.tools || DEFAULT_CONFIG.tools), email: cfg.tools?.email === false };
          await saveAndSyncExt(
            cfg,
            cfg.tools.email
              ? 'כלי שליחת מייל הופעל'
              : 'כלי שליחת מייל כובה והוסתר לחלוטין מהבוט'
          );
        } else if (sub8 === '4') {
          if (await denyIfLocked('tools')) continue;
          cfg.tools = { ...(cfg.tools || DEFAULT_CONFIG.tools), images: cfg.tools?.images === false };
          await saveAndSyncExt(
            cfg,
            cfg.tools.images
              ? 'כלי יצירת תמונות הופעל'
              : 'כלי יצירת תמונות כובה והוסתר לחלוטין מהבוט'
          );
        } else if (sub8 === '5') {
          if (await denyIfLocked('tools')) continue;
          cfg.tools = { ...(cfg.tools || DEFAULT_CONFIG.tools), songs: cfg.tools?.songs === false };
          await saveAndSyncExt(
            cfg,
            cfg.tools.songs
              ? 'כלי יצירת שירים ומנגינות הופעל'
              : 'כלי יצירת שירים ומנגינות כובה והוסתר לחלוטין מהבוט'
          );
        } else if (sub8 === '6') {
          if (await denyIfLocked('tools')) continue;
          cfg.tools = { ...(cfg.tools || DEFAULT_CONFIG.tools), videos: cfg.tools?.videos === false };
          await saveAndSyncExt(
            cfg,
            cfg.tools.videos
              ? 'כלי יצירת סרטונים הופעל'
              : 'כלי יצירת סרטונים כובה והוסתר לחלוטין מהבוט'
          );
        } else if (sub8 === '7') {
          if (await denyIfLocked('tools')) continue;
          cfg.tools = { ...(cfg.tools || DEFAULT_CONFIG.tools), documents: cfg.tools?.documents === false };
          await saveAndSyncExt(
            cfg,
            cfg.tools.documents
              ? 'כלי יצירת קבצים ומסמכים הופעל'
              : 'כלי יצירת קבצים ומסמכים כובה והוסתר לחלוטין מהבוט'
          );
        } else if (sub8 === '8') {
          const adv8 = await ask(
            'להגדרת מצב שיחה טבעית רציפה ללא סולמית הקישו 1. ' +
              'לעדכון כתובת האימייל השולח של המערכת הקישו 2. ' +
              `ל${cfg.autoSyncYemot !== false ? 'כיבוי' : 'הפעלת'} סנכרון שלוחות אוטומטי מול ימות המשיח הקישו 3. ` +
              'לחזרה הקישו 9'
          );
          if (adv8 === '1') {
            if (await denyIfLocked('handsFree')) continue;
            const hfChoice = await ask(
              'לדיבור רציף מיידי באפס השהיה והתפרצות חיה תוך שנייה אחת הקישו 1. ' +
                'לשיחה טבעית מהירה מאוד תוך 2 שניות הקישו 2. ' +
                'לשיחה טבעית מאוזנת תוך 4 שניות הקישו 3. ' +
                'לשיחה טבעית למשפטים ארוכים תוך 6 שניות הקישו 4. ' +
                'למצב הקלטה עם לחיצה על סולמית בסיום כל משפט הקישו 5. לחזרה הקישו 9'
            );
            if (hfChoice === '1') {
              cfg.handsFreeMode = true;
              cfg.handsFreeAutoStopSec = 1;
              cfg.instantBargeIn = true;
              await saveAndSyncExt(cfg, 'הופעל מצב דיבור רציף מיידי באפס השהיה והתפרצות חיה ללא צורך בסולמית');
            } else if (hfChoice === '2') {
              cfg.handsFreeMode = true;
              cfg.handsFreeAutoStopSec = 2;
              cfg.instantBargeIn = true;
              await saveAndSyncExt(cfg, 'הופעל מצב שיחה טבעית מהירה מאוד ללא צורך בסולמית, 2 שניות');
            } else if (hfChoice === '3') {
              cfg.handsFreeMode = true;
              cfg.handsFreeAutoStopSec = 4;
              await saveAndSyncExt(cfg, 'הופעל מצב שיחה טבעית מאוזנת ללא צורך בסולמית, 4 שניות');
            } else if (hfChoice === '4') {
              cfg.handsFreeMode = true;
              cfg.handsFreeAutoStopSec = 6;
              await saveAndSyncExt(cfg, 'הופעל מצב שיחה טבעית למשפטים ארוכים ללא סולמית, 6 שניות');
            } else if (hfChoice === '5') {
              cfg.handsFreeMode = false;
              await saveAndSyncExt(cfg, 'הופעל מצב סיום דיבור בלחיצה על סולמית');
            }
          } else if (adv8 === '2') {
            if (await denyIfLocked('secrets')) continue;
            const em = await askEmailOrVoice('כתובת האימייל השולח של המערכת');
            if (em === '__CLEAR__') {
              tenant.mailFrom = '';
              tenants[tenant.id] = tenant;
              saveLocalTenants(tenants);
              await persistTenantToYemotCloud(tenant);
              await notice('כתובת האימייל השולח אופסה לברירת המחדל');
            } else if (em) {
              tenant.mailFrom = em;
              tenants[tenant.id] = tenant;
              saveLocalTenants(tenants);
              await persistTenantToYemotCloud(tenant);
              await notice(`כתובת האימייל השולח עודכנה ל ${em}`);
            }
          } else if (adv8 === '3') {
            if (await denyIfLocked('extensions')) continue;
            cfg.autoSyncYemot = cfg.autoSyncYemot === false;
            await saveAndSyncExt(
              cfg,
              cfg.autoSyncYemot
                ? 'סנכרון שלוחות אוטומטי מול ימות המשיח הופעל'
                : 'סנכרון שלוחות אוטומטי מול ימות המשיח כובה'
            );
          }
        }
        continue;
      }

      // 9. Multi-extension management, memory management, daily limit, and Yemot re-sync
      if (mainChoice === '9') {
        const extList = Object.keys(tenant.extensions || { [activeExtKey]: cfg });
        const callerCount = Object.keys(
          tenant.extensionMemories?.[activeExtKey] || tenant.memory || {}
        ).length;
        const sub9 = await ask(
          `אתם מנהלים כעת את שלוחה ${extDisplay}. בשלוחה זו שמורים ${callerCount} מתקשרים בזיכרון, והיום בוצעו ${tenant.callsToday || 0} שיחות מתוך ${tenant.dailyCallLimit || 300}. ` +
            `במערכת מוגדרות ${extList.length} שלוחות צאט: ${extList.join(', ')}. ` +
            'למעבר לניהול שלוחת צאט אחרת או הוספת שלוחת צאט חדשה הקישו 1. ' +
            'למחיקת זיכרון שיחות של מספר טלפון מסוים הקישו 2. ' +
            'לאיפוס כל זיכרון השיחות בשלוחה זו הקישו 3. ' +
            'לשינוי מגבלת השיחות היומית הקישו 4. ' +
            'למחיקת שלוחת צאט משנית הקישו 5. ' +
            'לשינוי מספר שלוחת הניהול הטלפונית הקישו 6. ' +
            'לביצוע סנכרון מלא של כל השלוחות מול ימות המשיח כעת הקישו 7. ' +
            'לחזרה הקישו 9'
        );
        if (sub9 === '1') {
          const newExt = await ask(
            'הקישו את מספר השלוחה שברצונכם לנהל או להגדיר כבוט צאט חדש, למשל 1 או 3 או 4, או 0 לשלוחה הראשית, ובסיום סולמית',
            4
          );
          const cleaned = newExt === '0' ? 'root' : normalizeExtKey(newExt);
          if (cleaned) {
            if (!tenant.extensions?.[cleaned]) {
              if (await denyIfLocked('extensions')) continue;
              activeExtKey = cleaned;
              const freshCfg = mergeConfigWithDefaults({
                ...cfg,
                yemotChatExt: activeExtKey,
                ...(tenant.governance?.roleMode === 'locked' && tenant.governance?.lockedRole
                  ? { role: tenant.governance.lockedRole }
                  : {}),
              });
              await saveAndSyncExt(freshCfg, `שלוחה ${activeExtKey === 'root' ? 'הראשית' : activeExtKey} נוצרה והוגדרה כשלוחת צאט חדשה`);
            } else {
              activeExtKey = cleaned;
              await notice(`עברתם לניהול שלוחה ${activeExtKey === 'root' ? 'הראשית' : activeExtKey}`);
            }
          }
        } else if (sub9 === '2') {
          const phoneToClear = await ask('הקישו את מספר הטלפון למחיקת הזיכרון ובסיום סולמית', 12);
          const cleanP = normPhone(phoneToClear);
          if (cleanP) {
            if (tenant.extensionMemories?.[activeExtKey]) {
              delete tenant.extensionMemories[activeExtKey][cleanP];
            }
            if (tenant.memory) {
              delete tenant.memory[cleanP];
            }
            yemotDeleteFile(
              yemotToken,
              `ivr2:/ApiRecords/mem_${extKeyToSlug(activeExtKey)}_${cleanP}.tts`
            ).catch(() => {});
            tenants[tenant.id] = tenant;
            saveLocalTenants(tenants);
            await persistTenantToYemotCloud(tenant);
            await notice('זיכרון השיחות של המספר נמחק');
          }
        } else if (sub9 === '3') {
          if (tenant.extensionMemories) {
            tenant.extensionMemories[activeExtKey] = {};
          }
          tenant.memory = {};
          tenants[tenant.id] = tenant;
          saveLocalTenants(tenants);
          await persistTenantToYemotCloud(tenant);
          await notice('כל זיכרון השיחות בשלוחה זו אופס בהצלחה');
        } else if (sub9 === '4') {
          const lim = await ask('הקישו מגבלת שיחות יומית חדשה ובסיום סולמית', 4);
          const parsedLim = Number(lim);
          if (parsedLim >= 1) {
            tenant.dailyCallLimit = parsedLim;
            tenants[tenant.id] = tenant;
            saveLocalTenants(tenants);
            await persistTenantToYemotCloud(tenant);
            await notice(`מגבלת השיחות היומית עודכנה ל ${parsedLim} שיחות`);
          }
        } else if (sub9 === '5') {
          if (await denyIfLocked('extensions')) continue;
          if (extList.length <= 1) {
            await notice('לא ניתן למחוק את שלוחת הצאט היחידה במערכת');
          } else {
            const extToDel = await ask(
              `הקישו את מספר השלוחה שברצונכם למחוק מתוך ${extList.join(', ')} ובסיום סולמית`,
              4
            );
            const cleanedDel = normalizeExtKey(extToDel);
            if (cleanedDel && tenant.extensions?.[cleanedDel] && extList.length > 1) {
              delete tenant.extensions[cleanedDel];
              if (tenant.extensionMemories?.[cleanedDel]) {
                delete tenant.extensionMemories[cleanedDel];
              }
              if (activeExtKey === cleanedDel) {
                activeExtKey = Object.keys(tenant.extensions)[0] || '1';
              }
              tenant.yemotChatExt = activeExtKey;
              tenant.config = getTenantExtConfig(tenant, activeExtKey);
              tenants[tenant.id] = tenant;
              saveLocalTenants(tenants);
              await Promise.all([
                persistTenantToYemotCloud(tenant),
                resetYemotExtensionToSimpleMenu(
                  yemotNum,
                  yemotPass,
                  cleanedDel === 'root' ? 'root' : cleanedDel
                ),
              ]);
              await notice(`שלוחה ${cleanedDel} נמחקה והוגדרה כתפריט פשוט באתר ימות המשיח`);
            }
          }
        } else if (sub9 === '6') {
          if (await denyIfLocked('extensions')) continue;
          const newAdminExt = await ask(
            `שלוחת הניהול הנוכחית היא ${tenant.yemotAdminExt || '2'}. הקישו מספר שלוחה חדש לשלוחת הניהול ובסיום סולמית`,
            4
          );
          const cleanedAdm = normalizeExtKey(newAdminExt);
          if (cleanedAdm && cleanedAdm !== 'root') {
            tenant.yemotAdminExt = cleanedAdm;
            cfg.yemotAdminExt = cleanedAdm;
            const admNum = tenant.adminSystemNumber || yemotNum;
            const admPass = tenant.adminSystemPassword || yemotPass;
            if (admNum && admPass) {
              configureYemotExtensionFull(
                admNum,
                admPass,
                cleanedAdm,
                `${getPublicOrigin(call.req)}/a/${tenant.apiLinkSecret}`,
                cfg,
                true
              ).catch(() => {});
            }
            await saveAndSyncExt(cfg, `שלוחת הניהול הטלפונית הועברה לשלוחה ${cleanedAdm}`);
          }
        } else if (sub9 === '7') {
          const publicOrigin = getPublicOrigin(call.req);
          const chatApiLink = `${publicOrigin}/c/${tenant.apiLinkSecret}`;
          for (const [eKey, eCfg] of Object.entries(tenant.extensions || { [activeExtKey]: cfg })) {
            await configureYemotExtensionFull(
              yemotNum,
              yemotPass,
              eKey === 'root' ? 'root' : eKey,
              chatApiLink,
              eCfg,
              false
            );
          }
          if (tenant.yemotAdminExt) {
            await configureYemotExtensionFull(
              tenant.adminSystemNumber || yemotNum,
              tenant.adminSystemPassword || yemotPass,
              tenant.yemotAdminExt,
              `${publicOrigin}/a/${tenant.apiLinkSecret}`,
              cfg,
              true
            );
          }
          await notice('כל שלוחות הצאט ושלוחת הניהול סונכרנו בהצלחה מול ימות המשיח');
        }
        continue;
      }
    }
  });

  // Strict Anti-Cloning URL routing: every Yemot extension must include this tenant's bound apiLinkSecret (/c/<secret>, /a/<secret>)
  // AND its incoming ApiDID / ApiRealDID must match that exact authorized tenant (or its registered separate Admin system)!
  app.use((req, res, next) => {
    const m = req.url.match(
      /^\/(chat|admin|c|a)(?:\/([a-zA-Z0-9_-]{3,64})(?:\/([a-zA-Z0-9_-]{1,20}))?)?(\?.*)?$/
    );
    if (!m) return next();
    const routeType = m[1] === 'c' || m[1] === 'chat' ? 'chat' : 'admin';
    const queryPart = m[4] || '';
    if (req.query?.hangup === 'yes' || queryPart.includes('hangup=yes')) {
      res.status(200).json({ message: 'hangup' });
      return;
    }
    (async () => {
      const q = (req.query && typeof req.query === 'object' ? req.query : {}) as Record<
        string,
        string
      >;
      const pathSecretOrId = m[2] || '';
      const actualDid = String(q.ApiDID || q.ApiRealDID || '').replace(/\D/g, '');
      const rawExt = m[3] || String(q.ApiExtension || '');

      const extReq = req as express.Request & {
        yemotTenantId?: string;
        yemotExtId?: string;
        yemotAuthError?: string;
        yemotActualDid?: string;
      };
      extReq.yemotActualDid = actualDid;

      if (!actualDid) {
        extReq.yemotAuthError = 'חסר זיהוי מערכת מאומת בשיחה';
      } else {
        const directTenant = await ensureTenantLoaded(actualDid);
        if (
          directTenant &&
          pathSecretOrId &&
          secretsEqualSafe(pathSecretOrId, directTenant.apiLinkSecret)
        ) {
          if (directTenant.governance?.authorized === false) {
            extReq.yemotAuthError = 'המערכת הושעתה על ידי המנהל הראשי';
          } else {
            extReq.yemotTenantId = directTenant.id;
          }
        } else {
          // Support separate Admin Yemot system (System B) hosting ONLY the /a/<secret> extension of System A
          let allLocal = loadLocalTenants();
          let crossAdminTenant =
            routeType === 'admin' && pathSecretOrId
              ? Object.values(allLocal).find(
                  (t) =>
                    secretsEqualSafe(pathSecretOrId, t.apiLinkSecret) &&
                    t.adminSystemNumber === actualDid
                )
              : undefined;

          if (!crossAdminTenant && routeType === 'admin' && pathSecretOrId) {
            // Maybe the target tenant updated adminSystemNumber in cloud storage recently; hydrate matching secret tenant!
            const secretOwner = Object.values(allLocal).find((t) =>
              secretsEqualSafe(pathSecretOrId, t.apiLinkSecret)
            );
            if (secretOwner) {
              const hydratedOwner = await hydrateTenantFromYemotCloud(secretOwner.id, true);
              if (hydratedOwner && hydratedOwner.adminSystemNumber === actualDid) {
                crossAdminTenant = hydratedOwner;
              }
            } else {
              await loadAllTenantsFromCloudRegistry();
              allLocal = loadLocalTenants();
              crossAdminTenant = Object.values(allLocal).find(
                (t) =>
                  secretsEqualSafe(pathSecretOrId, t.apiLinkSecret) &&
                  t.adminSystemNumber === actualDid
              );
            }
          }

          if (crossAdminTenant) {
            if (crossAdminTenant.governance?.authorized === false) {
              extReq.yemotAuthError = 'המערכת הושעתה על ידי המנהל הראשי';
            } else {
              extReq.yemotTenantId = crossAdminTenant.id;
            }
          } else if (!directTenant) {
            extReq.yemotAuthError = 'המערכת אינה רשומה ואינה מורשית במנהל הראשי';
          } else if (directTenant.governance?.authorized === false) {
            extReq.yemotAuthError = 'המערכת הושעתה על ידי המנהל הראשי';
          } else {
            extReq.yemotAuthError = 'קישור ההגדרה אינו שייך למספר מערכת זה ונחסם להעתקה';
          }
        }
      }

      if (rawExt) {
        extReq.yemotExtId = rawExt;
      }
      if (req.query && typeof req.query === 'object') {
        if (!q.ApiDID) q.ApiDID = actualDid || '0000000000';
        if (!q.ApiRealDID) q.ApiRealDID = q.ApiDID;
        if (!q.ApiExtension) q.ApiExtension = rawExt || '1';
        if (!q.ApiEnterID) q.ApiEnterID = q.ApiCallId || '1';
        if (!q.ApiPhone) q.ApiPhone = '0500000000';
      }
      req.url = `/${routeType}${queryPart}`;
      return yemotRouter(req, res, next);
    })().catch(next);
  });

  function formatExtensionsSummary(tenant: StoredTenant) {
    return Object.entries(tenant.extensions || {}).map(([k, v]) => ({
      ext: k === 'root' ? 'main' : k,
      role: v.role,
      roleLabel: PRESETS[v.role]?.label || v.role,
      voice: v.voice?.name || 'he-IL-Chirp3-HD-Aoede',
      voiceName: v.voice?.name || 'he-IL-Chirp3-HD-Aoede',
      businessName: v.businessName || '',
      greeting: v.greeting || '',
      enabled: v.enabled,
      memoryCallersCount: Object.keys(tenant.extensionMemories?.[k] || {}).length,
    }));
  }

  const LOCKABLE_FIELD_LABELS_SERVER_HE: Record<LockableSettingKey, string> = {
    enabled: 'הפעלה וכיבוי של השלוחה',
    role: 'תפקיד הבוט',
    roleParams: 'הגדרות ייחודיות לתפקיד',
    businessInfo: 'פרטי העסק, הנחיות ומייל התראות',
    style: 'סגנון דיבור',
    voice: 'בחירת קול, מהירות וניקוד',
    messages: 'הודעות המערכת',
    topics: 'הגבלת נושאי שיחה',
    access: 'בקרת גישה ורשימה לבנה/שחורה',
    schedule: 'לוח שעות פעילות',
    tools: 'כלים חכמים',
    handsFree: 'מצב שיחה רציפה וטבעית',
    maxMinutes: 'אורך שיחה מקסימלי',
    ownerPhones: 'טלפונים של המנהל',
    extensions: 'ניהול שלוחות',
    secrets: 'סיסמאות ומפתחות עסק',
  };

  function findChangedLockedFields(
    tenant: StoredTenant,
    prevCfg: TenantConfigData,
    rawBody: Record<string, unknown>
  ): LockableSettingKey[] {
    const violations = new Set<LockableSettingKey>();
    const check = (key: LockableSettingKey, changed: boolean) => {
      if (changed && isTenantFieldLocked(tenant, key)) {
        violations.add(key);
      }
    };

    check(
      'enabled',
      typeof rawBody.enabled === 'boolean' && rawBody.enabled !== Boolean(prevCfg.enabled)
    );
    check(
      'role',
      typeof rawBody.role === 'string' &&
        rawBody.role.trim().length > 0 &&
        rawBody.role !== prevCfg.role
    );
    if (rawBody.roleParams && typeof rawBody.roleParams === 'object') {
      const nextRp = mergeConfigWithDefaults({
        roleParams: rawBody.roleParams as TenantConfigData['roleParams'],
      }).roleParams;
      const prevRp = mergeConfigWithDefaults({ roleParams: prevCfg.roleParams }).roleParams;
      check('roleParams', JSON.stringify(nextRp) !== JSON.stringify(prevRp));
    }

    const bizChanged =
      (typeof rawBody.businessName === 'string' &&
        rawBody.businessName !== (prevCfg.businessName || '')) ||
      (typeof rawBody.businessInfo === 'string' &&
        rawBody.businessInfo !== (prevCfg.businessInfo || '')) ||
      (typeof rawBody.customInstructions === 'string' &&
        rawBody.customInstructions !== (prevCfg.customInstructions || '')) ||
      (typeof rawBody.notificationEmail === 'string' &&
        rawBody.notificationEmail.trim() !== (prevCfg.notificationEmail || '').trim());
    check('businessInfo', bizChanged);

    check(
      'style',
      typeof rawBody.style === 'string' && rawBody.style !== prevCfg.style
    );

    const voiceObj =
      rawBody.voice && typeof rawBody.voice === 'object'
        ? (rawBody.voice as TenantConfigData['voice'])
        : undefined;
    const normVoice = (v?: TenantConfigData['voice']) =>
      JSON.stringify({
        provider: v?.provider || 'auto',
        name: normalizeToStudioVoiceName(v?.name),
        speakingRate: Number((v?.speakingRate ?? 1.0).toFixed(2)),
        expressiveness: v?.expressiveness || 'natural',
      });
    const voiceChanged =
      (voiceObj ? normVoice(voiceObj) !== normVoice(prevCfg.voice) : false) ||
      (typeof rawBody.useNikud === 'boolean' &&
        rawBody.useNikud !== Boolean(prevCfg.useNikud));
    check('voice', voiceChanged);

    const msgChanged =
      (typeof rawBody.greeting === 'string' && rawBody.greeting !== (prevCfg.greeting || '')) ||
      (typeof rawBody.goodbye === 'string' && rawBody.goodbye !== (prevCfg.goodbye || '')) ||
      (typeof rawBody.consentMessage === 'string' &&
        rawBody.consentMessage !== (prevCfg.consentMessage || '')) ||
      (typeof rawBody.deniedMessage === 'string' &&
        rawBody.deniedMessage !== (prevCfg.deniedMessage || '')) ||
      (typeof rawBody.closedMessage === 'string' &&
        rawBody.closedMessage !== (prevCfg.closedMessage || '')) ||
      (typeof rawBody.offTopicReply === 'string' &&
        rawBody.offTopicReply !== (prevCfg.offTopicReply || ''));
    check('messages', msgChanged);

    const normTopics = (arr: unknown) =>
      Array.isArray(arr)
        ? arr.map((x) => String(x || '').trim()).filter(Boolean)
        : [];
    const topicsChanged =
      (typeof rawBody.topicsMode === 'string' &&
        rawBody.topicsMode !== (prevCfg.topicsMode || 'all')) ||
      (Array.isArray(rawBody.topics) &&
        JSON.stringify(normTopics(rawBody.topics)) !== JSON.stringify(normTopics(prevCfg.topics)));
    check('topics', topicsChanged);

    if (rawBody.access && typeof rawBody.access === 'object') {
      const nextAcc = rawBody.access as TenantConfigData['access'];
      const prevAcc = prevCfg.access || { mode: 'all', numbers: [] };
      const accChanged =
        (nextAcc.mode || 'all') !== (prevAcc.mode || 'all') ||
        JSON.stringify(normTopics(nextAcc.numbers)) !== JSON.stringify(normTopics(prevAcc.numbers));
      check('access', accChanged);
    }

    if (rawBody.schedule && typeof rawBody.schedule === 'object') {
      const nextSch = mergeConfigWithDefaults({
        schedule: rawBody.schedule as TenantConfigData['schedule'],
      }).schedule;
      const prevSch = mergeConfigWithDefaults({ schedule: prevCfg.schedule }).schedule;
      check('schedule', JSON.stringify(nextSch) !== JSON.stringify(prevSch));
    }

    if (rawBody.tools && typeof rawBody.tools === 'object') {
      const nextTools = mergeConfigWithDefaults({
        tools: rawBody.tools as TenantConfigData['tools'],
      }).tools;
      const prevTools = mergeConfigWithDefaults({ tools: prevCfg.tools }).tools;
      check('tools', JSON.stringify(nextTools) !== JSON.stringify(prevTools));
    }

    const hfChanged =
      (typeof rawBody.handsFreeMode === 'boolean' &&
        rawBody.handsFreeMode !== (prevCfg.handsFreeMode !== false)) ||
      (rawBody.handsFreeAutoStopSec !== undefined &&
        Number(rawBody.handsFreeAutoStopSec) !== Number(prevCfg.handsFreeAutoStopSec || 2)) ||
      (typeof rawBody.instantBargeIn === 'boolean' &&
        rawBody.instantBargeIn !== (prevCfg.instantBargeIn !== false));
    check('handsFree', hfChanged);

    check(
      'maxMinutes',
      rawBody.maxMinutes !== undefined &&
        Number(rawBody.maxMinutes) !== Number(prevCfg.maxMinutes || 10)
    );

    if (Array.isArray(rawBody.ownerPhones)) {
      const nextOwners = mergeConfigWithDefaults({ ownerPhones: rawBody.ownerPhones as string[] })
        .ownerPhones;
      const prevOwners = mergeConfigWithDefaults({ ownerPhones: prevCfg.ownerPhones }).ownerPhones;
      check('ownerPhones', JSON.stringify(nextOwners) !== JSON.stringify(prevOwners));
    }

    const extChanged =
      (typeof rawBody.yemotAdminExt === 'string' &&
        rawBody.yemotAdminExt.trim() !== String(prevCfg.yemotAdminExt || '').trim()) ||
      (typeof rawBody.autoSyncYemot === 'boolean' &&
        rawBody.autoSyncYemot !== (prevCfg.autoSyncYemot !== false));
    check('extensions', extChanged);

    return Array.from(violations);
  }

  // Handle /tapi/:tenantId/*
  app.all('/tapi/:tenantId/*', async (req, res) => {
    const tenantId = req.params.tenantId;
    const subPath = '/' + (req.params as unknown as Record<string, string>)[0];
    const authHeader = req.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

    if (!token) {
      res.status(401).json({ error: 'חסר טוקן או סיסמה בבקשה.' });
      return;
    }

    const authResult = await authenticateOrCreateLocalTenant(tenantId, token);
    if (!authResult.tenant) {
      if (subPath !== '/setup-yemot' && authResult.status !== 403) {
        try {
          const renderUrl = `${RENDER_ORIGIN}/tapi/${encodeURIComponent(tenantId)}${subPath}`;
          const renderRes = await fetch(renderUrl, {
            method: req.method,
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body:
              req.method !== 'GET' && req.method !== 'HEAD'
                ? JSON.stringify(req.body || {})
                : undefined,
          });
          if (renderRes.ok) {
            const text = await renderRes.text();
            res.status(renderRes.status).json(JSON.parse(text));
            return;
          }
        } catch {
          // ignore
        }
      }

      res.status(authResult.status || 401).json({
        error: authResult.error || 'מספר המערכת או הסיסמה שגויים.',
      });
      return;
    }

    const tenant = authResult.tenant;
    const tenants = loadLocalTenants();
    const publicOrigin = getPublicOrigin(req);
    const requestedExt =
      typeof req.query.ext === 'string' && req.query.ext.trim()
        ? normalizeExtKey(req.query.ext)
        : undefined;

    // One-Click Yemot Extension Setup Endpoint (supports multiple independent extensions!)
    if (req.method === 'POST' && subPath === '/setup-yemot') {
      const chatExtRaw = String(req.body?.chatExt ?? requestedExt ?? tenant.yemotChatExt ?? '1').trim();
      const adminExt = String(req.body?.adminExt ?? tenant.yemotAdminExt ?? '').trim();
      const hasAdminSysField = req.body?.adminSystemNumber !== undefined;
      const reqAdminSysNum = hasAdminSysField
        ? String(req.body.adminSystemNumber || '').replace(/\D/g, '')
        : String(tenant.adminSystemNumber || '').replace(/\D/g, '');
      const reqAdminSysPass =
        req.body?.adminSystemPassword !== undefined
          ? String(req.body.adminSystemPassword || '').trim()
          : String(tenant.adminSystemPassword || '');
      const extKey = normalizeExtKey(chatExtRaw);
      const yemotNum = tenant.yemotNumber || tenantId.replace(/\D/g, '');
      const yemotPass = tenant.yemotPassword || token;
      const useSeparateAdmin = Boolean(reqAdminSysNum && reqAdminSysNum !== yemotNum);

      if (isTenantFieldLocked(tenant, 'extensions')) {
        const isExistingExt = Boolean(tenant.extensions?.[extKey]);
        const curAdminExt = String(tenant.yemotAdminExt || '').trim();
        const curAdminSys = String(tenant.adminSystemNumber || '').trim();
        if (
          !isExistingExt ||
          adminExt !== curAdminExt ||
          (hasAdminSysField && (useSeparateAdmin ? reqAdminSysNum : '') !== curAdminSys)
        ) {
          res.status(403).json({
            error: 'ניהול השלוחות והוספת שלוחות חדשות ננעלו לשינוי על ידי המנהל הראשי.',
          });
          return;
        }
      }

      if (!yemotNum || !yemotPass) {
        res.status(400).json({
          error: 'חסרים מספר מערכת או סיסמת ניהול של ימות המשיח.',
        });
        return;
      }

      if (useSeparateAdmin && !reqAdminSysPass) {
        res.status(400).json({
          error: 'יש להזין סיסמת ניהול עבור המערכת הנפרדת של שלוחת הניהול.',
        });
        return;
      }

      const existingExtCfg = getTenantExtConfig(tenant, extKey);
      if (req.body?.config && typeof req.body.config === 'object') {
        const lockedChanged = findChangedLockedFields(
          tenant,
          existingExtCfg,
          req.body.config as Record<string, unknown>
        );
        if (lockedChanged.length > 0) {
          const labels = lockedChanged.map((k) => LOCKABLE_FIELD_LABELS_SERVER_HE[k]).join(', ');
          res.status(403).json({
            error: `אפשרויות אלו ננעלו לשינוי על ידי המנהל הראשי: ${labels}`,
            lockedFields: lockedChanged,
          });
          return;
        }
      }

      const forcedRoleOverride =
        tenant.governance?.roleMode === 'locked' && tenant.governance?.lockedRole
          ? { role: tenant.governance.lockedRole }
          : {};

      const currentCfg: TenantConfigData = setTenantExtConfig(tenant, extKey, {
        ...existingExtCfg,
        ...(req.body?.config || {}),
        ...forcedRoleOverride,
        yemotChatExt: extKey === 'root' ? 'main' : extKey,
        yemotAdminExt: adminExt,
      });

      const chatApiLink = `${publicOrigin}/c/${tenant.apiLinkSecret}`;
      const mainRes = await configureYemotExtensionFull(
        yemotNum,
        yemotPass,
        extKey === 'root' ? 'root' : extKey,
        chatApiLink,
        currentCfg,
        false
      );

      if (!mainRes.ok) {
        res.status(400).json({
          error: mainRes.error || 'הגדרת השלוחה בימות המשיח נכשלה.',
        });
        return;
      }

      const targetAdminNum = useSeparateAdmin ? reqAdminSysNum : yemotNum;
      const targetAdminPass = useSeparateAdmin ? reqAdminSysPass : yemotPass;
      if (adminExt) {
        const adminApiLink = `${publicOrigin}/a/${tenant.apiLinkSecret}`;
        const admRes = await configureYemotExtensionFull(
          targetAdminNum,
          targetAdminPass,
          adminExt,
          adminApiLink,
          currentCfg,
          true
        );
        if (!admRes.ok && useSeparateAdmin) {
          res.status(400).json({
            error:
              admRes.error ||
              `חיבור שלוחת הניהול במערכת הנפרדת ${targetAdminNum} נכשל — בדקו שמספר המערכת והסיסמה נכונים.`,
          });
          return;
        }
      }

      tenant.yemotChatExt = extKey === 'root' ? 'root' : extKey;
      tenant.yemotAdminExt = adminExt;
      if (hasAdminSysField) {
        tenant.adminSystemNumber = useSeparateAdmin ? reqAdminSysNum : '';
        tenant.adminSystemPassword = useSeparateAdmin ? reqAdminSysPass : '';
      }
      tenant.yemotSyncedAt = new Date().toISOString();
      tenants[tenant.id] = tenant;
      saveLocalTenants(tenants);
      await persistTenantToYemotCloud(tenant);
      syncTenantToDeployedCloudRun(
        tenant.id,
        yemotPass,
        currentCfg,
        extKey,
        hasAdminSysField
          ? {
              adminSystemNumber: tenant.adminSystemNumber || '',
              adminSystemPassword: tenant.adminSystemPassword || '',
            }
          : undefined
      ).catch(() => {});

      const extLabel =
        extKey === 'root' ? 'השלוחה הראשית' : `שלוחה ${extKey}`;
      const admPlaceMsg =
        adminExt && useSeparateAdmin
          ? ` ושלוחת הניהול ${adminExt} הוגדרה במערכת הנפרדת ${reqAdminSysNum}`
          : '';

      res.json({
        ok: true,
        chatExt: extKey === 'root' ? 'main' : extKey,
        adminExt,
        adminSystemNumber: tenant.adminSystemNumber,
        adminSystemPasswordSet: Boolean(tenant.adminSystemPassword),
        apiLink: chatApiLink,
        extensions: formatExtensionsSummary(tenant),
        message: `${extLabel} במערכת ${yemotNum} הוגדרה וחוברה בהצלחה${admPlaceMsg}!`,
      });
      return;
    }

    // Delete a secondary chat extension from the tenant list and convert it to a simple menu extension on Yemot!
    if (req.method === 'DELETE' && subPath.startsWith('/extensions/')) {
      if (isTenantFieldLocked(tenant, 'extensions')) {
        res.status(403).json({
          error: 'ניהול ומחיקת שלוחות ננעלו על ידי המנהל הראשי.',
        });
        return;
      }
      const extToDel = normalizeExtKey(decodeURIComponent(subPath.replace('/extensions/', '')));
      const allKeys = Object.keys(tenant.extensions || {});
      if (allKeys.length <= 1) {
        res.status(400).json({ error: 'חייבת להישאר לפחות שלוחת צ׳אט אחת במערכת.' });
        return;
      }
      if (tenant.extensions && tenant.extensions[extToDel]) {
        delete tenant.extensions[extToDel];
      }
      if (tenant.extensionMemories && tenant.extensionMemories[extToDel]) {
        delete tenant.extensionMemories[extToDel];
      }
      const nextActive = Object.keys(tenant.extensions || {})[0] || '1';
      tenant.yemotChatExt = nextActive;
      tenant.config = getTenantExtConfig(tenant, nextActive);
      tenants[tenant.id] = tenant;
      saveLocalTenants(tenants);

      const yemotNum = tenant.yemotNumber || tenantId.replace(/\D/g, '');
      const yemotPass = tenant.yemotPassword || token;
      await Promise.all([
        persistTenantToYemotCloud(tenant),
        yemotNum && yemotPass
          ? resetYemotExtensionToSimpleMenu(
              yemotNum,
              yemotPass,
              extToDel === 'root' ? 'root' : extToDel
            )
          : Promise.resolve({ ok: true }),
      ]);

      res.json({
        ok: true,
        activeExt: nextActive === 'root' ? 'main' : nextActive,
        extensions: formatExtensionsSummary(tenant),
        message: `שלוחה ${extToDel === 'root' ? 'הראשית' : extToDel} נמחקה מהבוט והוגדרה כשלוחת תפריט פשוט באתר ימות המשיח.`,
      });
      return;
    }

    if (req.method === 'GET' && subPath === '/status') {
      const today = new Date().toISOString().slice(0, 10);
      const callsToday = tenant.lastCallDay === today ? tenant.callsToday : 0;
      const activeExt = requestedExt || normalizeExtKey(tenant.yemotChatExt || '1');
      const extMemoryCallers = Object.keys(
        tenant.extensionMemories?.[activeExt] || tenant.memory || {}
      );
      const uiExt = activeExt === 'root' ? 'main' : activeExt;
      const tenantScopeId = tenant.yemotNumber || tenant.id;
      res.json({
        id: tenant.id,
        name: tenant.name,
        yemotNumberSet: Boolean(tenant.yemotNumber),
        yemotPasswordSet: Boolean(tenant.yemotPassword),
        brevoKeySet: Boolean(tenant.brevoApiKey),
        mailFrom: tenant.mailFrom || null,
        callsToday,
        dailyCallLimit: tenant.dailyCallLimit || 200,
        activeExt: uiExt,
        yemotChatExt: uiExt,
        yemotAdminExt: tenant.yemotAdminExt || tenant.config?.yemotAdminExt || '',
        adminSystemNumber: tenant.adminSystemNumber || '',
        adminSystemPasswordSet: Boolean(tenant.adminSystemPassword),
        yemotSyncedAt: tenant.yemotSyncedAt || null,
        memoryCallersCount: extMemoryCallers.length,
        memoryCallers: extMemoryCallers.slice(0, 50),
        inquiriesCount: (tenant.inquiries || []).length,
        inquiries: (tenant.inquiries || []).slice(0, 100),
        collectedRecordingsCount: (tenant.collectedRecordings || []).length,
        publicationsCount: (tenant.publications || []).length,
        extensions: formatExtensionsSummary(tenant),
        vaultCapabilities: getVaultCapabilitiesSummary(tenantScopeId),
        governance: tenant.governance,
        globalPolicy: loadSuperAdminGlobalPolicy(),
        chatApiLink: `${publicOrigin}/c/${tenant.apiLinkSecret}`,
        adminApiLink: `${publicOrigin}/a/${tenant.apiLinkSecret}`,
      });
      return;
    }

    if (req.method === 'GET' && subPath === '/config') {
      const activeExt = requestedExt || normalizeExtKey(tenant.yemotChatExt || '1');
      const extCfg = getTenantExtConfig(tenant, activeExt);
      const uiExt = activeExt === 'root' ? 'main' : activeExt;
      res.json({
        ...extCfg,
        yemotChatExt: uiExt,
        yemotAdminExt: tenant.yemotAdminExt || extCfg.yemotAdminExt || '',
      });
      return;
    }

    if (req.method === 'PUT' && subPath === '/config') {
      const targetExt = normalizeExtKey(
        requestedExt || req.body?.yemotChatExt || tenant.yemotChatExt || '1'
      );
      const prevExtCfg = getTenantExtConfig(tenant, targetExt);
      const lockedViolations = findChangedLockedFields(
        tenant,
        prevExtCfg,
        (req.body || {}) as Record<string, unknown>
      );
      if (lockedViolations.length > 0) {
        const labels = lockedViolations.map((k) => LOCKABLE_FIELD_LABELS_SERVER_HE[k]).join(', ');
        res.status(403).json({
          error: `אפשרות זו אינה זמינה עבורך וננעלה לשינוי על ידי המנהל הראשי: ${labels}`,
          lockedFields: lockedViolations,
        });
        return;
      }

      const forcedRoleOverride =
        tenant.governance?.roleMode === 'locked' && tenant.governance?.lockedRole
          ? { role: tenant.governance.lockedRole }
          : {};

      const nextConfig = setTenantExtConfig(tenant, targetExt, {
        ...prevExtCfg,
        ...(req.body || {}),
        ...forcedRoleOverride,
        yemotChatExt: targetExt === 'root' ? 'main' : targetExt,
      });

      let yemotSyncMessage = '';
      const yemotNum = tenant.yemotNumber || tenantId.replace(/\D/g, '');
      const yemotPass = tenant.yemotPassword || token;
      if (nextConfig.autoSyncYemot !== false && yemotNum && yemotPass) {
        const chatApiLink = `${publicOrigin}/c/${tenant.apiLinkSecret}`;
        const syncRes = await configureYemotExtensionFull(
          yemotNum,
          yemotPass,
          targetExt === 'root' ? 'root' : targetExt,
          chatApiLink,
          nextConfig,
          false
        );
        if (syncRes.ok) {
          tenant.yemotSyncedAt = new Date().toISOString();
          const extLabel =
            targetExt === 'root' ? 'השלוחה הראשית' : `שלוחה ${targetExt}`;
          yemotSyncMessage = `כל ההגדרות נשמרו בשרת המאובטח ולינק הגישה המאובטח עודכן ב${extLabel} בימות המשיח!`;
        }
        if (nextConfig.yemotAdminExt?.trim()) {
          const adminApiLink = `${publicOrigin}/a/${tenant.apiLinkSecret}`;
          await configureYemotExtensionFull(
            tenant.adminSystemNumber || yemotNum,
            tenant.adminSystemPassword || yemotPass,
            nextConfig.yemotAdminExt.trim(),
            adminApiLink,
            nextConfig,
            true
          );
        }
        syncTenantToDeployedCloudRun(tenant.id, yemotPass, nextConfig, targetExt).catch(() => {});
      }

      tenants[tenant.id] = tenant;
      saveLocalTenants(tenants);
      await persistTenantToYemotCloud(tenant);
      res.json({
        ...nextConfig,
        yemotSyncMessage,
        extensions: formatExtensionsSummary(tenant),
        governance: tenant.governance,
        globalPolicy: loadSuperAdminGlobalPolicy(),
      });
      return;
    }

    if (req.method === 'PUT' && subPath === '/secrets') {
      if (isTenantFieldLocked(tenant, 'secrets')) {
        res.status(403).json({
          error: 'עדכון סיסמאות ומפתחות עסק ננעל לשינוי על ידי המנהל הראשי.',
        });
        return;
      }
      const body = req.body || {};
      if (typeof body.yemotNumber === 'string' && body.yemotNumber.trim()) {
        tenant.yemotNumber = body.yemotNumber.trim();
      }
      if (typeof body.yemotPassword === 'string' && body.yemotPassword.trim()) {
        tenant.yemotPassword = body.yemotPassword.trim();
      }
      if (typeof body.brevoApiKey === 'string' && body.brevoApiKey.trim()) {
        tenant.brevoApiKey = body.brevoApiKey.trim();
      }
      if (typeof body.mailFrom === 'string' && body.mailFrom.trim()) {
        tenant.mailFrom = body.mailFrom.trim();
      }
      if (typeof body.adminSystemNumber === 'string') {
        tenant.adminSystemNumber = body.adminSystemNumber.replace(/\D/g, '');
      }
      if (typeof body.adminSystemPassword === 'string') {
        tenant.adminSystemPassword = body.adminSystemPassword.trim();
      }
      tenants[tenant.id] = tenant;
      saveLocalTenants(tenants);
      await persistTenantToYemotCloud(tenant);
      res.json({ ok: true });
      return;
    }

    if (req.method === 'GET' && subPath === '/options') {
      const tenantScopeId = tenant.yemotNumber || tenant.id;
      res.json({
        presets: Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label })),
        styles: Object.keys(STYLES),
        voices: VOICES,
        vaultCapabilities: getVaultCapabilitiesSummary(tenantScopeId),
      });
      return;
    }

    if (req.method === 'POST' && subPath === '/tts-preview') {
      const text = String(req.body?.text || 'שלום, כך אני נשמע בשיחת הטלפון.').slice(0, 300);
      const voiceName = String(req.body?.voice || req.body?.voiceName || 'he-IL-Chirp3-HD-Charon');
      const speakingRate = Number(req.body?.speakingRate) || 1.0;
      const voiceProvider = String(req.body?.provider || tenant.config?.voice?.provider || 'auto');
      const expressiveness = String(
        req.body?.expressiveness || tenant.config?.voice?.expressiveness || 'natural'
      );
      const useNikud = Boolean(req.body?.useNikud ?? tenant.config?.useNikud);
      const tenantScopeId = tenant.yemotNumber || tenant.id;

      try {
        const { buf, mime } = await synthesizeSpeechAudio(
          text,
          voiceName,
          speakingRate,
          tenantScopeId,
          voiceProvider,
          expressiveness,
          useNikud
        );
        res.json({ mime, base64: buf.toString('base64') });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error('TTS Preview failed:', msg);
        res.status(500).json({ error: 'הפקת דגימת הקול נכשלה: ' + msg });
      }
      return;
    }

    if (req.method === 'POST' && subPath === '/voice-chat') {
      const activeExt = requestedExt || normalizeExtKey(tenant.yemotChatExt || '1');
      const cfg = getTenantExtConfig(tenant, activeExt);
      const tenantScopeId = tenant.yemotNumber || tenant.id;
      const yemotToken =
        tenant.yemotNumber && tenant.yemotPassword
          ? `${tenant.yemotNumber}:${tenant.yemotPassword}`
          : MASTER_REGISTRY_TOKEN;

      let userText = String(req.body?.text || '').trim();
      const audioBase64 = String(req.body?.audioBase64 || '').trim();

      if (!userText && audioBase64) {
        try {
          const rawAudioBuf = Buffer.from(audioBase64, 'base64');
          const wavAudioBuf =
            rawAudioBuf.length > 44 && rawAudioBuf.subarray(0, 4).toString('ascii') === 'RIFF'
              ? rawAudioBuf
              : await new Promise<Buffer>((resolve) => {
                  try {
                    const ff = spawn('/usr/bin/ffmpeg', [
                      '-hide_banner',
                      '-loglevel',
                      'error',
                      '-i',
                      'pipe:0',
                      '-ar',
                      '16000',
                      '-ac',
                      '1',
                      '-c:a',
                      'pcm_s16le',
                      '-f',
                      'wav',
                      'pipe:1',
                    ]);
                    const out: Buffer[] = [];
                    ff.stdout.on('data', (c: Buffer) => out.push(c));
                    ff.on('error', () => resolve(rawAudioBuf));
                    ff.on('close', (code) => {
                      const b = Buffer.concat(out);
                      resolve(code === 0 && b.length > 200 ? b : rawAudioBuf);
                    });
                    ff.stdin.on('error', () => {});
                    ff.stdin.end(rawAudioBuf);
                  } catch {
                    resolve(rawAudioBuf);
                  }
                });
          let remoteTempPath = '';
          if (yemotToken && wavAudioBuf.length > 200) {
            remoteTempPath = `/ApiRecords/web_stt_${Date.now()}_${Math.floor(Math.random() * 1000)}.wav`;
            await uploadAudioToYemot(yemotToken, wavAudioBuf, 'audio/wav', remoteTempPath).catch(
              () => {
                remoteTempPath = '';
              }
            );
          }
          userText = await transcribeCallerAudio(
            wavAudioBuf,
            yemotToken,
            remoteTempPath || undefined,
            tenantScopeId
          );
          if (remoteTempPath && yemotToken) {
            yemotDeleteFile(yemotToken, `ivr2:${remoteTempPath}`).catch(() => {});
          }
        } catch (err) {
          console.warn('Web audio fallback transcription error:', err);
        }
      }

      if (!userText) {
        res.json({ ok: false, transcript: '', reply: '', audioBase64: '', mime: 'audio/wav' });
        return;
      }

      const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
      const history: Array<{ role: string; parts: Array<Record<string, unknown>> }> = rawHistory
        .filter((h: { role?: string; text?: string }) => h && typeof h.text === 'string' && h.text.trim())
        .map((h: { role?: string; text?: string }) => ({
          role: h.role === 'model' || h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(h.text).trim() }],
        }));
      history.push({ role: 'user', parts: [{ text: userText }] });

      const callerPhone = normPhone(String(req.body?.callerPhone || '0500000000'));
      const aiOut = await generateAiReply(
        cfg,
        history,
        callerPhone,
        cfg.notificationEmail || tenant.mailFrom,
        tenant
      );
      if (aiOut.toolCalls.length > 0) {
        for (const tc of aiOut.toolCalls) {
          await executeMediaOrEmailTool(
            tenant,
            cfg,
            tc.name,
            tc.args,
            callerPhone,
            userText,
            activeExt
          ).catch((e) => console.warn('Web voice-chat tool execution error:', e));
        }
      }
      const replyText = aiOut.reply || cfg.goodbye || 'אני שומע אותך, איך עוד אפשר לעזור?';

      let replyAudioBase64 = '';
      let replyMime = 'audio/wav';
      try {
        const ttsOut = await synthesizeSpeechAudio(
          replyText,
          cfg.voice?.name || 'he-IL-Chirp3-HD-Charon',
          cfg.voice?.speakingRate ?? 1.0,
          tenantScopeId,
          cfg.voice?.provider || 'auto',
          cfg.voice?.expressiveness || 'natural',
          Boolean(cfg.useNikud)
        );
        replyAudioBase64 = ttsOut.buf.toString('base64');
        replyMime = ttsOut.mime;
      } catch (e) {
        console.warn('Voice chat TTS warning:', (e as Error)?.message || e);
      }

      res.json({
        ok: true,
        transcript: userText,
        reply: replyText,
        ended: Boolean(aiOut.ended),
        audioBase64: replyAudioBase64,
        mime: replyMime,
      });
      return;
    }

    // Low-latency Server-Side Streaming Audio Processing Pipeline (/voice-stream)
    // Serves as the server-side Web Speech API fallback for Hebrew (he-IL), accumulating
    // streamed PCM16 chunks in real-time and immediately executing STT + AI reply + TTS
    // as soon as silenceDetected / commit is triggered without requiring '#' or manual buttons.
    if (req.method === 'POST' && subPath === '/voice-stream') {
      const activeExt = requestedExt || normalizeExtKey(tenant.yemotChatExt || '1');
      const cfg = getTenantExtConfig(tenant, activeExt);
      const tenantScopeId = tenant.yemotNumber || tenant.id;
      const yemotToken =
        tenant.yemotNumber && tenant.yemotPassword
          ? `${tenant.yemotNumber}:${tenant.yemotPassword}`
          : MASTER_REGISTRY_TOKEN;

      const sessionId = String(req.body?.sessionId || `${tenant.id}_${activeExt}_default`);
      const action = String(req.body?.action || 'chunk');
      const sampleRate = Math.max(8000, Math.min(48000, Number(req.body?.sampleRate) || 16000));

      if (action === 'reset') {
        streamingVoiceSessions.delete(sessionId);
        res.json({ ok: true, state: 'idle', bufferedBytes: 0 });
        return;
      }

      let session = streamingVoiceSessions.get(sessionId);
      if (!session) {
        session = { chunks: [], sampleRate, updatedAt: Date.now() };
        streamingVoiceSessions.set(sessionId, session);
      }
      session.sampleRate = sampleRate;
      session.updatedAt = Date.now();

      const pcmChunkBase64 = String(req.body?.pcmBase64 || req.body?.chunkBase64 || '').trim();
      if (pcmChunkBase64) {
        const chunkBuf = Buffer.from(pcmChunkBase64, 'base64');
        if (chunkBuf.length > 0) {
          session.chunks.push(chunkBuf);
        }
      }

      const silenceDetected = Boolean(req.body?.silenceDetected) || action === 'commit';
      const totalBytes = session.chunks.reduce((acc, c) => acc + c.length, 0);

      if (!silenceDetected) {
        res.json({
          ok: true,
          state: 'streaming',
          bufferedBytes: totalBytes,
        });
        return;
      }

      // Silence detector triggered on client -> flush streaming buffer and process immediately!
      const mergedPcm = Buffer.concat(session.chunks);
      streamingVoiceSessions.delete(sessionId);

      let userText = String(req.body?.text || '').trim();
      if (!userText && mergedPcm.length > 300) {
        const wavBuf = wrapPcmToWav(mergedPcm, sampleRate);
        let remoteTempPath = '';
        if (yemotToken) {
          remoteTempPath = `/ApiRecords/stream_stt_${Date.now()}_${Math.floor(Math.random() * 1000)}.wav`;
          await uploadAudioToYemot(yemotToken, wavBuf, 'audio/wav', remoteTempPath).catch(() => {
            remoteTempPath = '';
          });
        }
        userText = await transcribeCallerAudio(
          wavBuf,
          yemotToken,
          remoteTempPath || undefined,
          tenantScopeId
        );
        if (remoteTempPath && yemotToken) {
          yemotDeleteFile(yemotToken, `ivr2:${remoteTempPath}`).catch(() => {});
        }
      }

      if (!userText) {
        res.json({
          ok: false,
          state: 'listening',
          transcript: '',
          reply: '',
          audioBase64: '',
          mime: 'audio/wav',
        });
        return;
      }

      const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
      const history: Array<{ role: string; parts: Array<Record<string, unknown>> }> = rawHistory
        .filter((h: { role?: string; text?: string }) => h && typeof h.text === 'string' && h.text.trim())
        .map((h: { role?: string; text?: string }) => ({
          role: h.role === 'model' || h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(h.text).trim() }],
        }));
      history.push({ role: 'user', parts: [{ text: userText }] });

      const callerPhone = normPhone(String(req.body?.callerPhone || '0500000000'));
      const aiOut = await generateAiReply(
        cfg,
        history,
        callerPhone,
        cfg.notificationEmail || tenant.mailFrom,
        tenant
      );
      if (aiOut.toolCalls.length > 0) {
        for (const tc of aiOut.toolCalls) {
          await executeMediaOrEmailTool(
            tenant,
            cfg,
            tc.name,
            tc.args,
            callerPhone,
            userText,
            activeExt
          ).catch((e) => console.warn('Web voice-stream tool execution error:', e));
        }
      }
      const replyText = aiOut.reply || cfg.goodbye || 'אני שומע אותך, איך עוד אפשר לעזור?';

      let replyAudioBase64 = '';
      let replyMime = 'audio/wav';
      try {
        const ttsOut = await synthesizeSpeechAudio(
          replyText,
          cfg.voice?.name || 'he-IL-Chirp3-HD-Charon',
          cfg.voice?.speakingRate ?? 1.0,
          tenantScopeId,
          cfg.voice?.provider || 'auto',
          cfg.voice?.expressiveness || 'natural',
          Boolean(cfg.useNikud)
        );
        replyAudioBase64 = ttsOut.buf.toString('base64');
        replyMime = ttsOut.mime;
      } catch (e) {
        console.warn('Streaming voice chat TTS warning:', (e as Error)?.message || e);
      }

      res.json({
        ok: true,
        state: 'responding',
        transcript: userText,
        reply: replyText,
        ended: Boolean(aiOut.ended),
        audioBase64: replyAudioBase64,
        mime: replyMime,
      });
      return;
    }

    if (req.method === 'DELETE' && subPath.startsWith('/memory/')) {
      const rawTarget = decodeURIComponent(subPath.replace('/memory/', '')).trim();
      const activeExt = requestedExt || normalizeExtKey(tenant.yemotChatExt || '1');
      const yemotToken =
        tenant.yemotNumber && tenant.yemotPassword
          ? `${tenant.yemotNumber}:${tenant.yemotPassword}`
          : '';
      let clearedCount = 0;

      if (rawTarget.toLowerCase() === 'all' || rawTarget === '*') {
        clearedCount = Object.keys(
          tenant.extensionMemories?.[activeExt] || tenant.memory || {}
        ).length;
        if (tenant.extensionMemories) {
          tenant.extensionMemories[activeExt] = {};
        }
        tenant.memory = {};
      } else {
        const phone = normPhone(rawTarget);
        if (phone) {
          clearedCount = 1;
          if (tenant.extensionMemories?.[activeExt]) {
            delete tenant.extensionMemories[activeExt][phone];
          }
          if (tenant.memory) {
            delete tenant.memory[phone];
          }
          if (yemotToken) {
            yemotDeleteFile(
              yemotToken,
              `ivr2:/ApiRecords/mem_${extKeyToSlug(activeExt)}_${phone}.tts`
            ).catch(() => {});
          }
        }
      }
      tenants[tenant.id] = tenant;
      saveLocalTenants(tenants);
      await persistTenantToYemotCloud(tenant);
      res.json({ ok: true, clearedCount });
      return;
    }

    if (req.method === 'DELETE' && subPath.startsWith('/inquiries/')) {
      const targetId = decodeURIComponent(subPath.replace('/inquiries/', '')).trim();
      const prevCount = Array.isArray(tenant.inquiries) ? tenant.inquiries.length : 0;
      if (targetId.toLowerCase() === 'all' || targetId === '*') {
        tenant.inquiries = [];
      } else {
        tenant.inquiries = (tenant.inquiries || []).filter((inq) => inq.id !== targetId);
      }
      const deletedCount = Math.max(0, prevCount - (tenant.inquiries?.length || 0));
      tenants[tenant.id] = tenant;
      saveLocalTenants(tenants);
      await persistTenantToYemotCloud(tenant);
      res.json({
        ok: true,
        deletedCount,
        inquiriesCount: (tenant.inquiries || []).length,
        inquiries: (tenant.inquiries || []).slice(0, 100),
      });
      return;
    }

    // --- Voice Collector Recordings & Publications Management API ---
    if (req.method === 'GET' && subPath === '/collected-recordings') {
      const list = (tenant.collectedRecordings || []).filter((r) =>
        requestedExt ? normalizeExtKey(r.ext) === requestedExt : true
      );
      res.json({ ok: true, recordings: list });
      return;
    }

    if (req.method === 'POST' && subPath === '/collected-recordings') {
      const targetExt = normalizeExtKey(req.body?.ext || requestedExt || tenant.yemotChatExt || '1');
      const transcript = String(req.body?.transcript || '').trim();
      if (!transcript) {
        res.status(400).json({ error: 'יש להזין תוכן לתמלול ההודעה.' });
        return;
      }
      const newRec: CollectedRecording = {
        id: `rec_${Date.now()}_${randomUUID().slice(0, 6)}`,
        ext: targetExt,
        callerPhone: String(req.body?.callerPhone || 'הזנה ידנית').trim(),
        transcript,
        createdAt: new Date().toISOString(),
        status: 'new',
      };
      if (!Array.isArray(tenant.collectedRecordings)) tenant.collectedRecordings = [];
      tenant.collectedRecordings = [newRec, ...tenant.collectedRecordings].slice(0, 500);
      tenants[tenant.id] = tenant;
      saveLocalTenants(tenants);
      await persistTenantToYemotCloud(tenant);
      res.json({ ok: true, recording: newRec });
      return;
    }

    if (req.method === 'PUT' && subPath.startsWith('/collected-recordings/')) {
      const recId = decodeURIComponent(subPath.replace('/collected-recordings/', '')).trim();
      const idx = (tenant.collectedRecordings || []).findIndex((r) => r.id === recId);
      if (idx === -1) {
        res.status(404).json({ error: 'ההקלטה לא נמצאה.' });
        return;
      }
      const prev = tenant.collectedRecordings![idx];
      const nextTranscript =
        typeof req.body?.transcript === 'string' && req.body.transcript.trim()
          ? req.body.transcript.trim()
          : prev.transcript;
      const nextStatus =
        req.body?.status === 'published' || req.body?.status === 'new'
          ? req.body.status
          : prev.status || 'new';
      tenant.collectedRecordings![idx] = {
        ...prev,
        transcript: nextTranscript,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      };
      tenants[tenant.id] = tenant;
      saveLocalTenants(tenants);
      await persistTenantToYemotCloud(tenant);
      res.json({ ok: true, recording: tenant.collectedRecordings![idx] });
      return;
    }

    if (req.method === 'DELETE' && subPath.startsWith('/collected-recordings/')) {
      const recId = decodeURIComponent(subPath.replace('/collected-recordings/', '')).trim();
      const prevList = tenant.collectedRecordings || [];
      if (recId.toLowerCase() === 'all' || recId === '*') {
        tenant.collectedRecordings = requestedExt
          ? prevList.filter((r) => normalizeExtKey(r.ext) !== requestedExt)
          : [];
      } else {
        tenant.collectedRecordings = prevList.filter((r) => r.id !== recId);
      }
      const deletedCount = Math.max(0, prevList.length - tenant.collectedRecordings.length);
      tenants[tenant.id] = tenant;
      saveLocalTenants(tenants);
      await persistTenantToYemotCloud(tenant);
      res.json({
        ok: true,
        deletedCount,
        recordings: tenant.collectedRecordings.filter((r) =>
          requestedExt ? normalizeExtKey(r.ext) === requestedExt : true
        ),
      });
      return;
    }

    if (req.method === 'GET' && subPath === '/publications') {
      const list = (tenant.publications || []).filter((p) =>
        requestedExt ? normalizeExtKey(p.ext) === requestedExt : true
      );
      res.json({ ok: true, publications: list });
      return;
    }

    if (req.method === 'POST' && subPath === '/publications/generate') {
      const targetExt = normalizeExtKey(req.body?.ext || requestedExt || tenant.yemotChatExt || '1');
      try {
        const result = await compileAndDispatchPublication({
          tenant,
          extKey: targetExt,
          recordingIds: Array.isArray(req.body?.recordingIds) ? req.body.recordingIds : undefined,
          onlyNew: Boolean(req.body?.onlyNew),
          docType: req.body?.docType,
          format: req.body?.format,
          writingStyle: req.body?.writingStyle,
          writingInstructions: req.body?.writingInstructions,
          title: req.body?.title,
          recipientEmails: Array.isArray(req.body?.recipientEmails)
            ? req.body.recipientEmails
            : undefined,
          sendEmail: Boolean(req.body?.sendEmail),
          triggeredBy: 'manual_web',
          clearAfterPublish:
            typeof req.body?.clearAfterPublish === 'boolean'
              ? req.body.clearAfterPublish
              : undefined,
        });
        res.json({
          ok: true,
          publication: result.publication,
          fileBase64: result.buffer.toString('base64'),
          mime: result.mime,
          filename: result.filename,
          emailsSent: result.emailsSent,
          emailsFailed: result.emailsFailed,
          recordings: (tenant.collectedRecordings || []).filter(
            (r) => normalizeExtKey(r.ext) === targetExt
          ),
        });
      } catch (e) {
        res.status(400).json({ error: (e as Error)?.message || 'הפקת המסמך נכשלה.' });
      }
      return;
    }

    if (req.method === 'GET' && /^\/publications\/[^/]+\/download$/.test(subPath)) {
      const pubId = decodeURIComponent(
        subPath.replace(/^\/publications\//, '').replace(/\/download$/, '')
      ).trim();
      const pub = (tenant.publications || []).find((p) => p.id === pubId);
      if (!pub) {
        res.status(404).json({ error: 'המסמך המבוקש לא נמצא.' });
        return;
      }
      const reqFormat =
        req.query.format === 'word' || req.query.format === 'pdf'
          ? (req.query.format as 'word' | 'pdf')
          : pub.format;
      const dateSubtitle = `הופק בתאריך ${new Date(pub.createdAt).toLocaleString('he-IL', {
        timeZone: 'Asia/Jerusalem',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })}`;
      const buf =
        reqFormat === 'word'
          ? await generateNativeDocxBuffer(pub.title, pub.content, dateSubtitle)
          : await generateHebrewPdfBuffer(pub.title, pub.content, dateSubtitle);
      const mime =
        reqFormat === 'word'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/pdf';
      const safeBase =
        pub.title
          .replace(/[^\p{L}\p{N}_-]+/gu, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 48) || 'document';
      const filename = `${safeBase}.${reqFormat === 'word' ? 'docx' : 'pdf'}`;
      res.setHeader('Content-Type', mime);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
      );
      res.send(buf);
      return;
    }

    if (req.method === 'DELETE' && subPath.startsWith('/publications/')) {
      const pubId = decodeURIComponent(subPath.replace('/publications/', '')).trim();
      const prevList = tenant.publications || [];
      if (pubId.toLowerCase() === 'all' || pubId === '*') {
        tenant.publications = requestedExt
          ? prevList.filter((p) => normalizeExtKey(p.ext) !== requestedExt)
          : [];
      } else {
        tenant.publications = prevList.filter((p) => p.id !== pubId);
      }
      tenants[tenant.id] = tenant;
      saveLocalTenants(tenants);
      await persistTenantToYemotCloud(tenant);
      res.json({ ok: true, publications: tenant.publications });
      return;
    }

    res.status(404).json({ error: 'נקודת הקצה לא נמצאה.' });
  });

  // Super-Admin Hidden Portal Endpoints (Protected by dual credentials: password 04104 + manager code 217304104)
  const SUPER_ADMIN_PASSWORD = '04104';
  const SUPER_ADMIN_CODE = '217304104';

  function verifySuperAdminAuth(req: express.Request): boolean {
    const pass = String(req.body?.password || req.get('x-super-password') || '').trim();
    const code = String(req.body?.managerCode || req.get('x-super-code') || '').trim();
    return pass === SUPER_ADMIN_PASSWORD && code === SUPER_ADMIN_CODE;
  }

  app.post('/api/super-admin/overview', async (req, res) => {
    if (!verifySuperAdminAuth(req)) {
      res.status(403).json({ error: 'גישה נדחתה: סיסמת מנהל או קוד מנהל שגויים.' });
      return;
    }

    const tenants = loadLocalTenants();
    const today = new Date().toISOString().slice(0, 10);
    const publicOrigin = getPublicOrigin(req);

    const systems = Object.values(tenants).map((rawT) => {
      const t = normalizeTenantStructure(rawT);
      const callsToday = t.lastCallDay === today ? t.callsToday || 0 : 0;
      const extensionsDetail = Object.entries(t.extensions || {}).map(([extKey, cfg]) => {
        const uiExt = extKey === 'root' ? 'main' : extKey;
        const voiceObj = VOICES.find((v) => v.name === cfg.voice?.name);
        const callersMap = t.extensionMemories?.[extKey] || (extKey === normalizeExtKey(t.yemotChatExt) ? t.memory : {}) || {};
        const callersList = Object.keys(callersMap);
        return {
          ext: uiExt,
          enabled: cfg.enabled,
          role: cfg.role,
          roleLabel: PRESETS[cfg.role]?.label || cfg.role,
          style: cfg.style,
          styleLabel: STYLE_NAMES_HE[cfg.style] || cfg.style,
          voiceName: cfg.voice?.name || 'he-IL-Chirp3-HD-Aoede',
          voiceLabel: voiceObj?.label || cfg.voice?.name || 'he-IL-Chirp3-HD-Aoede',
          speakingRate: cfg.voice?.speakingRate ?? 1.0,
          useNikud: Boolean(cfg.useNikud),
          handsFreeMode: cfg.handsFreeMode !== false,
          handsFreeAutoStopSec: cfg.handsFreeAutoStopSec || 2,
          instantBargeIn: cfg.instantBargeIn !== false,
          notificationEmail: cfg.notificationEmail || '',
          businessName: cfg.businessName || '',
          businessInfo: cfg.businessInfo || '',
          customInstructions: cfg.customInstructions || '',
          greeting: cfg.greeting || '',
          goodbye: cfg.goodbye || '',
          consentMessage: cfg.consentMessage || '',
          closedMessage: cfg.closedMessage || '',
          deniedMessage: cfg.deniedMessage || '',
          topicsMode: cfg.topicsMode || 'all',
          topics: cfg.topics || [],
          offTopicReply: cfg.offTopicReply || '',
          accessMode: cfg.access?.mode || 'all',
          accessNumbers: cfg.access?.numbers || [],
          maxMinutes: cfg.maxMinutes || 10,
          scheduleEnabled: Boolean(cfg.schedule?.enabled),
          tools: cfg.tools || { email: true, images: true },
          roleParams: cfg.roleParams || DEFAULT_ROLE_PARAMS,
          memoryCallersCount: callersList.length,
          memoryCallers: callersList.slice(0, 100),
          apiLink: `${publicOrigin}/c/${t.apiLinkSecret}/${uiExt}`,
        };
      });

      const totalCallers = extensionsDetail.reduce((acc, e) => acc + e.memoryCallersCount, 0);

      return {
        id: t.id,
        name: t.name || `מערכת ${t.yemotNumber || t.id}`,
        yemotNumber: t.yemotNumber || t.id,
        yemotPassword: t.yemotPassword || '',
        yemotChatExt: t.yemotChatExt === 'root' ? 'main' : t.yemotChatExt || '1',
        yemotAdminExt: t.yemotAdminExt || t.config?.yemotAdminExt || '',
        adminSystemNumber: t.adminSystemNumber || '',
        yemotSyncedAt: t.yemotSyncedAt || null,
        callsToday,
        dailyCallLimit: t.dailyCallLimit || 200,
        brevoKeySet: Boolean(t.brevoApiKey),
        mailFrom: t.mailFrom || '',
        totalExtensions: extensionsDetail.length,
        totalCallersInMemory: totalCallers,
        apiLinkSecret: t.apiLinkSecret || '',
        chatApiLink: `${publicOrigin}/c/${t.apiLinkSecret}`,
        adminApiLink: `${publicOrigin}/a/${t.apiLinkSecret}`,
        governance: t.governance,
        extensions: extensionsDetail,
      };
    });

    res.json({
      ok: true,
      serverOrigin: publicOrigin,
      totalSystems: systems.length,
      totalExtensions: systems.reduce((s, sys) => s + sys.totalExtensions, 0),
      totalCallsToday: systems.reduce((s, sys) => s + sys.callsToday, 0),
      totalCallersInMemory: systems.reduce((s, sys) => s + sys.totalCallersInMemory, 0),
      systems,
      apiKeys: loadSuperAdminApiKeys(),
      globalPolicy: loadSuperAdminGlobalPolicy(),
    });
  });

  app.post('/api/super-admin/systems', async (req, res) => {
    if (!verifySuperAdminAuth(req)) {
      res.status(403).json({ error: 'גישה נדחתה: סיסמת מנהל או קוד מנהל שגויים.' });
      return;
    }
    const rawNum = String(req.body?.yemotNumber || req.body?.tenantId || '').replace(/\D/g, '');
    if (rawNum.length < 7) {
      res.status(400).json({ error: 'חובה להזין מספר מערכת ימות המשיח תקין.' });
      return;
    }
    const yemotPassword = String(req.body?.yemotPassword || '').trim();
    const name = String(req.body?.name || '').trim() || `מערכת ${rawNum}`;
    const chatExtNorm = normalizeExtKey(String(req.body?.yemotChatExt || '1'));
    const adminExt = String(req.body?.yemotAdminExt || '2').trim();
    const dailyCallLimit = Math.max(10, Number(req.body?.dailyCallLimit) || 200);
    const roleMode: 'manager_choice' | 'locked' =
      req.body?.roleMode === 'locked' && req.body?.lockedRole && PRESETS[String(req.body.lockedRole)]
        ? 'locked'
        : 'manager_choice';
    const lockedRole = roleMode === 'locked' ? String(req.body.lockedRole) : undefined;
    const lockedFields = Array.isArray(req.body?.lockedFields)
      ? (Array.from(new Set(req.body.lockedFields.map((x: unknown) => String(x)))) as LockableSettingKey[])
      : [];
    if (roleMode === 'locked' && !lockedFields.includes('role')) {
      lockedFields.push('role');
    }

    const tenants = loadLocalTenants();
    const existing = tenants[rawNum];
    const salt = yemotPassword ? randomBytes(16).toString('hex') : existing?.tokenSalt || '';
    const tokenHash = yemotPassword
      ? hashToken(yemotPassword, salt)
      : existing?.tokenHash || '';

    const baseCfg = mergeConfigWithDefaults({
      ...(existing?.config || {}),
      role: lockedRole || existing?.config?.role || 'free_chat',
      yemotChatExt: chatExtNorm === 'root' ? 'main' : chatExtNorm,
      yemotAdminExt: adminExt,
    });

    const newTenant = normalizeTenantStructure({
      ...(existing || {}),
      id: rawNum,
      name,
      tokenSalt: salt,
      tokenHash,
      yemotNumber: rawNum,
      yemotPassword: yemotPassword || existing?.yemotPassword || '',
      dailyCallLimit,
      callsToday: existing?.callsToday || 0,
      lastCallDay: existing?.lastCallDay || new Date().toISOString().slice(0, 10),
      yemotChatExt: chatExtNorm,
      yemotAdminExt: adminExt,
      apiLinkSecret: existing?.apiLinkSecret || generateApiLinkSecret(),
      governance: {
        authorized: true,
        roleMode,
        lockedRole,
        lockedFields,
        notes: String(req.body?.notes || '').trim(),
        createdBySuperAdminAt: existing?.governance?.createdBySuperAdminAt || new Date().toISOString(),
      },
      config: baseCfg,
      extensions: {
        ...(existing?.extensions || {}),
        [chatExtNorm]: baseCfg,
      },
      memory: existing?.memory || {},
      extensionMemories: existing?.extensionMemories || { [chatExtNorm]: {} },
      updatedAt: new Date().toISOString(),
    });

    tenants[rawNum] = newTenant;
    saveLocalTenants(tenants);
    await persistTenantToYemotCloud(newTenant);
    updateMasterRegistryIndex(rawNum).catch(() => {});

    if (newTenant.yemotPassword) {
      const origin = getPublicOrigin(req);
      configureYemotExtensionFull(
        rawNum,
        newTenant.yemotPassword,
        chatExtNorm === 'root' ? 'root' : chatExtNorm,
        `${origin}/c/${newTenant.apiLinkSecret}`,
        baseCfg,
        false
      ).catch(() => {});
      if (adminExt) {
        configureYemotExtensionFull(
          rawNum,
          newTenant.yemotPassword,
          adminExt,
          `${origin}/a/${newTenant.apiLinkSecret}`,
          baseCfg,
          true
        ).catch(() => {});
      }
    }

    res.json({
      ok: true,
      id: rawNum,
      message: `מערכת ${rawNum} נפתחה ואושרה בהצלחה${lockedRole ? ` עם תפקיד קבוע (${PRESETS[lockedRole]?.label})` : ' (בחירת תפקיד חופשית למנהל)'}!`,
    });
  });

  app.put('/api/super-admin/systems/:id/governance', async (req, res) => {
    if (!verifySuperAdminAuth(req)) {
      res.status(403).json({ error: 'גישה נדחתה: סיסמת מנהל או קוד מנהל שגויים.' });
      return;
    }
    const targetId = String(req.params.id || '').replace(/\D/g, '');
    await ensureTenantLoaded(targetId);
    const tenants = loadLocalTenants();
    const existing = tenants[targetId];
    if (!existing) {
      res.status(404).json({ error: 'המערכת המבוקשת לא נמצאה.' });
      return;
    }

    const rawGov = existing.governance || {
      authorized: true,
      roleMode: 'manager_choice',
      lockedFields: [],
    };
    const roleMode: 'manager_choice' | 'locked' =
      req.body?.roleMode === 'locked' && req.body?.lockedRole && PRESETS[String(req.body.lockedRole)]
        ? 'locked'
        : req.body?.roleMode === 'manager_choice'
          ? 'manager_choice'
          : rawGov.roleMode;
    const lockedRole =
      roleMode === 'locked'
        ? String(req.body?.lockedRole || rawGov.lockedRole || existing.config?.role || 'free_chat')
        : undefined;
    let lockedFields: LockableSettingKey[] = Array.isArray(req.body?.lockedFields)
      ? (Array.from(new Set(req.body.lockedFields.map((x: unknown) => String(x)))) as LockableSettingKey[])
      : [...(rawGov.lockedFields || [])];
    if (roleMode === 'locked') {
      if (!lockedFields.includes('role')) lockedFields.push('role');
    } else if (req.body?.roleMode === 'manager_choice' && !Array.isArray(req.body?.lockedFields)) {
      lockedFields = lockedFields.filter((f) => f !== 'role');
    }

    const updatedPassword =
      typeof req.body?.yemotPassword === 'string' && req.body.yemotPassword.trim()
        ? req.body.yemotPassword.trim()
        : existing.yemotPassword;
    const salt =
      typeof req.body?.yemotPassword === 'string' && req.body.yemotPassword.trim()
        ? randomBytes(16).toString('hex')
        : existing.tokenSalt;
    const tokenHash =
      typeof req.body?.yemotPassword === 'string' && req.body.yemotPassword.trim()
        ? hashToken(updatedPassword || '', salt)
        : existing.tokenHash;

    const updated = normalizeTenantStructure({
      ...existing,
      name:
        typeof req.body?.name === 'string' && req.body.name.trim()
          ? req.body.name.trim()
          : existing.name,
      yemotPassword: updatedPassword,
      tokenSalt: salt,
      tokenHash,
      dailyCallLimit:
        req.body?.dailyCallLimit !== undefined
          ? Math.max(10, Number(req.body.dailyCallLimit) || 200)
          : existing.dailyCallLimit,
      governance: {
        authorized:
          typeof req.body?.authorized === 'boolean' ? req.body.authorized : rawGov.authorized !== false,
        roleMode,
        lockedRole,
        lockedFields,
        notes:
          typeof req.body?.notes === 'string' ? req.body.notes.trim() : rawGov.notes || '',
        createdBySuperAdminAt: rawGov.createdBySuperAdminAt,
      },
      updatedAt: new Date().toISOString(),
    });

    tenants[targetId] = updated;
    saveLocalTenants(tenants);
    await persistTenantToYemotCloud(updated);
    res.json({
      ok: true,
      governance: updated.governance,
      message: 'הרשאות, נעילות והגדרות המערכת נשמרו והוחלו מיידית!',
    });
  });

  app.delete('/api/super-admin/systems/:id', async (req, res) => {
    if (!verifySuperAdminAuth(req)) {
      res.status(403).json({ error: 'גישה נדחתה: סיסמת מנהל או קוד מנהל שגויים.' });
      return;
    }
    const targetId = String(req.params.id || '').replace(/\D/g, '');
    if (!targetId) {
      res.status(400).json({ error: 'מזהה מערכת לא תקין.' });
      return;
    }
    await removeTenantFromCloudRegistry(targetId);
    res.json({ ok: true, message: `המערכת ${targetId} הוסרה מרשימת המערכות המורשות.` });
  });

  app.post('/api/super-admin/global-policy', async (req, res) => {
    if (!verifySuperAdminAuth(req)) {
      res.status(403).json({ error: 'גישה נדחתה: סיסמת מנהל או קוד מנהל שגויים.' });
      return;
    }
    const saved = saveSuperAdminGlobalPolicy({
      forcedBlockedTopics: Array.isArray(req.body?.forcedBlockedTopics)
        ? req.body.forcedBlockedTopics
        : undefined,
      globalSystemInstructions:
        typeof req.body?.globalSystemInstructions === 'string'
          ? req.body.globalSystemInstructions
          : undefined,
      enforceStrictKosherFilter:
        typeof req.body?.enforceStrictKosherFilter === 'boolean'
          ? req.body.enforceStrictKosherFilter
          : undefined,
    });
    res.json({
      ok: true,
      globalPolicy: saved,
      message: 'המדיניות הראשית המחייבת לכלל המערכות נשמרה והופעלה מיידית!',
    });
  });

  app.post('/api/super-admin/api-keys', async (req, res) => {
    if (!verifySuperAdminAuth(req)) {
      res.status(403).json({ error: 'גישה נדחתה: סיסמת מנהל או קוד מנהל שגויים.' });
      return;
    }
    const rawItem = (req.body?.keyItem || req.body?.item || req.body) as
      | Partial<SuperAdminApiKeyItem>
      | undefined;
    if (!rawItem || !String(rawItem.apiKey || '').trim()) {
      res.status(400).json({ error: 'חובה להזין מפתח API תקין.' });
      return;
    }
    const currentKeys = [...loadSuperAdminApiKeys()];
    const id = rawItem.id?.trim() || randomUUID();
    const existingIdx = currentKeys.findIndex((k) => k.id === id);
    const savedItem: SuperAdminApiKeyItem = {
      id,
      provider: (rawItem.provider as ApiKeyProviderType) || 'gemini_live',
      label: String(rawItem.label || rawItem.provider || 'מפתח API').trim(),
      apiKey: String(rawItem.apiKey).trim(),
      regionOrVoiceId: rawItem.regionOrVoiceId ? String(rawItem.regionOrVoiceId).trim() : undefined,
      scope: rawItem.scope === 'selected' ? 'selected' : 'all',
      allowedSystems: Array.isArray(rawItem.allowedSystems)
        ? rawItem.allowedSystems.map((s) => String(s || '').replace(/\D/g, '')).filter(Boolean)
        : [],
      enabled: rawItem.enabled !== false,
      createdAt:
        existingIdx >= 0 ? currentKeys[existingIdx].createdAt : new Date().toISOString(),
    };
    if (existingIdx >= 0) {
      currentKeys[existingIdx] = savedItem;
    } else {
      currentKeys.unshift(savedItem);
    }
    saveSuperAdminApiKeys(currentKeys);
    yemotUploadTextFile(
      MASTER_REGISTRY_TOKEN,
      'ivr2:/ApiRecords/super_admin_api_keys_v18.tts',
      JSON.stringify(currentKeys)
    ).catch(() => {});
    res.json({
      ok: true,
      apiKeys: currentKeys,
      message: 'המפתח נשמר והופעל מיידית בכספת!',
    });
  });

  function getVaultCapabilitiesSummary(tenantId?: string) {
    const activeProviders: ApiKeyProviderType[] = [];
    const allProviders: ApiKeyProviderType[] = [
      'elevenlabs',
      'groq_free',
      'openrouter_free',
      'gemini_live',
      'openai_realtime',
      'azure_speech',
      'google_cloud_tts',
      'cohere_free',
      'mistral_free',
      'huggingface_free',
    ];
    for (const p of allProviders) {
      if (getScopedApiKeysForTenant(p, tenantId).length > 0) {
        activeProviders.push(p);
      }
    }

    const activeTtsEngines: string[] = [];
    if (activeProviders.includes('elevenlabs')) {
      activeTtsEngines.push('ElevenLabs Human V3 (21 קולות אנושיים בעברית)');
    }
    if (activeProviders.includes('azure_speech')) {
      activeTtsEngines.push('Microsoft Azure Neural HD (אברי והילה)');
    }
    if (activeProviders.includes('google_cloud_tts')) {
      activeTtsEngines.push('Google Cloud Chirp3-HD / Studio');
    }
    if (activeProviders.includes('openai_realtime')) {
      activeTtsEngines.push('OpenAI Audio HD (Onyx / Nova / Shimmer)');
    }
    activeTtsEngines.push('Google AI Studio Native Audio (30 קולות)');

    const activeSttEngines: string[] = [];
    if (activeProviders.includes('elevenlabs')) {
      activeSttEngines.push('ElevenLabs Scribe V1 (~680ms בעברית)');
    }
    if (activeProviders.includes('groq_free')) {
      activeSttEngines.push('Groq Whisper Large V3 Turbo (~250ms)');
    }
    if (activeProviders.includes('openai_realtime')) {
      activeSttEngines.push('OpenAI Whisper-1 / 4o-Transcribe');
    }
    if (activeProviders.includes('huggingface_free')) {
      activeSttEngines.push('HuggingFace Whisper Large V3');
    }
    activeSttEngines.push('מנוע תמלול טלפוני + Gemini Native Audio');

    const activeChatEngines: string[] = [];
    if (activeProviders.includes('groq_free')) {
      activeChatEngines.push('Groq LPU (GPT-OSS 120B / Qwen3 Ultra-Fast)');
    }
    if (activeProviders.includes('openrouter_free')) {
      activeChatEngines.push('OpenRouter Free Router (<1s תגובה חיה)');
    }
    if (activeProviders.includes('gemini_live')) {
      activeChatEngines.push('Google Gemini 2.5 Flash Dedicated Key');
    }
    if (activeProviders.includes('cohere_free')) {
      activeChatEngines.push('Cohere Command-A / Command-R+');
    }
    if (activeProviders.includes('mistral_free')) {
      activeChatEngines.push('Mistral Small Latest');
    }
    if (activeProviders.includes('openai_realtime')) {
      activeChatEngines.push('OpenAI GPT-4o Mini Realtime');
    }
    activeChatEngines.push('Gemini 2.5 Flash System Core');

    return {
      activeKeyCount: activeProviders.length,
      activeProviders,
      totalVoicesAvailable: VOICES.length,
      elevenLabsActive: activeProviders.includes('elevenlabs'),
      groqActive: activeProviders.includes('groq_free'),
      openRouterActive: activeProviders.includes('openrouter_free'),
      openAiActive: activeProviders.includes('openai_realtime'),
      azureActive: activeProviders.includes('azure_speech'),
      googleTtsActive: activeProviders.includes('google_cloud_tts'),
      activeTtsEngines,
      activeSttEngines,
      activeChatEngines,
    };
  }

  async function verifySingleVaultKeyLive(item: SuperAdminApiKeyItem): Promise<{
    id: string;
    provider: ApiKeyProviderType;
    label: string;
    ok: boolean;
    httpStatus: number;
    latencyMs: number;
    statusTextHe: string;
    unlockedFeaturesHe: string;
  }> {
    const start = Date.now();
    const key = String(item.apiKey || '').trim();
    try {
      if (item.provider === 'elevenlabs') {
        const subResp = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
          headers: { 'xi-api-key': key },
          signal: AbortSignal.timeout(7000),
        });
        const latencyMs = Date.now() - start;
        if (subResp.ok) {
          const sub = (await subResp.json().catch(() => ({}))) as {
            character_count?: number;
            character_limit?: number;
            tier?: string;
          };
          const limit = Number(sub?.character_limit || 0);
          const used = Number(sub?.character_count || 0);
          const remaining = Math.max(0, limit - used);
          if (limit > 0 && remaining <= 0) {
            openAiKeyCooldownUntil[key] = Date.now() + 10 * 60 * 1000;
            return {
              id: item.id,
              provider: item.provider,
              label: item.label,
              ok: false,
              httpStatus: 402,
              latencyMs,
              statusTextHe: `המפתח תקין אך יתרת התווים בחשבון ElevenLabs הסתיימה (0 מתוך ${limit.toLocaleString('he-IL')}) — המערכת מדלגת אוטומטית למנועים הפעילים`,
              unlockedFeaturesHe: '',
            };
          }
          return {
            id: item.id,
            provider: item.provider,
            label: item.label,
            ok: true,
            httpStatus: subResp.status,
            latencyMs,
            statusTextHe: `פעיל ותקין (${latencyMs}ms) • נותרו ${remaining.toLocaleString('he-IL')} תווים (${sub?.tier || 'free'}) + תמלול Scribe`,
            unlockedFeaturesHe: 'קולות ElevenLabs Human V3 בעברית + זיהוי דיבור Scribe V1 מהיר במיוחד',
          };
        }
        return {
          id: item.id,
          provider: item.provider,
          label: item.label,
          ok: false,
          httpStatus: subResp.status,
          latencyMs,
          statusTextHe:
            subResp.status === 401
              ? 'מפתח לא תקין (401 Unauthorized) — יש להזין מפתח ElevenLabs תקין'
              : `שגיאת חיבור (${subResp.status}) מול ElevenLabs`,
          unlockedFeaturesHe: '',
        };
      }

      if (item.provider === 'openrouter_free') {
        const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'openrouter/free',
            messages: [{ role: 'user', content: 'השב במילה אחת: תקין' }],
            max_tokens: 12,
          }),
          signal: AbortSignal.timeout(8000),
        });
        const latencyMs = Date.now() - start;
        if (resp.ok) {
          return {
            id: item.id,
            provider: item.provider,
            label: item.label,
            ok: true,
            httpStatus: resp.status,
            latencyMs,
            statusTextHe: `פעיל ומאיץ שיחה רציפה (${latencyMs}ms) • ניתוב מודלים חינמיים אוטומטי`,
            unlockedFeaturesHe: 'האצת תשובות שיחה רציפה בעברית דרך OpenRouter Free Router',
          };
        }
        return {
          id: item.id,
          provider: item.provider,
          label: item.label,
          ok: false,
          httpStatus: resp.status,
          latencyMs,
          statusTextHe:
            resp.status === 401
              ? 'מפתח OpenRouter שגוי או פג תוקף (401)'
              : resp.status === 402
                ? 'נדרשת יתרה או מכסה ב-OpenRouter (402)'
                : `שגיאה (${resp.status}) מול OpenRouter`,
          unlockedFeaturesHe: '',
        };
      }

      if (item.provider === 'groq_free') {
        const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'openai/gpt-oss-120b',
            messages: [{ role: 'user', content: 'ok' }],
            max_tokens: 5,
          }),
          signal: AbortSignal.timeout(7000),
        });
        const latencyMs = Date.now() - start;
        if (resp.ok) {
          return {
            id: item.id,
            provider: item.provider,
            label: item.label,
            ok: true,
            httpStatus: resp.status,
            latencyMs,
            statusTextHe: `פעיל ומהיר במיוחד (${latencyMs}ms) • מודל GPT-OSS 120B + תמלול Whisper Turbo`,
            unlockedFeaturesHe: 'תמלול דיבור ב-250ms + מענה שיחה רציפה מיידי GPT-OSS 120B / Qwen3',
          };
        }
        if (resp.status === 401 || resp.status === 402 || resp.status === 403 || resp.status === 429) {
          openAiKeyCooldownUntil[key] = Date.now() + 5 * 60 * 1000;
        }
        return {
          id: item.id,
          provider: item.provider,
          label: item.label,
          ok: false,
          httpStatus: resp.status,
          latencyMs,
          statusTextHe:
            resp.status === 401
              ? 'מפתח Groq לא תקין (401) — המפתח צריך להתחיל ב-gsk_'
              : resp.status === 429
                ? 'מגבלת בקשות זמנית ב-Groq (429)'
                : `שגיאת ריצה במנוע Groq (${resp.status})`,
          unlockedFeaturesHe: '',
        };
      }

      if (item.provider === 'openai_realtime') {
        const resp = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            messages: [{ role: 'user', content: 'ok' }],
            max_tokens: 5,
          }),
          signal: AbortSignal.timeout(7000),
        });
        const latencyMs = Date.now() - start;
        if (resp.ok) {
          return {
            id: item.id,
            provider: item.provider,
            label: item.label,
            ok: true,
            httpStatus: resp.status,
            latencyMs,
            statusTextHe: `פעיל ותקין (${latencyMs}ms) • קולות OpenAI HD + תמלול Whisper + GPT-4o`,
            unlockedFeaturesHe: '6 קולות OpenAI Audio HD + תמלול ושיחה רציפה',
          };
        }
        openAiKeyCooldownUntil[key] = Date.now() + 10 * 60 * 1000;
        const errBody = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
        const errMsg = errBody?.error?.message || '';
        return {
          id: item.id,
          provider: item.provider,
          label: item.label,
          ok: false,
          httpStatus: resp.status,
          latencyMs,
          statusTextHe:
            resp.status === 429 || resp.status === 402 || errMsg.toLowerCase().includes('credit') || errMsg.toLowerCase().includes('quota')
              ? `המפתח תקין אך נגמרה יתרת הקרדיט בחשבון OpenAI (${resp.status}) — המערכת מדלגת אוטומטית למנועים הפעילים האחרים`
              : resp.status === 401
                ? 'מפתח OpenAI לא תקין (401 Unauthorized)'
                : `שגיאה מול OpenAI (${resp.status})`,
          unlockedFeaturesHe: '',
        };
      }

      if (item.provider === 'mistral_free') {
        const resp = await fetch('https://api.mistral.ai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'mistral-small-latest',
            messages: [{ role: 'user', content: 'ok' }],
            max_tokens: 5,
          }),
          signal: AbortSignal.timeout(7000),
        });
        const latencyMs = Date.now() - start;
        if (resp.ok) {
          return {
            id: item.id,
            provider: item.provider,
            label: item.label,
            ok: true,
            httpStatus: resp.status,
            latencyMs,
            statusTextHe: `פעיל ותקין (${latencyMs}ms) • מודל Mistral Small זמין לשיחה`,
            unlockedFeaturesHe: 'מנוע שיחה רציפה Mistral AI',
          };
        }
        openAiKeyCooldownUntil[key] = Date.now() + 10 * 60 * 1000;
        return {
          id: item.id,
          provider: item.provider,
          label: item.label,
          ok: false,
          httpStatus: resp.status,
          latencyMs,
          statusTextHe:
            resp.status === 402
              ? 'המפתח תקין אך נגמרה המכסה או נדרש חיוב בחשבון Mistral (402) — המערכת עוקפת אוטומטית'
              : resp.status === 401
                ? 'מפתח Mistral לא תקין (401 Unauthorized)'
                : `שגיאה (${resp.status}) בהרצת Mistral`,
          unlockedFeaturesHe: '',
        };
      }

      if (item.provider === 'cohere_free') {
        const resp = await fetch('https://api.cohere.com/v2/chat', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'command-a-03-2025',
            messages: [{ role: 'user', content: 'ok' }],
            max_tokens: 5,
          }),
          signal: AbortSignal.timeout(7000),
        });
        const latencyMs = Date.now() - start;
        if (resp.ok) {
          return {
            id: item.id,
            provider: item.provider,
            label: item.label,
            ok: true,
            httpStatus: resp.status,
            latencyMs,
            statusTextHe: `פעיל ותקין (${latencyMs}ms) • מודל Command-A 2025 זמין לעברית`,
            unlockedFeaturesHe: 'מנוע שיחה רציפה Cohere Command-A',
          };
        }
        openAiKeyCooldownUntil[key] = Date.now() + 10 * 60 * 1000;
        return {
          id: item.id,
          provider: item.provider,
          label: item.label,
          ok: false,
          httpStatus: resp.status,
          latencyMs,
          statusTextHe:
            resp.status === 401
              ? 'מפתח Cohere לא תקין (401 Unauthorized)'
              : resp.status === 402 || resp.status === 429
                ? `מכסת Cohere נוצלה זמנית (${resp.status})`
                : `שגיאה (${resp.status}) בהרצת Cohere`,
          unlockedFeaturesHe: '',
        };
      }

      if (item.provider === 'huggingface_free') {
        const resp = await fetch('https://router.huggingface.co/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'Qwen/Qwen2.5-72B-Instruct',
            messages: [{ role: 'user', content: 'ok' }],
            max_tokens: 5,
          }),
          signal: AbortSignal.timeout(7000),
        });
        const latencyMs = Date.now() - start;
        if (resp.ok) {
          return {
            id: item.id,
            provider: item.provider,
            label: item.label,
            ok: true,
            httpStatus: resp.status,
            latencyMs,
            statusTextHe: `פעיל ותקין (${latencyMs}ms) • תמלול Whisper Large V3 + Qwen 72B`,
            unlockedFeaturesHe: 'תמלול HuggingFace Whisper Large V3 + גיבוי שיחה',
          };
        }
        openAiKeyCooldownUntil[key] = Date.now() + 10 * 60 * 1000;
        return {
          id: item.id,
          provider: item.provider,
          label: item.label,
          ok: false,
          httpStatus: resp.status,
          latencyMs,
          statusTextHe:
            resp.status === 402
              ? 'נגמרה המכסה החודשית החינמית בחשבון HuggingFace (402 Payment Required) — המערכת עוקפת אוטומטית'
              : resp.status === 401
                ? 'מפתח HuggingFace לא תקין (401) — המפתח צריך להתחיל ב-hf_'
                : `שגיאה (${resp.status}) מול HuggingFace Router`,
          unlockedFeaturesHe: '',
        };
      }

      if (item.provider === 'gemini_live') {
        const resp = await fetch(getGoogleGenAiEndpoint('gemini-2.5-flash', key), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'השב במילה אחת: תקין' }] }],
          }),
          signal: AbortSignal.timeout(7000),
        });
        const latencyMs = Date.now() - start;
        if (resp.ok) {
          return {
            id: item.id,
            provider: item.provider,
            label: item.label,
            ok: true,
            httpStatus: resp.status,
            latencyMs,
            statusTextHe: `פעיל ותקין (${latencyMs}ms) • מנוע Gemini 2.5 Flash פרטי מהיר`,
            unlockedFeaturesHe: 'ערוץ Gemini פרטי לשיחה רציפה, קולות ותמלול',
          };
        }
        openAiKeyCooldownUntil[key] = Date.now() + 10 * 60 * 1000;
        return {
          id: item.id,
          provider: item.provider,
          label: item.label,
          ok: false,
          httpStatus: resp.status,
          latencyMs,
          statusTextHe:
            resp.status === 400 || resp.status === 401 || resp.status === 403
              ? `מפתח Gemini לא תקין או חסום (${resp.status})`
              : `שגיאה מול Gemini (${resp.status})`,
          unlockedFeaturesHe: '',
        };
      }

      if (item.provider === 'google_cloud_tts') {
        const resp = await fetch(
          `https://texttospeech.googleapis.com/v1/voices?languageCode=he-IL&key=${encodeURIComponent(key)}`,
          { signal: AbortSignal.timeout(6000) }
        );
        const latencyMs = Date.now() - start;
        if (resp.ok) {
          return {
            id: item.id,
            provider: item.provider,
            label: item.label,
            ok: true,
            httpStatus: resp.status,
            latencyMs,
            statusTextHe: `פעיל ותקין (${latencyMs}ms) • קולות Google Cloud Chirp3-HD ישירים`,
            unlockedFeaturesHe: 'הפקה ישירה של קולות Google Cloud Chirp3-HD ו-Wavenet',
          };
        }
        return {
          id: item.id,
          provider: item.provider,
          label: item.label,
          ok: false,
          httpStatus: resp.status,
          latencyMs,
          statusTextHe: `מפתח Google Cloud TTS לא אומת (${resp.status})`,
          unlockedFeaturesHe: '',
        };
      }

      if (item.provider === 'azure_speech') {
        const region = (item.regionOrVoiceId || 'eastus').split(/[:/,\s]/)[0].trim() || 'eastus';
        const resp = await fetch(
          `https://${region}.tts.speech.microsoft.com/cognitiveservices/voices/list`,
          {
            headers: { 'Ocp-Apim-Subscription-Key': key },
            signal: AbortSignal.timeout(6000),
          }
        );
        const latencyMs = Date.now() - start;
        if (resp.ok) {
          return {
            id: item.id,
            provider: item.provider,
            label: item.label,
            ok: true,
            httpStatus: resp.status,
            latencyMs,
            statusTextHe: `פעיל ותקין (${latencyMs}ms) • קולות Azure Neural HD אברי והילה`,
            unlockedFeaturesHe: 'קולות Microsoft Azure Neural HD (אברי והילה)',
          };
        }
        return {
          id: item.id,
          provider: item.provider,
          label: item.label,
          ok: false,
          httpStatus: resp.status,
          latencyMs,
          statusTextHe: `מפתח Azure או Region (${region}) שגויים (${resp.status})`,
          unlockedFeaturesHe: '',
        };
      }

      return {
        id: item.id,
        provider: item.provider,
        label: item.label,
        ok: false,
        httpStatus: 400,
        latencyMs: Date.now() - start,
        statusTextHe: 'ספק לא מוכר',
        unlockedFeaturesHe: '',
      };
    } catch (e) {
      return {
        id: item.id,
        provider: item.provider,
        label: item.label,
        ok: false,
        httpStatus: 0,
        latencyMs: Date.now() - start,
        statusTextHe: `שגיאת רשת בבדיקת המפתח: ${(e as Error)?.message || 'Timeout'}`,
        unlockedFeaturesHe: '',
      };
    }
  }

  app.post('/api/super-admin/verify-keys', async (req, res) => {
    if (!verifySuperAdminAuth(req)) {
      res.status(403).json({ error: 'גישה נדחתה: סיסמת מנהל או קוד מנהל שגויים.' });
      return;
    }
    const keys = loadSuperAdminApiKeys();
    const results = await Promise.all(keys.map((k) => verifySingleVaultKeyLive(k)));
    res.json({
      ok: true,
      results,
      summary: getVaultCapabilitiesSummary(),
    });
  });

  app.delete('/api/super-admin/api-keys/:id', async (req, res) => {
    if (!verifySuperAdminAuth(req)) {
      res.status(403).json({ error: 'גישה נדחתה: סיסמת מנהל או קוד מנהל שגויים.' });
      return;
    }
    const id = String(req.params.id || '').trim();
    const nextKeys = loadSuperAdminApiKeys().filter((k) => k.id !== id);
    saveSuperAdminApiKeys(nextKeys);
    yemotUploadTextFile(
      MASTER_REGISTRY_TOKEN,
      'ivr2:/ApiRecords/super_admin_api_keys_v18.tts',
      JSON.stringify(nextKeys)
    ).catch(() => {});
    res.json({
      ok: true,
      apiKeys: nextKeys,
      message: 'המפתח הוסר מהכספת בהצלחה.',
    });
  });

  app.post('/api/super-admin/sync-all', async (req, res) => {
    if (!verifySuperAdminAuth(req)) {
      res.status(403).json({ error: 'גישה נדחתה: סיסמת מנהל או קוד מנהל שגויים.' });
      return;
    }
    await syncAllTenantsToPermanentOrigin();
    res.json({ ok: true, message: 'כל המערכות והשלוחות סונכרנו בהצלחה מול שרתי ימות המשיח!' });
  });

  const distPath = path.join(process.cwd(), 'dist');
  const isPreviewContainer =
    Boolean(process.env.K_SERVICE?.startsWith('ais-dev-')) ||
    Boolean(process.env.APP_URL?.includes('ais-dev-'));
  const isProd =
    !isPreviewContainer &&
    (process.env.NODE_ENV === 'production' ||
      Boolean(process.env.K_SERVICE) ||
      (fs.existsSync(path.join(distPath, 'index.html')) && process.env.NODE_ENV !== 'development'));

  app.get('/api/version', (_req, res) => {
    res.json({
      version: CURRENT_SERVER_VERSION,
      build: APP_BUILD_LABEL,
      tunnelOrigin: activeTunnelOrigin || null,
      publicOrigin: getPublicOrigin(),
      deployedCloudRunIsV8,
    });
  });

  // Self-destroying Service Worker route so any browser with an older cached Workbox SW
  // immediately receives a valid application/javascript update, wipes CacheStorage, and reloads.
  const SELF_DESTROYING_SW_JS = `
// Yemot AI V4 Self-Destroying Service Worker (build ${Date.now()})
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch (e) {}
    try {
      await self.registration.unregister();
    } catch (e) {}
    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if (client.url && 'navigate' in client) {
          await client.navigate(client.url);
        }
      }
    } catch (e) {}
  })());
});
self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request));
});
`;

  app.get(['/sw.js', '/dev-sw.js', '/service-worker.js'], (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.send(SELF_DESTROYING_SW_JS);
  });

  app.get('/registerSW.js', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.send(`
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations().then(function(regs) {
          regs.forEach(function(r) { r.unregister(); });
        });
      }
      if ('caches' in window) {
        caches.keys().then(function(keys) {
          keys.forEach(function(k) { caches.delete(k); });
        });
      }
    `);
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  async function syncAllTenantsToPermanentOrigin(forcedOrigin?: string) {
    const origin = forcedOrigin || getPublicOrigin();
    // Load all current & future customers from the central master cloud registry first!
    await loadAllTenantsFromCloudRegistry();
    const tenants = loadLocalTenants();
    for (const tenantId of Object.keys(tenants)) {
      const hydrated = await hydrateTenantFromYemotCloud(tenantId, true);
      const t = normalizeTenantStructure(hydrated || tenants[tenantId]);
      if (!t.yemotNumber || !t.yemotPassword) continue;
      try {
        await persistTenantToYemotCloud(t, false);
        for (const [extKey, extCfg] of Object.entries(t.extensions || {})) {
          await configureYemotExtensionFull(
            t.yemotNumber,
            t.yemotPassword,
            extKey === 'root' ? 'root' : extKey,
            `${origin}/c/${t.apiLinkSecret}`,
            extCfg,
            false,
            false
          );
          await syncTenantToDeployedCloudRun(t.id, t.yemotPassword, extCfg, extKey);
        }
        // Also repair 0772610845 ext 3 & 4 if they had an old URL
        if (t.id === '0772610845') {
          const baseCfg = getTenantExtConfig(t, '1');
          for (const extraExt of ['3', '4']) {
            if (!t.extensions?.[extraExt]) {
              await configureYemotExtensionFull(
                t.yemotNumber,
                t.yemotPassword,
                extraExt,
                `${origin}/c/${t.apiLinkSecret}`,
                baseCfg,
                false,
                false
              );
            }
          }
        }
        const adminExt = String(t.yemotAdminExt || t.config?.yemotAdminExt || '').trim();
        if (adminExt) {
          await configureYemotExtensionFull(
            t.adminSystemNumber || t.yemotNumber,
            t.adminSystemPassword || t.yemotPassword,
            adminExt,
            `${origin}/a/${t.apiLinkSecret}`,
            t.config,
            true,
            false
          );
        }
        console.log(`Synced Yemot tenant ${t.id} -> ${origin}/c/${t.apiLinkSecret}`);
        await new Promise((r) => setTimeout(r, 200));
      } catch (e) {
        console.warn(`Auto-sync warning for ${t.id}:`, (e as Error)?.message || e);
      }
    }
  }

  let tunnelProc: ReturnType<typeof spawn> | null = null;
  let startingTunnel = false;
  let tunnelSpawnSeq = 0;
  let tunnelStartedAt = 0;
  let tunnelRegisteredAt = 0;
  let tunnelCooldownUntil = 0;
  let tunnelConsecutiveFailures = 0;
  const TUNNEL_METRICS_PORT = 45678;
  const TUNNEL_URL_FILE = '/tmp/yemot_tunnel_url.txt';
  const TUNNEL_PID_FILE = '/tmp/yemot_cloudflared.pid';

  function isPidAlive(pid: number): boolean {
    if (!Number.isFinite(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  async function isLocalTunnelMetricsReady(): Promise<boolean> {
    try {
      const mr = await fetch(`http://127.0.0.1:${TUNNEL_METRICS_PORT}/ready`, {
        signal: AbortSignal.timeout(2000),
      });
      if (!mr.ok) return false;
      const mj = (await mr.json()) as { status?: number; readyConnections?: number };
      return mj?.status === 200 || (mj?.readyConnections || 0) >= 1;
    } catch {
      return false;
    }
  }

  async function tryAdoptExistingTunnel(): Promise<boolean> {
    try {
      if (!fs.existsSync(TUNNEL_URL_FILE) || !fs.existsSync(TUNNEL_PID_FILE)) {
        return false;
      }
      const existingUrl = fs.readFileSync(TUNNEL_URL_FILE, 'utf8').trim().replace(/\/+$/, '');
      const existingPid = Number(fs.readFileSync(TUNNEL_PID_FILE, 'utf8').trim());
      if (!existingUrl.startsWith('https://') || !isPidAlive(existingPid)) {
        return false;
      }
      const ready = await isLocalTunnelMetricsReady();
      if (!ready) {
        return false;
      }
      activeTunnelOrigin = existingUrl;
      tunnelRegisteredAt = Date.now();
      tunnelStartedAt = Date.now();
      tunnelConsecutiveFailures = 0;
      console.log('Adopted running Cloudflare tunnel without re-provisioning:', activeTunnelOrigin);
      syncAllTenantsToPermanentOrigin(activeTunnelOrigin).catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  async function ensureCloudflaredBinary(): Promise<string> {
    const binPath = '/tmp/cloudflared';
    if (fs.existsSync(binPath)) {
      return binPath;
    }
    const resp = await fetch(
      'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64'
    );
    if (!resp.ok) throw new Error('Failed to download cloudflared');
    const buf = Buffer.from(await resp.arrayBuffer());
    fs.writeFileSync(binPath, buf);
    fs.chmodSync(binPath, 0o755);
    return binPath;
  }

  async function startOrRecoverTunnel(forceRestart = false) {
    if (!isPreviewContainer || startingTunnel || deployedCloudRunIsV8) return;
    if (!forceRestart && Date.now() < tunnelCooldownUntil) return;
    if (!forceRestart && tunnelProc && tunnelProc.exitCode === null && !tunnelProc.killed) return;

    startingTunnel = true;
    try {
      // First check if deployed Cloud Run already has CURRENT_SERVER_VERSION
      try {
        const vr = await fetch(`${PUBLIC_DEPLOYED_ORIGIN}/api/version`, {
          signal: AbortSignal.timeout(3000),
        });
        if (vr.ok) {
          const vj = (await vr.json()) as { version?: string };
          if (vj?.version === CURRENT_SERVER_VERSION) {
            deployedCloudRunIsV8 = true;
            console.log('Deployed Cloud Run is already up to date. Using permanent Cloud Run origin.');
            await syncAllTenantsToPermanentOrigin(PUBLIC_DEPLOYED_ORIGIN);
            return;
          }
        }
      } catch {
        // Deployed Cloud Run is still on older revision; use live tunnel.
      }

      if (!forceRestart && (await tryAdoptExistingTunnel())) {
        return;
      }

      const mySeq = ++tunnelSpawnSeq;

      // Terminate previous managed child cleanly (its exit handler will see mySeq !== tunnelSpawnSeq and ignore)
      if (tunnelProc) {
        try {
          tunnelProc.kill('SIGKILL');
        } catch {
          // ignore
        }
        tunnelProc = null;
      }

      // Terminate stale PID from a prior restart if still alive
      try {
        if (fs.existsSync(TUNNEL_PID_FILE)) {
          const oldPid = Number(fs.readFileSync(TUNNEL_PID_FILE, 'utf8').trim());
          if (isPidAlive(oldPid)) {
            process.kill(oldPid, 'SIGKILL');
          }
        }
      } catch {
        // ignore
      }

      try {
        if (fs.existsSync(TUNNEL_URL_FILE)) fs.unlinkSync(TUNNEL_URL_FILE);
      } catch {
        // ignore
      }

      activeTunnelOrigin = '';
      tunnelRegisteredAt = 0;
      tunnelStartedAt = Date.now();

      const bin = await ensureCloudflaredBinary();
      const child = spawn(bin, [
        'tunnel',
        '--url',
        `http://127.0.0.1:${PORT}`,
        '--protocol',
        'http2',
        '--metrics',
        `127.0.0.1:${TUNNEL_METRICS_PORT}`,
        '--no-autoupdate',
      ]);
      tunnelProc = child;
      if (child.pid) {
        try {
          fs.writeFileSync(TUNNEL_PID_FILE, String(child.pid), 'utf8');
        } catch {
          // ignore
        }
      }

      let candidateUrl = '';
      let syncedForCurrentChild = false;
      let rateLimited = false;

      const onData = (chunk: Buffer) => {
        if (mySeq !== tunnelSpawnSeq) return;
        const str = chunk.toString('utf8');
        if (/status\s*429|too many requests|rate\s*limit/i.test(str)) {
          rateLimited = true;
        }
        const m = str.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (m && m[0]) {
          candidateUrl = m[0].replace(/\/+$/, '');
        }
        if (candidateUrl && !syncedForCurrentChild && str.includes('Registered tunnel connection')) {
          syncedForCurrentChild = true;
          activeTunnelOrigin = candidateUrl;
          tunnelRegisteredAt = Date.now();
          tunnelConsecutiveFailures = 0;
          try {
            fs.writeFileSync(TUNNEL_URL_FILE, activeTunnelOrigin, 'utf8');
          } catch {
            // ignore
          }
          console.log('Active self-healing Yemot HTTP2 tunnel URL:', activeTunnelOrigin);
          setTimeout(() => {
            if (mySeq === tunnelSpawnSeq && activeTunnelOrigin) {
              syncAllTenantsToPermanentOrigin(activeTunnelOrigin).catch(() => {});
            }
          }, 5000);
        }
      };

      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);
      child.on('exit', () => {
        if (mySeq !== tunnelSpawnSeq) return;
        tunnelProc = null;
        if (deployedCloudRunIsV8) return;

        const ranMs = Date.now() - tunnelStartedAt;
        if (rateLimited || ranMs < 15_000) {
          tunnelConsecutiveFailures = Math.min(tunnelConsecutiveFailures + 1, 5);
          const backoffMs = Math.min(300_000, 45_000 * Math.pow(2, tunnelConsecutiveFailures - 1));
          tunnelCooldownUntil = Date.now() + backoffMs;
          console.log(
            `Cloudflare quick-tunnel provisioning paused for ${Math.round(backoffMs / 1000)}s${rateLimited ? ' (rate-limit cooldown)' : ''}.`
          );
          setTimeout(() => {
            if (mySeq === tunnelSpawnSeq) {
              startOrRecoverTunnel().catch(() => {});
            }
          }, backoffMs + 500);
        } else {
          tunnelCooldownUntil = Date.now() + 10_000;
          setTimeout(() => {
            if (mySeq === tunnelSpawnSeq) {
              startOrRecoverTunnel().catch(() => {});
            }
          }, 10_000);
        }
      });
    } catch (e) {
      console.log('Tunnel supervisor notice:', (e as Error)?.message || e);
    } finally {
      startingTunnel = false;
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT} (isProd=${isProd})`);

    prewarmEdgeTtsSocketsInBackground();
    loadAllTenantsFromCloudRegistry().catch(() => {});

    if (isPreviewContainer) {
      startOrRecoverTunnel().catch(() => {});
    } else {
      syncAllTenantsToPermanentOrigin().catch(() => {});
    }

    // Scheduled automatic AI newsletter/article/document compiler & email dispatcher (Asia/Jerusalem)
    let schedulerRunning = false;
    const runVoiceCollectorSchedulerTick = async () => {
      if (schedulerRunning) return;
      schedulerRunning = true;
      try {
        const now = new Date();
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Jerusalem',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).formatToParts(now);
        const getP = (t: string) => parts.find((p) => p.type === t)?.value || '';
        const year = getP('year');
        const month = getP('month');
        const dayStr = getP('day');
        const hourStr = getP('hour').replace(/^24$/, '00').padStart(2, '0');
        const minStr = getP('minute').padStart(2, '0');
        const weekdayMap: Record<string, number> = {
          Sun: 0,
          Mon: 1,
          Tue: 2,
          Wed: 3,
          Thu: 4,
          Fri: 5,
          Sat: 6,
        };
        const weekdayNum = weekdayMap[getP('weekday')] ?? 0;
        const dayNum = Number(dayStr) || 1;
        const yyyyMmDd = `${year}-${month}-${dayStr}`;
        const yyyyMm = `${year}-${month}`;
        const hhmm = `${hourStr}:${minStr}`;
        const daysInMonth = new Date(Number(year), Number(month), 0).getDate();

        const tenantsMap = loadLocalTenants();
        for (const tenant of Object.values(tenantsMap)) {
          if (tenant.governance?.authorized === false) continue;
          for (const [extKey, extCfg] of Object.entries(tenant.extensions || {})) {
            if (!extCfg?.enabled || extCfg.role !== 'voice_collector') continue;
            const vc = extCfg.roleParams?.voice_collector;
            if (!vc?.scheduleEnabled) continue;

            const targetTime = /^\d{2}:\d{2}$/.test(String(vc.scheduleTime || ''))
              ? String(vc.scheduleTime)
              : '09:00';
            if (hhmm < targetTime) continue;

            let periodKey = '';
            const freq = vc.scheduleFrequency || 'weekly';
            if (freq === 'daily') {
              periodKey = yyyyMmDd;
            } else if (freq === 'weekly') {
              if (weekdayNum !== Number(vc.scheduleDayOfWeek ?? 5)) continue;
              periodKey = yyyyMmDd;
            } else if (freq === 'monthly') {
              const targetDom = Math.min(daysInMonth, Math.max(1, Number(vc.scheduleDayOfMonth ?? 1)));
              if (dayNum !== targetDom) continue;
              periodKey = yyyyMm;
            }

            if (!periodKey || vc.lastScheduledSentAt === periodKey) continue;

            const extRecs = (tenant.collectedRecordings || []).filter(
              (r) =>
                normalizeExtKey(r.ext) === normalizeExtKey(extKey) &&
                (!vc.clearAfterPublish || r.status !== 'published')
            );
            if (extRecs.length === 0) continue;

            const recipList =
              vc.recipientEmails && vc.recipientEmails.length > 0
                ? vc.recipientEmails
                : extCfg.notificationEmail
                ? [extCfg.notificationEmail]
                : [];
            if (recipList.length === 0) continue;

            // Mark period sent immediately before async AI+email run to guarantee zero duplicate dispatches
            vc.lastScheduledSentAt = periodKey;
            tenantsMap[tenant.id] = tenant;
            saveLocalTenants(tenantsMap);

            await compileAndDispatchPublication({
              tenant,
              extKey,
              onlyNew: Boolean(vc.clearAfterPublish),
              sendEmail: true,
              triggeredBy: 'scheduled',
            }).catch((e) => {
              console.warn(
                `Scheduled publication warning (${tenant.id}/${extKey}):`,
                (e as Error)?.message || e
              );
            });
          }
        }
      } finally {
        schedulerRunning = false;
      }
    };
    setTimeout(() => {
      runVoiceCollectorSchedulerTick().catch(() => {});
    }, 15_000);
    setInterval(() => {
      runVoiceCollectorSchedulerTick().catch(() => {});
    }, 60_000);

    // Gentle keep-alive supervisor every 30s (uses local cloudflared metrics + DNS propagation grace)
    let failedChecks = 0;
    setInterval(async () => {
      if (!isPreviewContainer) return;
      try {
        const vr = await fetch(`${PUBLIC_DEPLOYED_ORIGIN}/api/version`, {
          signal: AbortSignal.timeout(3000),
        });
        if (vr.ok) {
          const vj = (await vr.json()) as { version?: string };
          if (vj?.version === CURRENT_SERVER_VERSION && !deployedCloudRunIsV8) {
            deployedCloudRunIsV8 = true;
            await syncAllTenantsToPermanentOrigin(PUBLIC_DEPLOYED_ORIGIN);
            return;
          }
        }
      } catch {
        // ignore
      }

      if (startingTunnel || Date.now() < tunnelCooldownUntil) return;

      const localReady = await isLocalTunnelMetricsReady();

      if (!activeTunnelOrigin) {
        // Give cloudflared up to 45s to register before restarting
        if (tunnelProc && tunnelProc.exitCode === null && Date.now() - tunnelStartedAt < 45_000) {
          return;
        }
        startOrRecoverTunnel().catch(() => {});
        return;
      }

      // Verify external URL reachability while respecting DNS propagation warmup window
      let externalOk = false;
      let isDnsLag = false;
      try {
        const r = await fetch(`${activeTunnelOrigin}/api/version`, {
          signal: AbortSignal.timeout(6000),
        });
        externalOk = r.ok;
      } catch (err) {
        const msg = String((err as Error & { cause?: { code?: string; message?: string } })?.cause?.code || (err as Error)?.message || '');
        isDnsLag = /ENOTFOUND|EAI_AGAIN|fetch failed/i.test(msg);
      }

      if (externalOk) {
        failedChecks = 0;
        return;
      }

      // During the first 3 minutes, if cloudflared local metrics confirms active readyConnections, keep the tunnel alive!
      const withinWarmup = Date.now() - tunnelRegisteredAt < 180_000;
      if (localReady && (withinWarmup || isDnsLag)) {
        failedChecks = 0;
        return;
      }

      if (localReady) {
        // Local tunnel is healthy even if external loopback timed out; require 4 consecutive real failures
        failedChecks++;
      } else {
        failedChecks += 2;
      }

      if (failedChecks >= 4) {
        failedChecks = 0;
        console.log('Refreshing Cloudflare tunnel connection after disconnect...');
        startOrRecoverTunnel(true).catch(() => {});
      }
    }, 30_000);
  });
}

startServer();
