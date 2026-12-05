import React, { useState } from 'react';
import {
  ShieldCheck,
  Lock,
  KeyRound,
  Eye,
  EyeOff,
  Copy,
  Check,
  RefreshCw,
  Phone,
  Layers,
  Users,
  Activity,
  ChevronDown,
  ChevronUp,
  LogIn,
  Volume2,
  Sparkles,
  Search,
  ArrowRight,
  Terminal,
  Plus,
  Trash2,
  ExternalLink,
  BookOpen,
  Globe,
  CheckSquare,
  ShieldAlert,
  Ban,
  Unlock,
  SlidersHorizontal,
} from 'lucide-react';
import {
  createSuperAdminSystem,
  deleteSuperAdminApiKey,
  deleteSuperAdminSystem,
  fetchSuperAdminOverview,
  saveSuperAdminApiKey,
  saveSuperAdminGlobalPolicy,
  syncAllSuperAdminSystems,
  updateSuperAdminGovernance,
  verifySuperAdminApiKeys,
} from '../api';
import {
  ApiKeyProviderType,
  DEFAULT_PRESETS,
  GlobalSuperAdminPolicy,
  LOCKABLE_FIELD_LABELS_HE,
  LockableSettingKey,
  RoleType,
  SuperAdminApiKeyItem,
  SuperAdminExtensionDetail,
  SuperAdminOverviewResponse,
  SuperAdminSystemItem,
  TenantGovernance,
  VaultCapabilitiesSummary,
  VaultKeyVerificationResult,
} from '../types';

