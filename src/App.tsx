/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useCallback } from 'react';
import {
  LayoutDashboard,
  Settings,
  Cable,
  Shield,
  LogOut,
  CheckCircle2,
  AlertCircle,
  X,
  Lock,
  Phone,
  RefreshCw,
  Eye,
  EyeOff,
  Bot,
  KeyRound,
  Layers,
  Plus,
  Radio,
  UserCheck,
  FileText,
} from 'lucide-react';
import {
  DEFAULT_CONFIG,
  DEFAULT_PRESETS,
  DEFAULT_VOICES,
  NotificationMessage,
  TenantConfig,
  TenantOptions,
  TenantStatus,
} from './types';
import {
  fetchConfig,
  fetchOptions,
  fetchStatus,
  setupYemotExtensionAuto,
  updateSecrets,
} from './api';
import { OverviewScreen } from './components/OverviewScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { YemotConnectionScreen } from './components/YemotConnectionScreen';
import { PrivacyScreen } from './components/PrivacyScreen';
import { SuperAdminScreen } from './components/SuperAdminScreen';
import { ManagerInquiriesScreen } from './components/ManagerInquiriesScreen';
import { CollectedContentScreen } from './components/CollectedContentScreen';
import { PWAInstallButton } from './components/PWAInstallButton';

type ActiveTab =
  | 'overview'
  | 'settings'
  | 'recordings'
  | 'manager_inquiries'
  | 'yemot'
  | 'privacy'
  | 'super_admin';

