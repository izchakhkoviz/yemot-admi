export type RoleType = 'customer_service' | 'sales' | 'free_chat' | 'receptionist' | 'voice_collector';
export type StyleType = 'warm' | 'formal' | 'brief' | 'humorous' | 'calm' | 'energetic';
export type TopicsMode = 'all' | 'allowed' | 'blocked';
export type AccessMode = 'all' | 'whitelist' | 'blacklist';

export interface DaySchedule {
  open: boolean;
  from: string;
  to: string;
}

export interface ScheduleConfig {
  enabled: boolean;
  tz: string;
  days: DaySchedule[];
}

export interface AccessConfig {
  mode: AccessMode;
  numbers: string[];
}

export interface ToolsConfig {
  email: boolean;
  images: boolean;
  songs: boolean;
  videos: boolean;
  documents: boolean;
}

export type VoiceProviderPreference = 'auto' | 'elevenlabs' | 'google' | 'openai' | 'azure';
export type VoiceExpressivenessLevel = 'natural' | 'expressive' | 'broadcast';

export interface VoiceConfig {
  name: string;
  speakingRate: number;
  provider?: VoiceProviderPreference;
  expressiveness?: VoiceExpressivenessLevel;
}

export interface VaultCapabilitiesSummary {
  activeKeyCount: number;
  activeProviders: ApiKeyProviderType[];
  totalVoicesAvailable: number;
  elevenLabsActive: boolean;
  groqActive: boolean;
  openRouterActive: boolean;
  openAiActive: boolean;
  azureActive: boolean;
  googleTtsActive: boolean;
  activeTtsEngines: string[];
  activeSttEngines: string[];
  activeChatEngines: string[];
}

export interface VaultKeyVerificationResult {
  id: string;
  provider: ApiKeyProviderType;
  label: string;
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  statusTextHe: string;
  unlockedFeaturesHe: string;
}