interface SuperAdminScreenProps {
  onClose: () => void;
  onImpersonateSystem: (systemNumber: string, password: string) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

interface ProviderGuideInfo {
  id: ApiKeyProviderType;
  title: string;
  badge: string;
  isTotallyFree?: boolean;
  shortDesc: string;
  extraFieldLabel?: string;
  extraFieldPlaceholder?: string;
  keyPlaceholder: string;
  links: Array<{ label: string; url: string }>;
  steps: string[];
}

const PROVIDER_GUIDES: Record<ApiKeyProviderType, ProviderGuideInfo> = {
  groq_free: {
    id: 'groq_free',
    title: 'Groq Cloud Ultra-Fast Free (זיהוי דיבור Whisper Large v3 Turbo + שיחה Llama 3.3 70B במהירות הבזק)',
    badge: '100% חינמי (0₪ ללא כרטיס אשראי!)',
    isTotallyFree: true,
    shortDesc:
      'התוסף החינמי המהיר בעולם! משדרג דרמטית את מהירות זיהוי הדיבור בעברית (Whisper v3 Turbo ב-0.2 שניות) ואת מהירות התשובה של הבוט (Llama 3.3 70B) — חינם לגמרי בלי להזין אמצעי תשלום.',
    keyPlaceholder: 'gsk_...',
    links: [
      { label: 'הנפקה ואיפוס מפתח בחינם ב-Groq Console', url: 'https://console.groq.com/keys' },
      { label: 'בדיקת מכסה חינמית יומית (Rate Limits)', url: 'https://console.groq.com/settings/limits' },
    ],
    steps: [
      'היכנסו לקישור Groq Console למעלה והתחברו בלחיצה אחת עם חשבון Google או GitHub (לא נדרש כרטיס אשראי כלל!).',
      'לחצו על הכפתור "Create API Key", תנו למפתח שם כלשהו (למשל YemotBot) ולחצו Submit.',
      'העתיקו מיד את המפתח שנוצר (מתחיל ב-gsk_) והדביקו אותו למטה.',
      'איפוס מפתח במקרה הצורך: באותו עמוד (console.groq.com/keys) לחצו על סמל הפח ליד המפתח הישן והנפיקו מפתח חדש בשנייה.',
    ],
  },
  gemini_live: {
    id: 'gemini_live',
    title: 'Google AI Studio Free — Gemini 2.5 Flash & Studio Voices (מוח שיחה + זיהוי דיבור + 30 קולות אולפן)',
    badge: '100% חינמי (0₪ ללא כרטיס אשראי!)',
    isTotallyFree: true,
    shortDesc:
      'המנוע המרכזי של גוגל במסלול החינמי (Free Tier): כולל הבנת עברית מושלמת, זיהוי דיבור מדויק, יצירת שירים/תמונות/קבצים ו-30 קולות אולפן ישראליים.',
    keyPlaceholder: 'AIzaSy...',
    links: [
      { label: 'הנפקה ואיפוס מפתח חינם ב-Google AI Studio', url: 'https://aistudio.google.com/app/apikey' },
      { label: 'ניהול ואיפוס מפתחות ב-Google Cloud', url: 'https://console.cloud.google.com/apis/credentials' },
    ],
    steps: [
      'היכנסו לקישור Google AI Studio והתחברו עם חשבון הגוגל שלכם (חינם לחלוטין ללא צורך בכרטיס אשראי).',
      'לחצו על הכפתור הכחול "Create API key" בחלק העליון של המסך.',
      'העתיקו את המפתח שנוצר (מתחיל ב-AIzaSy) והדביקו אותו בשדה המפתח למטה.',
      'איפוס או רענון מכסה: ניתן ליצור מספר מפתחות מחשבונות גוגל שונים ולהוסיף את כולם לכספת — השרת יבצע ביניהם רוטציה אוטומטית!',
    ],
  },
  openrouter_free: {
    id: 'openrouter_free',
    title: 'OpenRouter Free AI Hub (גישה חינמית למודלי ענק: Llama 3.3 70B / Gemma 3 27B / Qwen 3 :free)',
    badge: '100% חינמי (0₪ ללא כרטיס אשראי!)',
    isTotallyFree: true,
    shortDesc:
      'מאגר מודלי ענק חינמיים (:free) המעניק לבוט אינטליגנציה אנושית גבוהה במיוחד בעברית וגיבוי אוטומטי ללא עלות של שקל אחד.',
    keyPlaceholder: 'sk-or-v1-...',
    links: [
      { label: 'הנפקה ואיפוס מפתח חינמי ב-OpenRouter', url: 'https://openrouter.ai/settings/keys' },
      { label: 'רשימת המודלים החינמיים ב-100%', url: 'https://openrouter.ai/models?max_price=0' },
    ],
    steps: [
      'היכנסו לקישור OpenRouter Keys והתחברו עם חשבון הגוגל שלכם (ללא צורך בטעינת כסף או כרטיס אשראי).',
      'לחצו על "Create Key", תנו לו שם (למשל YemotFree) והשאירו את Credit Limit ריק.',
      'העתיקו את המפתח שנוצר (מתחיל ב-sk-or-v1-) והדביקו אותו כאן — השרת ישתמש אך ורק במודלים החינמיים ב-100% (:free)!',
      'איפוס מפתח: בעמוד ה-Keys לחצו על שלוש הנקודות ליד המפתח ובחרו Revoke/Delete כדי לאפס וליצור חדש.',
    ],
  },
  cohere_free: {
    id: 'cohere_free',
    title: 'Cohere AI Free Trial Key (מודל Command R+ & Aya Expanse 32B המומחה לעברית טבעית)',
    badge: '100% חינמי (1,000 שיחות/חודש חינם!)',
    isTotallyFree: true,
    shortDesc:
      'מפתח Trial חינמי לצמיתות של Cohere הכולל את מודל Aya Expanse 32B ו-Command R+ שאומנו במיוחד על עברית תקנית, ניסוח אנושי ומזכירות חכמה.',
    keyPlaceholder: 'הדבק כאן Trial API Key של Cohere...',
    links: [
      { label: 'הנפקה ואיפוס מפתח Trial חינם ב-Cohere', url: 'https://dashboard.cohere.com/api-keys' },
      { label: 'כניסה מהירה ללוח הבקרה של Cohere', url: 'https://dashboard.cohere.com/' },
    ],
    steps: [
      'היכנסו לקישור Cohere Dashboard והתחברו עם חשבון Google שלכם (ללא כרטיס אשראי).',
      'בעמוד API Keys מופיע אוטומטית מפתח חינמי תחת "Trial keys" (או לחצו על "New Trial Key").',
      'העתיקו את המפתח והדביקו אותו כאן.',
      'איפוס מפתח: לחצו על סמל הפח ליד ה-Trial Key הקיים ולחצו על "+ New Trial Key" ליצירת מפתח חדש בחינם.',
    ],
  },
  huggingface_free: {
    id: 'huggingface_free',
    title: 'HuggingFace Free Inference Token (מודלי Ivrit.ai Whisper לעברית + DictaLM 2.0 הישראלי)',
    badge: '100% חינמי (0₪ ללא כרטיס אשראי!)',
    isTotallyFree: true,
    shortDesc:
      'טוקן חינמי המעניק גישה למודלים הישראליים הפתוחים לתמלול עברית (Whisper Large v3 Turbo / Ivrit.ai) ולמודל השפה העברי DictaLM.',
    keyPlaceholder: 'hf_...',
    links: [
      { label: 'הנפקה ואיפוס טוקן חינם ב-HuggingFace', url: 'https://huggingface.co/settings/tokens' },
      { label: 'יצירת חשבון חינמי ב-HuggingFace', url: 'https://huggingface.co/join' },
    ],
    steps: [
      'היכנסו לקישור HuggingFace Tokens והתחברו לחשבון שלכם (הרשמה חינמית לגמרי ללא אשראי).',
      'לחצו על "+ Create new token", בחרו בלשונית "Read" (או סמנו הרשאת Make calls to Inference Providers), תנו שם ולחצו Create.',
      'העתיקו את הטוקן (מתחיל ב-hf_) והדביקו אותו כאן.',
      'איפוס טוקן: בעמוד ה-Tokens לחצו על "Manage" -> "Invalidate and refresh" לאיפוס מיידי של הטוקן.',
    ],
  },
  mistral_free: {
    id: 'mistral_free',
    title: 'Mistral AI Free Experiment Tier ("La Plateforme" — מודל Mistral Large 2411 חכם ומהיר בעברית)',
    badge: '100% חינמי (מסלול Experiment חינם!)',
    isTotallyFree: true,
    shortDesc:
      'מסלול הניסוי החינמי של ענקית ה-AI האירופית Mistral AI — מאפשר שיחות חכמות וניסוח טבעי בעברית ללא עלות כספית.',
    keyPlaceholder: 'הדבק כאן מפתח API של Mistral...',
    links: [
      { label: 'הנפקה ואיפוס מפתח חינם ב-Mistral Console', url: 'https://console.mistral.ai/api-keys/' },
      { label: 'הפעלת מסלול Experiment החינמי', url: 'https://console.mistral.ai/billing/' },
    ],
    steps: [
      'היכנסו ל-Mistral Console, התחברו עם חשבון Google ובחרו במסלול החינמי "Experiment plan (Free)" (דורש אימות SMS בלבד ללא חיוב כספי).',
      'עברו לעמוד API Keys ולחצו על "Create new key".',
      'העתיקו את המפתח שנוצר והדביקו אותו כאן.',
    ],
  },
  azure_speech: {
    id: 'azure_speech',
    title: 'Microsoft Azure Speech Free F0 (קולות אברי והילה — he-IL-AvriNeural / HilaNeural)',
    badge: 'מסלול Free F0 חינמי (500,000 תווים/חודש)',
    isTotallyFree: true,
    shortDesc:
      'קולות הקריינות הישראליים הרשמיים של מיקרוסופט (אברי לזכר, הילה לנקבה) בעברית תקינה ורהוטה.',
    extraFieldLabel: 'אזור שרת (Azure Region)',
    extraFieldPlaceholder: 'למשל: eastus או westeurope',
    keyPlaceholder: 'הדבק כאן KEY 1 מתוך Azure Speech...',
    links: [
      {
        label: 'יצירת משאב Speech חינמי (Free F0) בפורטל Azure',
        url: 'https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices',
      },
      {
        label: 'איפוס מפתחות (Regenerate Key 1 / Key 2) ב-Azure',
        url: 'https://portal.azure.com/',
      },
    ],
    steps: [
      'היכנסו לפורטל Azure וצרו משאב מסוג "Speech" — בשדה Pricing Tier בחרו "Free F0" לקבלת מכסה חודשית חינמית.',
      'לאחר היצירה, לחצו בתפריט הצד על "Keys and Endpoint".',
      'העתיקו את "KEY 1" לשדה המפתח למטה, ואת ה-"Location/Region" (למשל eastus או westeurope) לשדה האזור.',
      'איפוס מפתח: באותו מסך לחצו למעלה על "Regenerate Key 1" כדי לאפס את המפתח.',
    ],
  },
  elevenlabs: {
    id: 'elevenlabs',
    title: 'ElevenLabs Multilingual v2 / Flash v2.5 (קולות אנושיים בעברית + 10,000 תווים חינם בחודש)',
    badge: 'כולל חבילה חודשית חינמית',
    isTotallyFree: true,
    shortDesc:
      'מנוע הקול האנושי המוביל עם אינטונציה ישראלית חיה ותגובת בזק (75ms במודל Flash v2.5). מעניק 10,000 תווים בחודש בחינם ללא אשראי.',
    extraFieldLabel: 'מזהה קול (Voice ID) אופציונלי — השאר ריק לבחירה אוטומטית לפי זכר/נקבה',
    extraFieldPlaceholder: 'למשל: pNInz6obpgDQGcFmaJgB (Adam) או 21m00Tcm4TlvDq8ikWAM (Rachel)',
    keyPlaceholder: 'sk_...',
    links: [
      { label: 'הנפקה ואיפוס מפתח באתר ElevenLabs (חינם)', url: 'https://elevenlabs.io/app/settings/api-keys' },
      { label: 'ספריית הקולות של ElevenLabs', url: 'https://elevenlabs.io/app/voice-library' },
    ],
    steps: [
      'היכנסו לאתר ElevenLabs.io והתחברו עם חשבון הגוגל שלכם (מקבלים 10,000 תווים מתחדשים בכל חודש בחינם!).',
      'היכנסו לקישור ה-API Keys למעלה ולחצו על "Create API Key".',
      'העתיקו את המפתח (מתחיל ב-sk_) והדביקו אותו כאן.',
    ],
  },
  google_cloud_tts: {
    id: 'google_cloud_tts',
    title: 'Google Cloud Text-to-Speech (קולות Chirp 3 HD & Studio Wavenet he-IL — מיליון תווים חינם בחודש)',
    badge: 'מיליון תווים/חודש חינם',
    shortDesc:
      'קולות הענן הרשמיים של גוגל לעברית (he-IL-Chirp3-HD / he-IL-Wavenet) במהירות אולטרה-גבוהה.',
    keyPlaceholder: 'AIzaSy...',
    links: [
      {
        label: '1. הפעלת Cloud Text-to-Speech API',
        url: 'https://console.cloud.google.com/apis/library/texttospeech.googleapis.com',
      },
      {
        label: '2. יצירה ואיפוס API Key ב-Credentials',
        url: 'https://console.cloud.google.com/apis/credentials',
      },
    ],
    steps: [
      'פתחו את הקישור הראשון ולחצו על "Enable" כדי להפעיל את שירות Cloud Text-to-Speech בפרויקט הגוגל שלכם.',
      'פתחו את הקישור השני (Credentials), לחצו למעלה על "+ CREATE CREDENTIALS" ובחרו "API key".',
      'העתיקו את המפתח שנוצר (מתחיל ב-AIzaSy) והדביקו אותו כאן.',
    ],
  },
  openai_realtime: {
    id: 'openai_realtime',
    title: 'OpenAI Realtime & Audio API (GPT-4o Realtime / TTS-1-HD / Whisper)',
    badge: 'שיחה חיה וגיבוי חכם',
    shortDesc:
      'מפתח OpenAI המאפשר שיחה קולית רציפה דו-כיוונית (GPT-4o Realtime Audio), קולות HD ותמלול Whisper.',
    keyPlaceholder: 'sk-proj-...',
    links: [
      { label: 'הנפקה ואיפוס מפתח ב-OpenAI Platform', url: 'https://platform.openai.com/api-keys' },
      { label: 'בדיקת יתרה ב-OpenAI Billing', url: 'https://platform.openai.com/settings/organization/billing/overview' },
    ],
    steps: [
      'היכנסו לקישור OpenAI Platform והתחברו לחשבון שלכם.',
      'לחצו על "+ Create new secret key" בפינה הימנית העליונה.',
      'העתיקו את המפתח שנוצר (מתחיל ב-sk-proj) והדביקו אותו כאן.',
    ],
  },
};

export const SuperAdminScreen: React.FC<SuperAdminScreenProps> = ({
  onClose,
  onImpersonateSystem,
  onNotify,
}) => {
  const [password, setPassword] = useState('');
  const [managerCode, setManagerCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [data, setData] = useState<SuperAdminOverviewResponse | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedSystemId, setExpandedSystemId] = useState<string | null>(null);
  const [expandedExtKey, setExpandedExtKey] = useState<Record<string, boolean>>({});

  // API Keys Vault State
  const [activeVaultTab, setActiveVaultTab] = useState<'systems' | 'apikeys' | 'global_policy'>('systems');
  const [selectedProvider, setSelectedProvider] = useState<ApiKeyProviderType>('groq_free');
  const [keyLabel, setKeyLabel] = useState('');
  const [keyValue, setKeyValue] = useState('');
  const [keyRegionOrVoice, setKeyRegionOrVoice] = useState('');
  const [keyScope, setKeyScope] = useState<'all' | 'selected'>('all');
  const [keyAllowedSystems, setKeyAllowedSystems] = useState<string[]>([]);
  const [savingKey, setSavingKey] = useState(false);
  const [deletingKeyId, setDeletingKeyId] = useState<string | null>(null);
  const [revealedApiKeys, setRevealedApiKeys] = useState<Record<string, boolean>>({});
  const [showGuideModal, setShowGuideModal] = useState<ApiKeyProviderType | null>(null);
  const [verifyingKeys, setVerifyingKeys] = useState(false);
  const [keyVerifications, setKeyVerifications] = useState<Record<string, VaultKeyVerificationResult>>({});
  const [vaultSummary, setVaultSummary] = useState<VaultCapabilitiesSummary | null>(null);

  // Whitelist / Create New Authorized System State
  const [showNewSystemForm, setShowNewSystemForm] = useState(false);
  const [newSysNumber, setNewSysNumber] = useState('');
  const [newSysPassword, setNewSysPassword] = useState('');
  const [newSysName, setNewSysName] = useState('');
  const [newSysChatExt, setNewSysChatExt] = useState('1');
  const [newSysAdminExt, setNewSysAdminExt] = useState('2');
  const [newSysDailyLimit, setNewSysDailyLimit] = useState(200);
  const [newSysRoleMode, setNewSysRoleMode] = useState<'manager_choice' | 'locked'>('manager_choice');
  const [newSysLockedRole, setNewSysLockedRole] = useState<RoleType>('receptionist');
  const [newSysLockedFields, setNewSysLockedFields] = useState<LockableSettingKey[]>([]);
  const [newSysNotes, setNewSysNotes] = useState('');
  const [creatingSystem, setCreatingSystem] = useState(false);

  // Per-System Governance Editor State
  const [openGovSysId, setOpenGovSysId] = useState<string | null>(null);
  const [govDrafts, setGovDrafts] = useState<Record<string, TenantGovernance>>({});
  const [savingGovSysId, setSavingGovSysId] = useState<string | null>(null);
  const [confirmDeleteSysId, setConfirmDeleteSysId] = useState<string | null>(null);
  const [deletingSysId, setDeletingSysId] = useState<string | null>(null);

  // Global Mandatory Policy State
  const [globalPolicyDraft, setGlobalPolicyDraft] = useState<GlobalSuperAdminPolicy>({
    forcedBlockedTopics: [],
    globalSystemInstructions: '',
    enforceStrictKosherFilter: true,
  });
  const [newGlobalBlockedTopic, setNewGlobalBlockedTopic] = useState('');
  const [savingGlobalPolicy, setSavingGlobalPolicy] = useState(false);

  const syncDraftsFromOverview = (res: SuperAdminOverviewResponse) => {
    const drafts: Record<string, TenantGovernance> = {};
    for (const sys of res.systems || []) {
      drafts[sys.id] = {
        authorized: sys.governance?.authorized !== false,
        roleMode: sys.governance?.roleMode === 'locked' ? 'locked' : 'manager_choice',
        lockedRole: sys.governance?.lockedRole || 'receptionist',
        lockedFields: Array.isArray(sys.governance?.lockedFields) ? [...sys.governance.lockedFields] : [],
        notes: sys.governance?.notes || '',
        createdBySuperAdminAt: sys.governance?.createdBySuperAdminAt,
      };
    }
    setGovDrafts(drafts);
    if (res.globalPolicy) {
      setGlobalPolicyDraft({
        forcedBlockedTopics: Array.isArray(res.globalPolicy.forcedBlockedTopics)
          ? [...res.globalPolicy.forcedBlockedTopics]
          : [],
        globalSystemInstructions: res.globalPolicy.globalSystemInstructions || '',
        enforceStrictKosherFilter: res.globalPolicy.enforceStrictKosherFilter !== false,
        updatedAt: res.globalPolicy.updatedAt,
      });
    }
  };

  const runLiveKeyVerification = async (passToUse = password, codeToUse = managerCode) => {
    if (!passToUse.trim() || !codeToUse.trim()) return;
    setVerifyingKeys(true);
    try {
      const vRes = await verifySuperAdminApiKeys(passToUse, codeToUse);
      const map: Record<string, VaultKeyVerificationResult> = {};
      for (const item of vRes.results || []) {
        map[item.id] = item;
      }
      setKeyVerifications(map);
      if (vRes.summary) {
        setVaultSummary(vRes.summary);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'בדיקת המפתחות נכשלה.');
    } finally {
      setVerifyingKeys(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || !managerCode.trim()) {
      setAuthError('יש להזין גם סיסמה וגם קוד מנהל.');
      return;
    }
    setLoading(true);
    setAuthError(null);
    try {
      const res = await fetchSuperAdminOverview(password, managerCode);
      setData(res);
      syncDraftsFromOverview(res);
      if (res.systems.length > 0 && !expandedSystemId) {
        setExpandedSystemId(res.systems[0].id);
      }
      runLiveKeyVerification(password, managerCode).catch(() => {});
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'אימות מנהל ראשי נכשל.');
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = async () => {
    if (!password || !managerCode) return;
    setLoading(true);
    try {
      const res = await fetchSuperAdminOverview(password, managerCode);
      setData(res);
      syncDraftsFromOverview(res);
      onNotify('success', 'נתוני כלל המערכות, ההרשאות והמפתחות רועננו בהצלחה.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'רענון הנתונים נכשל.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateAuthorizedSystem = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNum = newSysNumber.replace(/\D/g, '');
    if (cleanNum.length < 7) {
      onNotify('error', 'יש להזין מספר מערכת ימות המשיח תקין (לפחות 7 ספרות).');
      return;
    }
    setCreatingSystem(true);
    try {
      const fieldsToLock =
        newSysRoleMode === 'locked' && !newSysLockedFields.includes('role')
          ? (['role', ...newSysLockedFields] as LockableSettingKey[])
          : newSysLockedFields;
      const res = await createSuperAdminSystem(password, managerCode, {
        yemotNumber: cleanNum,
        yemotPassword: newSysPassword.trim() || undefined,
        name: newSysName.trim() || `מערכת ${cleanNum}`,
        yemotChatExt: newSysChatExt.trim() || '1',
        yemotAdminExt: newSysAdminExt.trim() || '2',
        dailyCallLimit: Number(newSysDailyLimit) || 200,
        roleMode: newSysRoleMode,
        lockedRole: newSysRoleMode === 'locked' ? newSysLockedRole : undefined,
        lockedFields: fieldsToLock,
        notes: newSysNotes.trim() || undefined,
      });
      onNotify('success', res.message);
      setNewSysNumber('');
      setNewSysPassword('');
      setNewSysName('');
      setNewSysNotes('');
      setNewSysLockedFields([]);
      setNewSysRoleMode('manager_choice');
      setShowNewSystemForm(false);
      await handleRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'פתיחת המערכת נכשלה.');
    } finally {
      setCreatingSystem(false);
    }
  };

  const handleSaveSystemGovernance = async (sysId: string, overrideDraft?: TenantGovernance) => {
    const draft = overrideDraft || govDrafts[sysId];
    if (!draft) return;
    setSavingGovSysId(sysId);
    try {
      const fieldsToSend =
        draft.roleMode === 'locked' && !draft.lockedFields.includes('role')
          ? (['role', ...draft.lockedFields] as LockableSettingKey[])
          : draft.lockedFields;
      const res = await updateSuperAdminGovernance(password, managerCode, sysId, {
        authorized: draft.authorized,
        roleMode: draft.roleMode,
        lockedRole: draft.roleMode === 'locked' ? draft.lockedRole || 'receptionist' : undefined,
        lockedFields: fieldsToSend,
        notes: draft.notes,
      });
      onNotify('success', res.message);
      await handleRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'שמירת הרשאות המערכת נכשלה.');
    } finally {
      setSavingGovSysId(null);
    }
  };

  const handleDeleteAuthorizedSystem = async (sysId: string) => {
    setDeletingSysId(sysId);
    try {
      const res = await deleteSuperAdminSystem(password, managerCode, sysId);
      onNotify('success', res.message);
      setConfirmDeleteSysId(null);
      await handleRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'מחיקת המערכת נכשלה.');
    } finally {
      setDeletingSysId(null);
    }
  };

  const handleSaveGlobalPolicyForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGlobalPolicy(true);
    try {
      const res = await saveSuperAdminGlobalPolicy(password, managerCode, globalPolicyDraft);
      setGlobalPolicyDraft(res.globalPolicy);
      setData((prev) => (prev ? { ...prev, globalPolicy: res.globalPolicy } : prev));
      onNotify('success', res.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'שמירת המדיניות הגלובלית נכשלה.');
    } finally {
      setSavingGlobalPolicy(false);
    }
  };

  const addGlobalBlockedTopic = () => {
    const parts = newGlobalBlockedTopic
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setGlobalPolicyDraft((prev) => ({
      ...prev,
      forcedBlockedTopics: Array.from(new Set([...prev.forcedBlockedTopics, ...parts])),
    }));
    setNewGlobalBlockedTopic('');
  };

  const handleSyncAll = async () => {
    if (!password || !managerCode) return;
    setSyncingAll(true);
    try {
      const res = await syncAllSuperAdminSystems(password, managerCode);
      onNotify('success', res.message);
      await handleRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'סנכרון המערכות נכשל.');
    } finally {
      setSyncingAll(false);
    }
  };

