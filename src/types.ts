export type RoleType = 'customer_service' | 'sales' | 'free_chat' | 'receptionist';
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
}

export interface VoiceConfig {
  name: string;
  speakingRate: number;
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

export interface RoleSpecificParams {
  receptionist: ReceptionistRoleParams;
  sales: SalesRoleParams;
  customer_service: CustomerServiceRoleParams;
  free_chat: FreeChatRoleParams;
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
  notificationEmail?: string;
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
  yemotSyncedAt?: string | null;
  activeExt?: string;
  extensions?: ExtensionSummary[];
  memoryCallersCount?: number;
  memoryCallers?: string[];
}

export interface VoiceOption {
  name: string;
  label: string;
}

export interface PresetOption {
  id: RoleType;
  label: string;
}

export interface TenantOptions {
  presets: PresetOption[];
  styles: StyleType[];
  voices: VoiceOption[];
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
  // קולות גברים אנושיים — גוגל סטודיו (קבוצה א: עמוקים, סמכותיים ועסקיים)
  { name: 'he-IL-Chirp3-HD-Charon', label: 'גוגל סטודיו אברי (Charon) — גבר ישראלי אנושי, עמוק, סמכותי ורדיופוני' },
  { name: 'he-IL-Chirp3-HD-Orus', label: 'גוגל סטודיו אורן (Orus) — גבר ישראלי אנושי, עסקי, בטוח ומדויק' },
  { name: 'he-IL-Chirp3-HD-Algieba', label: 'גוגל סטודיו אלון (Algieba) — גבר ישראלי אנושי, בריטון חם, רגוע ומרשים' },
  { name: 'he-IL-Chirp3-HD-Fenrir', label: 'גוגל סטודיו דניאל (Fenrir) — גבר ישראלי אנושי, כריזמטי, נמרץ ומשכנע' },
  { name: 'he-IL-Chirp3-HD-Iapetus', label: 'גוגל סטודיו יואב (Iapetus) — גבר ישראלי אנושי, שקול, מכובד וייצוגי' },
  { name: 'he-IL-Chirp3-HD-Algenib', label: 'גוגל סטודיו איתן (Algenib) — גבר ישראלי אנושי, סמכותי, חד וברור' },
  { name: 'he-IL-Chirp3-HD-Sadaltager', label: 'גוגל סטודיו מאיר (Sadaltager) — גבר ישראלי אנושי, בוגר, חכם ומרגיע' },
  { name: 'he-IL-Chirp3-HD-Rasalgethi', label: 'גוגל סטודיו דורון (Rasalgethi) — גבר ישראלי אנושי, רהוט, עמוק ורשמי' },
  { name: 'he-IL-Chirp3-HD-Gacrux', label: 'גוגל סטודיו אייל (Gacrux) — גבר ישראלי אנושי, בשל, יציב ומקצועי' },
  // קולות גברים אנושיים — גוגל סטודיו (קבוצה ב: שיחתיים, לבביים ודינמיים)
  { name: 'he-IL-Chirp3-HD-Puck', label: 'גוגל סטודיו נועם (Puck) — גבר ישראלי אנושי, צעיר, לבבי, חייכני וזורם' },
  { name: 'he-IL-Chirp3-HD-Enceladus', label: 'גוגל סטודיו עמית (Enceladus) — גבר ישראלי אנושי, נעים, קשוב ושירותי' },
  { name: 'he-IL-Chirp3-HD-Alnilam', label: 'גוגל סטודיו רועי (Alnilam) — גבר ישראלי אנושי, קרייני, חד ובהיר' },
  { name: 'he-IL-Chirp3-HD-Schedar', label: 'גוגל סטודיו גיל (Schedar) — גבר ישראלי אנושי, נינוח, חברותי ובגובה העיניים' },
  { name: 'he-IL-Chirp3-HD-Achird', label: 'גוגל סטודיו אלעד (Achird) — גבר ישראלי אנושי, ידידותי, קליל וטבעי' },
  { name: 'he-IL-Chirp3-HD-Sadachbia', label: 'גוגל סטודיו שי (Sadachbia) — גבר ישראלי אנושי, אנרגטי, שמח ומעורר עניין' },
  { name: 'he-IL-Chirp3-HD-Umbriel', label: 'גוגל סטודיו יונתן (Umbriel) — גבר ישראלי אנושי, רגוע, סבלני ומעורר אמון' },
  { name: 'he-IL-Chirp3-HD-Zubenelgenubi', label: 'גוגל סטודיו הראל (Zubenelgenubi) — גבר ישראלי אנושי, מרשים, עשיר וייחודי' },
  // קולות נשים אנושיים — גוגל סטודיו
  { name: 'he-IL-Chirp3-HD-Aoede', label: 'גוגל סטודיו הילה (Aoede) — אישה ישראלית אנושית, טבעית, רהוטה ומקצועית' },
  { name: 'he-IL-Chirp3-HD-Kore', label: 'גוגל סטודיו מיכל (Kore) — אישה ישראלית אנושית, חמה, שירותית ואמפתית' },
  { name: 'he-IL-Chirp3-HD-Leda', label: 'גוגל סטודיו יעל (Leda) — אישה ישראלית אנושית, ייצוגית, בהירה ועסקית' },
  { name: 'he-IL-Chirp3-HD-Zephyr', label: 'גוגל סטודיו מאיה (Zephyr) — אישה ישראלית אנושית, צעירה, חייכנית וקלילה' },
  { name: 'he-IL-Chirp3-HD-Autonoe', label: 'גוגל סטודיו שירה (Autonoe) — אישה ישראלית אנושית, רכה, רגועה וסבלנית' },
  { name: 'he-IL-Chirp3-HD-Callirrhoe', label: 'גוגל סטודיו דנה (Callirrhoe) — אישה ישראלית אנושית, לבבית, זורמת ונעימה' },
  { name: 'he-IL-Chirp3-HD-Despina', label: 'גוגל סטודיו רוני (Despina) — אישה ישראלית אנושית, חדה, עניינית וברורה' },
  { name: 'he-IL-Chirp3-HD-Laomedeia', label: 'גוגל סטודיו תמר (Laomedeia) — אישה ישראלית אנושית, אנרגטית, חיונית ומזמינה' },
  { name: 'he-IL-Chirp3-HD-Erinome', label: 'גוגל סטודיו נועה (Erinome) — אישה ישראלית אנושית, עדינה,רהוטה ומדויקת' },
  { name: 'he-IL-Chirp3-HD-Pulcherrima', label: 'גוגל סטודיו ענבל (Pulcherrima) — אישה ישראלית אנושית, מרשימה, חמה ובהירה' },
  { name: 'he-IL-Chirp3-HD-Sulafat', label: 'גוגל סטודיו טל (Sulafat) — אישה ישראלית אנושית, נינוחה, קשובה וטבעית' },
  { name: 'he-IL-Chirp3-HD-Vindemiatrix', label: 'גוגל סטודיו ליאור (Vindemiatrix) — אישה ישראלית אנושית, בוגרת, מכובדת ומרגיעה' },
  { name: 'he-IL-Chirp3-HD-Achernar', label: 'גוגל סטודיו איילת (Achernar) — אישה ישראלית אנושית, נמרצת, שמחה ושירותית' },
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
  yemotSyncedAt: string | null;
  callsToday: number;
  dailyCallLimit: number;
  brevoKeySet: boolean;
  mailFrom: string;
  totalExtensions: number;
  totalCallersInMemory: number;
  adminApiLink: string;
  extensions: SuperAdminExtensionDetail[];
}

export interface SuperAdminOverviewResponse {
  ok: boolean;
  serverOrigin: string;
  totalSystems: number;
  totalExtensions: number;
  totalCallsToday: number;
  totalCallersInMemory: number;
  systems: SuperAdminSystemItem[];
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
  },
  voice: {
    name: 'he-IL-Chirp3-HD-Charon',
    speakingRate: 1.0,
  },
  yemotChatExt: '1',
  yemotAdminExt: '',
  autoSyncYemot: true,
  handsFreeMode: true,
  handsFreeAutoStopSec: 4,
  notificationEmail: '',
};