export interface ReceptionistRoleParams {
  ownerName: string;
  ownerTitle: string;
  availabilityStatus: string;
  collectFields: string;
  faqAnswers: string;
  urgentPolicy: string;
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

export interface RoleSpecificParams {
  receptionist: ReceptionistRoleParams;
  sales: SalesRoleParams;
  customer_service: CustomerServiceRoleParams;
  free_chat: FreeChatRoleParams;
  voice_collector: VoiceCollectorRoleParams;
}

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

export interface GeneratedPublication {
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

export interface TenantConfig {
  enabled: boolean;
  role: RoleType;
  businessName: string;
  businessInfo: string;
  customInstructions: string;
  roleParams: RoleSpecificParams;
  greeting: string;
  goodbye: string;
  consentMessage: string;
  style: StyleType;
  topicsMode: TopicsMode;
  topics: string[];
  offTopicReply: string;
  deniedMessage: string;
  closedMessage: string;
  useNikud: boolean;
  maxMinutes: number;
  access: AccessConfig;
  schedule: ScheduleConfig;
  tools: ToolsConfig;
  voice: VoiceConfig;
  yemotChatExt?: string;
  yemotAdminExt?: string;
  autoSyncYemot?: boolean;
  handsFreeMode?: boolean;
  handsFreeAutoStopSec?: number;
  instantBargeIn?: boolean;
  notificationEmail?: string;
  ownerPhones?: string[];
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

export interface ExtensionSummary {
  ext: string;
  role: RoleType;
  businessName: string;
  voiceName: string;
  enabled: boolean;
  greeting: string;
  memoryCallersCount: number;
}

export interface TenantStatus {
  id: string;
  name: string;
  yemotNumberSet: boolean;
  yemotPasswordSet: boolean;
  brevoKeySet: boolean;
  mailFrom: string | null;
  callsToday: number | null;
  dailyCallLimit: number;
  yemotChatExt?: string;
  yemotAdminExt?: string;
  adminSystemNumber?: string;
  adminSystemPasswordSet?: boolean;
  collectedRecordingsCount?: number;
  publicationsCount?: number;
  yemotSyncedAt?: string | null;
  activeExt?: string;
  extensions?: ExtensionSummary[];
  memoryCallersCount?: number;
  memoryCallers?: string[];
  inquiriesCount?: number;
  inquiries?: InquiryRecord[];
  vaultCapabilities?: VaultCapabilitiesSummary;
  governance?: TenantGovernance;
  globalPolicy?: GlobalSuperAdminPolicy;
  chatApiLink?: string;
  adminApiLink?: string;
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

export const LOCKABLE_FIELD_LABELS_HE: Record<LockableSettingKey, string> = {
  enabled: 'הפעלה / השהיית המערכת',
  role: 'תפקיד הבוט (נציג / מזכיר / מכירות / שיחה)',
  roleParams: 'פרמטרים ייעודיים לתפקיד',
  businessInfo: 'שם עסק, מידע והנחיות',
  style: 'סגנון דיבור',
  voice: 'קול הנציג, מהירות, מנוע וניקוד',
  messages: 'משפטי פתיחה, סיום וגילוי נאות',
  topics: 'הגבלת וסינון נושאי שיחה',
  access: 'רשימות חסימה / הרשאות מתקשרים',
  schedule: 'לוח זמנים ושעות פעילות',
  tools: 'כלים חכמים (מייל, תמונות, שירים, סרטונים, קבצים)',
  handsFree: 'דיבור רציף והתפרצות חיה (Barge-In)',
  maxMinutes: 'הגבלת אורך שיחה מקסימלי',
  ownerPhones: 'מספרי טלפון ואימייל של המנהל',
  extensions: 'הוספה / עריכה / מחיקת שלוחות',
  secrets: 'סיסמת מערכת ומפתחות חיבור',
};

export interface TenantGovernance {
  authorized: boolean;
  roleMode: 'manager_choice' | 'locked';
  lockedRole?: RoleType;
  lockedFields: LockableSettingKey[];
  notes?: string;
  createdBySuperAdminAt?: string;
}

export interface GlobalSuperAdminPolicy {
  forcedBlockedTopics: string[];
  globalSystemInstructions: string;
  enforceStrictKosherFilter: boolean;
  updatedAt?: string;
}

export interface VoiceOption {
  name: string;
  label: string;
  category?:
    | 'elevenlabs_male'
    | 'elevenlabs_female'
    | 'studio_male_a'
    | 'studio_male_b'
    | 'studio_female_a'
    | 'studio_female_b'
    | 'openai_azure';
}

export interface PresetOption {
  id: RoleType;
  label: string;
}

export interface TenantOptions {
  presets: PresetOption[];
  styles: StyleType[];
  voices: VoiceOption[];
  vaultCapabilities?: VaultCapabilitiesSummary;
}

export interface SecretsPayload {
  yemotNumber?: string;
  yemotPassword?: string;
  brevoApiKey?: string;
  mailFrom?: string;
}

export interface YemotAutoSetupResponse {
  ok: boolean;
  chatExt: string;
  adminExt?: string;
  adminSystemNumber?: string;
  adminSystemPasswordSet?: boolean;
  apiLink: string;
  message: string;
}

export interface NotificationMessage {
  id: string;
  type: 'success' | 'error';
  text: string;
}

export const DEFAULT_PRESETS: PresetOption[] = [
  { id: 'customer_service', label: 'נציג שירות לקוחות' },
  { id: 'sales', label: 'נציג מכירות' },
  { id: 'free_chat', label: 'שיחה חופשית' },
  { id: 'receptionist', label: 'פקיד קבלה / מזכירות' },
  { id: 'voice_collector', label: 'קליטת הקלטות והפקת עלונים ומסמכים' },
];

export const STYLE_LABELS: Record<StyleType, { label: string; description: string }> = {
  warm: { label: 'חם וידידותי', description: 'חם, ידידותי וקליל, כמו שיחה עם אדם נחמד' },
  formal: { label: 'מקצועי ומנומס', description: 'מקצועי ומנומס, בלשון מכובדת, בלי סלנג' },
  brief: { label: 'קצר וענייני', description: 'קצר וענייני מאוד. משפט או שניים לכל תשובה' },
  humorous: { label: 'הומוריסטי', description: 'עם חוש הומור עדין, בלי להגזים ובלי לפגוע' },
  calm: { label: 'רגוע וסבלני', description: 'רגוע, איטי וסבלני, מתאים למבוגרים או לחוצים' },
  energetic: { label: 'אנרגטי ונלהב', description: 'אנרגטי ונלהב, עם חיוך בקול' },
};

export const DAY_NAMES_HE = [
  'יום ראשון',
  'יום שני',
  'יום שלישי',
  'יום רביעי',
  'יום חמישי',
  'יום שישי',
  'יום שבת',
];

export const DEFAULT_VOICES: VoiceOption[] = [
  // קולות פרימיום אנושיים — ElevenLabs Human V3 (גברים)
  { name: 'he-IL-ElevenLabs-Adam', label: 'אילבן-לאבס אדם (Adam V3) — גבר ישראלי אנושי פרימיום, עמוק, סמכותי ורדיופוני', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-Roger', label: 'אילבן-לאבס רוג׳ר (Roger V3) — גבר ישראלי אנושי פרימיום, נינוח, חם וטבעי', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-Charlie', label: 'אילבן-לאבס צ׳ארלי (Charlie V3) — גבר ישראלי אנושי פרימיום, אנרגטי, בטוח וזורם', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-George', label: 'אילבן-לאבס ג׳ורג׳ (George V3) — גבר ישראלי אנושי פרימיום, חם, מרתק ומעורר אמון', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-Callum', label: 'אילבן-לאבס קאלום (Callum V3) — גבר ישראלי אנושי פרימיום, כריזמטי, עשיר וייחודי', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-Liam', label: 'אילבן-לאבס ליאם (Liam V3) — גבר ישראלי אנושי פרימיום, צעיר, דינמי ושירותי', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-Will', label: 'אילבן-לאבס וויל (Will V3) — גבר ישראלי אנושי פרימיום, ידידותי, אופטימי ונעים', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-Eric', label: 'אילבן-לאבס אריק (Eric V3) — גבר ישראלי אנושי פרימיום, חלק, אמין ומקצועי', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-Chris', label: 'אילבן-לאבס כריס (Chris V3) — גבר ישראלי אנושי פרימיום, בגובה העיניים, לבבי וטבעי', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-Brian', label: 'אילבן-לאבס בריאן (Brian V3) — גבר ישראלי אנושי פרימיום, בריטון עמוק, מהדהד ומרגיע', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-Daniel', label: 'אילבן-לאבס דניאל (Daniel V3) — גבר ישראלי אנושי פרימיום, קרייני, רשמי, חד ורהוט', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-Bill', label: 'אילבן-לאבס ביל (Bill V3) — גבר ישראלי אנושי פרימיום, בוגר, חכם, שקול ומכובד', category: 'elevenlabs_male' },
  { name: 'he-IL-ElevenLabs-Harry', label: 'אילבן-לאבס הארי (Harry V3) — גבר ישראלי אנושי פרימיום, נמרץ, חד ומשכנע', category: 'elevenlabs_male' },
  // קולות פרימיום אנושיים — ElevenLabs Human V3 (נשים)
  { name: 'he-IL-ElevenLabs-Sarah', label: 'אילבן-לאבס שרה (Sarah V3) — אישה ישראלית אנושית פרימיום, בוגרת, מקצועית ומעוררת ביטחון', category: 'elevenlabs_female' },
  { name: 'he-IL-ElevenLabs-Laura', label: 'אילבן-לאבס לורה (Laura V3) — אישה ישראלית אנושית פרימיום, חייכנית, לבבית ונעימה', category: 'elevenlabs_female' },
  { name: 'he-IL-ElevenLabs-Alice', label: 'אילבן-לאבס אליס (Alice V3) — אישה ישראלית אנושית פרימיום, בהירה, רהוטה וייצוגית', category: 'elevenlabs_female' },
  { name: 'he-IL-ElevenLabs-Matilda', label: 'אילבן-לאבס מתילדה (Matilda V3) — אישה ישראלית אנושית פרימיום, עסקית, מדויקת ומכובדת', category: 'elevenlabs_female' },
  { name: 'he-IL-ElevenLabs-Jessica', label: 'אילבן-לאבס ג׳סיקה (Jessica V3) — אישה ישראלית אנושית פרימיום, צעירה, חמה וקלילה', category: 'elevenlabs_female' },
  { name: 'he-IL-ElevenLabs-Bella', label: 'אילבן-לאבס בלה (Bella V3) — אישה ישראלית אנושית פרימיום, שירותית, קשובה ואמפתית', category: 'elevenlabs_female' },
  { name: 'he-IL-ElevenLabs-Lily', label: 'אילבן-לאבס לילי (Lily V3) — אישה ישראלית אנושית פרימיום, רגועה, עדינה ומרגיעה', category: 'elevenlabs_female' },
  { name: 'he-IL-ElevenLabs-River', label: 'אילבן-לאבס ריבר (River V3) — קול ישראלי אנושי פרימיום, נינוח, שליו ומאוזן', category: 'elevenlabs_female' },
  // קולות גברים אנושיים — גוגל סטודיו (קבוצה א: עמוקים, סמכותיים ועסקיים)
  { name: 'he-IL-Chirp3-HD-Charon', label: 'גוגל סטודיו אברי (Charon) — גבר ישראלי אנושי, עמוק, סמכותי ורדיופוני', category: 'studio_male_a' },
  { name: 'he-IL-Chirp3-HD-Orus', label: 'גוגל סטודיו אורן (Orus) — גבר ישראלי אנושי, עסקי, בטוח ומדויק', category: 'studio_male_a' },
  { name: 'he-IL-Chirp3-HD-Algieba', label: 'גוגל סטודיו אלון (Algieba) — גבר ישראלי אנושי, בריטון חם, רגוע ומרשים', category: 'studio_male_a' },
  { name: 'he-IL-Chirp3-HD-Fenrir', label: 'גוגל סטודיו דניאל (Fenrir) — גבר ישראלי אנושי, כריזמטי, נמרץ ומשכנע', category: 'studio_male_a' },
  { name: 'he-IL-Chirp3-HD-Iapetus', label: 'גוגל סטודיו יואב (Iapetus) — גבר ישראלי אנושי, שקול, מכובד וייצוגי', category: 'studio_male_a' },
  { name: 'he-IL-Chirp3-HD-Algenib', label: 'גוגל סטודיו איתן (Algenib) — גבר ישראלי אנושי, סמכותי, חד וברור', category: 'studio_male_a' },
  { name: 'he-IL-Chirp3-HD-Sadaltager', label: 'גוגל סטודיו מאיר (Sadaltager) — גבר ישראלי אנושי, בוגר, חכם ומרגיע', category: 'studio_male_a' },
  { name: 'he-IL-Chirp3-HD-Rasalgethi', label: 'גוגל סטודיו דורון (Rasalgethi) — גבר ישראלי אנושי, רהוט, עמוק ורשמי', category: 'studio_male_a' },
  { name: 'he-IL-Chirp3-HD-Gacrux', label: 'גוגל סטודיו אייל (Gacrux) — גבר ישראלי אנושי, בשל, יציב ומקצועי', category: 'studio_male_b' },
  // קולות גברים אנושיים — גוגל סטודיו (קבוצה ב: שיחתיים, לבביים ודינמיים)
  { name: 'he-IL-Chirp3-HD-Puck', label: 'גוגל סטודיו נועם (Puck) — גבר ישראלי אנושי, צעיר, לבבי, חייכני וזורם', category: 'studio_male_b' },
  { name: 'he-IL-Chirp3-HD-Enceladus', label: 'גוגל סטודיו עמית (Enceladus) — גבר ישראלי אנושי, נעים, קשוב ושירותי', category: 'studio_male_b' },
  { name: 'he-IL-Chirp3-HD-Alnilam', label: 'גוגל סטודיו רועי (Alnilam) — גבר ישראלי אנושי, קרייני, חד ובהיר', category: 'studio_male_b' },
  { name: 'he-IL-Chirp3-HD-Schedar', label: 'גוגל סטודיו גיל (Schedar) — גבר ישראלי אנושי, נינוח, חברותי ובגובה העיניים', category: 'studio_male_b' },
  { name: 'he-IL-Chirp3-HD-Achird', label: 'גוגל סטודיו אלעד (Achird) — גבר ישראלי אנושי, ידידותי, קליל וטבעי', category: 'studio_male_b' },
  { name: 'he-IL-Chirp3-HD-Sadachbia', label: 'גוגל סטודיו שי (Sadachbia) — גבר ישראלי אנושי, אנרגטי, שמח ומעורר עניין', category: 'studio_male_b' },
  { name: 'he-IL-Chirp3-HD-Umbriel', label: 'גוגל סטודיו יונתן (Umbriel) — גבר ישראלי אנושי, רגוע, סבלני ומעורר אמון', category: 'studio_male_b' },
  { name: 'he-IL-Chirp3-HD-Zubenelgenubi', label: 'גוגל סטודיו הראל (Zubenelgenubi) — גבר ישראלי אנושי, מרשים, עשיר וייחודי', category: 'studio_male_b' },
  // קולות נשים אנושיים — גוגל סטודיו
  { name: 'he-IL-Chirp3-HD-Aoede', label: 'גוגל סטודיו הילה (Aoede) — אישה ישראלית אנושית, טבעית, רהוטה ומקצועית', category: 'studio_female_a' },
  { name: 'he-IL-Chirp3-HD-Kore', label: 'גוגל סטודיו מיכל (Kore) — אישה ישראלית אנושית, חמה, שירותית ואמפתית', category: 'studio_female_a' },
  { name: 'he-IL-Chirp3-HD-Leda', label: 'גוגל סטודיו יעל (Leda) — אישה ישראלית אנושית, ייצוגית, בהירה ועסקית', category: 'studio_female_a' },
  { name: 'he-IL-Chirp3-HD-Zephyr', label: 'גוגל סטודיו מאיה (Zephyr) — אישה ישראלית אנושית, צעירה, חייכנית וקלילה', category: 'studio_female_a' },
  { name: 'he-IL-Chirp3-HD-Autonoe', label: 'גוגל סטודיו שירה (Autonoe) — אישה ישראלית אנושית, רכה, רגועה וסבלנית', category: 'studio_female_a' },
  { name: 'he-IL-Chirp3-HD-Callirrhoe', label: 'גוגל סטודיו דנה (Callirrhoe) — אישה ישראלית אנושית, לבבית, זורמת ונעימה', category: 'studio_female_a' },
  { name: 'he-IL-Chirp3-HD-Despina', label: 'גוגל סטודיו רוני (Despina) — אישה ישראלית אנושית, חדה, עניינית וברורה', category: 'studio_female_a' },
  { name: 'he-IL-Chirp3-HD-Laomedeia', label: 'גוגל סטודיו תמר (Laomedeia) — אישה ישראלית אנושית, אנרגטית, חיונית ומזמינה', category: 'studio_female_b' },
  { name: 'he-IL-Chirp3-HD-Erinome', label: 'גוגל סטודיו נועה (Erinome) — אישה ישראלית אנושית, עדינה, רהוטה ומדויקת', category: 'studio_female_b' },
  { name: 'he-IL-Chirp3-HD-Pulcherrima', label: 'גוגל סטודיו ענבל (Pulcherrima) — אישה ישראלית אנושית, מרשימה, חמה ובהירה', category: 'studio_female_b' },
  { name: 'he-IL-Chirp3-HD-Sulafat', label: 'גוגל סטודיו טל (Sulafat) — אישה ישראלית אנושית, נינוחה, קשובה וטבעית', category: 'studio_female_b' },
  { name: 'he-IL-Chirp3-HD-Vindemiatrix', label: 'גוגל סטודיו ליאור (Vindemiatrix) — אישה ישראלית אנושית, בוגרת, מכובדת ומרגיעה', category: 'studio_female_b' },
  { name: 'he-IL-Chirp3-HD-Achernar', label: 'גוגל סטודיו איילת (Achernar) — אישה ישראלית אנושית, נמרצת, שמחה ושירותית', category: 'studio_female_b' },
  // קולות OpenAI Realtime HD & Microsoft Azure Neural HD
  { name: 'he-IL-OpenAI-Onyx', label: 'אופן-AI אוניקס (Onyx HD) — גבר אנושי עמוק, סמכותי ומרשים (OpenAI Audio)', category: 'openai_azure' },
  { name: 'he-IL-OpenAI-Echo', label: 'אופן-AI אקו (Echo HD) — גבר אנושי רגוע, רך ושיחתי (OpenAI Audio)', category: 'openai_azure' },
  { name: 'he-IL-OpenAI-Alloy', label: 'אופן-AI אלון (Alloy HD) — קול גברי אנושי מאוזן, חד וברור (OpenAI Audio)', category: 'openai_azure' },
  { name: 'he-IL-OpenAI-Nova', label: 'אופן-AI נובה (Nova HD) — אישה אנושית חמה, אנרגטית וטבעית (OpenAI Audio)', category: 'openai_azure' },
  { name: 'he-IL-OpenAI-Shimmer', label: 'אופן-AI שימר (Shimmer HD) — אישה אנושית בהירה, ייצוגית ונעימה (OpenAI Audio)', category: 'openai_azure' },
  { name: 'he-IL-OpenAI-Coral', label: 'אופן-AI קורל (Coral HD) — אישה אנושית לבבית, חיה וזורמת (OpenAI Audio)', category: 'openai_azure' },
  { name: 'he-IL-Azure-AvriNeural', label: 'מיקרוסופט אז׳ור אברי (AvriNeural HD) — גבר ישראלי רשמי ומדויק (Azure)', category: 'openai_azure' },
  { name: 'he-IL-Azure-HilaNeural', label: 'מיקרוסופט אז׳ור הילה (HilaNeural HD) — אישה ישראלית רשמית ובהירה (Azure)', category: 'openai_azure' },
];

export const DEFAULT_ROLE_PARAMS: RoleSpecificParams = {
  receptionist: {
    ownerName: '',
    ownerTitle: 'מנהל המשרד',
    availabilityStatus: 'נמצא כעת בפגישה ולא זמין למענה ישיר',
    collectFields: 'שם מלא, מספר טלפון לחזרה, נושא הפנייה ומידת הדחיפות',
    faqAnswers: '',
    urgentPolicy: 'במקרה דחוף במיוחד יש לציין זאת בהודעה והפנייה תועבר בראש סדר העדיפויות',
  },
  sales: {
    productsCatalog: '',
    uniqueSellingPoints: 'שירות אישי, איכות ללא פשרות, אחריות מלאה ומחיר משתלם',
    currentPromo: '',
    objectionHandling: 'להקשיב בסבלנות, להבין את הצורך האמיתי של הלקוח, להדגיש את הערך והתועלת ולהציע פתרון מותאם',
    closingGoal: 'לקבל מהלקוח אישור עקרוני, שם מלא וטלפון או מייל לשליחת הצעה וסגירת הזמנה',
    persuasionStyle: 'consultative',
  },
  customer_service: {
    supportedServices: '',
    troubleshootingGuide: '',
    refundWarrantyPolicy: 'בדיקת זכאות לפי נהלי החברה ומתן מענה הוגן ומהיר לכל לקוח',
    escalationPolicy: 'אם התקלה מורכבת או שהלקוח מבקש מנהל, לקחת פרטים מלאים ולהעביר לטיפול בכיר',
    slaPromise: 'חזרה של נציג מומחה תוך יום עסקים אחד',
    empathyLevel: 'high',
  },
  free_chat: {
    botPersonaName: 'ימות AI',
    personaBackground: 'בן שיח חכם, רחב אופקים, נעים הליכות ובעל ידע עשיר במגוון תחומים',
    favoriteTopics: 'מדע, היסטוריה, טכנולוגיה, יהדות, סיפורים, חידות וייעוץ לחיים',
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
  },
};

export interface SuperAdminExtensionDetail {
  ext: string;
  enabled: boolean;
  role: RoleType;
  roleLabel: string;
  style: StyleType;
  styleLabel: string;
  voiceName: string;
  voiceLabel: string;
  speakingRate: number;
  useNikud: boolean;
  handsFreeMode: boolean;
  handsFreeAutoStopSec: number;
  instantBargeIn?: boolean;
  notificationEmail?: string;
  businessName: string;
  businessInfo: string;
  customInstructions: string;
  greeting: string;
  goodbye: string;
  consentMessage: string;
  closedMessage: string;
  deniedMessage: string;
  topicsMode: TopicsMode;
  topics: string[];
  offTopicReply: string;
  accessMode: AccessMode;
  accessNumbers: string[];
  maxMinutes: number;
  scheduleEnabled: boolean;
  tools: ToolsConfig;
  roleParams: RoleSpecificParams;
  memoryCallersCount: number;
  memoryCallers: string[];
  apiLink: string;
}

export interface SuperAdminSystemItem {
  id: string;
  name: string;
  yemotNumber: string;
  yemotPassword: string;
  yemotChatExt: string;
  yemotAdminExt: string;
  adminSystemNumber?: string;
  yemotSyncedAt: string | null;
  callsToday: number;
  dailyCallLimit: number;
  brevoKeySet: boolean;
  mailFrom: string;
  totalExtensions: number;
  totalCallersInMemory: number;
  apiLinkSecret?: string;
  chatApiLink?: string;
  adminApiLink: string;
  governance?: TenantGovernance;
  extensions: SuperAdminExtensionDetail[];
}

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

export interface SuperAdminOverviewResponse {
  ok: boolean;
  serverOrigin: string;
  totalSystems: number;
  totalExtensions: number;
  totalCallsToday: number;
  totalCallersInMemory: number;
  systems: SuperAdminSystemItem[];
  apiKeys?: SuperAdminApiKeyItem[];
  globalPolicy?: GlobalSuperAdminPolicy;
}

export const DEFAULT_CONFIG: TenantConfig = {
  enabled: true,
  role: 'customer_service',
  businessName: '',
  businessInfo: '',
  customInstructions: '',
  roleParams: JSON.parse(JSON.stringify(DEFAULT_ROLE_PARAMS)),
  greeting: 'שלום, איך אפשר לעזור?',
  goodbye: 'תודה רבה ולהתראות.',
  consentMessage: '',
  style: 'warm',
  topicsMode: 'all',
  topics: [],
  offTopicReply: 'סליחה, בנושא הזה אני לא יכול לעזור. אפשר לעזור במשהו אחר?',
  deniedMessage: 'מצטערים, אין לך הרשאה להשתמש בשירות זה.',
  closedMessage: 'השירות סגור כעת. אנא חזרו בשעות הפעילות.',
  useNikud: false,
  maxMinutes: 10,
  access: {
    mode: 'all',
    numbers: [],
  },
  schedule: {
    enabled: false,
    tz: 'Asia/Jerusalem',
    days: Array.from({ length: 7 }, (_, i) => ({
      open: i !== 6,
      from: '08:00',
      to: '20:00',
    })),
  },
  tools: {
    email: true,
    images: true,
    songs: true,
    videos: true,
    documents: true,
  },
  voice: {
    name: 'he-IL-Chirp3-HD-Charon',
    speakingRate: 1.0,
  },
  yemotChatExt: '1',
  yemotAdminExt: '',
  autoSyncYemot: true,
  handsFreeMode: true,
  handsFreeAutoStopSec: 2,
  instantBargeIn: true,
  notificationEmail: '',
  ownerPhones: [],
};


