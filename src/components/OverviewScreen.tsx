import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  RefreshCw,
  Power,
  Volume2,
  ArrowLeft,
  Radio,
  Database,
  Layers,
  Plus,
  Briefcase,
  TrendingUp,
  Headphones,
  MessageSquare,
  Save,
  PhoneForwarded,
  Trash2,
  Mail,
  Image as ImageIcon,
  Music,
  Video,
  FileText,
  Lock,
} from 'lucide-react';
import {
  RoleType,
  StyleType,
  DEFAULT_PRESETS,
  DEFAULT_ROLE_PARAMS,
  DEFAULT_VOICES,
  LockableSettingKey,
  RoleSpecificParams,
  STYLE_LABELS,
  TenantConfig,
  TenantStatus,
  VoiceExpressivenessLevel,
  VoiceProviderPreference,
} from '../types';
import { deleteCallerMemory, previewTts, setupYemotExtensionAuto, updateConfig } from '../api';
import { SecretsCard } from './SecretsCard';
import { LiveVoiceChatSimulator } from './LiveVoiceChatSimulator';

interface OverviewScreenProps {
  tenantId: string;
  token: string;
  activeExt: string;
  status: TenantStatus;
  config: TenantConfig;
  onStatusRefresh: () => Promise<void>;
  onConfigUpdate: (next: TenantConfig) => void;
  onSwitchExt: (ext: string) => Promise<void>;
  onNavigate: (
    tab: 'overview' | 'settings' | 'recordings' | 'manager_inquiries' | 'yemot' | 'privacy'
  ) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const OverviewScreen: React.FC<OverviewScreenProps> = ({
  tenantId,
  token,
  activeExt,
  status,
  config,
  onStatusRefresh,
  onConfigUpdate,
  onSwitchExt,
  onNavigate,
  onNotify,
}) => {
  const [togglingStatus, setTogglingStatus] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [newExtNum, setNewExtNum] = useState('');
  const [newExtRole, setNewExtRole] = useState<RoleType>('sales');
  const [creatingExt, setCreatingExt] = useState(false);

  // Quick Role, Rhetoric & Voice Editor state
  const [quickRole, setQuickRole] = useState<RoleType>(config.role);
  const [quickStyle, setQuickStyle] = useState<StyleType>(config.style);
  const [quickVoice, setQuickVoice] = useState<string>(config.voice.name);
  const [quickVoiceProvider, setQuickVoiceProvider] = useState<VoiceProviderPreference>(
    config.voice.provider || 'auto'
  );
  const [quickVoiceExpressiveness, setQuickVoiceExpressiveness] =
    useState<VoiceExpressivenessLevel>(config.voice.expressiveness || 'natural');
  const [quickBusinessName, setQuickBusinessName] = useState<string>(config.businessName || '');
  const [quickGreeting, setQuickGreeting] = useState<string>(config.greeting || '');
  const [quickRoleParams, setQuickRoleParams] = useState<RoleSpecificParams>(
    config.roleParams || DEFAULT_ROLE_PARAMS
  );
  const [savingQuickConfig, setSavingQuickConfig] = useState(false);
  const [clearingCaller, setClearingCaller] = useState<string | null>(null);
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [quickHandsFreeMode, setQuickHandsFreeMode] = useState<boolean>(
    config.handsFreeMode !== false
  );
  const [quickHandsFreeSec, setQuickHandsFreeSec] = useState<number>(
    config.handsFreeAutoStopSec || 2
  );
  const [quickInstantBargeIn, setQuickInstantBargeIn] = useState<boolean>(
    config.instantBargeIn !== false
  );
  const [quickTools, setQuickTools] = useState({
    email: config.tools.email !== false,
    images: config.tools.images !== false,
    songs: config.tools.songs !== false,
    videos: config.tools.videos !== false,
    documents: config.tools.documents !== false,
  });

  const isLocked = (key: LockableSettingKey): boolean => {
    if (key === 'role' && status.governance?.roleMode === 'locked') return true;
    return Boolean(status.governance?.lockedFields?.includes(key));
  };

  const renderLockedBadge = (key: LockableSettingKey) =>
    isLocked(key) ? (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[10px] font-bold">
        <Lock className="w-3 h-3" />
        נעול ע״י מנהל ראשי
      </span>
    ) : null;

  const handleQuickVoicePreview = async (voiceToTest?: string) => {
    const vName = voiceToTest || quickVoice;
    if (!vName) return;
    setPreviewingVoice(true);
    try {
      const sample =
        quickGreeting.trim() ||
        'שלום וברכה, כך הקול שלי נשמע במענה הטלפוני של המערכת.';
      const res = await previewTts(tenantId, token, vName, sample, {
        speakingRate: config.voice.speakingRate,
        provider: quickVoiceProvider,
        expressiveness: quickVoiceExpressiveness,
        useNikud: config.useNikud,
      });
      if (res.base64) {
        const url = `data:${res.mime || 'audio/wav'};base64,${res.base64}`;
        setPreviewAudioUrl(url);
        const audio = new Audio(url);
        audio.play().catch(() => {});
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'הפקת דגימת הקול נכשלה.';
      onNotify('error', msg);
    } finally {
      setPreviewingVoice(false);
    }
  };

  useEffect(() => {
    setQuickRole(config.role);
    setQuickStyle(config.style);
    setQuickVoice(config.voice.name);
    setQuickVoiceProvider(config.voice.provider || 'auto');
    setQuickVoiceExpressiveness(config.voice.expressiveness || 'natural');
    setQuickBusinessName(config.businessName || '');
    setQuickGreeting(config.greeting || '');
    setQuickHandsFreeMode(config.handsFreeMode !== false);
    setQuickHandsFreeSec(config.handsFreeAutoStopSec || 2);
    setQuickInstantBargeIn(config.instantBargeIn !== false);
    setQuickTools({
      email: config.tools.email !== false,
      images: config.tools.images !== false,
      songs: config.tools.songs !== false,
      videos: config.tools.videos !== false,
      documents: config.tools.documents !== false,
    });
    setQuickRoleParams({
      receptionist: {
        ...DEFAULT_ROLE_PARAMS.receptionist,
        ...(config.roleParams?.receptionist || {}),
      },
      sales: {
        ...DEFAULT_ROLE_PARAMS.sales,
        ...(config.roleParams?.sales || {}),
      },
      customer_service: {
        ...DEFAULT_ROLE_PARAMS.customer_service,
        ...(config.roleParams?.customer_service || {}),
      },
      free_chat: {
        ...DEFAULT_ROLE_PARAMS.free_chat,
        ...(config.roleParams?.free_chat || {}),
      },
      voice_collector: {
        ...DEFAULT_ROLE_PARAMS.voice_collector,
        ...(config.roleParams?.voice_collector || {}),
      },
    });
  }, [config, activeExt]);

  const callsToday = status.callsToday ?? 0;
  const dailyLimit = status.dailyCallLimit || 200;

  const extLabel = activeExt === 'main' ? 'שלוחה ראשית' : `שלוחה ${activeExt}`;
  const extensionsList =
    status.extensions && status.extensions.length > 0
      ? status.extensions
      : [
          {
            ext: activeExt || '1',
            role: config.role,
            businessName: config.businessName,
            voiceName: config.voice.name,
            enabled: config.enabled,
            greeting: config.greeting,
            memoryCallersCount: status.memoryCallersCount || 0,
          },
        ];

  const activeVoiceLabel =
    DEFAULT_VOICES.find((v) => v.name === quickVoice)?.label || quickVoice;
  const activeRoleLabel =
    DEFAULT_PRESETS.find((p) => p.id === quickRole)?.label || quickRole;

  const handleToggleEnabled = async () => {
    setTogglingStatus(true);
    try {
      const next = await updateConfig(tenantId, token, { enabled: !config.enabled }, activeExt);
      onConfigUpdate(next);
      await onStatusRefresh();
      onNotify(
        'success',
        next.enabled
          ? `המענה הקולי ב${extLabel} פעיל כעת.`
          : `המענה הקולי ב${extLabel} הושהה.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'שינוי סטטוס השלוחה נכשל.';
      onNotify('error', msg);
    } finally {
      setTogglingStatus(false);
    }
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onStatusRefresh();
      onNotify('success', 'הנתונים רועננו.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'רענון הנתונים נכשל.';
      onNotify('error', msg);
    } finally {
      setRefreshing(false);
    }
  };

  const handleCreateExtensionWithRole = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetExt = newExtNum.trim();
    if (!targetExt) {
      onNotify('error', 'נא להזין מספר שלוחה (למשל 2, 3 או 4).');
      return;
    }
    setCreatingExt(true);
    try {
      await setupYemotExtensionAuto(tenantId, token, {
        chatExt: targetExt,
      });
      await updateConfig(
        tenantId,
        token,
        {
          role: newExtRole,
          yemotChatExt: targetExt,
        },
        targetExt
      );
      await onSwitchExt(targetExt);
      await onStatusRefresh();
      setNewExtNum('');
      const roleName = DEFAULT_PRESETS.find((p) => p.id === newExtRole)?.label || newExtRole;
      onNotify('success', `שלוחה ${targetExt} הוגדרה וחוברה בתור "${roleName}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'יצירת השלוחה נכשלה.';
      onNotify('error', msg);
    } finally {
      setCreatingExt(false);
    }
  };

  const handleSaveQuickStudio = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingQuickConfig(true);
    try {
      const patch: Partial<TenantConfig> = {};
      if (!isLocked('role')) patch.role = quickRole;
      if (!isLocked('style')) patch.style = quickStyle;
      if (!isLocked('businessInfo')) patch.businessName = quickBusinessName;
      if (!isLocked('messages')) patch.greeting = quickGreeting;
      if (!isLocked('voice')) {
        patch.voice = {
          ...config.voice,
          name: quickVoice,
          provider: quickVoiceProvider,
          expressiveness: quickVoiceExpressiveness,
        };
      }
      if (!isLocked('roleParams')) patch.roleParams = quickRoleParams;
      if (!isLocked('handsFree')) {
        patch.handsFreeMode = quickHandsFreeMode;
        patch.handsFreeAutoStopSec = quickHandsFreeSec;
        patch.instantBargeIn = quickInstantBargeIn;
      }
      if (!isLocked('tools')) patch.tools = quickTools;

      const next = await updateConfig(tenantId, token, patch, activeExt);
      onConfigUpdate(next);
      await onStatusRefresh();
      onNotify('success', `הגדרות ${extLabel} נשמרו לצמיתות וסונכרנו לימות המשיח.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'שמירת ההגדרות נכשלה.';
      onNotify('error', msg);
    } finally {
      setSavingQuickConfig(false);
    }
  };

  const handleClearCallerMemory = async (phone: string) => {
    setClearingCaller(phone);
    try {
      await deleteCallerMemory(tenantId, token, phone, activeExt);
      await onStatusRefresh();
      onNotify('success', `היסטוריית השיחות של ${phone} ב${extLabel} אופסה.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'איפוס הזיכרון נכשל.';
      onNotify('error', msg);
    } finally {
      setClearingCaller(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* SECTION 1: Executive Summary & Multi-Extension Matrix */}
      <div className="glass-card rounded-3xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 border-b border-white/[0.07]">
          <div>
            <div className="text-xs font-bold text-amber-300 mb-1">
              ניהול מערכת · {status.id || tenantId}
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              {config.businessName || status.name || `מערכת ${tenantId}`}
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              ניהול שלוחות, קולות אולפן וזיכרון שיחות מבודד לכל שלוחה.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-slate-200 bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-xl transition-all cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-amber-300' : ''}`} />
              רענון נתונים
            </button>

            {renderLockedBadge('enabled')}
            <button
              type="button"
              onClick={handleToggleEnabled}
              disabled={togglingStatus || isLocked('enabled')}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition-all cursor-pointer disabled:opacity-60 ${
                config.enabled
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500/25'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/35 hover:bg-amber-500/25'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {togglingStatus
                ? 'מעדכן...'
                : config.enabled
                ? `${extLabel} פעילה`
                : `${extLabel} מושהית`}
            </button>
          </div>
        </div>

        {/* 4 Key Metric Tiles */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="p-4 rounded-2xl glass-subcard">
            <div className="text-[11px] text-slate-400 mb-1">שלוחה בעריכה</div>
            <div className="text-base font-extrabold text-amber-300">{extLabel}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              מתוך {extensionsList.length} שלוחות מוגדרות
            </div>
          </div>

          <div className="p-4 rounded-2xl glass-subcard">
            <div className="text-[11px] text-slate-400 mb-1">תפקיד השלוחה</div>
            <div className="text-base font-extrabold text-white truncate">{activeRoleLabel}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              סגנון: {STYLE_LABELS[quickStyle]?.label || quickStyle}
            </div>
          </div>

          <div className="p-4 rounded-2xl glass-subcard">
            <div className="text-[11px] text-slate-400 mb-1">קול אולפן נבחר</div>
            <div className="text-sm font-extrabold text-white truncate">{activeVoiceLabel}</div>
            <div className="text-[11px] text-emerald-400 mt-0.5">קול קבוע לכל השיחות</div>
          </div>

          <div className="p-4 rounded-2xl glass-subcard">
            <div className="text-[11px] text-slate-400 mb-1">שיחות וזיכרון</div>
            <div className="text-base font-extrabold text-white tabular-nums">
              {status.memoryCallersCount ?? 0} מתקשרים
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
              היום: {callsToday} / {dailyLimit} שיחות
            </div>
          </div>
        </div>

        {/* Active Vault Engines Acceleration Strip */}
        {status.vaultCapabilities && (
          <div className="p-4 rounded-2xl bg-gradient-to-l from-amber-500/15 via-slate-900/90 to-emerald-500/15 border border-amber-400/35 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-amber-300">
                ⚡ האצת מפתחות הכספת פעילה במערכת זו ({status.vaultCapabilities.totalVoicesAvailable} קולות אנושיים • {status.vaultCapabilities.activeKeyCount} מנועי כספת פעילים)
              </div>
              <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-bold">
                דיבור רציף + זיהוי מהיר פעיל
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
              <div className="p-2 rounded-xl bg-black/30 border border-white/10">
                <span className="text-amber-300 font-bold">קולות פעילים: </span>
                <span className="text-slate-200">
                  {status.vaultCapabilities.activeTtsEngines.join(' • ')}
                </span>
              </div>
              <div className="p-2 rounded-xl bg-black/30 border border-white/10">
                <span className="text-emerald-300 font-bold">תמלול דיבור מהיר: </span>
                <span className="text-slate-200">
                  {status.vaultCapabilities.activeSttEngines.join(' • ')}
                </span>
              </div>
              <div className="p-2 rounded-xl bg-black/30 border border-white/10">
                <span className="text-cyan-300 font-bold">מוח ושיחה רציפה: </span>
                <span className="text-slate-200">
                  {status.vaultCapabilities.activeChatEngines.join(' • ')}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Multi-Extension Switcher Grid */}
        <div className="pt-2 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400" />
              שלוחות הצ&apos;אט במערכת
            </h2>
            <span className="text-xs text-slate-400">
              בחר שלוחה לעריכה או הוסף שלוחה חדשה
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {extensionsList.map((extItem) => {
              const isSelected = extItem.ext === activeExt;
              const roleTitle =
                DEFAULT_PRESETS.find((p) => p.id === extItem.role)?.label || extItem.role;
              const voiceLabel =
                DEFAULT_VOICES.find((v) => v.name === extItem.voiceName)?.label ||
                extItem.voiceName;

              return (
                <button
                  key={extItem.ext}
                  type="button"
                  onClick={() => onSwitchExt(extItem.ext)}
                  className={`p-4 rounded-2xl border text-right transition-all cursor-pointer flex flex-col justify-between gap-2.5 ${
                    isSelected
                      ? 'bg-amber-500/10 border-amber-400/60 ring-1 ring-amber-400/30'
                      : 'glass-subcard hover:border-white/20'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="inline-flex items-center gap-1.5 text-sm font-extrabold text-white">
                        <Radio
                          className={`w-3.5 h-3.5 ${
                            isSelected ? 'text-amber-300' : 'text-slate-500'
                          }`}
                        />
                        {extItem.ext === 'main' ? 'שלוחה ראשית' : `שלוחה ${extItem.ext}`}
                      </span>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-bold rounded ${
                          isSelected
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-white/[0.06] text-slate-300'
                        }`}
                      >
                        {isSelected ? 'בעריכה' : 'פעילה'}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-amber-300/90">{roleTitle}</div>
                  </div>

                  <div className="pt-2 border-t border-white/[0.06] space-y-1 text-[11px] text-slate-400">
                    <div className="flex items-center justify-between">
                      <span>קול:</span>
                      <span className="text-slate-200 font-medium truncate max-w-[130px]">
                        {voiceLabel}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>מתקשרים בזיכרון:</span>
                      <span className="text-emerald-400 font-bold">
                        {extItem.memoryCallersCount}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}

            {/* Inline New Extension Creator */}
            <form
              onSubmit={handleCreateExtensionWithRole}
              className="p-4 rounded-2xl border border-dashed border-white/15 bg-white/[0.015] flex flex-col justify-between gap-2.5"
            >
              <fieldset disabled={isLocked('extensions')} className="space-y-2 disabled:opacity-60">
                <div className="text-xs font-extrabold text-amber-300 flex flex-wrap items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5" />
                    פתיחת שלוחה נוספת
                  </span>
                  {renderLockedBadge('extensions')}
                </div>
                <input
                  type="text"
                  dir="ltr"
                  value={newExtNum}
                  onChange={(e) => setNewExtNum(e.target.value)}
                  placeholder="מספר שלוחה (למשל 2, 3)"
                  className="w-full px-3 py-1.5 text-xs glass-input rounded-lg font-mono text-left"
                />
                <select
                  value={newExtRole}
                  onChange={(e) => setNewExtRole(e.target.value as RoleType)}
                  className="w-full px-3 py-1.5 text-xs font-bold glass-input rounded-lg cursor-pointer"
                >
                  {DEFAULT_PRESETS.map((p) => (
                    <option key={p.id} value={p.id} className="bg-slate-900 text-white">
                      {p.label}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={creatingExt || isLocked('extensions')}
                  className="w-full py-1.5 text-xs btn-glow rounded-lg cursor-pointer disabled:opacity-60"
                >
                  {creatingExt ? 'מגדיר שלוחה...' : 'צור וחבר שלוחה'}
                </button>
              </fieldset>
            </form>
          </div>
        </div>
      </div>

      {/* LIVE CONTINUOUS HEBREW VOICE CHAT SIMULATOR (Web Speech API he-IL + Server STT) */}
      <LiveVoiceChatSimulator
        tenantId={tenantId}
        token={token}
        activeExt={activeExt}
        config={config}
        onNotify={onNotify}
      />

      {/* SECTION 2: Active Extension Configuration Studio */}
      <form
        onSubmit={handleSaveQuickStudio}
        className="glass-card rounded-3xl p-6 sm:p-8 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/[0.07]">
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-white">
              הגדרות תפקיד, קול ורטוריקה — {extLabel}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              התאם את אופי הנציג, הקול והפרמטרים הייעודיים של השלוחה.
            </p>
          </div>

          <button
            type="submit"
            disabled={savingQuickConfig}
            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-xs sm:text-sm btn-glow rounded-xl cursor-pointer shrink-0"
          >
            {savingQuickConfig ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                שומר...
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                שמור שינויים ב{extLabel}
              </>
            )}
          </button>
        </div>

        {/* Role Selector */}
        <fieldset disabled={isLocked('role')} className="disabled:opacity-65">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <label className="block text-xs font-bold text-slate-300">
              סוג הנציג ב{extLabel}
            </label>
            {renderLockedBadge('role')}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              {
                id: 'receptionist' as RoleType,
                label: 'מזכירות וקבלת קהל',
                desc: 'מסירת מידע, בדיקת זמינות ולקיחת הודעות מסודרת',
                icon: <Briefcase className="w-4 h-4" />,
              },
              {
                id: 'sales' as RoleType,
                label: 'נציג מכירות',
                desc: 'הצגת מוצרים ומבצעים, מענה להתנגדויות והנעה לסגירה',
                icon: <TrendingUp className="w-4 h-4" />,
              },
              {
                id: 'customer_service' as RoleType,
                label: 'שירות לקוחות',
                desc: 'מענה לשאלות, פתרון תקלות וטיפול בפניות לפי נהלים',
                icon: <Headphones className="w-4 h-4" />,
              },
              {
                id: 'free_chat' as RoleType,
                label: 'שיחה חופשית',
                desc: 'שיחה פתוחה, ייעוץ, העשרה וסיפורים עם סינון תוכן מותאם',
                icon: <MessageSquare className="w-4 h-4" />,
              },
              {
                id: 'voice_collector' as RoleType,
                label: 'קליטת הקלטות והפקת עלון',
                desc: 'הקלטת הודעה אחת למאזין, תמלול וייצוא עלון/כתבה/מסמך למייל',
                icon: <FileText className="w-4 h-4" />,
              },
            ].map((roleOpt) => {
              const active = quickRole === roleOpt.id;
              return (
                <button
                  key={roleOpt.id}
                  type="button"
                  disabled={isLocked('role')}
                  onClick={() => setQuickRole(roleOpt.id)}
                  className={`p-4 rounded-2xl border text-right transition-all cursor-pointer disabled:cursor-not-allowed ${
                    active
                      ? 'bg-amber-500/10 border-amber-400/60 text-white'
                      : 'glass-subcard text-slate-300 hover:border-white/20'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="inline-flex items-center gap-1.5 font-extrabold text-sm text-white">
                      {roleOpt.icon}
                      {roleOpt.label}
                    </span>
                    {active && <CheckCircle2 className="w-4 h-4 text-amber-400" />}
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{roleOpt.desc}</p>
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Voice, Style & Business Name */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <fieldset disabled={isLocked('style')} className="disabled:opacity-65">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-bold text-slate-300">
                סגנון דיבור
              </label>
              {renderLockedBadge('style')}
            </div>
            <select
              value={quickStyle}
              onChange={(e) => setQuickStyle(e.target.value as StyleType)}
              className="w-full px-3.5 py-2.5 text-xs font-bold glass-input rounded-xl cursor-pointer"
            >
              {(Object.keys(STYLE_LABELS) as StyleType[]).map((st) => (
                <option key={st} value={st} className="bg-slate-900 text-white">
                  {STYLE_LABELS[st].label} — {STYLE_LABELS[st].description}
                </option>
              ))}
            </select>
          </fieldset>

          <fieldset disabled={isLocked('voice')} className="disabled:opacity-65">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                <span>קול הנציג ({DEFAULT_VOICES.length} קולות אולפן)</span>
                {renderLockedBadge('voice')}
              </label>
              <button
                type="button"
                onClick={() => handleQuickVoicePreview(quickVoice)}
                disabled={previewingVoice}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-amber-200 text-[11px] font-bold cursor-pointer disabled:opacity-50"
              >
                {previewingVoice ? (
                  <>
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    טוען...
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3 h-3" />
                    השמע דוגמה
                  </>
                )}
              </button>
            </div>
            <select
              value={quickVoice}
              onChange={(e) => {
                setQuickVoice(e.target.value);
                setPreviewAudioUrl(null);
              }}
              className="w-full px-3.5 py-2.5 text-xs font-bold glass-input rounded-xl cursor-pointer"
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
                const groupVoices = DEFAULT_VOICES.filter((v) => v.category === group.cat);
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
            </select>
            {previewAudioUrl && (
              <audio controls src={previewAudioUrl} className="mt-2 h-8 w-full rounded-lg" />
            )}
          </fieldset>

          <fieldset disabled={isLocked('businessInfo')} className="disabled:opacity-65">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-bold text-slate-300">
                שם העסק או השלוחה
              </label>
              {renderLockedBadge('businessInfo')}
            </div>
            <input
              type="text"
              value={quickBusinessName}
              onChange={(e) => setQuickBusinessName(e.target.value)}
              placeholder="למשל: משרד עו״ד כהן"
              className="w-full px-3.5 py-2.5 text-xs glass-input rounded-xl"
            />
          </fieldset>
        </div>

        {/* Quick Voice Engine & Expressiveness Row */}
        <fieldset disabled={isLocked('voice')} className="grid grid-cols-1 md:grid-cols-2 gap-4 disabled:opacity-65">
          <div>
            <label className="block text-xs font-bold text-amber-300 mb-1.5">
              מנוע קול מועדף (בהתאם למפתחות הכספת)
            </label>
            <select
              value={quickVoiceProvider}
              onChange={(e) => {
                setQuickVoiceProvider(e.target.value as VoiceProviderPreference);
                setPreviewAudioUrl(null);
              }}
              className="w-full px-3.5 py-2 text-xs font-bold glass-input rounded-xl cursor-pointer"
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
          </div>

          <div>
            <label className="block text-xs font-bold text-cyan-300 mb-1.5">
              רמת רגש והבעה בקול (ניתן לשינוי גם בטלפון בתפריט 3 מקש 6)
            </label>
            <select
              value={quickVoiceExpressiveness}
              onChange={(e) => {
                setQuickVoiceExpressiveness(e.target.value as VoiceExpressivenessLevel);
                setPreviewAudioUrl(null);
              }}
              className="w-full px-3.5 py-2 text-xs font-bold glass-input rounded-xl cursor-pointer"
            >
              <option value="natural" className="bg-slate-900 text-white">
                טבעי ומאוזן (מומלץ לשיחה יומיומית אנושית)
              </option>
              <option value="expressive" className="bg-slate-900 text-white">
                רגשי, חי ודינמי (אינטונציה חמה ועשירה במיוחד)
              </option>
              <option value="broadcast" className="bg-slate-900 text-white">
                קרייני, רשמי ויציב (חד וברור במיוחד)
              </option>
            </select>
          </div>
        </fieldset>

        {/* Natural Hands-Free & Instant Barge-In Conversation Mode */}
        <div className="p-4 rounded-2xl glass-subcard space-y-3 border border-amber-400/20">
          <fieldset disabled={isLocked('handsFree')} className="space-y-3 disabled:opacity-65">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-extrabold text-white flex flex-wrap items-center gap-2">
                <span>דיבור רציף אנושי לחלוטין (ללא הקשה על # וללא השהיה)</span>
                {renderLockedBadge('handsFree')}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                זיהוי אוטומטי ומהיר של סיום דיבור המתקשר ומענה מיידי של הבוט ללא שום המתנה.
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={quickHandsFreeMode}
                  onChange={(e) => setQuickHandsFreeMode(e.target.checked)}
                  className="w-4 h-4 accent-amber-400 rounded cursor-pointer"
                />
                {quickHandsFreeMode ? 'פעיל' : 'כבוי'}
              </label>
              {quickHandsFreeMode && (
                <select
                  value={quickHandsFreeSec}
                  onChange={(e) => setQuickHandsFreeSec(Number(e.target.value))}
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
              <div className="text-xs font-extrabold text-amber-300">
                התפרצות חיה לשיחה (Barge-In דו-כיווני — עצירה מיידית של הבוט כשהמתקשר מדבר)
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                כאשר המתקשר מתחיל לדבר תוך כדי דברי הבוט, הבוט עוצר מיידית ומקשיב לו — ממש כמו שיחה אנושית חיה.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-bold text-amber-200 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={quickInstantBargeIn}
                onChange={(e) => setQuickInstantBargeIn(e.target.checked)}
                className="w-4 h-4 accent-amber-400 rounded cursor-pointer"
              />
              {quickInstantBargeIn ? 'התפרצות חיה פעילה' : 'כבוי'}
            </label>
          </div>
          </fieldset>

          {/* 5 Smart Tools Quick Toggles */}
          <fieldset disabled={isLocked('tools')} className="pt-3 border-t border-white/10 space-y-2.5 disabled:opacity-65">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-white flex flex-wrap items-center gap-2">
                <span>יכולות יצירה וכלים חכמים בשלוחה זו (ניתן להפעיל/לכבות גם בטלפון במקש 8):</span>
                {renderLockedBadge('tools')}
              </span>
              <span className="text-[11px] text-amber-300 font-semibold">
                כלי כבוי מוסתר לחלוטין מהבוט — הוא לא יציע אותו ולא ידע עליו
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {[
                {
                  key: 'email' as const,
                  label: 'שליחת מיילים',
                  icon: <Mail className="w-3.5 h-3.5" />,
                },
                {
                  key: 'images' as const,
                  label: 'יצירת תמונות',
                  icon: <ImageIcon className="w-3.5 h-3.5" />,
                },
                {
                  key: 'songs' as const,
                  label: 'יצירת שירים',
                  icon: <Music className="w-3.5 h-3.5" />,
                },
                {
                  key: 'videos' as const,
                  label: 'יצירת סרטונים',
                  icon: <Video className="w-3.5 h-3.5" />,
                },
                {
                  key: 'documents' as const,
                  label: 'יצירת קבצים',
                  icon: <FileText className="w-3.5 h-3.5" />,
                },
              ].map((toolItem) => {
                const active = quickTools[toolItem.key];
                return (
                  <label
                    key={toolItem.key}
                    className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 cursor-pointer transition-all ${
                      active
                        ? 'bg-amber-500/15 border-amber-400/50 text-white'
                        : 'bg-black/30 border-white/10 text-slate-400'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span className={active ? 'text-amber-300' : 'text-slate-500'}>
                        {toolItem.icon}
                      </span>
                      <span>{toolItem.label}</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={(e) =>
                        setQuickTools((prev) => ({
                          ...prev,
                          [toolItem.key]: e.target.checked,
                        }))
                      }
                      className="w-3.5 h-3.5 accent-amber-400 rounded cursor-pointer"
                    />
                  </label>
                );
              })}
            </div>
          </fieldset>
        </div>

        {/* Role-Specific Parameters Panel */}
        <div className="p-5 rounded-2xl glass-subcard space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-xs font-extrabold text-amber-300 flex flex-wrap items-center gap-2">
              <span>פרמטרים ייעודיים עבור {activeRoleLabel}</span>
              {renderLockedBadge('roleParams')}
            </h3>
            <span className="text-[11px] text-slate-400">
              ניתן לעדכן גם דרך שלוחת הניהול הטלפונית
            </span>
          </div>

          <fieldset disabled={isLocked('roleParams')} className="space-y-4 disabled:opacity-65">

          {quickRole === 'receptionist' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  שם בעל התפקיד ותוארו
                </label>
                <input
                  type="text"
                  value={quickRoleParams.receptionist.ownerName}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      receptionist: { ...prev.receptionist, ownerName: e.target.value },
                    }))
                  }
                  placeholder="למשל: עו״ד דניאל כהן"
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  סטטוס זמינות נוכחי
                </label>
                <input
                  type="text"
                  value={quickRoleParams.receptionist.availabilityStatus}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      receptionist: { ...prev.receptionist, availabilityStatus: e.target.value },
                    }))
                  }
                  placeholder="למשל: נמצא בפגישה וזמין להודעות"
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  פרטים לאיסוף מהמתקשר
                </label>
                <textarea
                  rows={2}
                  value={quickRoleParams.receptionist.collectFields}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      receptionist: { ...prev.receptionist, collectFields: e.target.value },
                    }))
                  }
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  מידע קבוע למענה (כתובת, שעות פעילות ונהלים)
                </label>
                <textarea
                  rows={2}
                  value={quickRoleParams.receptionist.faqAnswers}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      receptionist: { ...prev.receptionist, faqAnswers: e.target.value },
                    }))
                  }
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
            </div>
          )}

          {quickRole === 'sales' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  מוצרים, חבילות ומחירים
                </label>
                <textarea
                  rows={2}
                  value={quickRoleParams.sales.productsCatalog}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      sales: { ...prev.sales, productsCatalog: e.target.value },
                    }))
                  }
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  יתרונות מרכזיים של השירות
                </label>
                <textarea
                  rows={2}
                  value={quickRoleParams.sales.uniqueSellingPoints}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      sales: { ...prev.sales, uniqueSellingPoints: e.target.value },
                    }))
                  }
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  מענה להתנגדויות נפוצות
                </label>
                <textarea
                  rows={2}
                  value={quickRoleParams.sales.objectionHandling}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      sales: { ...prev.sales, objectionHandling: e.target.value },
                    }))
                  }
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  סגנון שכנוע ומכירה
                </label>
                <select
                  value={quickRoleParams.sales.persuasionStyle}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      sales: {
                        ...prev.sales,
                        persuasionStyle: e.target.value as 'consultative' | 'charismatic' | 'closer',
                      },
                    }))
                  }
                  className="w-full px-3.5 py-2.5 text-xs font-bold glass-input rounded-xl cursor-pointer"
                >
                  <option value="consultative" className="bg-slate-900 text-white">
                    ייעוצי ובונה אמון
                  </option>
                  <option value="charismatic" className="bg-slate-900 text-white">
                    כריזמטי ונלהב
                  </option>
                  <option value="closer" className="bg-slate-900 text-white">
                    ממוקד סגירה מהירה
                  </option>
                </select>
              </div>
            </div>
          )}

          {quickRole === 'customer_service' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  מדיניות שירות ואחריות
                </label>
                <textarea
                  rows={2}
                  value={quickRoleParams.customer_service.refundWarrantyPolicy}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      customer_service: {
                        ...prev.customer_service,
                        refundWarrantyPolicy: e.target.value,
                      },
                    }))
                  }
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  מענה לתקלות ושאלות נפוצות
                </label>
                <textarea
                  rows={2}
                  value={quickRoleParams.customer_service.troubleshootingGuide}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      customer_service: {
                        ...prev.customer_service,
                        troubleshootingGuide: e.target.value,
                      },
                    }))
                  }
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  נוהל העברה לנציג אנושי
                </label>
                <textarea
                  rows={2}
                  value={quickRoleParams.customer_service.escalationPolicy}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      customer_service: {
                        ...prev.customer_service,
                        escalationPolicy: e.target.value,
                      },
                    }))
                  }
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  גישת שירות
                </label>
                <select
                  value={quickRoleParams.customer_service.empathyLevel}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      customer_service: {
                        ...prev.customer_service,
                        empathyLevel: e.target.value as 'high' | 'practical' | 'vip',
                      },
                    }))
                  }
                  className="w-full px-3.5 py-2.5 text-xs font-bold glass-input rounded-xl cursor-pointer"
                >
                  <option value="high" className="bg-slate-900 text-white">
                    אמפתי, סבלני ומרגיע
                  </option>
                  <option value="practical" className="bg-slate-900 text-white">
                    מעשי וממוקד פתרון
                  </option>
                  <option value="vip" className="bg-slate-900 text-white">
                    שירות אח״מים ייצוגי
                  </option>
                </select>
              </div>
            </div>
          )}

          {quickRole === 'free_chat' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  תחומי שיחה מומלצים
                </label>
                <textarea
                  rows={2}
                  value={quickRoleParams.free_chat.favoriteTopics}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      free_chat: { ...prev.free_chat, favoriteTopics: e.target.value },
                    }))
                  }
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  אופי ואישיות בן השיח
                </label>
                <textarea
                  rows={2}
                  value={quickRoleParams.free_chat.personaBackground}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      free_chat: { ...prev.free_chat, personaBackground: e.target.value },
                    }))
                  }
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  רמת סינון תוכן
                </label>
                <select
                  value={quickRoleParams.free_chat.contentFilterLevel}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      free_chat: {
                        ...prev.free_chat,
                        contentFilterLevel: e.target.value as 'strict_kosher' | 'family' | 'open',
                      },
                    }))
                  }
                  className="w-full px-3.5 py-2.5 text-xs font-bold glass-input rounded-xl cursor-pointer"
                >
                  <option value="strict_kosher" className="bg-slate-900 text-white">
                    כשר ומוקפד למהדרין
                  </option>
                  <option value="family" className="bg-slate-900 text-white">
                    משפחתי ונקי
                  </option>
                  <option value="open" className="bg-slate-900 text-white">
                    שיחה כללית פתוחה
                  </option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  אופן הובלת השיחה
                </label>
                <select
                  value={quickRoleParams.free_chat.conversationMode}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      free_chat: {
                        ...prev.free_chat,
                        conversationMode: e.target.value as
                          | 'warm_friend'
                          | 'wise_advisor'
                          | 'storyteller'
                          | 'intellectual_debate',
                      },
                    }))
                  }
                  className="w-full px-3.5 py-2.5 text-xs font-bold glass-input rounded-xl cursor-pointer"
                >
                  <option value="warm_friend" className="bg-slate-900 text-white">
                    ידידותי וקולח
                  </option>
                  <option value="wise_advisor" className="bg-slate-900 text-white">
                    יועץ מעמיק
                  </option>
                  <option value="storyteller" className="bg-slate-900 text-white">
                    מספר סיפורים
                  </option>
                  <option value="intellectual_debate" className="bg-slate-900 text-white">
                    דיון מעורר מחשבה
                  </option>
                </select>
              </div>
            </div>
          )}

          {quickRole === 'voice_collector' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-white/10">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  פעולה לאחר קליטת ההודעה של המאזין
                </label>
                <select
                  value={quickRoleParams.voice_collector.afterRecordAction}
                  onChange={(e) =>
                    setQuickRoleParams((prev) => ({
                      ...prev,
                      voice_collector: {
                        ...prev.voice_collector,
                        afterRecordAction: e.target.value as 'hangup' | 'goto_ext',
                      },
                    }))
                  }
                  className="w-full px-3.5 py-2.5 text-xs font-bold glass-input rounded-xl cursor-pointer"
                >
                  <option value="hangup" className="bg-slate-900 text-white">
                    השמעת הודעת סיום וניתוק השיחה
                  </option>
                  <option value="goto_ext" className="bg-slate-900 text-white">
                    החזרה לתפריט הראשי / מעבר לשלוחה אחרת
                  </option>
                </select>
              </div>

              {quickRoleParams.voice_collector.afterRecordAction === 'goto_ext' && (
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">
                    שלוחת יעד בסיום ההקלטה (/ לתפריט ראשי או מספר שלוחה)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={quickRoleParams.voice_collector.returnToExt}
                    onChange={(e) =>
                      setQuickRoleParams((prev) => ({
                        ...prev,
                        voice_collector: {
                          ...prev.voice_collector,
                          returnToExt: e.target.value,
                        },
                      }))
                    }
                    placeholder="/ או .. או 1"
                    className="w-full px-3.5 py-2.5 text-xs glass-input rounded-xl font-mono text-left"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  ברירת מחדל להפקת תוצר
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={quickRoleParams.voice_collector.documentType}
                    onChange={(e) =>
                      setQuickRoleParams((prev) => ({
                        ...prev,
                        voice_collector: {
                          ...prev.voice_collector,
                          documentType: e.target.value as 'newsletter' | 'article' | 'document',
                        },
                      }))
                    }
                    className="w-full px-3 py-2 text-xs font-bold glass-input rounded-xl cursor-pointer"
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
                  <select
                    value={quickRoleParams.voice_collector.outputFormat}
                    onChange={(e) =>
                      setQuickRoleParams((prev) => ({
                        ...prev,
                        voice_collector: {
                          ...prev.voice_collector,
                          outputFormat: e.target.value as 'pdf' | 'word',
                        },
                      }))
                    }
                    className="w-full px-3 py-2 text-xs font-bold glass-input rounded-xl cursor-pointer"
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

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => onNavigate('recordings')}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 rounded-xl cursor-pointer transition-colors"
                >
                  <FileText className="w-4 h-4" />
                  <span>פתח אולפן ההקלטות והפקת עלונים ({status.collectedRecordingsCount ?? 0})</span>
                </button>
              </div>
            </div>
          )}

          </fieldset>

          <fieldset disabled={isLocked('messages')} className="disabled:opacity-65">
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block text-xs font-bold text-slate-300">
                משפט פתיחה ב{extLabel}
              </label>
              {renderLockedBadge('messages')}
            </div>
            <input
              type="text"
              value={quickGreeting}
              onChange={(e) => setQuickGreeting(e.target.value)}
              className="w-full px-3.5 py-2.5 text-xs glass-input rounded-xl"
            />
          </fieldset>
        </div>
      </form>

      {/* SECTION 3: Memory & Telephone Admin Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Caller Memory Card */}
        <div className="glass-card rounded-3xl p-6 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-300 flex items-center justify-center">
                  <Database className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-white">
                    זיכרון מתקשרים — {extLabel}
                  </h3>
                  <p className="text-xs text-slate-400">
                    שמירת היסטוריית שיחה נפרדת לכל מספר טלפון
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-white/[0.05] text-amber-300 text-xs font-bold">
                {status.memoryCallersCount ?? 0} מספרים
              </span>
            </div>

            {status.memoryCallers && status.memoryCallers.length > 0 ? (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {status.memoryCallers.map((phoneStr) => (
                  <div
                    key={phoneStr}
                    className="p-2.5 rounded-xl glass-subcard flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="font-mono font-bold text-white" dir="ltr">
                      {phoneStr}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleClearCallerMemory(phoneStr)}
                      disabled={clearingCaller === phoneStr}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 font-bold cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      {clearingCaller === phoneStr ? 'מאפס...' : 'איפוס'}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-4 rounded-2xl glass-subcard text-xs text-slate-400 leading-relaxed">
                היסטוריית השיחות של כל מתקשר נשמרת אוטומטית עבור {extLabel} כדי לאפשר המשך שיחה רציף ואישי.
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between text-xs">
            <span className="text-slate-400">
              שיחות היום: <strong className="text-white">{callsToday} / {dailyLimit}</strong>
            </span>
            <button
              type="button"
              onClick={() => onNavigate('privacy')}
              className="inline-flex items-center gap-1.5 font-bold text-amber-300 hover:text-amber-200 cursor-pointer"
            >
              ניהול זיכרון ופרטיות
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Telephone Admin Menu Guide */}
        <div className="glass-card rounded-3xl p-6 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-300 flex items-center justify-center">
                  <PhoneForwarded className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-white">
                    תפריט ניהול טלפוני מוקלט בקול אולפן
                  </h3>
                  <p className="text-xs text-slate-400">
                    שלוחת ניהול:{' '}
                    <strong className="text-amber-300">
                      {status.yemotAdminExt ? `שלוחה ${status.yemotAdminExt}` : 'לא הוגדרה'}
                    </strong>
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-300">
              <div className="p-2.5 rounded-xl glass-subcard">
                <strong className="text-amber-300">1:</strong> תפקיד, סגנון ופרטי העסק
              </div>
              <div className="p-2.5 rounded-xl glass-subcard">
                <strong className="text-amber-300">2:</strong> הקלטת הנחיות מערכת בקול
              </div>
              <div className="p-2.5 rounded-xl glass-subcard">
                <strong className="text-amber-300">3:</strong> בחירת קול אולפן והדגמה חיה
              </div>
              <div className="p-2.5 rounded-xl glass-subcard">
                <strong className="text-amber-300">4:</strong> הפעלה או השהיה של השלוחה
              </div>
              <div className="p-2.5 rounded-xl glass-subcard">
                <strong className="text-amber-300">5:</strong> הקלטת פתיח והודעות מערכת
              </div>
              <div className="p-2.5 rounded-xl glass-subcard">
                <strong className="text-amber-300">6–8:</strong> נושאים, הרשאות, שעות וכלים
              </div>
              <div className="p-2.5 rounded-xl glass-subcard sm:col-span-2">
                <strong className="text-amber-300">9:</strong> איפוס זיכרון, מעבר בין שלוחות או פתיחת שלוחה חדשה
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between text-xs">
            <span className="text-slate-400">
              התפריט נשמר כהקלטה קבועה במערכת לחיסכון בעלויות
            </span>
            <button
              type="button"
              onClick={() => onNavigate('yemot')}
              className="inline-flex items-center gap-1.5 font-bold text-amber-300 hover:text-amber-200 cursor-pointer"
            >
              הגדרות חיבור לימות
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* SECTION 4: System Credentials & Secrets Card */}
      <SecretsCard
        tenantId={tenantId}
        token={token}
        status={status}
        locked={isLocked('secrets')}
        onStatusRefresh={onStatusRefresh}
        onNotify={onNotify}
      />
    </div>
  );
};