export default function App() {
  const [tenantId, setTenantId] = useState('');
  const [token, setToken] = useState('');
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  // Hidden Super-Admin view state
  const [showSuperAdminOnLogin, setShowSuperAdminOnLogin] = useState(false);

  // Minimalist Gatekeeper fields: מספר מערכת, סיסמה, וטוקן
  const [systemNumberInput, setSystemNumberInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [customTokenInput, setCustomTokenInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Post-login Yemot credentials step if not yet configured
  const [needsYemotSetup, setNeedsYemotSetup] = useState(false);
  const [setupYemotNumber, setSetupYemotNumber] = useState('');
  const [setupYemotPassword, setSetupYemotPassword] = useState('');
  const [setupSaving, setSetupSaving] = useState(false);

  // Authenticated workspace state
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [activeExt, setActiveExt] = useState<string>('1');
  const [status, setStatus] = useState<TenantStatus | null>(null);
  const [config, setConfig] = useState<TenantConfig>(DEFAULT_CONFIG);
  const [options, setOptions] = useState<TenantOptions>({
    presets: DEFAULT_PRESETS,
    styles: ['warm', 'formal', 'brief', 'humorous', 'calm', 'energetic'],
    voices: DEFAULT_VOICES,
  });

  // New extension inline creator
  const [addingNewExt, setAddingNewExt] = useState(false);
  const [newExtInput, setNewExtInput] = useState('');
  const [creatingExt, setCreatingExt] = useState(false);

  // Notifications
  const [notification, setNotification] = useState<NotificationMessage | null>(null);

  const notify = useCallback((type: 'success' | 'error', text: string) => {
    const id = String(Date.now());
    setNotification({ id, type, text });
  }, []);

  const performLogin = useCallback(
    async (effectiveId: string, effectiveToken: string, sysNum: string, sysPass: string) => {
      setLoginLoading(true);
      setLoginError(null);

      try {
        const [statusData, optionsData] = await Promise.all([
          fetchStatus(effectiveId, effectiveToken),
          fetchOptions(effectiveId, effectiveToken),
        ]);

        const initialExt = statusData.activeExt || statusData.yemotChatExt || '1';
        const configData = await fetchConfig(effectiveId, effectiveToken, initialExt);

        let updatedStatus = statusData;

        const isPhoneLike = /^\d{7,15}$/.test(sysNum.replace(/\D/g, ''));
        if (
          (!statusData.yemotNumberSet || !statusData.yemotPasswordSet) &&
          isPhoneLike &&
          sysPass
        ) {
          try {
            await updateSecrets(effectiveId, effectiveToken, {
              yemotNumber: sysNum.replace(/\D/g, ''),
              yemotPassword: sysPass,
            });
            updatedStatus = await fetchStatus(effectiveId, effectiveToken, initialExt);
          } catch {
            // Continue even if automatic secret update didn't complete
          }
        }

        setTenantId(effectiveId);
        setToken(effectiveToken);
        setActiveExt(initialExt);
        setStatus(updatedStatus);
        setConfig(configData);
        setOptions(optionsData);
        setIsAuthenticated(true);
        setShowSuperAdminOnLogin(false);

        try {
          sessionStorage.setItem(
            'yemot_ai_active_session',
            JSON.stringify({ id: effectiveId, token: effectiveToken })
          );
        } catch {
          // ignore storage errors
        }

        setPasswordInput('');
        setCustomTokenInput('');

        if (!updatedStatus.yemotNumberSet || !updatedStatus.yemotPasswordSet) {
          setNeedsYemotSetup(true);
        } else {
          notify('success', `התחברת בהצלחה למערכת ${updatedStatus.name || effectiveId}.`);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'ההתחברות נכשלה. בדוק את מספר המערכת והסיסמה ונסה שוב.';
        setLoginError(msg);
      } finally {
        setLoginLoading(false);
      }
    },
    [notify]
  );

  React.useEffect(() => {
    try {
      const saved = sessionStorage.getItem('yemot_ai_active_session');
      if (saved) {
        const parsed = JSON.parse(saved) as { id?: string; token?: string };
        if (parsed.id && parsed.token) {
          performLogin(parsed.id, parsed.token, parsed.id, parsed.token);
        }
      }
    } catch {
      // ignore
    }
  }, [performLogin]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();

    const sysNum = systemNumberInput.trim();
    const sysPass = passwordInput.trim();
    const tok = customTokenInput.trim();

    if (!sysNum || (!sysPass && !tok)) {
      setLoginError('נא להזין מספר מערכת וסיסמה (או טוקן).');
      return;
    }

    const effectiveId = sysNum;
    const effectiveToken = tok || sysPass;

    await performLogin(effectiveId, effectiveToken, sysNum, sysPass || tok);
  };

  const handleImpersonateSystem = async (sysNum: string, sysPass: string) => {
    setActiveTab('overview');
    await performLogin(sysNum, sysPass, sysNum, sysPass);
  };

  const handleCompleteYemotSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = setupYemotNumber.trim();
    const pass = setupYemotPassword.trim();
    if (!num || !pass) {
      notify('error', 'נא להזין מספר מערכת וסיסמת ניהול.');
      return;
    }

    setSetupSaving(true);
    try {
      await updateSecrets(tenantId, token, {
        yemotNumber: num,
        yemotPassword: pass,
      });
      const refreshed = await fetchStatus(tenantId, token, activeExt);
      setStatus(refreshed);
      setSetupYemotNumber('');
      setSetupYemotPassword('');
      setNeedsYemotSetup(false);
      notify('success', 'פרטי המערכת נשמרו בהצלחה.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'שמירת פרטי המערכת נכשלה.';
      notify('error', msg);
    } finally {
      setSetupSaving(false);
    }
  };

  const handleLogout = () => {
    try {
      sessionStorage.removeItem('yemot_ai_active_session');
    } catch {
      // ignore
    }
    setTenantId('');
    setToken('');
    setIsAuthenticated(false);
    setStatus(null);
    setConfig(DEFAULT_CONFIG);
    setNotification(null);
    setLoginError(null);
    setNeedsYemotSetup(false);
    setActiveTab('overview');
  };

  const handleRefreshStatus = useCallback(async () => {
    if (!tenantId || !token) return;
    const [statusData, configData] = await Promise.all([
      fetchStatus(tenantId, token, activeExt),
      fetchConfig(tenantId, token, activeExt),
    ]);
    setStatus(statusData);
    setConfig(configData);
  }, [tenantId, token, activeExt]);

  const handleSwitchExt = useCallback(
    async (nextExt: string) => {
      if (!tenantId || !token) return;
      const cleanExt = nextExt.trim() || '1';
      setActiveExt(cleanExt);
      try {
        const [statusData, configData] = await Promise.all([
          fetchStatus(tenantId, token, cleanExt),
          fetchConfig(tenantId, token, cleanExt),
        ]);
        setStatus(statusData);
        setConfig(configData);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'מעבר בין השלוחות נכשל.';
        notify('error', msg);
      }
    },
    [tenantId, token, notify]
  );

  const handleCreateNewExt = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNew = newExtInput.trim();
    if (!cleanNew) {
      notify('error', 'נא להזין מספר שלוחה (למשל 2, 3 או 4).');
      return;
    }
    setCreatingExt(true);
    try {
      const res = await setupYemotExtensionAuto(tenantId, token, {
        chatExt: cleanNew,
      });
      await handleSwitchExt(cleanNew);
      setAddingNewExt(false);
      setNewExtInput('');
      setActiveTab('settings');
      notify('success', res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'פתיחת שלוחה חדשה נכשלה.';
      notify('error', msg);
    } finally {
      setCreatingExt(false);
    }
  };

  // SCREEN 1: Minimalist Gatekeeper Login Page — Only System Number, Password, and Token
  if (!isAuthenticated || !status) {
    return (
      <div
        className="min-h-screen ambient-canvas flex flex-col items-center justify-center px-4 py-10 relative"
        dir="rtl"
      >
        {showSuperAdminOnLogin ? (
          <div className="w-full max-w-6xl">
            <SuperAdminScreen
              onClose={() => setShowSuperAdminOnLogin(false)}
              onImpersonateSystem={handleImpersonateSystem}
              onNotify={notify}
            />
          </div>
        ) : (
          <div className="w-full max-w-md glass-card glass-card-hover animate-fade-up rounded-3xl p-8 sm:p-11 border border-amber-400/20 relative overflow-hidden">
            {/* Subtle top gold accent line */}
            <div className="absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-amber-400/70 to-transparent" />

            {/* Executive Luxury Brand Emblem */}
            <div className="flex flex-col items-center text-center mb-8">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-400/20 via-amber-500/10 to-transparent border border-amber-400/40 text-amber-300 flex items-center justify-center mb-4 shadow-xl shadow-black/60">
                <Bot className="w-7 h-7" />
              </div>
              <div className="text-[11px] font-bold tracking-widest uppercase text-amber-300/80 mb-1">
                EXECUTIVE VOICE AI PLATFORM
              </div>
              <h1 className="text-3xl font-extrabold text-gold-gradient tracking-tight">
                ימות AI
              </h1>
              <p className="text-xs text-slate-400 mt-1.5">
                מערכת ניהול שלוחות קוליות חכמות ואולפן דיבור אנושי
              </p>
            </div>

            {loginError && (
              <div
                role="alert"
                className="mb-5 p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/35 flex items-start gap-2.5 text-xs text-rose-200"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="flex-1 leading-relaxed font-medium">{loginError}</div>
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              {/* 1. System Number */}
              <div>
                <label
                  htmlFor="login-system-number"
                  className="block text-xs font-bold text-slate-300 mb-1.5"
                >
                  מספר מערכת ימות המשיח
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-amber-400/70 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-system-number"
                    type="text"
                    dir="ltr"
                    required
                    autoComplete="username"
                    value={systemNumberInput}
                    onChange={(e) => setSystemNumberInput(e.target.value)}
                    placeholder="077-0000000"
                    className="w-full pr-10 pl-4 py-3 text-sm glass-input rounded-xl font-mono text-left"
                  />
                </div>
              </div>

              {/* 2. Password */}
              <div>
                <label
                  htmlFor="login-password"
                  className="block text-xs font-bold text-slate-300 mb-1.5"
                >
                  סיסמת ניהול מערכת
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-amber-400/70 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    autoComplete="current-password"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pr-10 pl-10 py-3 text-sm glass-input rounded-xl font-mono text-left"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white cursor-pointer p-1 transition-colors"
                    aria-label={showPassword ? 'הסתר סיסמה' : 'הצג סיסמה'}
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* 3. Token (Optional) */}
              <div>
                <label
                  htmlFor="login-custom-token"
                  className="block text-xs font-bold text-slate-400 mb-1.5"
                >
                  טוקן אבטחה <span className="text-[11px] font-normal text-slate-500">(אופציונלי)</span>
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-custom-token"
                    type="password"
                    dir="ltr"
                    value={customTokenInput}
                    onChange={(e) => setCustomTokenInput(e.target.value)}
                    placeholder="הזן טוקן אם שונה מהסיסמה"
                    className="w-full pr-10 pl-4 py-3 text-sm glass-input rounded-xl font-mono text-left"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loginLoading}
                className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm btn-glow disabled:opacity-60 rounded-xl transition-all cursor-pointer mt-3"
              >
                {loginLoading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    מתחבר למערכת...
                  </>
                ) : (
                  <span>כניסה למרכז הניהול</span>
                )}
              </button>
            </form>
          </div>
        )}

        {/* Hidden, ultra-faint Super-Admin trigger in bottom-left corner */}
        <button
          type="button"
          onClick={() => setShowSuperAdminOnLogin((prev) => !prev)}
          className="fixed bottom-3 left-4 opacity-[0.10] hover:opacity-90 transition-opacity duration-300 px-2 py-1 rounded text-[11px] text-slate-500 hover:text-amber-300 cursor-pointer select-none"
          title="ממשק מנהל ראשי"
        >
          ניהול ראשי
        </button>
      </div>
    );
  }

  // Mandatory step if Yemot System Number & Password are still not set on the account
  if (needsYemotSetup) {
    return (
      <div
        className="min-h-screen ambient-canvas flex flex-col items-center justify-center p-4"
        dir="rtl"
      >
        <div className="w-full max-w-md glass-card rounded-3xl p-8 space-y-6">
          <div className="text-center">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/30 text-amber-300 flex items-center justify-center mx-auto mb-3">
              <Phone className="w-5 h-5" />
            </div>
            <h2 className="text-xl font-extrabold text-white">
              חיבור מערכת ימות המשיח
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              הזן את מספר המערכת והסיסמה לסנכרון אוטומטי של השלוחות:
            </p>
          </div>

          <form onSubmit={handleCompleteYemotSetup} className="space-y-4">
            <div>
              <label
                htmlFor="setup-yemot-num"
                className="block text-xs font-bold text-slate-300 mb-1.5"
              >
                מספר מערכת
              </label>
              <input
                id="setup-yemot-num"
                type="text"
                dir="ltr"
                required
                value={setupYemotNumber}
                onChange={(e) => setSetupYemotNumber(e.target.value)}
                placeholder="077-0000000"
                className="w-full px-4 py-3 text-sm glass-input rounded-xl font-mono text-left"
              />
            </div>

            <div>
              <label
                htmlFor="setup-yemot-pass"
                className="block text-xs font-bold text-slate-300 mb-1.5"
              >
                סיסמה
              </label>
              <input
                id="setup-yemot-pass"
                type="password"
                dir="ltr"
                required
                value={setupYemotPassword}
                onChange={(e) => setSetupYemotPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-4 py-3 text-sm glass-input rounded-xl font-mono text-left"
              />
            </div>

            <button
              type="submit"
              disabled={setupSaving}
              className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 text-sm btn-glow disabled:opacity-60 rounded-xl transition-all cursor-pointer"
            >
              {setupSaving ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  שומר...
                </>
              ) : (
                <span>שמור והמשך</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setNeedsYemotSetup(false)}
              className="w-full py-2 text-xs font-medium text-slate-400 hover:text-white cursor-pointer"
            >
              דלג
            </button>
          </form>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: ActiveTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'לוח בקרה ושלוחות', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'settings', label: 'הגדרות מענה, רטוריקה וקול', icon: <Settings className="w-4 h-4" /> },
    { id: 'recordings', label: 'הקלטות והפקת מסמכים', icon: <FileText className="w-4 h-4" /> },
    { id: 'manager_inquiries', label: 'טלפון מנהל ויומן פניות', icon: <UserCheck className="w-4 h-4" /> },
    { id: 'yemot', label: 'חיבור לימות המשיח', icon: <Cable className="w-4 h-4" /> },
    { id: 'privacy', label: 'זיכרון שיחות ופרטיות', icon: <Shield className="w-4 h-4" /> },
  ];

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

  return (
    <div className="min-h-screen ambient-canvas flex flex-col" dir="rtl">
      {/* Two-Tier Spacious Luxury Executive Header */}
      <header className="bg-[#05070c]/90 backdrop-blur-2xl border-b border-amber-400/15 sticky top-0 z-20 shadow-2xl shadow-black/60">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          {/* Tier 1: Brand Identity + Active Extension Switcher + Logout */}
          <div className="py-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06]">
            {/* Brand & Active System */}
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400/25 via-amber-500/10 to-transparent border border-amber-400/40 text-amber-300 flex items-center justify-center shadow-lg shadow-black/40">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-lg font-extrabold text-gold-gradient leading-none">
                    ימות AI
                  </span>
                  <span
                    className="px-2.5 py-0.5 rounded-md bg-amber-500/10 border border-amber-400/30 text-[11px] font-mono font-bold text-amber-300 tabular-nums"
                    dir="ltr"
                  >
                    {status.id || tenantId}
                  </span>
                </div>
                <span className="text-[11px] text-slate-400 block mt-0.5">
                  {config.businessName || status.name || `מערכת ${tenantId}`}
                </span>
              </div>
            </div>

            {/* Extension Quick Selector */}
            {activeTab !== 'super_admin' && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-bold text-slate-400 ml-1 hidden sm:inline-flex items-center gap-1">
                  <Layers className="w-3.5 h-3.5 text-amber-400" />
                  שלוחה פעילה:
                </span>
                {extensionsList.map((extItem) => {
                  const selected = extItem.ext === activeExt;
                  return (
                    <button
                      key={extItem.ext}
                      type="button"
                      onClick={() => handleSwitchExt(extItem.ext)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                        selected
                          ? 'btn-glow'
                          : 'bg-white/[0.04] text-slate-300 hover:text-white hover:bg-white/[0.08] border border-white/10'
                      }`}
                    >
                      <Radio className="w-3 h-3" />
                      <span>
                        {extItem.ext === 'main' ? 'ראשית' : `שלוחה ${extItem.ext}`}
                      </span>
                    </button>
                  );
                })}

                {status.governance?.lockedFields?.includes('extensions') ? (
                  <span
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg"
                    title="פתיחת שלוחות נעולה ע״י המנהל הראשי"
                  >
                    <Lock className="w-3 h-3" />
                    <span className="hidden md:inline">שלוחות נעולות</span>
                  </span>
                ) : !addingNewExt ? (
                  <button
                    type="button"
                    onClick={() => setAddingNewExt(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/30 rounded-lg cursor-pointer transition-colors"
                    title="הוסף שלוחה חדשה"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">שלוחה חדשה</span>
                  </button>
                ) : (
                  <form onSubmit={handleCreateNewExt} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      dir="ltr"
                      value={newExtInput}
                      onChange={(e) => setNewExtInput(e.target.value)}
                      placeholder="מס׳ שלוחה"
                      className="px-2.5 py-1 text-xs glass-input rounded-lg font-mono text-left w-24"
                    />
                    <button
                      type="submit"
                      disabled={creatingExt}
                      className="px-2.5 py-1 text-xs btn-glow rounded-lg cursor-pointer"
                    >
                      {creatingExt ? '...' : 'הוסף'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingNewExt(false);
                        setNewExtInput('');
                      }}
                      className="p-1 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Right-most Actions: PWA + Logout */}
            <div className="flex items-center gap-2">
              <PWAInstallButton />
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-lg transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>יציאה</span>
              </button>
            </div>
          </div>

          {/* Tier 2: Full-Width Unobstructed Scrollable Navigation Strip */}
          <nav
            aria-label="ניווט ראשי"
            className="py-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'btn-glow'
                      : 'text-slate-300 hover:text-white bg-white/[0.02] hover:bg-white/[0.06] border border-white/[0.06]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-7 space-y-6">
        {/* Global Notification Banner */}
        {notification && (
          <div
            role="status"
            className={`p-4 rounded-2xl border flex items-center justify-between gap-4 ${
              notification.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
            }`}
          >
            <div className="flex items-center gap-3 text-sm font-semibold">
              {notification.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              ) : (
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
              )}
              <span>{notification.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotification(null)}
              className="text-slate-400 hover:text-white cursor-pointer p-1"
              aria-label="סגור הודעה"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {activeTab === 'super_admin' && (
          <SuperAdminScreen
            onClose={() => setActiveTab('overview')}
            onImpersonateSystem={handleImpersonateSystem}
            onNotify={notify}
          />
        )}

        {activeTab === 'overview' && (
          <OverviewScreen
            tenantId={tenantId}
            token={token}
            activeExt={activeExt}
            status={status}
            config={config}
            onStatusRefresh={handleRefreshStatus}
            onConfigUpdate={setConfig}
            onSwitchExt={handleSwitchExt}
            onNavigate={setActiveTab}
            onNotify={notify}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsScreen
            tenantId={tenantId}
            token={token}
            activeExt={activeExt}
            config={config}
            options={options}
            status={status}
            onConfigUpdate={setConfig}
            onStatusRefresh={handleRefreshStatus}
            onSwitchExt={handleSwitchExt}
            onNotify={notify}
          />
        )}

        {activeTab === 'recordings' && (
          <CollectedContentScreen
            tenantId={tenantId}
            token={token}
            activeExt={activeExt}
            config={config}
            onConfigUpdate={setConfig}
            onNotify={notify}
          />
        )}

        {activeTab === 'manager_inquiries' && (
          <ManagerInquiriesScreen
            tenantId={tenantId}
            token={token}
            activeExt={activeExt}
            config={config}
            status={status}
            onConfigUpdate={setConfig}
            onStatusRefresh={handleRefreshStatus}
            onNotify={notify}
          />
        )}

        {activeTab === 'yemot' && (
          <YemotConnectionScreen
            tenantId={tenantId}
            token={token}
            activeExt={activeExt}
            status={status}
            onStatusRefresh={handleRefreshStatus}
            onSwitchExt={handleSwitchExt}
            onNavigateSettings={() => setActiveTab('settings')}
            onNotify={notify}
          />
        )}

        {activeTab === 'privacy' && (
          <PrivacyScreen
            tenantId={tenantId}
            token={token}
            activeExt={activeExt}
            status={status}
            onStatusRefresh={handleRefreshStatus}
            onNotify={notify}
          />
        )}
      </main>

      {/* Subtle Footer with non-overlapping hidden Super-Admin trigger in bottom-left */}
      <footer className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-4 border-t border-white/[0.05] flex items-center justify-between text-xs text-slate-500">
        <span>ימות AI · ניהול שלוחות קוליות חכמות</span>
        <button
          type="button"
          onClick={() =>
            setActiveTab((prev) => (prev === 'super_admin' ? 'overview' : 'super_admin'))
          }
          className={`px-2 py-1 rounded text-[11px] transition-opacity duration-300 cursor-pointer select-none ${
            activeTab === 'super_admin'
              ? 'opacity-100 text-amber-300 font-bold'
              : 'opacity-[0.12] hover:opacity-90 text-slate-500 hover:text-amber-300'
          }`}
          title="ממשק מנהל ראשי"
        >
          ניהול ראשי
        </button>
      </footer>
    </div>
  );
}
