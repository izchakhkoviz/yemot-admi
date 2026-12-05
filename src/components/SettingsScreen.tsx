import React, { useState, useRef, useEffect } from 'react';
import {
  Save,
  Volume2,
  RefreshCw,
  Plus,
  X,
  Clock,
  Shield,
  Wrench,
  MessageSquare,
  Building2,
  Headphones,
  Briefcase,
  Sparkles,
  UserCheck,
  Mail,
  Image as ImageIcon,
  Music,
  Video,
  FileText,
  Sliders,
  CheckCircle2,
  Lock,
  ShieldAlert,
  Ban,
  Mic,
} from 'lucide-react';
import {
  AccessMode,
  DAY_NAMES_HE,
  DEFAULT_ROLE_PARAMS,
  LockableSettingKey,
  RoleType,
  STYLE_LABELS,
  StyleType,
  TenantConfig,
  TenantOptions,
  TenantStatus,
  TopicsMode,
  VoiceExpressivenessLevel,
  VoiceProviderPreference,
} from '../types';
import { previewTts, updateConfig } from '../api';
import { SecretsCard } from './SecretsCard';

interface SettingsScreenProps {
  tenantId: string;
  token: string;
  activeExt: string;
  config: TenantConfig;
  options: TenantOptions;
  status: TenantStatus;
  onConfigUpdate: (next: TenantConfig) => void;
  onStatusRefresh: () => Promise<void>;
  onSwitchExt: (ext: string) => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const ROLE_DESCRIPTIONS: Record<RoleType, { desc: string; icon: React.ReactNode }> = {
  customer_service: {
    desc: 'נותן מענה אדיב ללקוחות, פותר תקלות, משיב לשאלות לפי נהלים ומעביר פניות לטיפול.',
    icon: <Headphones className="w-5 h-5" />,
  },
  sales: {
    desc: 'איש מכירות מקצועי עם רטוריקה שכנועית, הצגת יתרונות ומבצעים, מענה להתנגדויות והנעה לסגירה.',
    icon: <Briefcase className="w-5 h-5" />,
  },
  receptionist: {
    desc: 'מזכיר/ת קבלה אישי של בעל הקו — מוסר זמינות ומידע, לוקח פרטי מתקשר ומעביר הודעות דחופות.',
    icon: <UserCheck className="w-5 h-5" />,
  },
  free_chat: {
    desc: 'בן שיח חכם, מרתק ובעל אישיות ייחודית לשיחה פתוחה, ייעוץ, סיפורים או לימוד עם סינון תכנים מותאם.',
    icon: <Sparkles className="w-5 h-5" />,
  },
  voice_collector: {
    desc: 'מאפשר למאזין להשאיר הקלטה אחת בלבד, מתמלל ושומר אוטומטית להפקת עלון, כתבה או מסמך (PDF/Word) למייל ולתזמון קבוע.',
    icon: <Mic className="w-5 h-5" />,
  },
};

type SectionFilter = 'all' | 'persona' | 'voice' | 'messages' | 'schedule' | 'tools';

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  tenantId,
  token,
  activeExt,
  config,
  options,
  status,
  onConfigUpdate,
  onStatusRefresh,
  onSwitchExt,
  onNotify,
}) => {
  const [form, setForm] = useState<TenantConfig>(config);
  const [saving, setSaving] = useState(false);
  const [sectionFilter, setSectionFilter] = useState<SectionFilter>('all');

  const [newTopic, setNewTopic] = useState('');
  const [newAccessNumber, setNewAccessNumber] = useState('');

  const [previewText, setPreviewText] = useState(
    'שלום וברכה! הגעתם למענה הקולי החכם שלנו. הקול הזה יישאר יציב וזהה בכל השיחות הבאות.'
  );
  const [previewLoading, setPreviewLoading] = useState(false);
  const [audioDataUrl, setAudioDataUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setForm(config);
  }, [config]);

  const rp = form.roleParams || DEFAULT_ROLE_PARAMS;

  const gov = status.governance;
  const isLocked = (key: LockableSettingKey): boolean => {
    if (!gov) return false;
    if (key === 'role' && gov.roleMode === 'locked') return true;
    return Array.isArray(gov.lockedFields) && gov.lockedFields.includes(key);
  };

  const renderLockedBadge = (key: LockableSettingKey) =>
    isLocked(key) ? (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/35 text-rose-200 text-[11px] font-bold">
        <Lock className="w-3 h-3" />
        <span>נעול ע״י מנהל ראשי</span>
      </span>
    ) : null;

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const targetExt = form.yemotChatExt || activeExt || '1';
      const payload: Partial<TenantConfig> = {
        yemotChatExt: targetExt,
        yemotAdminExt: form.yemotAdminExt || '',
        autoSyncYemot: form.autoSyncYemot !== false,
      };
      if (!isLocked('enabled')) payload.enabled = form.enabled;
      if (!isLocked('role')) payload.role = form.role;
      if (!isLocked('businessInfo')) {
        payload.businessName = form.businessName;
        payload.businessInfo = form.businessInfo;
        payload.customInstructions = form.customInstructions;
      }
      if (!isLocked('roleParams')) {
        payload.roleParams = form.roleParams || DEFAULT_ROLE_PARAMS;
      }
      if (!isLocked('messages')) {
        payload.greeting = form.greeting;
        payload.goodbye = form.goodbye;
        payload.consentMessage = form.consentMessage;
      }
      if (!isLocked('style')) payload.style = form.style;
      if (!isLocked('topics')) {
        payload.topicsMode = form.topicsMode;
        payload.topics = form.topics;
        payload.offTopicReply = form.offTopicReply;
      }
      if (!isLocked('voice')) {
        payload.useNikud = form.useNikud;
        payload.voice = {
          name: form.voice.name,
          speakingRate: Math.min(Math.max(Number(form.voice.speakingRate) || 1.0, 0.7), 1.3),
          provider: form.voice.provider || 'auto',
          expressiveness: form.voice.expressiveness || 'natural',
        };
      }
      if (!isLocked('maxMinutes')) {
        payload.maxMinutes = Math.min(Math.max(Number(form.maxMinutes) || 10, 1), 15);
      }
      if (!isLocked('access')) {
        payload.deniedMessage = form.deniedMessage;
        payload.access = {
          mode: form.access.mode,
          numbers: form.access.numbers,
        };
      }
      if (!isLocked('schedule')) {
        payload.closedMessage = form.closedMessage;
        payload.schedule = {
          enabled: form.schedule.enabled,
          tz: form.schedule.tz || 'Asia/Jerusalem',
          days: form.schedule.days,
        };
      }
      if (!isLocked('tools')) {
        payload.tools = {
          email: form.tools.email,
          images: form.tools.images,
          songs: form.tools.songs !== false,
          videos: form.tools.videos !== false,
          documents: form.tools.documents !== false,
        };
      }
      if (!isLocked('handsFree')) {
        payload.handsFreeMode = form.handsFreeMode !== false;
        payload.handsFreeAutoStopSec = form.handsFreeAutoStopSec || 2;
        payload.instantBargeIn = form.instantBargeIn !== false;
      }
      if (!isLocked('ownerPhones')) {
        payload.notificationEmail = (form.notificationEmail || '').trim();
      }

      const saved = await updateConfig(tenantId, token, payload, targetExt);
      onConfigUpdate(saved);
      await onStatusRefresh();
      onNotify(
        'success',
        saved.yemotSyncMessage || `הגדרות שלוחה ${targetExt === 'main' ? 'ראשית' : targetExt} נשמרו לצמיתות ועודכנו בימות המשיח.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'שמירת ההגדרות נכשלה.';
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleListenPreview = async () => {
    if (!form.voice.name) {
      onNotify('error', 'אנא בחר קול מהרשימה תחילה.');
      return;
    }
    setPreviewLoading(true);
    try {
      const textToSpeak =
        previewText.trim() || form.greeting.trim() || 'שלום, כך אני נשמע בשיחת הטלפון.';
      const res = await previewTts(tenantId, token, form.voice.name, textToSpeak, {
        speakingRate: form.voice.speakingRate,
        provider: form.voice.provider || 'auto',
        expressiveness: form.voice.expressiveness || 'natural',
        useNikud: form.useNikud,
      });
      if (!res.base64) {
        throw new Error('לא התקבל קובץ שמע מהשרת.');
      }
      const mime = res.mime || 'audio/wav';
      const dataUrl = `data:${mime};base64,${res.base64}`;
      setAudioDataUrl(dataUrl);

      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.load();
          audioRef.current.play().catch(() => {
            // Browser policy fallback
          });
        }
      }, 50);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'הפקת דגימת הקול נכשלה.';
      onNotify('error', msg);
    } finally {
      setPreviewLoading(false);
    }
  };

  const addTopic = () => {
    const trimmed = newTopic.trim();
    if (!trimmed) return;
    if (!form.topics.includes(trimmed)) {
      setForm((prev) => ({
        ...prev,
        topics: [...prev.topics, trimmed].slice(0, 50),
      }));
    }
    setNewTopic('');
  };

  const removeTopic = (topicToRemove: string) => {
    setForm((prev) => ({
      ...prev,
      topics: prev.topics.filter((t) => t !== topicToRemove),
    }));
  };

  const addAccessNumber = () => {
    const cleaned = newAccessNumber.replace(/[^\d+]/g, '').trim();
    if (!cleaned) return;
    if (!form.access.numbers.includes(cleaned)) {
      setForm((prev) => ({
        ...prev,
        access: {
          ...prev.access,
          numbers: [...prev.access.numbers, cleaned].slice(0, 500),
        },
      }));
    }
    setNewAccessNumber('');
  };

  const removeAccessNumber = (numToRemove: string) => {
    setForm((prev) => ({
      ...prev,
      access: {
        ...prev.access,
        numbers: prev.access.numbers.filter((n) => n !== numToRemove),
      },
    }));
  };

  const updateDaySchedule = (
    dayIndex: number,
    field: 'open' | 'from' | 'to',
    value: boolean | string
  ) => {
    setForm((prev) => {
      const nextDays = prev.schedule.days.map((d, idx) =>
        idx === dayIndex ? { ...d, [field]: value } : d
      );
      return {
        ...prev,
        schedule: {
          ...prev.schedule,
          days: nextDays,
        },
      };
    });
  };

  const filterTabs: Array<{ id: SectionFilter; label: string }> = [
    { id: 'all', label: 'כל ההגדרות' },
    { id: 'persona', label: 'תפקיד, רטוריקה ופרטי עסק' },
    { id: 'voice', label: 'קול אולפן והאזנה' },
    { id: 'messages', label: 'פתיח, הודעות ונושאים' },
    { id: 'schedule', label: 'שעות פעילות והרשאות' },
    { id: 'tools', label: 'דוא״ל וכלים חכמים' },
  ];

  const showSection = (sec: SectionFilter) =>
    sectionFilter === 'all' || sectionFilter === sec;

  const extLabel = activeExt === 'main' ? 'שלוחה ראשית' : `שלוחה ${activeExt}`;

  return (
    <div className="space-y-6">
      <form onSubmit={handleSaveConfig} className="space-y-6">
        {/* Top Header + Dedicated Spacious Category Filter Bar */}
        <div className="glass-card rounded-3xl p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-bold text-amber-300 mb-1">
                עריכת הגדרות · {extLabel}
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-white">
                הגדרות מענה, רטוריקה וקול ({extLabel})
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                השינויים נשמרים לצמיתות בענן ומסונכרנים אוטומטית לשלוחה בימות המשיח.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <div className="flex items-center gap-2 glass-subcard rounded-xl px-3.5 py-2">
                <span className="text-xs font-bold text-slate-300">שלוחה:</span>
                <select
                  value={activeExt}
                  onChange={(e) => onSwitchExt(e.target.value)}
                  aria-label="שלוחה בימות המשיח"
                  className="text-xs font-bold text-amber-300 bg-transparent focus:outline-none cursor-pointer"
                >
                  {(status.extensions && status.extensions.length > 0
                    ? status.extensions.map((x) => x.ext)
                    : ['1', '2', '3', '4', 'main', '0']
                  ).map((extId) => (
                    <option key={extId} value={extId} className="bg-slate-900 text-white">
                      {extId === 'main' ? 'שלוחה ראשית' : `שלוחה ${extId}`}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-xs sm:text-sm btn-glow disabled:opacity-60 rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                {saving ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    שומר...
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    שמור הגדרות ב{extLabel}
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Unobstructed Full-Width Scrollable Section Filter */}
          <div className="flex items-center gap-2 overflow-x-auto py-1 no-scrollbar border-t border-white/[0.06] pt-4">
            {filterTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSectionFilter(t.id)}
                className={`px-4 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  sectionFilter === t.id
                    ? 'btn-glow'
                    : 'text-slate-300 hover:text-white bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.07]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* SECTION 1: Persona, Tailored Role Parameters & Business Info */}
        {showSection('persona') && (
          <section className="glass-card rounded-3xl overflow-hidden">
            <div className="px-6 py-4 bg-white/[0.02] border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-400 flex items-center justify-center">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">
                    תפקיד הנציג, פרמטרים ייעודיים לתפקיד, רטוריקה ומידע עסקי
                  </h2>
                  <p className="text-xs text-slate-400">
                    לכל סוג צ&apos;אט יש הגדרות ייעודיות משלו, רטוריקה מותאמת וטון דיבור מקצועי
                  </p>
                </div>
              </div>
            </div>

            <div className="p-6 space-y-6">
              {/* Top Controls: Service Enabled + Max Call Duration */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl glass-subcard flex items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-white">
                      <span>מענה אוטומטי פעיל ב{extLabel}</span>
                      {renderLockedBadge('enabled')}
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      כשכבוי, המתקשרים לשלוחה זו ישמעו את הודעת הסגירה שהגדרת
                    </div>
                  </div>
                  <label className={`relative inline-flex items-center ${isLocked('enabled') ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      disabled={isLocked('enabled')}
                      checked={form.enabled}
                      onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-12 h-6 bg-slate-700 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-cyan-400 rounded-full peer peer-checked:after:-translate-x-full after:content-[''] after:absolute after:top-[2px] after:right-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-500"></div>
                  </label>
                </div>

                <div className="p-4 rounded-2xl glass-subcard">
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="cfg-max-minutes"
                      className="flex flex-wrap items-center gap-2 text-sm font-bold text-white"
                    >
                      <span>הגבלת אורך שיחה מקסימלי</span>
                      {renderLockedBadge('maxMinutes')}
                    </label>
                    <span className="text-sm font-bold text-cyan-400 font-mono tabular-nums">
                      עד {form.maxMinutes} דקות
                    </span>
                  </div>
                  <input
                    id="cfg-max-minutes"
                    type="range"
                    disabled={isLocked('maxMinutes')}
                    min={1}
                    max={15}
                    step={1}
                    value={form.maxMinutes}
                    onChange={(e) =>
                      setForm({ ...form, maxMinutes: Number(e.target.value) })
                    }
                    className="w-full accent-cyan-400 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                  <div className="flex justify-between text-xs text-slate-400 font-mono tabular-nums mt-1">
                    <span>דקה אחת</span>
                    <span>15 דקות</span>
                  </div>
                </div>
              </div>

              {/* Role Selection Visual Cards */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <label className="block text-sm font-bold text-white">
                    1. בחר את סוג הצ&apos;אט והתפקיד של הנציג ב{extLabel}:
                  </label>
                  {renderLockedBadge('role')}
                </div>
                <fieldset disabled={isLocked('role')} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 disabled:opacity-65">
                  {options.presets.map((p) => {
                    const selected = form.role === p.id;
                    const meta = ROLE_DESCRIPTIONS[p.id];
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setForm({ ...form, role: p.id })}
                        className={`text-right p-4 rounded-2xl border transition-all flex flex-col justify-between ${
                          isLocked('role') ? 'cursor-not-allowed' : 'cursor-pointer'
                        } ${
                          selected
                            ? 'bg-blue-500/20 border-cyan-400 ring-1 ring-cyan-400/50 shadow-lg shadow-blue-950/50'
                            : 'glass-subcard hover:border-white/20'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between mb-2.5">
                            <span
                              className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                                selected
                                  ? 'bg-gradient-to-br from-blue-500 to-cyan-500 text-white shadow-md shadow-cyan-950/60'
                                  : 'bg-white/5 text-slate-300'
                              }`}
                            >
                              {meta?.icon || <Sparkles className="w-4 h-4" />}
                            </span>
                            {selected && (
                              <span className="text-xs font-bold text-cyan-300">נבחר</span>
                            )}
                          </div>
                          <div className="text-sm font-bold text-white">{p.label}</div>
                          {meta && (
                            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                              {meta.desc}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </fieldset>
              </div>

              {/* DYNAMIC ROLE-SPECIFIC PARAMETERS & RHETORIC PANEL */}
              <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-l from-blue-950/60 via-slate-900/90 to-indigo-950/60 border border-cyan-500/30 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <Sliders className="w-5 h-5 text-cyan-400" />
                    <div>
                      <h3 className="text-base font-extrabold text-white">
                        {form.role === 'receptionist' && 'הגדרות ייעודיות למזכיר / פקיד קבלה אישי'}
                        {form.role === 'sales' && 'הגדרות ייעודיות ורטוריקת שכנוע לנציג מכירות'}
                        {form.role === 'customer_service' && 'הגדרות ייעודיות, נהלים ורמת אמפתיה לנציג שירות לקוחות'}
                        {form.role === 'free_chat' && 'הגדרות אישיות, תחומי שיחה וסינון תכנים לשיחה חופשית'}
                        {form.role === 'voice_collector' && 'הגדרות קליטת הקלטות והפקת עלונים, כתבות ומסמכים'}
                      </h3>
                      <p className="text-xs text-slate-300">
                        הגדרות אלו זמינות לעריכה מלאה גם באתר וגם בשלוחת הניהול הטלפונית (מקש 3 בתפריט הניהול)
                      </p>
                    </div>
                  </div>
                  {renderLockedBadge('roleParams')}
                </div>

                <fieldset disabled={isLocked('roleParams')} className="space-y-4 disabled:opacity-65">
                {/* A. RECEPTIONIST ROLE PARAMS */}
                {form.role === 'receptionist' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                        שם בעל הקו / האדם שעבורו המזכיר עונה
                      </label>
                      <input
                        type="text"
                        value={rp.receptionist.ownerName}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            roleParams: {
                              ...rp,
                              receptionist: { ...rp.receptionist, ownerName: e.target.value },
                            },
                          })
                        }
                        placeholder="לדוגמה: הרב ישראל כהן / עו״ד דוד לוי / מנכ״ל החברה"
                        className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                        תואר או תפקיד בעל הקו
                      </label>
                      <input
                        type="text"
                        value={rp.receptionist.ownerTitle}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            roleParams: {
                              ...rp,
                              receptionist: { ...rp.receptionist, ownerTitle: e.target.value },
                            },
                          })
                        }
                        placeholder="לדוגמה: ראש הישיבה / מנהל המשרד / יועץ בכיר"
                        className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                        סטטוס זמינות נוכחי (מה המזכיר יאמר כשמבקשים לדבר עם בעל הקו?)
                      </label>
                      <input
                        type="text"
                        value={rp.receptionist.availabilityStatus}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            roleParams: {
                              ...rp,
                              receptionist: {
                                ...rp.receptionist,
                                availabilityStatus: e.target.value,
                              },
                            },
                          })
                        }
                        placeholder="לדוגמה: נמצא כעת בפגישות מחוץ למשרד ויקבל את כל ההודעות בשעה 17:00"
                        className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                        פרטים שחובה על המזכיר לאסוף מכל מתקשר
                      </label>
                      <textarea
                        rows={2}
                        value={rp.receptionist.collectFields}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            roleParams: {
                              ...rp,
                              receptionist: {
                                ...rp.receptionist,
                                collectFields: e.target.value,
                              },
                            },
                          })
                        }
                        placeholder="שם מלא, מספר טלפון לחזרה, מטרת הפנייה ומידת הדחיפות"
                        className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                        נוהל טיפול במקרים דחופים
                      </label>
                      <textarea
                        rows={2}
                        value={rp.receptionist.urgentPolicy}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            roleParams: {
                              ...rp,
                              receptionist: {
                                ...rp.receptionist,
                                urgentPolicy: e.target.value,
                              },
                            },
                          })
                        }
                        placeholder="לדוגמה: אם מדובר במקרה דחוף, לסמן כדחוף ולשלוח מיד התראה במייל לבעל הקו"
                        className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                        מידע ופרטים שהמזכיר צריך לדעת ויכול למסור בעצמו (כתובת, שעות קבלה, פקס, מייל וכו&apos;)
                      </label>
                      <textarea
                        rows={3}
                        value={rp.receptionist.faqAnswers}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            roleParams: {
                              ...rp,
                              receptionist: {
                                ...rp.receptionist,
                                faqAnswers: e.target.value,
                              },
                            },
                          })
                        }
                        placeholder="לדוגמה: המשרד ברחוב רבי עקיבא 40 קומה 2. קבלת קהל בימים א-ה בין 16:00 ל-19:00 בתיאום מראש..."
                        className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                      />
                    </div>
                  </div>
                )}

                {/* B. SALES ROLE PARAMS */}
                {form.role === 'sales' && (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-bold text-cyan-300 mb-2">
                        סגנון הרטוריקה ויכולת השכנוע של נציג המכירות:
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {[
                          {
                            id: 'consultative',
                            title: 'מכירה ייעוצית בונה אמון',
                            desc: 'שואל שאלות חכמות לאיתור צרכים, מתאים פתרון מדויק ומשכנע מתוך סמכות מקצועית.',
                          },
                          {
                            id: 'charismatic',
                            title: 'כריזמטי, סוחף ומלהיב',
                            desc: 'מדגיש בהתלהבות את התועלות והחוויה, יוצר התרגשות וממגנט את הלקוח להצעה.',
                          },
                          {
                            id: 'closer',
                            title: 'איש סגירות אסרטיבי (Closer)',
                            desc: 'ממוקד תוצאה, מפרק התנגדויות בביטחון, מייצר תחושת דחיפות ומניע לסגירה מיידית בשיחה.',
                          },
                        ].map((item) => {
                          const active = rp.sales.persuasionStyle === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() =>
                                setForm({
                                  ...form,
                                  roleParams: {
                                    ...rp,
                                    sales: {
                                      ...rp.sales,
                                      persuasionStyle: item.id as
                                        | 'consultative'
                                        | 'charismatic'
                                        | 'closer',
                                    },
                                  },
                                })
                              }
                              className={`p-3.5 rounded-xl border text-right cursor-pointer transition-all ${
                                active
                                  ? 'bg-cyan-500/20 border-cyan-400 text-white'
                                  : 'bg-slate-950/50 border-white/10 text-slate-300 hover:border-white/25'
                              }`}
                            >
                              <div className="text-xs font-extrabold text-white">{item.title}</div>
                              <div className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                                {item.desc}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="md:col-span-2">
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          קטלוג מוצרים / שירותים ומחירים להצגה בשיחה
                        </label>
                        <textarea
                          rows={3}
                          value={rp.sales.productsCatalog}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                sales: { ...rp.sales, productsCatalog: e.target.value },
                              },
                            })
                          }
                          placeholder="לדוגמה: חבילת בסיס ב-99 ש״ח לחודש, חבילת פרימיום כוללת תמיכה מלאה ב-179 ש״ח לחודש..."
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          יתרונות בולטים ונקודות שכנוע (למה לקנות אצלנו?)
                        </label>
                        <textarea
                          rows={2}
                          value={rp.sales.uniqueSellingPoints}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                sales: { ...rp.sales, uniqueSellingPoints: e.target.value },
                              },
                            })
                          }
                          placeholder="אחריות מלאה לשנתיים, שירות לקוחות VIP, אלפי לקוחות מרוצים..."
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          מבצע חם / הטבה לסגירה בשיחה זו
                        </label>
                        <textarea
                          rows={2}
                          value={rp.sales.currentPromo}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                sales: { ...rp.sales, currentPromo: e.target.value },
                              },
                            })
                          }
                          placeholder="לדוגמה: לנרשמים היום בטלפון — חודש ראשון מתנה או 15% הנחה!"
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          איך לענות להתנגדויות (&quot;יקר לי&quot;, &quot;אני אחשוב על זה&quot;)
                        </label>
                        <textarea
                          rows={2}
                          value={rp.sales.objectionHandling}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                sales: { ...rp.sales, objectionHandling: e.target.value },
                              },
                            })
                          }
                          placeholder="להדגיש את החיסכון לטווח ארוך ולהציע תקופת ניסיון ללא התחייבות"
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          יעד הסגירה של השיחה (Call to Action)
                        </label>
                        <textarea
                          rows={2}
                          value={rp.sales.closingGoal}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                sales: { ...rp.sales, closingGoal: e.target.value },
                              },
                            })
                          }
                          placeholder="לקחת שם, טלפון וחבילה מבוקשת ולשלוח סיכום הזמנה במייל"
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* C. CUSTOMER SERVICE ROLE PARAMS */}
                {form.role === 'customer_service' && (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-bold text-cyan-300 mb-2">
                        רמת אמפתיה וגישת השירות של הנציג:
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {[
                          {
                            id: 'high',
                            title: 'אמפתי, מכיל ומרגיע במיוחד',
                            desc: 'מקשיב בסבלנות, מרגיע לקוחות מתוסכלים ונותן תחושת אכפתיות מלאה.',
                          },
                          {
                            id: 'practical',
                            title: 'פרקטי, מהיר וממוקד פתרון',
                            desc: 'ניגש ישר לעניין, מאבחן את התקלה במהירות ומספק פתרון תכליתי.',
                          },
                          {
                            id: 'vip',
                            title: 'שירות VIP יוקרתי ומכובד',
                            desc: 'שפה ייצוגית ומוקפדת במיוחד, יחס אישי מועדף לכל פונה.',
                          },
                        ].map((item) => {
                          const active = rp.customer_service.empathyLevel === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() =>
                                setForm({
                                  ...form,
                                  roleParams: {
                                    ...rp,
                                    customer_service: {
                                      ...rp.customer_service,
                                      empathyLevel: item.id as 'high' | 'practical' | 'vip',
                                    },
                                  },
                                })
                              }
                              className={`p-3.5 rounded-xl border text-right cursor-pointer transition-all ${
                                active
                                  ? 'bg-cyan-500/20 border-cyan-400 text-white'
                                  : 'bg-slate-950/50 border-white/10 text-slate-300 hover:border-white/25'
                              }`}
                            >
                              <div className="text-xs font-extrabold text-white">{item.title}</div>
                              <div className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                                {item.desc}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          מוצרים ושירותים שהמוקד תומך בהם
                        </label>
                        <textarea
                          rows={2}
                          value={rp.customer_service.supportedServices}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                customer_service: {
                                  ...rp.customer_service,
                                  supportedServices: e.target.value,
                                },
                              },
                            })
                          }
                          placeholder="תמיכה טכנית, בירור מצב הזמנה, עדכון פרטי מנוי, חשבוניות..."
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          הבטחת זמן מענה / SLA ללקוח
                        </label>
                        <textarea
                          rows={2}
                          value={rp.customer_service.slaPromise}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                customer_service: {
                                  ...rp.customer_service,
                                  slaPromise: e.target.value,
                                },
                              },
                            })
                          }
                          placeholder="לדוגמה: חזרה של נציג בכיר תוך 3 שעות בשעות הפעילות"
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          מדריך פתרון תקלות ושאלות נפוצות (Troubleshooting)
                        </label>
                        <textarea
                          rows={3}
                          value={rp.customer_service.troubleshootingGuide}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                customer_service: {
                                  ...rp.customer_service,
                                  troubleshootingGuide: e.target.value,
                                },
                              },
                            })
                          }
                          placeholder="לדוגמה: אם המכשיר לא נדלק יש ללחוץ 10 שניות על כפתור ההפעלה. אם שכחו סיסמה ניתן לאפס בשלוחה 5..."
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          מדיניות אחריות, החזרות וביטולים
                        </label>
                        <textarea
                          rows={2}
                          value={rp.customer_service.refundWarrantyPolicy}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                customer_service: {
                                  ...rp.customer_service,
                                  refundWarrantyPolicy: e.target.value,
                                },
                              },
                            })
                          }
                          placeholder="החזרה תוך 14 יום באריזה מקורית, שנת אחריות מלאה על תקלות יצרן"
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          נוהל העברת פנייה לנציג אנושי / מנהל
                        </label>
                        <textarea
                          rows={2}
                          value={rp.customer_service.escalationPolicy}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                customer_service: {
                                  ...rp.customer_service,
                                  escalationPolicy: e.target.value,
                                },
                              },
                            })
                          }
                          placeholder="לקחת שם, טלפון ופירוט התקלה ולשלוח מייל מסודר לצוות התמיכה"
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* D. FREE CHAT ROLE PARAMS */}
                {form.role === 'free_chat' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          שם הדמות של הבוט בשיחה
                        </label>
                        <input
                          type="text"
                          value={rp.free_chat.botPersonaName}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                free_chat: {
                                  ...rp.free_chat,
                                  botPersonaName: e.target.value,
                                },
                              },
                            })
                          }
                          placeholder="לדוגמה: החכם היומי / ימות AI"
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          אופי וסגנון השיחה החופשית
                        </label>
                        <select
                          value={rp.free_chat.conversationMode}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                free_chat: {
                                  ...rp.free_chat,
                                  conversationMode: e.target.value as
                                    | 'warm_friend'
                                    | 'wise_advisor'
                                    | 'storyteller'
                                    | 'intellectual_debate',
                                },
                              },
                            })
                          }
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl cursor-pointer"
                        >
                          <option value="warm_friend" className="bg-slate-900 text-white">
                            חבר קרוב, קשוב ומעודד
                          </option>
                          <option value="wise_advisor" className="bg-slate-900 text-white">
                            יועץ חכם, מעמיק ושקול
                          </option>
                          <option value="storyteller" className="bg-slate-900 text-white">
                            מספר סיפורים מרתק ומשעשע
                          </option>
                          <option value="intellectual_debate" className="bg-slate-900 text-white">
                            בר-פלוגתא מעניין לדיון וחשיבה
                          </option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          רמת סינון תכנים וצניעות בשיחה
                        </label>
                        <select
                          value={rp.free_chat.contentFilterLevel}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                free_chat: {
                                  ...rp.free_chat,
                                  contentFilterLevel: e.target.value as
                                    | 'strict_kosher'
                                    | 'family'
                                    | 'open',
                                },
                              },
                            })
                          }
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl cursor-pointer"
                        >
                          <option value="strict_kosher" className="bg-slate-900 text-white">
                            כשר ושמור למהדרין (מותאם למגזר החרדי/דתי)
                          </option>
                          <option value="family" className="bg-slate-900 text-white">
                            נקי ומשפחתי (מתאים לכל גיל)
                          </option>
                          <option value="open" className="bg-slate-900 text-white">
                            פתוח (כל נושא חוקי ומכבד)
                          </option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          סיפור רקע ואופי הדמות
                        </label>
                        <textarea
                          rows={2}
                          value={rp.free_chat.personaBackground}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                free_chat: {
                                  ...rp.free_chat,
                                  personaBackground: e.target.value,
                                },
                              },
                            })
                          }
                          placeholder="לדוגמה: תלמיד חכם ומומחה להיסטוריה ומדע שאוהב לעזור לכל אדם בשמחה..."
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          תחומי עניין ונושאים מועדפים לשיחה
                        </label>
                        <textarea
                          rows={2}
                          value={rp.free_chat.favoriteTopics}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                free_chat: {
                                  ...rp.free_chat,
                                  favoriteTopics: e.target.value,
                                },
                              },
                            })
                          }
                          placeholder="פרשת שבוע, הלכה, מדע, היסטוריה, חידות, עצות לחיים וסיפורי צדיקים"
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* E. VOICE COLLECTOR ROLE PARAMS */}
                {form.role === 'voice_collector' && (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-400/25 text-xs text-amber-100 leading-relaxed">
                      בתפקיד זה המתקשר שומע את הודעת הפתיחה, משאיר <strong>הקלטה קולית אחת בלבד</strong>, והמערכת מתמללת ושומרת אותה תחת הלשונית <strong>״הקלטות והפקת מסמכים״</strong>. משם (וכן משלוחת הניהול הטלפונית) תוכל לערוך, למחוק ולהפיק עלון / כתבה / מסמך בקובץ PDF או Word להורדה או למשלוח אוטומטי ומתוזמן במייל.
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          מה יקרה מיד לאחר סיום ההקלטה ומשפט הסיום?
                        </label>
                        <select
                          value={rp.voice_collector?.afterRecordAction || 'hangup'}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                voice_collector: {
                                  ...rp.voice_collector,
                                  afterRecordAction: e.target.value as 'hangup' | 'goto_ext',
                                },
                              },
                            })
                          }
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl cursor-pointer"
                        >
                          <option value="hangup" className="bg-slate-900 text-white">
                            נתק את השיחה בסיום
                          </option>
                          <option value="goto_ext" className="bg-slate-900 text-white">
                            החזר לתפריט הקודם / העבר לשלוחה אחרת
                          </option>
                        </select>
                      </div>

                      {rp.voice_collector?.afterRecordAction === 'goto_ext' && (
                        <div>
                          <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                            יעד החזרה (/ לתפריט ראשי, .. לשלוחה קודמת, או מספר שלוחה)
                          </label>
                          <input
                            type="text"
                            dir="ltr"
                            value={rp.voice_collector?.returnToExt ?? '/'}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                roleParams: {
                                  ...rp,
                                  voice_collector: {
                                    ...rp.voice_collector,
                                    returnToExt: e.target.value,
                                  },
                                },
                              })
                            }
                            placeholder="/ או .. או 1"
                            className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
                          />
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          אורך הקלטה מקסימלי למאזין (בשניות)
                        </label>
                        <input
                          type="number"
                          min={15}
                          max={600}
                          value={rp.voice_collector?.recordMaxSec ?? 180}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                voice_collector: {
                                  ...rp.voice_collector,
                                  recordMaxSec: Math.min(
                                    600,
                                    Math.max(15, Number(e.target.value) || 180)
                                  ),
                                },
                              },
                            })
                          }
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl font-mono"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                            סוג המסמך ברירת מחדל
                          </label>
                          <select
                            value={rp.voice_collector?.documentType || 'newsletter'}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                roleParams: {
                                  ...rp,
                                  voice_collector: {
                                    ...rp.voice_collector,
                                    documentType: e.target.value as
                                      | 'newsletter'
                                      | 'article'
                                      | 'document',
                                  },
                                },
                              })
                            }
                            className="w-full px-3 py-2.5 text-sm glass-input rounded-xl cursor-pointer"
                          >
                            <option value="newsletter" className="bg-slate-900 text-white">
                              עלון
                            </option>
                            <option value="article" className="bg-slate-900 text-white">
                              כתבה
                            </option>
                            <option value="document" className="bg-slate-900 text-white">
                              מסמך
                            </option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                            פורמט הקובץ
                          </label>
                          <select
                            value={rp.voice_collector?.outputFormat || 'pdf'}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                roleParams: {
                                  ...rp,
                                  voice_collector: {
                                    ...rp.voice_collector,
                                    outputFormat: e.target.value as 'pdf' | 'word',
                                  },
                                },
                              })
                            }
                            className="w-full px-3 py-2.5 text-sm glass-input rounded-xl cursor-pointer"
                          >
                            <option value="pdf" className="bg-slate-900 text-white">
                              PDF
                            </option>
                            <option value="word" className="bg-slate-900 text-white">
                              Word (.docx)
                            </option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          כותרת קבועה לעלון / מסמך
                        </label>
                        <input
                          type="text"
                          value={rp.voice_collector?.documentTitlePrefix ?? ''}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                voice_collector: {
                                  ...rp.voice_collector,
                                  documentTitlePrefix: e.target.value,
                                },
                              },
                            })
                          }
                          placeholder="עלון ועדכוני המערכת"
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                          סגנון הכתיבה והעריכה
                        </label>
                        <input
                          type="text"
                          value={rp.voice_collector?.writingStyle ?? ''}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              roleParams: {
                                ...rp,
                                voice_collector: {
                                  ...rp.voice_collector,
                                  writingStyle: e.target.value,
                                },
                              },
                            })
                          }
                          placeholder="עלוני, מרתק, ברור ומכבד בעברית תקנית"
                          className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-cyan-300 mb-1.5">
                        הוראות עריכה קבועות להפקת העלון / הכתבה / המסמך
                      </label>
                      <textarea
                        rows={3}
                        value={rp.voice_collector?.writingInstructions ?? ''}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            roleParams: {
                              ...rp,
                              voice_collector: {
                                ...rp.voice_collector,
                                writingInstructions: e.target.value,
                              },
                            },
                          })
                        }
                        placeholder="אחד את כל ההקלטות והדיווחים למסמך מסודר עם כותרות משנה ברורות..."
                        className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                      />
                    </div>
                  </div>
                )}

                </fieldset>

                {/* Owner / Receptionist / Customer Service Notification Email Field */}
                <fieldset disabled={isLocked('ownerPhones')} className="pt-4 border-t border-white/10 disabled:opacity-65">
                  <label
                    htmlFor="cfg-role-notification-email"
                    className="flex flex-wrap items-center gap-2 text-xs font-extrabold text-amber-300 mb-1.5"
                  >
                    <Mail className="w-4 h-4 text-amber-400" />
                    <span>כתובת מייל לקבלת פניות, הודעות מזכירות וסיכומי שיחות מהבוט (מזכיר / שירות לקוחות / מכירות)</span>
                    {renderLockedBadge('ownerPhones')}
                  </label>
                  <p className="text-xs text-slate-300 mb-2">
                    כאשר מתקשר משאיר הודעה למנהל, פותח פניית שירות לקוחות או מבקש שיחזרו אליו — הבוט ישלח אוטומטית דיווח מפורט עם שם המתקשר, מספרו ותוכן הפנייה לכתובת מייל זו:
                  </p>
                  <input
                    id="cfg-role-notification-email"
                    type="email"
                    dir="ltr"
                    value={form.notificationEmail || ''}
                    onChange={(e) => setForm({ ...form, notificationEmail: e.target.value })}
                    placeholder="office@example.com"
                    className="w-full px-4 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
                  />
                </fieldset>
              </div>

              {/* Style Selection Cards */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <label className="block text-sm font-bold text-white">
                    2. סגנון הדיבור הכללי והאווירה בשיחה:
                  </label>
                  {renderLockedBadge('style')}
                </div>
                <fieldset disabled={isLocked('style')} className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 disabled:opacity-65">
                  {options.styles.map((s) => {
                    const selected = form.style === s;
                    const info = STYLE_LABELS[s];
                    return (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setForm({ ...form, style: s as StyleType })}
                        className={`text-right p-3.5 rounded-2xl border transition-all ${
                          isLocked('style') ? 'cursor-not-allowed' : 'cursor-pointer'
                        } ${
                          selected
                            ? 'bg-blue-500/20 border-cyan-400 ring-1 ring-cyan-400/50'
                            : 'glass-subcard hover:border-white/20'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-white">
                            {info?.label || s}
                          </span>
                          {selected && (
                            <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 shadow-sm shadow-cyan-400" />
                          )}
                        </div>
                        {info?.description && (
                          <p className="text-xs text-slate-400 mt-1">{info.description}</p>
                        )}
                      </button>
                    );
                  })}
                </fieldset>
              </div>

              <fieldset disabled={isLocked('businessInfo')} className="space-y-5 disabled:opacity-65">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-400">פרטי העסק והנחיות הנציג</span>
                  {renderLockedBadge('businessInfo')}
                </div>
                {/* Business Name */}
                <div>
                  <label
                    htmlFor="cfg-business-name"
                    className="block text-sm font-bold text-slate-200 mb-1.5"
                  >
                    שם העסק, המוסד או השלוחה
                  </label>
                  <input
                    id="cfg-business-name"
                    type="text"
                    value={form.businessName}
                    onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                    placeholder="לדוגמה: מוקד שירות ותמיכה / לשכת הרב / מחלקת מכירות..."
                    className="w-full px-4 py-3 text-sm glass-input rounded-xl"
                  />
                </div>

                {/* Business Info */}
                <div>
                  <label
                    htmlFor="cfg-business-info"
                    className="block text-sm font-bold text-slate-200 mb-1"
                  >
                    מאגר מידע כללי על העסק והשירותים (עליו הנציג יסתמך בתשובותיו)
                  </label>
                  <p className="text-xs text-slate-400 mb-2">
                    כתוב כאן באופן חופשי את כל הפרטים שחשוב שהנציג בשלוחה זו ידע: שעות פעילות, כתובת, מחירים, תשובות לשאלות נפוצות ונהלים.
                  </p>
                  <textarea
                    id="cfg-business-info"
                    rows={4}
                    value={form.businessInfo}
                    onChange={(e) => setForm({ ...form, businessInfo: e.target.value })}
                    placeholder="לדוגמה: אנחנו נמצאים ברחוב הרצל 15 בני ברק. שעות מענה: א'-ה' 09:00-19:00. משלוח עד הבית עולה 35 ש״ח או חינם בהזמנה מעל 250 ש״ח..."
                    className="w-full px-4 py-3 text-sm glass-input rounded-xl leading-relaxed"
                  />
                </div>

                {/* Custom Instructions */}
                <div>
                  <label
                    htmlFor="cfg-custom-instructions"
                    className="block text-sm font-bold text-slate-200 mb-1"
                  >
                    הנחיות התנהגות נוספות לנציג בשלוחה זו
                  </label>
                  <textarea
                    id="cfg-custom-instructions"
                    rows={3}
                    value={form.customInstructions}
                    onChange={(e) => setForm({ ...form, customInstructions: e.target.value })}
                    placeholder="לדוגמה: אם המתקשר מבקש הצעת מחיר מפורטת, שאל לשמו וכתובת המייל שלו ושלח לו סיכום מסודר."
                    className="w-full px-4 py-3 text-sm glass-input rounded-xl leading-relaxed"
                  />
                </div>
              </fieldset>
            </div>
          </section>
        )}

        {/* SECTION 2: Voice & Audio Studio */}
        {showSection('voice') && (
          <section className="glass-card rounded-3xl overflow-hidden">
            <div className="px-6 py-4 bg-white/[0.02] border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 flex items-center justify-center">
                  <Volume2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="flex flex-wrap items-center gap-2 text-base font-bold text-white">
                    <span>אולפן קולות קבועים והאזנה מוקדמת ({extLabel})</span>
                    {renderLockedBadge('voice')}
                  </h2>
                  <p className="text-xs text-slate-400">
                    הקול שתבחר נשמר באופן קבוע לשלוחה זו ויישאר יציב וזהה ב-100% בכל השיחות הבאות
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-3 py-1.5 rounded-xl">
                <CheckCircle2 className="w-4 h-4" />
                נעילת קול יציבה פעילה
              </span>
            </div>

            <div className="p-6 space-y-6">
              {/* Active Vault Engines Acceleration Banner */}
              {(status.vaultCapabilities || options.vaultCapabilities) && (
                <div className="p-4 rounded-2xl bg-gradient-to-l from-amber-500/15 via-slate-900/90 to-emerald-500/15 border border-amber-400/35 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
                      <Sparkles className="w-4 h-4 text-amber-400" />
                      <span>
                        האצת כספת מפתחות API פעילה במערכת (
                        {(status.vaultCapabilities || options.vaultCapabilities)?.totalVoicesAvailable ||
                          options.voices.length}{' '}
                        קולות אנושיים זמינים)
                      </span>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-bold">
                      {(status.vaultCapabilities || options.vaultCapabilities)?.activeKeyCount || 0}{' '}
                      מנועי כספת מחוברים
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px]">
                    <div className="p-2.5 rounded-xl bg-black/35 border border-white/10">
                      <span className="text-amber-300 font-bold block mb-0.5">מנועי קול פעילים:</span>
                      <span className="text-slate-200">
                        {(
                          (status.vaultCapabilities || options.vaultCapabilities)?.activeTtsEngines ||
                          []
                        ).join(' • ')}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-black/35 border border-white/10">
                      <span className="text-emerald-300 font-bold block mb-0.5">
                        מנועי זיהוי דיבור מהירים (מירוץ מקבילי):
                      </span>
                      <span className="text-slate-200">
                        {(
                          (status.vaultCapabilities || options.vaultCapabilities)?.activeSttEngines ||
                          []
                        ).join(' • ')}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-black/35 border border-white/10">
                      <span className="text-cyan-300 font-bold block mb-0.5">
                        מנועי שיחה רציפה:
                      </span>
                      <span className="text-slate-200">
                        {(
                          (status.vaultCapabilities || options.vaultCapabilities)
                            ?.activeChatEngines || []
                        ).join(' • ')}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              <fieldset disabled={isLocked('voice')} className="space-y-6 disabled:opacity-65">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* Voice Select Dropdown Grouped by Category (59 Voices) */}
                <div>
                  <label
                    htmlFor="cfg-voice-name"
                    className="block text-sm font-bold text-slate-200 mb-1.5"
                  >
                    דגם הקול הקבוע לשלוחה זו ({options.voices.length} קולות אנושיים)
                  </label>
                  <select
                    id="cfg-voice-name"
                    value={form.voice.name}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        voice: { ...form.voice, name: e.target.value },
                      })
                    }
                    className="w-full px-3.5 py-3 text-sm glass-input rounded-xl font-medium cursor-pointer"
                  >
                    {[
                      {
                        cat: 'elevenlabs_male',
                        title: '⭐ קולות פרימיום אנושיים — ElevenLabs Human V3 (גברים)',
                      },
                      {
                        cat: 'elevenlabs_female',
                        title: '⭐ קולות פרימיום אנושיים — ElevenLabs Human V3 (נשים)',
                      },
                      {
                        cat: 'studio_male_a',
                        title: '🎙️ גוגל סטודיו Chirp3-HD — גברים (סמכותיים ועסקיים)',
                      },
                      {
                        cat: 'studio_male_b',
                        title: '🎙️ גוגל סטודיו Chirp3-HD — גברים (שיחתיים ולבביים)',
                      },
                      {
                        cat: 'studio_female_a',
                        title: '🎙️ גוגל סטודיו Chirp3-HD — נשים (מקצועיות וייצוגיות)',
                      },
                      {
                        cat: 'studio_female_b',
                        title: '🎙️ גוגל סטודיו Chirp3-HD — נשים (דינמיות ונעימות)',
                      },
                      {
                        cat: 'openai_azure',
                        title: '🌐 קולות OpenAI Realtime HD & Microsoft Azure HD',
                      },
                    ].map((group) => {
                      const groupVoices = options.voices.filter((v) => v.category === group.cat);
                      if (groupVoices.length === 0) return null;
                      return (
                        <optgroup
                          key={group.cat}
                          label={group.title}
                          className="bg-slate-950 text-amber-300 font-bold"
                        >
                          {groupVoices.map((v) => (
                            <option
                              key={v.name}
                              value={v.name}
                              className="bg-slate-900 text-white font-normal"
                            >
                              {v.label}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                    {options.voices.filter((v) => !v.category).length > 0 && (
                      <optgroup label="קולות נוספים" className="bg-slate-950 text-amber-300">
                        {options.voices
                          .filter((v) => !v.category)
                          .map((v) => (
                            <option key={v.name} value={v.name} className="bg-slate-900 text-white">
                              {v.label}
                            </option>
                          ))}
                      </optgroup>
                    )}
                  </select>
                </div>

                {/* Speaking Rate Slider */}
                <div className="p-3.5 rounded-2xl glass-subcard">
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="cfg-speaking-rate"
                      className="text-sm font-bold text-slate-200"
                    >
                      מהירות הקראה
                    </label>
                    <span
                      className="text-xs font-bold text-cyan-300 font-mono tabular-nums bg-cyan-500/15 border border-cyan-500/30 px-2 py-0.5 rounded"
                      dir="ltr"
                    >
                      {form.voice.speakingRate.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    id="cfg-speaking-rate"
                    type="range"
                    min={0.7}
                    max={1.3}
                    step={0.05}
                    value={form.voice.speakingRate}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        voice: { ...form.voice, speakingRate: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-cyan-400 cursor-pointer"
                  />
                  <div className="flex justify-between text-[11px] text-slate-400 mt-1">
                    <span>איטי (0.7)</span>
                    <span>רגיל (1.0)</span>
                    <span>מהיר (1.3)</span>
                  </div>
                </div>

                {/* Nikud Toggle */}
                <div className="p-3.5 rounded-2xl glass-subcard flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold text-white">הוספת ניקוד אוטומטי</div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      מנחה את הבינה המלאכותית לנקד את התשובות להגייה מדויקת יותר
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={form.useNikud}
                      onChange={(e) => setForm({ ...form, useNikud: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-slate-700 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-cyan-400 rounded-full peer peer-checked:after:-translate-x-full after:content-[''] after:absolute after:top-[2px] after:right-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-500"></div>
                  </label>
                </div>
              </div>

              {/* Vault-Unlocked Voice Engine & Expressiveness Controls */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl glass-subcard space-y-2 border border-amber-400/25">
                  <label
                    htmlFor="cfg-voice-provider"
                    className="block text-xs font-extrabold text-amber-300"
                  >
                    מנוע הפקת קול מועדף (בהתאם למפתחות הכספת)
                  </label>
                  <select
                    id="cfg-voice-provider"
                    value={form.voice.provider || 'auto'}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        voice: {
                          ...form.voice,
                          provider: e.target.value as VoiceProviderPreference,
                        },
                      })
                    }
                    className="w-full px-3.5 py-2.5 text-xs font-bold glass-input rounded-xl cursor-pointer"
                  >
                    <option value="auto" className="bg-slate-900 text-white">
                      אוטומטי חכם (מומלץ — ElevenLabs V3 כשאקטיבי בכספת + גיבוי רב-שכבתי)
                    </option>
                    <option value="elevenlabs" className="bg-slate-900 text-white">
                      ElevenLabs Human V3 בלבד (אינטונציה אנושית ישראלית חיה)
                    </option>
                    <option value="google" className="bg-slate-900 text-white">
                      Google AI Studio / Cloud Chirp3-HD
                    </option>
                    <option value="openai" className="bg-slate-900 text-white">
                      OpenAI Realtime Audio HD (Onyx / Nova / Shimmer)
                    </option>
                    <option value="azure" className="bg-slate-900 text-white">
                      Microsoft Azure Neural HD (אברי / הילה)
                    </option>
                  </select>
                  <p className="text-[11px] text-slate-400">
                    במצב אוטומטי חכם, כל 59 הקולות מופקים אוטומטית באיכות האנושית הגבוהה ביותר לפי המפתחות הפעילים בכספת.
                  </p>
                </div>

                <div className="p-4 rounded-2xl glass-subcard space-y-2 border border-cyan-400/25">
                  <label
                    htmlFor="cfg-voice-expressiveness"
                    className="block text-xs font-extrabold text-cyan-300"
                  >
                    רמת רגש, חום והבעה בקול (ניתן לשינוי גם בטלפון בתפריט 3 מקש 6)
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      {
                        id: 'natural' as VoiceExpressivenessLevel,
                        label: 'טבעי ומאוזן',
                        desc: 'דיבור אנושי רגיל',
                      },
                      {
                        id: 'expressive' as VoiceExpressivenessLevel,
                        label: 'רגשי וחי',
                        desc: 'אינטונציה חמה ועשירה',
                      },
                      {
                        id: 'broadcast' as VoiceExpressivenessLevel,
                        label: 'קרייני ורשמי',
                        desc: 'יציב, חד וייצוגי',
                      },
                    ].map((exp) => {
                      const active = (form.voice.expressiveness || 'natural') === exp.id;
                      return (
                        <button
                          key={exp.id}
                          type="button"
                          onClick={() =>
                            setForm({
                              ...form,
                              voice: { ...form.voice, expressiveness: exp.id },
                            })
                          }
                          className={`p-2.5 rounded-xl border text-right cursor-pointer transition-all ${
                            active
                              ? 'bg-cyan-500/20 border-cyan-400 text-white'
                              : 'bg-black/30 border-white/10 text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <div className="text-xs font-extrabold">{exp.label}</div>
                          <div className="text-[10px] text-slate-400 mt-0.5">{exp.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              </fieldset>

              {/* Interactive Audio Preview Studio */}
              <div className="p-5 rounded-2xl bg-gradient-to-l from-indigo-950/70 via-slate-900/90 to-blue-950/70 border border-indigo-500/30 space-y-4">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
                  <div className="flex-1">
                    <label
                      htmlFor="tts-preview-text"
                      className="block text-xs font-semibold text-cyan-300 mb-1.5"
                    >
                      בדיקת הקול הנבחר — הקלד משפט כלשהו ולחץ על &quot;האזן&quot; (זהו בדיוק הקול שישמעו בטלפון):
                    </label>
                    <input
                      id="tts-preview-text"
                      type="text"
                      value={previewText}
                      onChange={(e) => setPreviewText(e.target.value)}
                      placeholder="הקלד משפט בעברית לבדיקת הקול..."
                      className="w-full px-4 py-2.5 text-sm glass-input rounded-xl"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleListenPreview}
                    disabled={previewLoading}
                    className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-bold text-slate-950 bg-gradient-to-l from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 disabled:opacity-60 rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-lg shadow-emerald-950/50"
                  >
                    {previewLoading ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        מפיק דגימת קול...
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-4 h-4" />
                        האזן לקול
                      </>
                    )}
                  </button>
                </div>

                {audioDataUrl && (
                  <div className="pt-3 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <span className="text-xs text-slate-300">
                      משמיע דגימה עבור הקול:{' '}
                      <strong className="font-mono text-cyan-300">
                        {options.voices.find((v) => v.name === form.voice.name)?.label ||
                          form.voice.name}
                      </strong>
                    </span>
                    <audio
                      ref={audioRef}
                      controls
                      src={audioDataUrl}
                      className="h-9 w-full sm:w-80 rounded-lg"
                    />
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* SECTION 3: Greeting, Goodbye & Topics */}
        {showSection('messages') && (
          <section className="glass-card rounded-3xl overflow-hidden">
            <div className="px-6 py-4 bg-white/[0.02] border-b border-white/10 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
                <MessageSquare className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-white">
                  הודעות פתיחה, סיום והגבלת נושאי שיחה ({extLabel})
                </h2>
                <p className="text-xs text-slate-400">
                  קבע מה המתקשר ישמע בתחילת השיחה ובסיומה, ואילו נושאים מותרים או אסורים לשיחה בשלוחה זו
                </p>
              </div>
            </div>

            <div className="p-6 space-y-6">
              <fieldset disabled={isLocked('messages')} className="space-y-2 disabled:opacity-65">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-400">הודעות מערכת קבועות</span>
                  {renderLockedBadge('messages')}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  <div>
                    <label
                      htmlFor="cfg-greeting"
                      className="block text-sm font-bold text-slate-200 mb-1.5"
                    >
                      משפט פתיחה בתחילת שיחה
                    </label>
                    <input
                      id="cfg-greeting"
                      type="text"
                      value={form.greeting}
                      onChange={(e) => setForm({ ...form, greeting: e.target.value })}
                      placeholder="שלום, איך אפשר לעזור?"
                      className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="cfg-goodbye"
                      className="block text-sm font-bold text-slate-200 mb-1.5"
                    >
                      משפט פרידה בסיום שיחה
                    </label>
                    <input
                      id="cfg-goodbye"
                      type="text"
                      value={form.goodbye}
                      onChange={(e) => setForm({ ...form, goodbye: e.target.value })}
                      placeholder="תודה רבה ולהתראות."
                      className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="cfg-consent"
                      className="block text-sm font-bold text-slate-200 mb-1.5"
                    >
                      הודעת גילוי נאות / הקלטה (אופציונלי)
                    </label>
                    <input
                      id="cfg-consent"
                      type="text"
                      value={form.consentMessage}
                      onChange={(e) => setForm({ ...form, consentMessage: e.target.value })}
                      placeholder="מושמע מיד לפני משפט הפתיחה"
                      className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                    />
                  </div>
                </div>
              </fieldset>

              {/* Global Super-Admin Mandatory Restrictions (Read-Only for local manager) */}
              {status.globalPolicy &&
                (status.globalPolicy.enforceStrictKosherFilter ||
                  (status.globalPolicy.forcedBlockedTopics || []).length > 0) && (
                  <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/35 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-rose-200">
                        <ShieldAlert className="w-4 h-4 text-rose-400" />
                        <span>חסימות חובה גלובליות מהמנהל הראשי (לא ניתנות להסרה — ניתן רק להוסיף חסימות משלך למטה)</span>
                      </span>
                      {status.globalPolicy.enforceStrictKosherFilter && (
                        <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-400/40 text-rose-200 text-[11px] font-bold">
                          סינון כשר ונקי פעיל כחובה
                        </span>
                      )}
                    </div>
                    {(status.globalPolicy.forcedBlockedTopics || []).length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {status.globalPolicy.forcedBlockedTopics.map((gTopic) => (
                          <span
                            key={gTopic}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-950/60 border border-rose-500/35 text-rose-200 text-xs font-bold"
                          >
                            <Ban className="w-3 h-3 text-rose-400" />
                            <span>{gTopic}</span>
                            <Lock className="w-3 h-3 text-rose-400/80" />
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

              <fieldset disabled={isLocked('topics')} className="pt-5 border-t border-white/10 space-y-5 disabled:opacity-65">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-400">סינון והגבלת נושאי שיחה בשלוחה</span>
                  {renderLockedBadge('topics')}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div>
                    <label
                      htmlFor="cfg-topics-mode"
                      className="block text-sm font-bold text-slate-200 mb-1.5"
                    >
                      מדיניות נושאי שיחה
                    </label>
                    <select
                      id="cfg-topics-mode"
                      value={form.topicsMode}
                      onChange={(e) =>
                        setForm({ ...form, topicsMode: e.target.value as TopicsMode })
                      }
                      className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl cursor-pointer"
                    >
                      <option value="all" className="bg-slate-900 text-white">חופשי — ניתן לשוחח על כל נושא ענייני</option>
                      <option value="allowed" className="bg-slate-900 text-white">מוגבל — מותר לשוחח אך ורק על הנושאים שברשימה</option>
                      <option value="blocked" className="bg-slate-900 text-white">סינון — אסור לשוחח על הנושאים שברשימה</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="cfg-off-topic-reply"
                      className="block text-sm font-bold text-slate-200 mb-1.5"
                    >
                      תשובת הנציג כשמתקשר חורג מהנושאים המותרים
                    </label>
                    <input
                      id="cfg-off-topic-reply"
                      type="text"
                      value={form.offTopicReply}
                      onChange={(e) => setForm({ ...form, offTopicReply: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                    />
                  </div>
                </div>

                {/* Topics List */}
                <div className="p-4 rounded-2xl glass-subcard">
                  <label className="block text-sm font-bold text-slate-200 mb-2">
                    רשימת נושאים מותרים או חסומים
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newTopic}
                      onChange={(e) => setNewTopic(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addTopic();
                        }
                      }}
                      placeholder="הקלד נושא (למשל: הזמנות, תמיכה טכנית, זמני תפילה, פוליטיקה) ולחץ הוסף..."
                      className="flex-1 px-3.5 py-2.5 text-sm glass-input rounded-xl"
                    />
                    <button
                      type="button"
                      onClick={addTopic}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-bold text-white bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-4 h-4 text-cyan-400" />
                      הוסף נושא
                    </button>
                  </div>

                  {form.topics.length > 0 ? (
                    <div className="flex flex-wrap gap-2 mt-3">
                      {form.topics.map((topic) => (
                        <span
                          key={topic}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white/10 text-white border border-white/15 rounded-lg"
                        >
                          {topic}
                          <button
                            type="button"
                            onClick={() => removeTopic(topic)}
                            className="text-slate-400 hover:text-rose-400 cursor-pointer"
                            aria-label={`הסר ${topic}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 mt-2">
                      לא הוגדרו נושאים ברשימה.
                    </p>
                  )}
                </div>
              </fieldset>
            </div>
          </section>
        )}

        {/* SECTION 4: Schedule & Access Control */}
        {showSection('schedule') && (
          <div className="space-y-6">
            {/* Schedule Card */}
            <section className="glass-card rounded-3xl overflow-hidden">
              <div className="px-6 py-4 bg-white/[0.02] border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center">
                    <Clock className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="flex flex-wrap items-center gap-2 text-base font-bold text-white">
                      <span>לוח זמנים ושעות פעילות שבועיות ({extLabel})</span>
                      {renderLockedBadge('schedule')}
                    </h2>
                    <p className="text-xs text-slate-400">
                      הגדר באילו ימים ושעות המענה האוטומטי בשלוחה זו יהיה פתוח לשיחות
                    </p>
                  </div>
                </div>

                <label className={`inline-flex items-center gap-2.5 glass-subcard px-3.5 py-2 rounded-xl ${isLocked('schedule') ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
                  <input
                    type="checkbox"
                    disabled={isLocked('schedule')}
                    checked={form.schedule.enabled}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        schedule: { ...form.schedule, enabled: e.target.checked },
                      })
                    }
                    className="w-4 h-4 accent-cyan-400 rounded cursor-pointer"
                  />
                  <span className="text-xs font-bold text-slate-200">
                    הפעל הגבלת שעות פעילות
                  </span>
                </label>
              </div>

              <fieldset disabled={isLocked('schedule')} className="p-6 space-y-6 disabled:opacity-65">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  <div className="md:col-span-2">
                    <label
                      htmlFor="cfg-closed-message"
                      className="block text-sm font-bold text-slate-200 mb-1.5"
                    >
                      הודעה למתקשרים מחוץ לשעות הפעילות (או כשהשירות מושבת)
                    </label>
                    <input
                      id="cfg-closed-message"
                      type="text"
                      value={form.closedMessage}
                      onChange={(e) => setForm({ ...form, closedMessage: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="cfg-tz"
                      className="block text-sm font-bold text-slate-200 mb-1.5"
                    >
                      אזור זמן
                    </label>
                    <input
                      id="cfg-tz"
                      type="text"
                      dir="ltr"
                      value={form.schedule.tz}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          schedule: { ...form.schedule, tz: e.target.value },
                        })
                      }
                      placeholder="Asia/Jerusalem"
                      className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
                    />
                  </div>
                </div>

                <div className="border border-white/10 rounded-2xl overflow-hidden divide-y divide-white/10">
                  {form.schedule.days.map((day, idx) => (
                    <div
                      key={DAY_NAMES_HE[idx]}
                      className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                        day.open ? 'bg-white/[0.03]' : 'bg-slate-950/40'
                      }`}
                    >
                      <label className="inline-flex items-center gap-3 cursor-pointer min-w-[140px]">
                        <input
                          type="checkbox"
                          checked={day.open}
                          onChange={(e) => updateDaySchedule(idx, 'open', e.target.checked)}
                          className="w-4 h-4 accent-cyan-400 rounded cursor-pointer"
                        />
                        <span
                          className={`text-sm font-bold ${
                            day.open ? 'text-white' : 'text-slate-500'
                          }`}
                        >
                          {DAY_NAMES_HE[idx]}
                        </span>
                      </label>

                      {day.open ? (
                        <div className="flex items-center gap-3 text-xs font-medium">
                          <span className="text-slate-400">פתיחה:</span>
                          <input
                            type="time"
                            dir="ltr"
                            value={day.from}
                            onChange={(e) => updateDaySchedule(idx, 'from', e.target.value)}
                            className="px-3 py-1.5 glass-input rounded-lg font-mono text-xs tabular-nums"
                          />
                          <span className="text-slate-400">סגירה:</span>
                          <input
                            type="time"
                            dir="ltr"
                            value={day.to}
                            onChange={(e) => updateDaySchedule(idx, 'to', e.target.value)}
                            className="px-3 py-1.5 glass-input rounded-lg font-mono text-xs tabular-nums"
                          />
                        </div>
                      ) : (
                        <span className="text-xs font-semibold text-slate-500">
                          סגור למענה
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </fieldset>
            </section>

            {/* Access Control Card */}
            <section className="glass-card rounded-3xl overflow-hidden">
              <div className="px-6 py-4 bg-white/[0.02] border-b border-white/10 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 flex items-center justify-center">
                    <Shield className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="flex flex-wrap items-center gap-2 text-base font-bold text-white">
                      <span>בקרת גישה וסינון מתקשרים ({extLabel})</span>
                      {renderLockedBadge('access')}
                    </h2>
                    <p className="text-xs text-slate-400">
                      אפשר גישה לכולם, או הגבל את השלוחה למספרי טלפון מסוימים בלבד
                    </p>
                  </div>
                </div>
              </div>

              <fieldset disabled={isLocked('access')} className="p-6 space-y-5 disabled:opacity-65">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div>
                    <label
                      htmlFor="cfg-access-mode"
                      className="block text-sm font-bold text-slate-200 mb-1.5"
                    >
                      הרשאת כניסה לשלוחה
                    </label>
                    <select
                      id="cfg-access-mode"
                      value={form.access.mode}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          access: { ...form.access, mode: e.target.value as AccessMode },
                        })
                      }
                      className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl cursor-pointer"
                    >
                      <option value="all" className="bg-slate-900 text-white">פתוח לכל המתקשרים</option>
                      <option value="whitelist" className="bg-slate-900 text-white">רשימה לבנה — רק המספרים שברשימה מורשים</option>
                      <option value="blacklist" className="bg-slate-900 text-white">רשימה שחורה — חסימת המספרים שברשימה</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="cfg-denied-message"
                      className="block text-sm font-bold text-slate-200 mb-1.5"
                    >
                      הודעה למספר חסום או ללא הרשאה
                    </label>
                    <input
                      id="cfg-denied-message"
                      type="text"
                      value={form.deniedMessage}
                      onChange={(e) => setForm({ ...form, deniedMessage: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
                    />
                  </div>
                </div>

                <div className="p-4 rounded-2xl glass-subcard">
                  <label className="block text-sm font-bold text-slate-200 mb-2">
                    מספרי טלפון ברשימת הסינון
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="tel"
                      dir="ltr"
                      value={newAccessNumber}
                      onChange={(e) => setNewAccessNumber(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addAccessNumber();
                        }
                      }}
                      placeholder="0501234567"
                      className="flex-1 px-3.5 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
                    />
                    <button
                      type="button"
                      onClick={addAccessNumber}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-bold text-white bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-4 h-4 text-cyan-400" />
                      הוסף מספר
                    </button>
                  </div>

                  {form.access.numbers.length > 0 ? (
                    <div className="flex flex-wrap gap-2 mt-3">
                      {form.access.numbers.map((num) => (
                        <span
                          key={num}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono bg-white/10 text-white border border-white/15 rounded-lg tabular-nums"
                          dir="ltr"
                        >
                          {num}
                          <button
                            type="button"
                            onClick={() => removeAccessNumber(num)}
                            className="text-slate-400 hover:text-rose-400 cursor-pointer"
                            aria-label={`הסר ${num}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 mt-2">אין מספרים ברשימה כרגע.</p>
                  )}
                </div>
              </fieldset>
            </section>
          </div>
        )}

        {/* SECTION 5: Smart Tools */}
        {showSection('tools') && (
          <section className="glass-card rounded-3xl overflow-hidden">
            <div className="px-6 py-4 bg-white/[0.02] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-300 flex items-center justify-center">
                  <Wrench className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="flex flex-wrap items-center gap-2 text-base font-bold text-white">
                    <span>יכולות מיוחדות וכלים חכמים בשיחה ({extLabel})</span>
                    {renderLockedBadge('tools')}
                  </h2>
                  <p className="text-xs text-slate-400">
                    הפעל או כבה שליחת מייל, יצירת תמונות, יצירת שירים, יצירת סרטונים ויצירת קבצים (ניתנים להפעלה וכיבוי גם בשלוחת הניהול הטלפונית — מקש 8)
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[11px] font-bold">
                כשכלי כבוי — הבוט לא יציע אותו ולא ידע כלל על קיומו
              </span>
            </div>

            <div className="p-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* 1. Email Tool */}
              <label
                className={`p-5 rounded-2xl border flex items-start gap-3.5 transition-all ${
                  isLocked('tools') ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                } ${
                  form.tools.email
                    ? 'bg-amber-500/10 border-amber-400/60 shadow-lg shadow-amber-950/30'
                    : 'glass-subcard opacity-75 hover:opacity-100'
                }`}
              >
              {/* 1. Email Tool Checkbox disabled support via parent or direct */}
              <input
                  type="checkbox"
                  disabled={isLocked('tools')}
                  checked={form.tools.email}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      tools: { ...form.tools, email: e.target.checked },
                    })
                  }
                  className="w-5 h-5 mt-0.5 accent-amber-400 rounded cursor-pointer"
                />
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <Mail className="w-4 h-4 text-amber-300" />
                    שליחת אימיילים תוך כדי שיחה
                  </div>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    מאפשר לנציג לבקש מהמתקשר להקליד כתובת מייל במקשי הטלפון (EmailKeyboard) ולשלוח לו סיכום שיחה, מענה או מידע.
                  </p>
                </div>
              </label>

              {/* 2. AI Images Tool */}
              <label
                className={`p-5 rounded-2xl border flex items-start gap-3.5 transition-all ${
                  isLocked('tools') ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                } ${
                  form.tools.images
                    ? 'bg-amber-500/10 border-amber-400/60 shadow-lg shadow-amber-950/30'
                    : 'glass-subcard opacity-75 hover:opacity-100'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={isLocked('tools')}
                  checked={form.tools.images}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      tools: { ...form.tools, images: e.target.checked },
                    })
                  }
                  className="w-5 h-5 mt-0.5 accent-amber-400 rounded cursor-pointer"
                />
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <ImageIcon className="w-4 h-4 text-amber-300" />
                    יצירת תמונות בבינה מלאכותית
                  </div>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    מאפשר למתקשר לבקש יצירת תמונה או איור לפי תיאור קולי, והנציג מפיק אותה ושולח ישירות למייל של המתקשר.
                  </p>
                </div>
              </label>

              {/* 3. AI Songs Tool */}
              <label
                className={`p-5 rounded-2xl border flex items-start gap-3.5 transition-all ${
                  isLocked('tools') ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                } ${
                  form.tools.songs !== false
                    ? 'bg-amber-500/10 border-amber-400/60 shadow-lg shadow-amber-950/30'
                    : 'glass-subcard opacity-75 hover:opacity-100'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={isLocked('tools')}
                  checked={form.tools.songs !== false}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      tools: { ...form.tools, songs: e.target.checked },
                    })
                  }
                  className="w-5 h-5 mt-0.5 accent-amber-400 rounded cursor-pointer"
                />
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <Music className="w-4 h-4 text-amber-300" />
                    יצירת שירים ומנגינות ושליחה למייל
                  </div>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    מאפשר למתקשר לבקש יצירת שיר מקורי עם מילים ולחן/קובץ שמע בנושא מבוקש ושליחתו ישירות למייל שלו.
                  </p>
                </div>
              </label>

              {/* 4. AI Videos Tool */}
              <label
                className={`p-5 rounded-2xl border flex items-start gap-3.5 transition-all ${
                  isLocked('tools') ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                } ${
                  form.tools.videos !== false
                    ? 'bg-amber-500/10 border-amber-400/60 shadow-lg shadow-amber-950/30'
                    : 'glass-subcard opacity-75 hover:opacity-100'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={isLocked('tools')}
                  checked={form.tools.videos !== false}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      tools: { ...form.tools, videos: e.target.checked },
                    })
                  }
                  className="w-5 h-5 mt-0.5 accent-amber-400 rounded cursor-pointer"
                />
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <Video className="w-4 h-4 text-amber-300" />
                    יצירת סרטונים ומצגות ושליחה למייל
                  </div>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    מאפשר למתקשר לבקש יצירת סרטון מונפש או מצגת וידאו קצרה לפי תיאור קולי ושליחתה כקובץ למייל שלו.
                  </p>
                </div>
              </label>

              {/* 5. Documents & Files Tool */}
              <label
                className={`p-5 rounded-2xl border flex items-start gap-3.5 transition-all md:col-span-2 lg:col-span-2 ${
                  isLocked('tools') ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                } ${
                  form.tools.documents !== false
                    ? 'bg-amber-500/10 border-amber-400/60 shadow-lg shadow-amber-950/30'
                    : 'glass-subcard opacity-75 hover:opacity-100'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={isLocked('tools')}
                  checked={form.tools.documents !== false}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      tools: { ...form.tools, documents: e.target.checked },
                    })
                  }
                  className="w-5 h-5 mt-0.5 accent-amber-400 rounded cursor-pointer"
                />
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <FileText className="w-4 h-4 text-amber-300" />
                    יצירת קבצים ומסמכים (Word, PDF, Excel, קוד וטקסט) ושליחתם למייל
                  </div>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    מאפשר למתקשר לבקש עריכת מכתב, חוזה, סיכום, טבלה או מסמך מקצועי — והבוט ייצר את הקובץ המוכן וישלח אותו כצרופה למייל של המתקשר.
                  </p>
                </div>
              </label>

              <fieldset disabled={isLocked('handsFree')} className="md:col-span-2 p-5 rounded-2xl glass-subcard border border-emerald-400/30 space-y-4 disabled:opacity-65">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-emerald-300">
                      <span>דיבור רציף אנושי לחלוטין (ללא הקשת # וללא השהיה)</span>
                      {renderLockedBadge('handsFree')}
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      זיהוי אוטומטי ומהיר של סיום דיבור המתקשר ומענה מיידי של הבוט ללא שום המתנה.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.handsFreeMode !== false}
                        onChange={(e) => setForm({ ...form, handsFreeMode: e.target.checked })}
                        className="w-4 h-4 accent-emerald-400 rounded cursor-pointer"
                      />
                      {form.handsFreeMode !== false ? 'פעיל' : 'כבוי'}
                    </label>
                    {form.handsFreeMode !== false && (
                      <select
                        value={form.handsFreeAutoStopSec || 2}
                        onChange={(e) =>
                          setForm({ ...form, handsFreeAutoStopSec: Number(e.target.value) })
                        }
                        className="px-3 py-1.5 text-xs font-bold glass-input rounded-xl cursor-pointer"
                      >
                        <option value={1} className="bg-slate-900 text-white">
                          אפס השהיה — רציף ומיידי (שנייה אחת)
                        </option>
                        <option value={2} className="bg-slate-900 text-white">
                          מהיר מאוד וטבעי (2 שניות)
                        </option>
                        <option value={4} className="bg-slate-900 text-white">
                          מאוזן (4 שניות)
                        </option>
                        <option value={6} className="bg-slate-900 text-white">
                          משפטים ארוכים (6 שניות)
                        </option>
                      </select>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-bold text-amber-300">
                      התפרצות חיה לשיחה (Barge-In דו-כיווני — עצירה מיידית של הבוט כשהמתקשר מדבר)
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      כאשר המתקשר מתחיל לדבר תוך כדי דברי הבוט, הבוט עוצר מיידית ומקשיב לו — ממש כמו שיחה אנושית חיה.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-amber-200 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={form.instantBargeIn !== false}
                      onChange={(e) => setForm({ ...form, instantBargeIn: e.target.checked })}
                      className="w-4 h-4 accent-amber-400 rounded cursor-pointer"
                    />
                    {form.instantBargeIn !== false ? 'התפרצות חיה פעילה' : 'כבוי'}
                  </label>
                </div>
              </fieldset>

              <fieldset disabled={isLocked('ownerPhones')} className="md:col-span-2 p-5 rounded-2xl glass-subcard border border-amber-400/30 space-y-2 disabled:opacity-65">
                <label
                  htmlFor="cfg-tools-notification-email"
                  className="flex flex-wrap items-center gap-2 text-sm font-bold text-amber-300"
                >
                  <Mail className="w-4 h-4 text-amber-400" />
                  <span>כתובת מייל של בעל המערכת / המזכירות לקבלת פניות והודעות מהבוט</span>
                  {renderLockedBadge('ownerPhones')}
                </label>
                <p className="text-xs text-slate-400">
                  הזן כאן את כתובת המייל של המשרד, המזכירות או שירות הלקוחות. בכל פעם שהבוט משמש כמזכיר, שירות לקוחות או נציג מכירות ומתקשר משאיר אצלו הודעה או פנייה — הבוט ישלח את פרטי הפנייה ישירות למייל זה.
                </p>
                <input
                  id="cfg-tools-notification-email"
                  type="email"
                  dir="ltr"
                  value={form.notificationEmail || ''}
                  onChange={(e) => setForm({ ...form, notificationEmail: e.target.value })}
                  placeholder="your-email@gmail.com"
                  className="w-full px-4 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
                />
              </fieldset>
            </div>
          </section>
        )}

        {/* Bottom Save Bar */}
        <div className="glass-card rounded-3xl p-4 sm:px-6 flex items-center justify-between">
          <span className="text-xs text-slate-400">
            כל לחיצה על שמירה מעדכנת את ההגדרות של {extLabel} בשרת ובענן הקבוע של ימות המשיח.
          </span>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-bold text-white btn-glow disabled:opacity-60 rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            {saving ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                שומר שינויים...
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                שמור את כל ההגדרות ל{extLabel}
              </>
            )}
          </button>
        </div>
      </form>

      {/* Secrets Card */}
      {showSection('tools') && (
        <SecretsCard
          tenantId={tenantId}
          token={token}
          status={status}
          locked={isLocked('secrets')}
          onStatusRefresh={onStatusRefresh}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