  const handleSaveApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyValue.trim()) {
      onNotify('error', 'נא להזין את מפתח ה-API.');
      return;
    }
    if (keyScope === 'selected' && keyAllowedSystems.length === 0) {
      onNotify('error', 'בחרת שהמפתח ישמש רק מערכות נבחרות — אנא סמן לפחות מערכת אחת.');
      return;
    }
    setSavingKey(true);
    try {
      const guide = PROVIDER_GUIDES[selectedProvider];
      const res = await saveSuperAdminApiKey(password, managerCode, {
        provider: selectedProvider,
        label: keyLabel.trim() || guide.title.split('(')[0].trim(),
        apiKey: keyValue.trim(),
        regionOrVoiceId: keyRegionOrVoice.trim() || undefined,
        scope: keyScope,
        allowedSystems: keyScope === 'selected' ? keyAllowedSystems : [],
        enabled: true,
      });
      setData((prev) => (prev ? { ...prev, apiKeys: res.apiKeys } : prev));
      setKeyValue('');
      setKeyLabel('');
      setKeyRegionOrVoice('');
      onNotify('success', res.message || 'המפתח נשמר והופעל מיידית!');
      runLiveKeyVerification().catch(() => {});
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'שמירת המפתח נכשלה.');
    } finally {
      setSavingKey(false);
    }
  };

  const handleToggleApiKeyEnabled = async (item: SuperAdminApiKeyItem) => {
    try {
      const res = await saveSuperAdminApiKey(password, managerCode, {
        id: item.id,
        provider: item.provider,
        label: item.label,
        apiKey: item.apiKey,
        regionOrVoiceId: item.regionOrVoiceId,
        scope: item.scope,
        allowedSystems: item.allowedSystems,
        enabled: !item.enabled,
      });
      setData((prev) => (prev ? { ...prev, apiKeys: res.apiKeys } : prev));
      onNotify('success', !item.enabled ? 'המפתח הופעל.' : 'המפתח הושהה.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'עדכון המפתח נכשל.');
    }
  };

  const handleDeleteApiKey = async (keyId: string) => {
    setDeletingKeyId(keyId);
    try {
      const res = await deleteSuperAdminApiKey(password, managerCode, keyId);
      setData((prev) => (prev ? { ...prev, apiKeys: res.apiKeys } : prev));
      onNotify('success', res.message || 'המפתח הוסר.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'מחיקת המפתח נכשלה.');
    } finally {
      setDeletingKeyId(null);
    }
  };

  const toggleAllowedSystemForKey = (sysNum: string) => {
    setKeyAllowedSystems((prev) =>
      prev.includes(sysNum) ? prev.filter((x) => x !== sysNum) : [...prev, sysNum]
    );
  };

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      onNotify('error', 'לא ניתן להעתיק ללוח.');
    }
  };

  const togglePasswordVisibility = (sysId: string) => {
    setRevealedPasswords((prev) => ({ ...prev, [sysId]: !prev[sysId] }));
  };

  const toggleExtDetail = (compositeKey: string) => {
    setExpandedExtKey((prev) => ({ ...prev, [compositeKey]: !prev[compositeKey] }));
  };

  const renderRoleSpecificSummary = (ext: SuperAdminExtensionDetail) => {
    const rp = ext.roleParams;
    if (!rp) return null;

    if (ext.role === 'receptionist' && rp.receptionist) {
      const r = rp.receptionist;
      return (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">שם ותפקיד המנהל:</span>
            <span className="text-slate-100 font-medium">
              {r.ownerName || 'לא הוגדר'} ({r.ownerTitle || 'מנהל'})
            </span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">סטטוס זמינות המנהל:</span>
            <span className="text-slate-100 font-medium">{r.availabilityStatus || '—'}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">פרטים לאיסוף:</span>
            <span className="text-slate-100 font-medium">{r.collectFields || '—'}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">נוהל פניות דחופות:</span>
            <span className="text-slate-100 font-medium">{r.urgentPolicy || '—'}</span>
          </div>
        </div>
      );
    }

    if (ext.role === 'sales' && rp.sales) {
      const s = rp.sales;
      return (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">סגנון שכנוע ומכירה:</span>
            <span className="text-amber-300 font-medium">{s.persuasionStyle}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">יתרונות בולטים (USP):</span>
            <span className="text-slate-100 font-medium">{s.uniqueSellingPoints || '—'}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">קטלוג מוצרים ומבצע:</span>
            <span className="text-slate-100 font-medium">
              {s.productsCatalog || '—'} {s.currentPromo ? `| מבצע: ${s.currentPromo}` : ''}
            </span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">יעד סגירה:</span>
            <span className="text-slate-100 font-medium">{s.closingGoal || '—'}</span>
          </div>
        </div>
      );
    }

    if (ext.role === 'customer_service' && rp.customer_service) {
      const cs = rp.customer_service;
      return (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">רמת אמפתיה ושירות:</span>
            <span className="text-sky-300 font-medium">{cs.empathyLevel}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">מוצרים ושירותים נתמכים:</span>
            <span className="text-slate-100 font-medium">{cs.supportedServices || '—'}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">מדיניות אחריות והחזרות:</span>
            <span className="text-slate-100 font-medium">{cs.refundWarrantyPolicy || '—'}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">התחייבות SLA והעברה לבכיר:</span>
            <span className="text-slate-100 font-medium">
              {cs.slaPromise || '—'} | {cs.escalationPolicy || '—'}
            </span>
          </div>
        </div>
      );
    }

    if (ext.role === 'voice_collector' && rp.voice_collector) {
      const vc = rp.voice_collector;
      return (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">תוצר ופורמט:</span>
            <span className="text-amber-300 font-medium">
              {vc.documentType === 'article'
                ? 'כתבה'
                : vc.documentType === 'document'
                ? 'מסמך'
                : 'עלון'}{' '}
              ({vc.outputFormat === 'word' ? 'Word' : 'PDF'})
            </span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">פעולה בסיום הקלטה:</span>
            <span className="text-slate-100 font-medium">
              {vc.afterRecordAction === 'goto_ext'
                ? `מעבר לשלוחה ${vc.returnToExt || '/'}`
                : 'ניתוק השיחה'}
            </span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">רשימת תפוצה ותזמון:</span>
            <span className="text-slate-100 font-medium">
              {(vc.recipientEmails || []).length} נמענים |{' '}
              {vc.scheduleEnabled ? `מתוזמן (${vc.scheduleFrequency} ${vc.scheduleTime})` : 'ידני'}
            </span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
            <span className="text-slate-400 block mb-0.5">הוראות כתיבה:</span>
            <span className="text-slate-100 font-medium">{vc.writingInstructions || '—'}</span>
          </div>
        </div>
      );
    }

    const fc = rp.free_chat;
    if (!fc) return null;
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
          <span className="text-slate-400 block mb-0.5">שם הדמות ואופן השיחה:</span>
          <span className="text-slate-100 font-medium">
            {fc.botPersonaName || 'ימות AI'} ({fc.conversationMode})
          </span>
        </div>
        <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
          <span className="text-slate-400 block mb-0.5">רמת סינון תוכן:</span>
          <span className="text-emerald-300 font-medium">
            {fc.contentFilterLevel === 'strict_kosher'
              ? 'שמור ונקי לחלוטין (מותאם לציבור החרדי)'
              : fc.contentFilterLevel === 'family'
              ? 'סינון משפחתי'
              : 'שיחה פתוחה'}
          </span>
        </div>
        <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
          <span className="text-slate-400 block mb-0.5">רקע ואופי הדמות:</span>
          <span className="text-slate-100 font-medium">{fc.personaBackground || '—'}</span>
        </div>
        <div className="p-2.5 rounded-lg bg-[#070A12]/80 border border-slate-800/80">
          <span className="text-slate-400 block mb-0.5">נושאים מועדפים:</span>
          <span className="text-slate-100 font-medium">{fc.favoriteTopics || '—'}</span>
        </div>
      </div>
    );
  };

  if (!data) {
    return (
      <div className="max-w-md mx-auto my-8">
        <div className="glass-card rounded-2xl p-7 border border-amber-500/25 shadow-2xl relative overflow-hidden">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white tracking-tight">
                  כספת בקרה — מנהל מערכת ראשי
                </h2>
                <p className="text-xs text-slate-400">
                  גישה מוגנת באימות כפול (סיסמה + קוד מנהל)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-xs text-slate-400 hover:text-white px-2.5 py-1.5 rounded-lg border border-slate-800 hover:border-slate-700 transition-colors"
            >
              חזרה
            </button>
          </div>

          {authError && (
            <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 font-medium">
              {authError}
            </div>
          )}

          <form onSubmit={handleUnlock} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                סיסמת מנהל
              </label>
              <div className="relative">
                <input
                  type="password"
                  dir="ltr"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="•••••"
                  className="w-full rounded-xl bg-[#070A12] border border-slate-800 focus:border-amber-400/60 px-4 py-3 pr-10 text-sm text-white font-mono tracking-widest focus:outline-none"
                  autoComplete="off"
                />
                <Lock className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                קוד מנהל מורשה
              </label>
              <div className="relative">
                <input
                  type="password"
                  dir="ltr"
                  value={managerCode}
                  onChange={(e) => setManagerCode(e.target.value)}
                  placeholder="•••••••••"
                  className="w-full rounded-xl bg-[#070A12] border border-slate-800 focus:border-amber-400/60 px-4 py-3 pr-10 text-sm text-white font-mono tracking-widest focus:outline-none"
                  autoComplete="off"
                />
                <KeyRound className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-5 rounded-xl bg-gradient-to-l from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-sm shadow-lg shadow-amber-500/15 transition-all cursor-pointer disabled:opacity-50"
            >
              {loading ? 'מאמת הרשאות מנהל...' : 'כניסה למרכז הבקרה הראשי'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const filteredSystems = data.systems.filter((sys: SuperAdminSystemItem) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    return (
      sys.yemotNumber.toLowerCase().includes(q) ||
      sys.name.toLowerCase().includes(q) ||
      sys.extensions.some(
        (e) =>
          e.businessName.toLowerCase().includes(q) ||
          e.roleLabel.toLowerCase().includes(q) ||
          e.ext.toLowerCase().includes(q) ||
          e.greeting.toLowerCase().includes(q)
      )
    );
  });

  const currentGuide = PROVIDER_GUIDES[selectedProvider];
  const savedKeys = data.apiKeys || [];

  return (
    <div className="space-y-6">
      {/* Top Executive Header */}
      <div className="glass-card rounded-2xl p-6 border border-amber-500/30">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold text-white tracking-tight">
                  מרכז שליטה ובקרה ראשי — מערכות ומפתחות קול ודיבור רציף
                </h1>
                <span className="px-2.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/30 text-amber-300 text-xs font-semibold">
                  SUPER ADMIN
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                ניהול כלל מערכות ימות המשיח, סיסמאות, שלוחות וכספת מפתחות API לדיבור רציף וקולות אנושיים בעברית
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleSyncAll}
              disabled={syncingAll}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
            >
              <Sparkles className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
              <span>{syncingAll ? 'מסנכרן מערכות...' : 'סנכרן את כל המערכות לימות'}</span>
            </button>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-200 text-xs font-medium transition-all cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>רענן</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-300 text-xs font-medium transition-all cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>סגור לשונית מנהל</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 mt-6">
          <div className="p-4 rounded-xl bg-[#070A12]/90 border border-slate-800/90">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>מערכות ימות מחוברות</span>
              <Phone className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-2xl font-bold text-white font-mono tabular-nums">
              {data.totalSystems}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#070A12]/90 border border-slate-800/90">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>סה״כ שלוחות צ׳אט מוגדרות</span>
              <Layers className="w-4 h-4 text-sky-400" />
            </div>
            <div className="text-2xl font-bold text-white font-mono tabular-nums">
              {data.totalExtensions}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#070A12]/90 border border-slate-800/90">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>שיחות שבוצעו היום</span>
              <Activity className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-bold text-white font-mono tabular-nums">
              {data.totalCallsToday}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#070A12]/90 border border-slate-800/90">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>מפתחות API פעילים בכספת</span>
              <KeyRound className="w-4 h-4 text-amber-300" />
            </div>
            <div className="text-2xl font-bold text-white font-mono tabular-nums">
              {savedKeys.filter((k) => k.enabled).length}
            </div>
          </div>
        </div>

        {/* Navigation Switcher inside Super-Admin */}
        <div className="flex flex-wrap items-center gap-3 mt-6 pt-5 border-t border-slate-800/80">
          <button
            type="button"
            onClick={() => setActiveVaultTab('systems')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
              activeVaultTab === 'systems'
                ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20'
                : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-800'
            }`}
          >
            <Phone className="w-4 h-4" />
            <span>כלל המערכות והשלוחות ({data.totalSystems})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveVaultTab('apikeys')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
              activeVaultTab === 'apikeys'
                ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20'
                : 'bg-slate-900 text-amber-300 hover:text-amber-200 border border-amber-500/30'
            }`}
          >
            <KeyRound className="w-4 h-4" />
            <span>
              כספת מפתחות API לדיבור רציף וקולות אנושיים בעברית ({savedKeys.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveVaultTab('global_policy')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
              activeVaultTab === 'global_policy'
                ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20'
                : 'bg-slate-900 text-rose-300 hover:text-rose-200 border border-rose-500/30'
            }`}
          >
            <ShieldAlert className="w-4 h-4" />
            <span>
              מדיניות וסינון חובה גלובלי לכל המערכות ({globalPolicyDraft.forcedBlockedTopics.length})
            </span>
          </button>
        </div>
      </div>

      {/* TAB 3: GLOBAL MANDATORY POLICY (ALL SYSTEMS) */}
      {activeVaultTab === 'global_policy' && (
        <form
          onSubmit={handleSaveGlobalPolicyForm}
          className="glass-card rounded-2xl p-6 border border-rose-500/35 space-y-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-rose-400" />
                מדיניות ראשית מחייבת וסינון תוכן גלובלי לכל המערכות
              </h2>
              <p className="text-xs text-slate-300 mt-1">
                כל חסימה או הנחיה שתוגדר כאן חלה אוטומטית על <strong className="text-rose-300">כל המערכות באתר</strong>. מנהלי המערכות יכולים להוסיף חסימות משלהם, אך לעולם לא יוכלו להסיר או לעקוף הגדרות אלו.
              </p>
            </div>
          </div>

          {/* Enforce Strict Kosher Filter */}
          <label className="p-4 rounded-xl bg-[#070A12] border border-slate-800 flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-sm font-bold text-white">
                אכיפת סינון שמור, כשר ונקי כחובה בכל המערכות והשלוחות
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                מונע תכנים לא ראויים, גסויות, אלימות או פגיעה ברגשות בכל המערכות — גם אם מנהל מערכת הגדיר אחרת.
              </p>
            </div>
            <input
              type="checkbox"
              checked={globalPolicyDraft.enforceStrictKosherFilter}
              onChange={(e) =>
                setGlobalPolicyDraft((prev) => ({
                  ...prev,
                  enforceStrictKosherFilter: e.target.checked,
                }))
              }
              className="w-5 h-5 accent-rose-500 rounded cursor-pointer shrink-0"
            />
          </label>

          {/* Forced Blocked Topics */}
          <div className="p-4 rounded-xl bg-[#070A12] border border-slate-800 space-y-3">
            <label className="block text-sm font-bold text-white">
              נושאים אסורים לשיחה בחומרה מוחלטת בכל המערכות (מנהלים לא יכולים להסיר):
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={newGlobalBlockedTopic}
                onChange={(e) => setNewGlobalBlockedTopic(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addGlobalBlockedTopic();
                  }
                }}
                placeholder="הקלד נושא חסום (או רשימה מופרדת בפסיקים, למשל: פוליטיקה, הלוואות בריבית, קללות) ולחץ הוסף..."
                className="flex-1 rounded-xl bg-slate-950 border border-slate-800 focus:border-rose-400/60 px-4 py-2.5 text-xs text-white focus:outline-none"
              />
              <button
                type="button"
                onClick={addGlobalBlockedTopic}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>הוסף חסימת חובה</span>
              </button>
            </div>

            {globalPolicyDraft.forcedBlockedTopics.length > 0 ? (
              <div className="flex flex-wrap gap-2 pt-1">
                {globalPolicyDraft.forcedBlockedTopics.map((topic) => (
                  <span
                    key={topic}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-200 text-xs font-bold"
                  >
                    <Ban className="w-3.5 h-3.5 text-rose-400" />
                    <span>{topic}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setGlobalPolicyDraft((prev) => ({
                          ...prev,
                          forcedBlockedTopics: prev.forcedBlockedTopics.filter((t) => t !== topic),
                        }))
                      }
                      className="text-rose-300 hover:text-white cursor-pointer mr-1"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">לא הוגדרו עדיין נושאים אסורים גלובליים מעבר לסינון המובנה.</p>
            )}
          </div>

          {/* Global System Instructions */}
          <div className="space-y-2">
            <label className="block text-sm font-bold text-white">
              הנחיות-על גלובליות המחייבות כל מערכת וכל נציג (מוזרקות אוטומטית לכל שיחה):
            </label>
            <textarea
              rows={4}
              value={globalPolicyDraft.globalSystemInstructions}
              onChange={(e) =>
                setGlobalPolicyDraft((prev) => ({
                  ...prev,
                  globalSystemInstructions: e.target.value,
                }))
              }
              placeholder="לדוגמה: אסור בשום אופן לתת ייעוץ רפואי או משפטי מחייב. בכל שיחה יש לשמור על לשון נקייה, מכובדת וצנועה."
              className="w-full rounded-xl bg-[#070A12] border border-slate-800 focus:border-amber-400/60 px-4 py-3 text-xs text-white focus:outline-none leading-relaxed"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingGlobalPolicy}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-l from-rose-500 to-amber-500 hover:from-rose-400 hover:to-amber-400 text-slate-950 font-extrabold text-xs shadow-lg cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>
                {savingGlobalPolicy
                  ? 'שומר ומחיל על כלל המערכות...'
                  : 'שמור והחל מדיניות גלובלית מחייבת על כל המערכות'}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 2: API KEYS VAULT & STEP-BY-STEP GUIDES */}
      {activeVaultTab === 'apikeys' && (
        <div className="space-y-6">
          <div className="glass-card rounded-2xl p-6 border border-amber-500/35 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-amber-400" />
                  הוספת מפתח API חדש לדיבור רציף ולקולות אנושיים 100% בעברית
                </h2>
                <p className="text-xs text-slate-300 mt-1">
                  ניתן להגדיר שכל מפתח ישמש את <strong className="text-amber-300">כל המערכות באתר</strong> או רק{' '}
                  <strong className="text-amber-300">מערכות נבחרות</strong> שתסמן ברשימה. לכל סוג מפתח מצורף מדריך מפורט וקישורים ישירים להנפקה.
                </p>
              </div>
            </div>

            {/* Provider Selector Cards */}
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-2.5">
                1. בחר את סוג המפתח והמנוע הקולי שברצונך להוסיף:
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {(Object.keys(PROVIDER_GUIDES) as ApiKeyProviderType[]).map((provKey) => {
                  const g = PROVIDER_GUIDES[provKey];
                  const isSelected = selectedProvider === provKey;
                  return (
                    <div
                      key={provKey}
                      onClick={() => setSelectedProvider(provKey)}
                      className={`p-4 rounded-xl border transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                        isSelected
                          ? 'bg-amber-500/15 border-amber-400 text-white shadow-lg shadow-amber-500/10'
                          : 'bg-[#070A12]/90 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/30 text-amber-300 text-[10px] font-bold">
                            {g.badge}
                          </span>
                          {isSelected && <Check className="w-4 h-4 text-amber-400" />}
                        </div>
                        <div className="text-xs font-extrabold text-white leading-snug">
                          {g.title}
                        </div>
                        <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                          {g.shortDesc}
                        </p>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedProvider(provKey);
                            setShowGuideModal(showGuideModal === provKey ? null : provKey);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-300 hover:text-sky-200 cursor-pointer"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>הוראות הנפקה וקישורים</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Detailed Step-by-Step Guide & Direct Links for Selected Provider */}
            <div className="p-5 rounded-2xl bg-[#070A12] border border-sky-500/30 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-bold text-sky-300">
                  <BookOpen className="w-4 h-4 text-sky-400" />
                  <span>מדריך הנפקת מפתח שלב-אחר-שלב: {currentGuide.title}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {currentGuide.links.map((lnk) => (
                    <a
                      key={lnk.url}
                      href={lnk.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-200 text-xs font-bold transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{lnk.label}</span>
                    </a>
                  ))}
                </div>
              </div>

              <ol className="space-y-2 text-xs text-slate-200 list-decimal list-inside leading-relaxed">
                {currentGuide.steps.map((step, idx) => (
                  <li key={idx} className="pl-2">
                    {step}
                  </li>
                ))}
              </ol>
            </div>

            {/* Add Key Form */}
            <form onSubmit={handleSaveApiKey} className="space-y-4 pt-2">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">
                    2. הדבק כאן את מפתח ה-API שהנפקת:
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={keyValue}
                    onChange={(e) => setKeyValue(e.target.value)}
                    placeholder={currentGuide.keyPlaceholder}
                    className="w-full rounded-xl bg-[#070A12] border border-slate-800 focus:border-amber-400/60 px-4 py-2.5 text-xs text-white font-mono focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">
                    כינוי / הערה למפתח (לזיהוי נח בכספת):
                  </label>
                  <input
                    type="text"
                    value={keyLabel}
                    onChange={(e) => setKeyLabel(e.target.value)}
                    placeholder={`למשל: מפתח ${currentGuide.title.split(' ')[0]} ראשי`}
                    className="w-full rounded-xl bg-[#070A12] border border-slate-800 focus:border-amber-400/60 px-4 py-2.5 text-xs text-white focus:outline-none"
                  />
                </div>
              </div>

              {currentGuide.extraFieldLabel && (
                <div>
                  <label className="block text-xs font-bold text-amber-300 mb-1.5">
                    {currentGuide.extraFieldLabel}:
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={keyRegionOrVoice}
                    onChange={(e) => setKeyRegionOrVoice(e.target.value)}
                    placeholder={currentGuide.extraFieldPlaceholder}
                    className="w-full rounded-xl bg-[#070A12] border border-slate-800 focus:border-amber-400/60 px-4 py-2.5 text-xs text-white font-mono focus:outline-none"
                  />
                </div>
              )}

              {/* System Scope Selector: All Systems vs Selected Systems */}
              <div className="p-4 rounded-xl bg-[#070A12]/90 border border-slate-800 space-y-3">
                <label className="block text-xs font-bold text-slate-200">
                  3. אילו מערכות ישתמשו במפתח זה?
                </label>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-white cursor-pointer">
                    <input
                      type="radio"
                      name="keyScope"
                      checked={keyScope === 'all'}
                      onChange={() => setKeyScope('all')}
                      className="accent-amber-400 cursor-pointer"
                    />
                    <Globe className="w-3.5 h-3.5 text-emerald-400" />
                    <span>כל המערכות באתר (גלובלי לכל המערכות הקיימות והחדשות)</span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs font-bold text-white cursor-pointer">
                    <input
                      type="radio"
                      name="keyScope"
                      checked={keyScope === 'selected'}
                      onChange={() => setKeyScope('selected')}
                      className="accent-amber-400 cursor-pointer"
                    />
                    <CheckSquare className="w-3.5 h-3.5 text-amber-400" />
                    <span>רק מערכות נבחרות שאסמן כעת ברשימה</span>
                  </label>
                </div>

                {keyScope === 'selected' && (
                  <div className="pt-2 border-t border-slate-800/80">
                    <p className="text-[11px] text-slate-400 mb-2">
                      סמן את המערכות המורשות להשתמש במפתח זה:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                      {data.systems.map((sys) => {
                        const checked = keyAllowedSystems.includes(sys.yemotNumber);
                        return (
                          <label
                            key={sys.id}
                            className={`p-2.5 rounded-lg border text-xs flex items-center gap-2.5 cursor-pointer transition-colors ${
                              checked
                                ? 'bg-amber-500/15 border-amber-400/50 text-white'
                                : 'bg-slate-950 border-slate-800 text-slate-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleAllowedSystemForKey(sys.yemotNumber)}
                              className="accent-amber-400 rounded cursor-pointer"
                            />
                            <span dir="ltr" className="font-mono font-bold">
                              {sys.yemotNumber}
                            </span>
                            <span className="text-slate-400 truncate">({sys.name})</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingKey}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-l from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-extrabold text-xs shadow-lg shadow-amber-500/15 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    {savingKey
                      ? 'שומר ומפעיל מפתח...'
                      : 'שמור והפעל מפתח בכספת המנהל הראשי'}
                  </span>
                </button>
              </div>
            </form>
          </div>

          {/* Saved API Keys Table + Live Verification Panel */}
          <div className="glass-card rounded-2xl p-6 border border-slate-800 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  מפתחות API שמורים בכספת ובדיקת תקינות חיה ({savedKeys.length})
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  כל מפתח תקין מאיץ אוטומטית את הקולות האנושיים (59 קולות), תמלול הדיבור והשיחה הרציפה. מפתח ללא יתרה מדולג אוטומטית באפס השהיה.
                </p>
              </div>
              <button
                type="button"
                onClick={() => runLiveKeyVerification()}
                disabled={verifyingKeys}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 text-xs font-extrabold transition-all cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${verifyingKeys ? 'animate-spin' : ''}`} />
                <span>
                  {verifyingKeys
                    ? 'בודק תקינות ומהירות מול שרתי ה-AI...'
                    : 'בדוק תקינות ומהירות חיה של כל המפתחות'}
                </span>
              </button>
            </div>

            {vaultSummary && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-xl bg-gradient-to-l from-emerald-950/40 via-[#070A12] to-amber-950/30 border border-emerald-500/30 text-xs">
                <div className="space-y-1">
                  <div className="font-extrabold text-amber-300">
                    מנועי קול פעילים ({vaultSummary.totalVoicesAvailable} קולות אנושיים):
                  </div>
                  <div className="text-slate-200 leading-relaxed">
                    {vaultSummary.activeTtsEngines.join(' • ')}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="font-extrabold text-emerald-300">
                    מנועי זיהוי דיבור מהירים (מירוץ מקבילי):
                  </div>
                  <div className="text-slate-200 leading-relaxed">
                    {vaultSummary.activeSttEngines.join(' • ')}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="font-extrabold text-sky-300">
                    מנועי מוח ושיחה רציפה פעילים:
                  </div>
                  <div className="text-slate-200 leading-relaxed">
                    {vaultSummary.activeChatEngines.join(' • ')}
                  </div>
                </div>
              </div>
            )}

            {savedKeys.length === 0 ? (
              <div className="p-8 rounded-xl bg-[#070A12]/60 border border-slate-800/80 text-center text-xs text-slate-400">
                טרם נוספו מפתחות מותאמים אישית לכספת. המערכת משתמשת כרגע במנועי ברירת המחדל המובנים.
              </div>
            ) : (
              <div className="space-y-3">
                {savedKeys.map((item) => {
                  const provInfo = PROVIDER_GUIDES[item.provider] || PROVIDER_GUIDES.gemini_live;
                  const revealed = Boolean(revealedApiKeys[item.id]);
                  const maskedKey =
                    item.apiKey.length > 10
                      ? `${item.apiKey.slice(0, 6)}••••••••${item.apiKey.slice(-4)}`
                      : '••••••••';
                  const vStatus = keyVerifications[item.id];

                  return (
                    <div
                      key={item.id}
                      className={`p-4 rounded-xl bg-[#070A12] border flex flex-col gap-3 ${
                        vStatus
                          ? vStatus.ok
                            ? 'border-emerald-500/40'
                            : 'border-amber-500/40'
                          : 'border-slate-800/90'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                                item.enabled
                                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                  : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                              }`}
                            >
                              {item.enabled ? 'מופעל בכספת' : 'מושהה'}
                            </span>
                            <span className="text-sm font-bold text-white">{item.label}</span>
                            <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-amber-300 text-xs">
                              {provInfo.title.split('(')[0].trim()}
                            </span>
                            {item.regionOrVoiceId && (
                              <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/30 text-sky-300 font-mono text-xs">
                                פרמטר: {item.regionOrVoiceId}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                            <span>
                              הרשאת מערכות:{' '}
                              {item.scope === 'all' ? (
                                <strong className="text-emerald-300">כל המערכות באתר</strong>
                              ) : (
                                <strong className="text-amber-300">
                                  מערכות נבחרות בלבד ({item.allowedSystems.join(', ')})
                                </strong>
                              )}
                            </span>
                            <span>•</span>
                            <span>
                              נוסף בתאריך:{' '}
                              {new Date(item.createdAt).toLocaleString('he-IL')}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800">
                            <span dir="ltr" className="text-xs font-mono text-amber-300">
                              {revealed ? item.apiKey : maskedKey}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedApiKeys((prev) => ({
                                  ...prev,
                                  [item.id]: !prev[item.id],
                                }))
                              }
                              className="p-1 text-slate-400 hover:text-white cursor-pointer"
                            >
                              {revealed ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => copyText(item.apiKey, `apikey_${item.id}`)}
                              className="p-1 text-slate-400 hover:text-white cursor-pointer"
                            >
                              {copiedKey === `apikey_${item.id}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleToggleApiKeyEnabled(item)}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 cursor-pointer"
                          >
                            {item.enabled ? 'השהה' : 'הפעל'}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteApiKey(item.id)}
                            disabled={deletingKeyId === item.id}
                            className="p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 cursor-pointer disabled:opacity-50"
                            title="מחק מפתח"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {vStatus && (
                        <div
                          className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                            vStatus.ok
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                              : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                          }`}
                        >
                          <div className="font-bold">
                            {vStatus.ok ? '✓ סטטוס חי: ' : '⚠ אבחון חי: '}
                            {vStatus.statusTextHe}
                          </div>
                          {vStatus.unlockedFeaturesHe && (
                            <div className="text-[11px] text-emerald-300 font-semibold">
                              יכולות שנפתחו: {vStatus.unlockedFeaturesHe}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 1: CONNECTED SYSTEMS LIST & STRICT WHITELIST MANAGEMENT */}
      {activeVaultTab === 'systems' && (
        <>
          {/* Top Whitelist Controls: Search + Open New Authorized System */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <div className="relative flex-1">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="חיפוש לפי מספר מערכת, שם בעל הקו, שם עסק, תפקיד או מספר שלוחה..."
                className="w-full rounded-xl bg-[#070A12] border border-slate-800 focus:border-amber-400/50 px-4 py-3 pr-10 text-sm text-white placeholder:text-slate-500 focus:outline-none"
              />
              <Search className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
            </div>

            <button
              type="button"
              onClick={() => setShowNewSystemForm((prev) => !prev)}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-l from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-extrabold text-xs shadow-lg shadow-amber-500/15 cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{showNewSystemForm ? 'סגור טופס פתיחה' : 'פתח והרשה מערכת חדשה'}</span>
            </button>
          </div>

          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-400/25 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              🔒 <strong>נעילת רישום עצמי פעילה:</strong> רק מערכות שרשומות ומורשות כאן יכולות להתחבר לאתר או להשתמש בקישורי ה-API של השלוחות. הקישור של כל מערכת מוצמד בלעדית למספר שלה וחסום להעתקה למערכת אחרת.
            </span>
          </div>

          {/* Open New Authorized System Form */}
          {showNewSystemForm && (
            <form
              onSubmit={handleCreateAuthorizedSystem}
              className="glass-card rounded-2xl p-6 border border-amber-400/40 space-y-5"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                    <Plus className="w-4 h-4 text-amber-400" />
                    פתיחת הרשאה למערכת ימות המשיח חדשה
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    הזן את פרטי המערכת, קבע האם התפקיד יהיה קבוע ונעול או לבחירת המנהל, ובחר אילו הגדרות לנעול לשינוי.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">
                    מספר מערכת ימות המשיח *
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    required
                    value={newSysNumber}
                    onChange={(e) => setNewSysNumber(e.target.value)}
                    placeholder="0770000000"
                    className="w-full rounded-xl bg-[#070A12] border border-slate-800 px-3.5 py-2.5 text-xs text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">
                    סיסמת ניהול המערכת (לאימות וכניסה לאתר)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={newSysPassword}
                    onChange={(e) => setNewSysPassword(e.target.value)}
                    placeholder="סיסמה בימות המשיח"
                    className="w-full rounded-xl bg-[#070A12] border border-slate-800 px-3.5 py-2.5 text-xs text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">
                    שם המערכת / הלקוח
                  </label>
                  <input
                    type="text"
                    value={newSysName}
                    onChange={(e) => setNewSysName(e.target.value)}
                    placeholder="לדוגמה: מוקד משרד כהן"
                    className="w-full rounded-xl bg-[#070A12] border border-slate-800 px-3.5 py-2.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">
                    שלוחת צ׳אט ראשית
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={newSysChatExt}
                    onChange={(e) => setNewSysChatExt(e.target.value)}
                    placeholder="1"
                    className="w-full rounded-xl bg-[#070A12] border border-slate-800 px-3.5 py-2.5 text-xs text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">
                    שלוחת ניהול טלפוני
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={newSysAdminExt}
                    onChange={(e) => setNewSysAdminExt(e.target.value)}
                    placeholder="2"
                    className="w-full rounded-xl bg-[#070A12] border border-slate-800 px-3.5 py-2.5 text-xs text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">
                    מכסת שיחות יומית
                  </label>
                  <input
                    type="number"
                    min={10}
                    value={newSysDailyLimit}
                    onChange={(e) => setNewSysDailyLimit(Number(e.target.value) || 200)}
                    className="w-full rounded-xl bg-[#070A12] border border-slate-800 px-3.5 py-2.5 text-xs text-white font-mono"
                  />
                </div>
              </div>

              {/* Role Governance on Creation */}
              <div className="p-4 rounded-xl bg-[#070A12] border border-slate-800 space-y-3">
                <label className="block text-xs font-extrabold text-amber-300">
                  הרשאת בחירת תפקיד המערכת:
                </label>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-white cursor-pointer">
                    <input
                      type="radio"
                      name="newSysRoleMode"
                      checked={newSysRoleMode === 'manager_choice'}
                      onChange={() => setNewSysRoleMode('manager_choice')}
                      className="accent-amber-400 cursor-pointer"
                    />
                    <span>השאר לבחירה חופשית של מנהל המערכת</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-amber-300 cursor-pointer">
                    <input
                      type="radio"
                      name="newSysRoleMode"
                      checked={newSysRoleMode === 'locked'}
                      onChange={() => setNewSysRoleMode('locked')}
                      className="accent-amber-400 cursor-pointer"
                    />
                    <span>קבע תפקיד ספציפי ונעול (רק המנהל הראשי יוכל לשנות)</span>
                  </label>
                </div>

                {newSysRoleMode === 'locked' && (
                  <div className="pt-2">
                    <label className="block text-xs text-slate-300 mb-1">
                      בחר את התפקיד הקבוע והנעול עבור מערכת זו:
                    </label>
                    <select
                      value={newSysLockedRole}
                      onChange={(e) => setNewSysLockedRole(e.target.value as RoleType)}
                      className="w-full sm:w-80 rounded-xl bg-slate-950 border border-amber-400/40 px-3.5 py-2 text-xs text-white font-bold"
                    >
                      {DEFAULT_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Locked Fields on Creation */}
              <div className="p-4 rounded-xl bg-[#070A12] border border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-extrabold text-slate-200">
                    הגדרות שיינעלו לשינוי על ידי מנהל המערכת (באתר ובטלפון ישמע &quot;אפשרות זו אינה זמינה&quot;):
                  </label>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        setNewSysLockedFields(Object.keys(LOCKABLE_FIELD_LABELS_HE) as LockableSettingKey[])
                      }
                      className="text-amber-300 hover:underline cursor-pointer"
                    >
                      סמן הכל
                    </button>
                    <span className="text-slate-600">|</span>
                    <button
                      type="button"
                      onClick={() => setNewSysLockedFields([])}
                      className="text-slate-400 hover:underline cursor-pointer"
                    >
                      נקה הכל
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {(Object.keys(LOCKABLE_FIELD_LABELS_HE) as LockableSettingKey[]).map((fKey) => {
                    const isForcedRole = fKey === 'role' && newSysRoleMode === 'locked';
                    const checked = isForcedRole || newSysLockedFields.includes(fKey);
                    return (
                      <label
                        key={fKey}
                        className={`p-2 rounded-lg border text-[11px] flex items-center gap-2 cursor-pointer ${
                          checked
                            ? 'bg-rose-500/15 border-rose-400/40 text-rose-200'
                            : 'bg-slate-950 border-slate-800 text-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={isForcedRole}
                          checked={checked}
                          onChange={() =>
                            setNewSysLockedFields((prev) =>
                              prev.includes(fKey) ? prev.filter((x) => x !== fKey) : [...prev, fKey]
                            )
                          }
                          className="accent-rose-500 rounded cursor-pointer"
                        />
                        <span>{LOCKABLE_FIELD_LABELS_HE[fKey]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <input
                  type="text"
                  value={newSysNotes}
                  onChange={(e) => setNewSysNotes(e.target.value)}
                  placeholder="הערה פנימית למנהל הראשי (אופציונלי)..."
                  className="flex-1 rounded-xl bg-[#070A12] border border-slate-800 px-3.5 py-2.5 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={creatingSystem}
                  className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{creatingSystem ? 'פותח מערכת...' : 'אשר ופתח מערכת חדשה'}</span>
                </button>
              </div>
            </form>
          )}

          <div className="space-y-4">
            {filteredSystems.map((sys) => {
              const isExpanded = expandedSystemId === sys.id;
              const isGovOpen = openGovSysId === sys.id;
              const passRevealed = Boolean(revealedPasswords[sys.id]);
              const govDraft = govDrafts[sys.id] || {
                authorized: sys.governance?.authorized !== false,
                roleMode: sys.governance?.roleMode || 'manager_choice',
                lockedRole: sys.governance?.lockedRole || 'receptionist',
                lockedFields: sys.governance?.lockedFields || [],
                notes: sys.governance?.notes || '',
              };
              const isAuthorized = sys.governance?.authorized !== false;
              const lockedCount = (sys.governance?.lockedFields || []).length;

              return (
                <div
                  key={sys.id}
                  className={`glass-card rounded-2xl border overflow-hidden transition-all ${
                    isAuthorized ? 'border-slate-800/90' : 'border-rose-500/45 opacity-90'
                  }`}
                >
                  {/* System Header Bar */}
                  <div className="p-5 bg-slate-950/60 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div className="w-11 h-11 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-300 font-mono font-bold text-sm">
                        {sys.totalExtensions}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            dir="ltr"
                            className="text-lg font-bold font-mono text-white tracking-wider tabular-nums"
                          >
                            {sys.yemotNumber}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(sys.yemotNumber, `num_${sys.id}`)}
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white border border-slate-800 transition-colors cursor-pointer"
                            title="העתק מספר מערכת"
                          >
                            {copiedKey === `num_${sys.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <span className="text-sm font-semibold text-amber-300/90">
                            • {sys.name}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              isAuthorized
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                            }`}
                          >
                            {isAuthorized ? 'מורשה ופעיל' : 'מושעה / חסום'}
                          </span>
                          {sys.governance?.roleMode === 'locked' && sys.governance?.lockedRole && (
                            <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[11px] font-bold">
                              תפקיד נעול: {DEFAULT_PRESETS.find((p) => p.id === sys.governance?.lockedRole)?.label || sys.governance.lockedRole}
                            </span>
                          )}
                          {lockedCount > 0 && (
                            <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-200 text-[11px] font-bold">
                              {lockedCount} נעילות מנהל ראשי
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 mt-1">
                          <span>
                            שלוחת צ׳אט ראשית:{' '}
                            <strong className="text-slate-200 font-mono">
                              {sys.yemotChatExt === 'main' ? 'ראשית' : sys.yemotChatExt}
                            </strong>
                          </span>
                          <span>
                            שלוחת ניהול טלפוני:{' '}
                            <strong className="text-slate-200 font-mono">
                              {sys.yemotAdminExt || 'לא הוגדרה'}
                            </strong>
                          </span>
                          <span>
                            שיחות היום:{' '}
                            <strong className="text-emerald-300 font-mono tabular-nums">
                              {sys.callsToday} / {sys.dailyCallLimit}
                            </strong>
                          </span>
                          <span>
                            מתקשרים בזיכרון:{' '}
                            <strong className="text-sky-300 font-mono tabular-nums">
                              {sys.totalCallersInMemory}
                            </strong>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Credentials & Quick Actions */}
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#070A12] border border-slate-800">
                        <span className="text-xs text-slate-400">סיסמה:</span>
                        <span
                          dir="ltr"
                          className="text-xs font-mono font-bold text-amber-300 tracking-wider px-1"
                        >
                          {passRevealed ? sys.yemotPassword || '—' : '••••••••'}
                        </span>
                        <button
                          type="button"
                          onClick={() => togglePasswordVisibility(sys.id)}
                          className="p-1 text-slate-400 hover:text-white cursor-pointer"
                          title={passRevealed ? 'הסתר סיסמה' : 'הצג סיסמה'}
                        >
                          {passRevealed ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {sys.yemotPassword && (
                          <button
                            type="button"
                            onClick={() => copyText(sys.yemotPassword, `pass_${sys.id}`)}
                            className="p-1 text-slate-400 hover:text-white cursor-pointer"
                            title="העתק סיסמה"
                          >
                            {copiedKey === `pass_${sys.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      {sys.yemotPassword && (
                        <button
                          type="button"
                          onClick={() => onImpersonateSystem(sys.yemotNumber, sys.yemotPassword)}
                          className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-all cursor-pointer"
                        >
                          <LogIn className="w-3.5 h-3.5" />
                          <span>התחבר</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setOpenGovSysId(isGovOpen ? null : sys.id)}
                        className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                          isGovOpen
                            ? 'bg-rose-500/20 border-rose-400/50 text-rose-200'
                            : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-rose-300'
                        }`}
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>הרשאות ונעילות</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setExpandedSystemId(isExpanded ? null : sys.id)}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 text-xs font-medium cursor-pointer"
                      >
                        <span>פירוט שלוחות ({sys.extensions.length})</span>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Per-System Governance, Role Lock, Setting Locks & Bound Anti-Clone Panel */}
                  {isGovOpen && (
                    <div className="p-5 bg-[#070A12] border-b border-rose-500/25 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="text-sm font-extrabold text-white flex items-center gap-2">
                          <Lock className="w-4 h-4 text-rose-400" />
                          <span>שליטת מנהל ראשי במערכת {sys.yemotNumber}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const nextAuth = !govDraft.authorized;
                              const updated = { ...govDraft, authorized: nextAuth };
                              setGovDrafts((prev) => ({ ...prev, [sys.id]: updated }));
                              handleSaveSystemGovernance(sys.id, updated);
                            }}
                            disabled={savingGovSysId === sys.id}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border ${
                              govDraft.authorized
                                ? 'bg-amber-500/15 border-amber-400/40 text-amber-200 hover:bg-amber-500/25'
                                : 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/30'
                            }`}
                          >
                            {govDraft.authorized ? 'השעה גישת מערכת זו' : 'אשר והפעל מערכת זו'}
                          </button>

                          {confirmDeleteSysId === sys.id ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={deletingSysId === sys.id}
                                onClick={() => handleDeleteAuthorizedSystem(sys.id)}
                                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                              >
                                {deletingSysId === sys.id ? 'מוחק...' : 'אשר הסרה סופית'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSysId(null)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs cursor-pointer"
                              >
                                ביטול
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSysId(sys.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-bold cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>הסר מערכת</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Bound Anti-Cloning Links */}
                      <div className="p-3 rounded-xl bg-slate-950 border border-cyan-500/25 space-y-1.5 text-xs">
                        <div className="font-bold text-cyan-300">
                          קישורי API מאובטחים הצמודים בלעדית למספר מערכת זו (חסום להעתקה למערכת אחרת):
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 font-mono text-[11px]" dir="ltr">
                          <div className="p-2 rounded bg-black/50 text-emerald-300 truncate">
                            Chat: {sys.chatApiLink || '—'}
                          </div>
                          <div className="p-2 rounded bg-black/50 text-amber-300 truncate">
                            Admin: {sys.adminApiLink || '—'}
                          </div>
                        </div>
                      </div>

                      {/* Role Mode & Locked Role */}
                      <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                        <div className="text-xs font-bold text-amber-300">
                          הגדרת תפקיד המערכת ({sys.yemotNumber}):
                        </div>
                        <div className="flex flex-wrap items-center gap-4">
                          <label className="inline-flex items-center gap-2 text-xs text-white cursor-pointer">
                            <input
                              type="radio"
                              name={`gov_rolemode_${sys.id}`}
                              checked={govDraft.roleMode === 'manager_choice'}
                              onChange={() =>
                                setGovDrafts((prev) => ({
                                  ...prev,
                                  [sys.id]: {
                                    ...govDraft,
                                    roleMode: 'manager_choice',
                                    lockedFields: govDraft.lockedFields.filter((f) => f !== 'role'),
                                  },
                                }))
                              }
                              className="accent-amber-400 cursor-pointer"
                            />
                            <span>לבחירת המנהל</span>
                          </label>
                          <label className="inline-flex items-center gap-2 text-xs text-amber-300 font-bold cursor-pointer">
                            <input
                              type="radio"
                              name={`gov_rolemode_${sys.id}`}
                              checked={govDraft.roleMode === 'locked'}
                              onChange={() =>
                                setGovDrafts((prev) => ({
                                  ...prev,
                                  [sys.id]: {
                                    ...govDraft,
                                    roleMode: 'locked',
                                    lockedFields: Array.from(
                                      new Set<LockableSettingKey>([...govDraft.lockedFields, 'role'])
                                    ),
                                  },
                                }))
                              }
                              className="accent-amber-400 cursor-pointer"
                            />
                            <span>קבוע ונעול — רק אני יכול לשנות</span>
                          </label>
                          {govDraft.roleMode === 'locked' && (
                            <select
                              value={govDraft.lockedRole || 'receptionist'}
                              onChange={(e) =>
                                setGovDrafts((prev) => ({
                                  ...prev,
                                  [sys.id]: {
                                    ...govDraft,
                                    lockedRole: e.target.value as RoleType,
                                  },
                                }))
                              }
                              className="rounded-lg bg-slate-900 border border-amber-400/40 px-3 py-1.5 text-xs text-white font-bold"
                            >
                              {DEFAULT_PRESETS.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.label}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </div>

                      {/* Locked Settings Matrix */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-200">
                            סמן הגדרות שהמנהל של מערכת זו לא יוכל לשנות (ננעלות באתר ובמענה הטלפוני):
                          </span>
                          <div className="flex items-center gap-2 text-[11px]">
                            <button
                              type="button"
                              onClick={() =>
                                setGovDrafts((prev) => ({
                                  ...prev,
                                  [sys.id]: {
                                    ...govDraft,
                                    lockedFields: Object.keys(LOCKABLE_FIELD_LABELS_HE) as LockableSettingKey[],
                                  },
                                }))
                              }
                              className="text-rose-300 hover:underline cursor-pointer"
                            >
                              נעל הכל
                            </button>
                            <span className="text-slate-600">|</span>
                            <button
                              type="button"
                              onClick={() =>
                                setGovDrafts((prev) => ({
                                  ...prev,
                                  [sys.id]: {
                                    ...govDraft,
                                    lockedFields: govDraft.roleMode === 'locked' ? ['role'] : [],
                                  },
                                }))
                              }
                              className="text-emerald-300 hover:underline cursor-pointer"
                            >
                              שחרר הכל
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                          {(Object.keys(LOCKABLE_FIELD_LABELS_HE) as LockableSettingKey[]).map((fKey) => {
                            const forced = fKey === 'role' && govDraft.roleMode === 'locked';
                            const checked = forced || govDraft.lockedFields.includes(fKey);
                            return (
                              <label
                                key={fKey}
                                className={`p-2 rounded-lg border text-[11px] flex items-center gap-2 cursor-pointer ${
                                  checked
                                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                                    : 'bg-slate-950 border-slate-800 text-slate-300'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  disabled={forced}
                                  checked={checked}
                                  onChange={() => {
                                    const next = checked
                                      ? govDraft.lockedFields.filter((x) => x !== fKey)
                                      : [...govDraft.lockedFields, fKey];
                                    setGovDrafts((prev) => ({
                                      ...prev,
                                      [sys.id]: { ...govDraft, lockedFields: next },
                                    }));
                                  }}
                                  className="accent-rose-500 rounded cursor-pointer"
                                />
                                <span className="inline-flex items-center gap-1">
                                  {checked ? (
                                    <Lock className="w-3 h-3 text-rose-400 shrink-0" />
                                  ) : (
                                    <Unlock className="w-3 h-3 text-slate-500 shrink-0" />
                                  )}
                                  {LOCKABLE_FIELD_LABELS_HE[fKey]}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
                        <input
                          type="text"
                          value={govDraft.notes || ''}
                          onChange={(e) =>
                            setGovDrafts((prev) => ({
                              ...prev,
                              [sys.id]: { ...govDraft, notes: e.target.value },
                            }))
                          }
                          placeholder="הערה פנימית למערכת זו..."
                          className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3.5 py-2 text-xs text-white"
                        />
                        <button
                          type="button"
                          disabled={savingGovSysId === sys.id}
                          onClick={() => handleSaveSystemGovernance(sys.id)}
                          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-l from-rose-500 to-amber-500 hover:from-rose-400 hover:to-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>
                            {savingGovSysId === sys.id
                              ? 'שומר נעילות...'
                              : 'שמור הרשאות ונעילות למערכת זו'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Expanded Extensions Breakdown */}
                  {isExpanded && (
                    <div className="p-5 space-y-4 bg-[#070A12]/50">
                      {sys.extensions.map((ext) => {
                        const compKey = `${sys.id}_${ext.ext}`;
                        const extMoreOpen = Boolean(expandedExtKey[compKey]);

                        return (
                          <div
                            key={compKey}
                            className="rounded-xl bg-slate-950/90 border border-slate-800/90 p-4 space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span className="px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-400/30 text-sky-300 font-mono text-xs font-bold">
                                  {ext.ext === 'main' ? 'שלוחה ראשית' : `שלוחה ${ext.ext}`}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-xs font-semibold ${
                                    ext.enabled
                                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                      : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                                  }`}
                                >
                                  {ext.enabled ? 'פעיל' : 'כבוי'}
                                </span>
                                <span className="px-2.5 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-amber-300 text-xs font-semibold">
                                  תפקיד: {ext.roleLabel}
                                </span>
                                <span className="px-2.5 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-slate-300 text-xs">
                                  סגנון: {ext.styleLabel}
                                </span>
                                {ext.businessName && (
                                  <span className="text-xs text-slate-200 font-semibold">
                                    • עסק: {ext.businessName}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-2">
                                <span className="text-xs text-slate-400">
                                  מתקשרים בזיכרון שלוחה:{' '}
                                  <strong className="text-white font-mono">
                                    {ext.memoryCallersCount}
                                  </strong>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => toggleExtDetail(compKey)}
                                  className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 flex items-center gap-1 cursor-pointer"
                                >
                                  <span>{extMoreOpen ? 'הסתר הגדרות עומק' : 'כל ההגדרות בשלוחה'}</span>
                                  {extMoreOpen ? (
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>

                            {/* Voice & Greeting Row */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                              <div className="p-2.5 rounded-lg bg-[#070A12] border border-slate-800/80 flex items-center gap-2">
                                <Volume2 className="w-4 h-4 text-sky-400 shrink-0" />
                                <div className="truncate">
                                  <span className="text-slate-400 block">קול ומהירות:</span>
                                  <span className="text-slate-100 font-medium">
                                    {ext.voiceLabel} (x{ext.speakingRate})
                                  </span>
                                </div>
                              </div>

                              <div className="p-2.5 rounded-lg bg-[#070A12] border border-slate-800/80">
                                <span className="text-slate-400 block">הודעת פתיחה בשלוחה:</span>
                                <span className="text-slate-100 font-medium">{ext.greeting || '—'}</span>
                              </div>

                              <div className="p-2.5 rounded-lg bg-[#070A12] border border-slate-800/80">
                                <span className="text-slate-400 block">מצב שיחה וכלים:</span>
                                <span className="text-slate-100 font-medium">
                                  {ext.handsFreeMode
                                    ? `דיבור רציף (${ext.handsFreeAutoStopSec} שנ׳)`
                                    : 'לחיצה על # בסיום'}{' '}
                                  | התפרצות חיה: {ext.instantBargeIn !== false ? 'פעיל' : 'כבוי'}
                                </span>
                              </div>
                            </div>

                            {renderRoleSpecificSummary(ext)}

                            {extMoreOpen && (
                              <div className="pt-3 border-t border-slate-800/80 space-y-3 text-xs">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                  <div className="p-3 rounded-lg bg-[#070A12] border border-slate-800/80">
                                    <span className="text-slate-400 block mb-1 font-semibold">
                                      מידע על העסק (Business Info):
                                    </span>
                                    <p className="text-slate-200 whitespace-pre-wrap">
                                      {ext.businessInfo || 'לא הוזן מידע עסקי ספציפי'}
                                    </p>
                                  </div>

                                  <div className="p-3 rounded-lg bg-[#070A12] border border-slate-800/80">
                                    <span className="text-slate-400 block mb-1 font-semibold">
                                      הוראות מיוחדות לבוט (Custom Instructions):
                                    </span>
                                    <p className="text-slate-200 whitespace-pre-wrap">
                                      {ext.customInstructions || 'לא הוזנו הוראות מיוחדות'}
                                    </p>
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                  <div className="p-2.5 rounded-lg bg-[#070A12] border border-slate-800/80">
                                    <span className="text-slate-400 block">הגבלת נושאים:</span>
                                    <span className="text-slate-200">
                                      מצב: {ext.topicsMode} |{' '}
                                      {ext.topics.length > 0 ? ext.topics.join(', ') : 'ללא הגבלה'}
                                    </span>
                                  </div>

                                  <div className="p-2.5 rounded-lg bg-[#070A12] border border-slate-800/80">
                                    <span className="text-slate-400 block">בקרת גישה למספרים:</span>
                                    <span className="text-slate-200">
                                      מצב: {ext.accessMode} (
                                      {ext.accessNumbers.length > 0
                                        ? ext.accessNumbers.join(', ')
                                        : 'פתוח לכולם'}
                                      )
                                    </span>
                                  </div>

                                  <div className="p-2.5 rounded-lg bg-[#070A12] border border-slate-800/80">
                                    <span className="text-slate-400 block">קישור API ישיר לשלוחה:</span>
                                    <span
                                      dir="ltr"
                                      className="text-sky-300 font-mono text-[11px] break-all"
                                    >
                                      {ext.apiLink}
                                    </span>
                                  </div>
                                </div>

                                {ext.memoryCallers.length > 0 && (
                                  <div className="p-3 rounded-lg bg-[#070A12] border border-slate-800/80">
                                    <span className="text-slate-400 block mb-1.5 font-semibold">
                                      מספרי טלפון שמורים בזיכרון שלוחה זו ({ext.memoryCallersCount}):
                                    </span>
                                    <div className="flex flex-wrap gap-1.5">
                                      {ext.memoryCallers.map((phone) => (
                                        <span
                                          key={phone}
                                          dir="ltr"
                                          className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300 font-mono text-[11px]"
                                        >
                                          {phone}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-1">
                        <div className="flex items-center gap-2">
                          <Terminal className="w-3.5 h-3.5 text-slate-500" />
                          <span>כתובת ניהול טלפוני:</span>
                          <span dir="ltr" className="font-mono text-slate-400">
                            {sys.adminApiLink}
                          </span>
                        </div>
                        {sys.yemotSyncedAt && (
                          <span>
                            סנכרון אחרון לימות:{' '}
                            {new Date(sys.yemotSyncedAt).toLocaleString('he-IL')}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
