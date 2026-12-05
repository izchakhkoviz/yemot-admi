import React, { useState } from 'react';
import {
  Zap,
  CheckCircle2,
  RefreshCw,
  Copy,
  Check,
  PhoneIncoming,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Radio,
  Layers,
  Trash2,
  Settings,
  PhoneCall,
  Lock,
} from 'lucide-react';
import { API_SERVER_ORIGIN, deleteExtension, setupYemotExtensionAuto } from '../api';
import { DEFAULT_PRESETS, TenantStatus } from '../types';

interface YemotConnectionScreenProps {
  tenantId: string;
  token: string;
  activeExt: string;
  status: TenantStatus;
  onStatusRefresh: () => Promise<void>;
  onSwitchExt: (ext: string) => Promise<void>;
  onNavigateSettings: () => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const QUICK_EXTENSIONS = [
  { id: 'main', label: 'שלוחה ראשית של הקו', sub: 'מענה מיידי בחיוג למערכת' },
  { id: '1', label: 'שלוחה 1', sub: 'בתפריט הראשי הקישו 1' },
  { id: '2', label: 'שלוחה 2', sub: 'בתפריט הראשי הקישו 2' },
  { id: '3', label: 'שלוחה 3', sub: 'בתפריט הראשי הקישו 3' },
  { id: '4', label: 'שלוחה 4', sub: 'בתפריט הראשי הקישו 4' },
  { id: '0', label: 'שלוחה 0', sub: 'בתפריט הראשי הקישו 0' },
];

export const YemotConnectionScreen: React.FC<YemotConnectionScreenProps> = ({
  tenantId,
  token,
  activeExt,
  status,
  onStatusRefresh,
  onSwitchExt,
  onNavigateSettings,
  onNotify,
}) => {
  const [selectedExt, setSelectedExt] = useState<string>(activeExt || status.yemotChatExt || '1');
  const [adminExt, setAdminExt] = useState<string>(status.yemotAdminExt || '');
  const [adminPlacement, setAdminPlacement] = useState<'same' | 'separate'>(
    status.adminSystemNumber ? 'separate' : 'same'
  );
  const [adminSystemNumber, setAdminSystemNumber] = useState<string>(
    status.adminSystemNumber || ''
  );
  const [adminSystemPassword, setAdminSystemPassword] = useState<string>('');
  const [syncing, setSyncing] = useState(false);
  const [deletingExt, setDeletingExt] = useState<string | null>(null);
  const [showManualCode, setShowManualCode] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'chat' | 'admin' | null>(null);

  React.useEffect(() => {
    if (status.yemotAdminExt !== undefined) {
      setAdminExt(status.yemotAdminExt || '');
    }
    if (status.adminSystemNumber) {
      setAdminPlacement('separate');
      setAdminSystemNumber(status.adminSystemNumber);
    }
  }, [status.yemotAdminExt, status.adminSystemNumber]);

  const cleanId = tenantId.trim();
  const extSuffix = selectedExt === 'main' ? 'main' : selectedExt.trim();
  const extensionsLocked = Boolean(status.governance?.lockedFields?.includes('extensions'));
  const boundChatApiLink = status.chatApiLink || `${API_SERVER_ORIGIN}/chat/${cleanId}`;
  const boundAdminApiLink = status.adminApiLink || `${API_SERVER_ORIGIN}/admin/${cleanId}`;
  const chatSnippet = `type=api\napi_link=${boundChatApiLink}\napi_Hangup_send=no`;
  const adminSnippet = `type=api\napi_link=${boundAdminApiLink}\napi_Hangup_send=no`;

  const handleAutoSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedExt.trim()) {
      onNotify('error', 'נא לבחור או להקליד מספר שלוחה.');
      return;
    }

    if (adminPlacement === 'separate') {
      if (!adminSystemNumber.trim()) {
        onNotify('error', 'נא להזין את מספר מערכת ימות המשיח הנפרדת לשלוחת הניהול.');
        return;
      }
      if (!adminSystemPassword.trim() && !status.adminSystemPasswordSet) {
        onNotify('error', 'נא להזין את סיסמת הניהול של המערכת הנפרדת.');
        return;
      }
      if (!adminExt.trim()) {
        onNotify('error', 'נא להזין מספר שלוחה לשלוחת הניהול במערכת הנפרדת (למשל 1 או 9).');
        return;
      }
    }

    setSyncing(true);
    try {
      const target = selectedExt.trim();
      const res = await setupYemotExtensionAuto(tenantId, token, {
        chatExt: target,
        adminExt: adminExt.trim(),
        adminSystemNumber: adminPlacement === 'separate' ? adminSystemNumber.trim() : '',
        adminSystemPassword:
          adminPlacement === 'separate' ? adminSystemPassword.trim() || undefined : '',
      });
      await onSwitchExt(target);
      await onStatusRefresh();
      setAdminSystemPassword('');
      onNotify('success', res.message);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'ההגדרה האוטומטית בימות המשיח נכשלה.';
      onNotify('error', msg);
    } finally {
      setSyncing(false);
    }
  };

  const handleDeleteExtension = async (extKey: string) => {
    if ((status.extensions?.length || 1) <= 1) {
      onNotify('error', 'לא ניתן להסיר את השלוחה היחידה במערכת.');
      return;
    }
    setDeletingExt(extKey);
    try {
      const res = await deleteExtension(tenantId, token, extKey);
      await onSwitchExt(res.activeExt);
      await onStatusRefresh();
      onNotify(
        'success',
        `שלוחה ${extKey === 'main' ? 'הראשית' : extKey} נמחקה מהבוט והוגדרה כשלוחת תפריט פשוט באתר ימות המשיח.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'מחיקת השלוחה נכשלה.';
      onNotify('error', msg);
    } finally {
      setDeletingExt(null);
    }
  };

  const handleCopy = async (key: 'chat' | 'admin', text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify('success', `הגדרות ${label} הועתקו ללוח.`);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2500);
    } catch {
      onNotify('error', 'ההעתקה האוטומטית נכשלה.');
    }
  };

  const extensionsList = status.extensions || [];

  return (
    <div className="space-y-6">
      {/* Multi-Extension Overview & Independent Chat Extensions Manager */}
      <section className="glass-card rounded-3xl p-6 sm:p-8 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-bold text-cyan-300 mb-1">
              <Layers className="w-4 h-4" />
              <span>ריבוי שלוחות צ&apos;אט באותה מערכת · בידוד מוחלט בין השלוחות</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-white flex flex-wrap items-center gap-2">
              <span>שלוחות ה-AI הפעילות במערכת {status.id || tenantId}</span>
              {extensionsLocked && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] font-bold">
                  <Lock className="w-3.5 h-3.5" />
                  ניהול שלוחות נעול ע״י מנהל ראשי
                </span>
              )}
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              ניתן להגדיר באותה מערכת ימות המשיח מספר שלוחות צ&apos;אט שונות (למשל שלוחה 1 למזכיר, שלוחה 2 למכירות, שלוחה 3 לשיחה חופשית) — לכל שלוחה קול קבוע, תפקיד וזיכרון שיחות נפרדים לחלוטין!
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {extensionsList.map((item) => {
            const isCurrent = item.ext === activeExt;
            const roleLabel =
              DEFAULT_PRESETS.find((p) => p.id === item.role)?.label || item.role;
            return (
              <div
                key={item.ext}
                className={`p-5 rounded-2xl border transition-all flex flex-col justify-between gap-4 ${
                  isCurrent
                    ? 'bg-blue-500/20 border-cyan-400 ring-1 ring-cyan-400/50 shadow-lg shadow-blue-950/60'
                    : 'glass-subcard hover:border-white/20'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-extrabold bg-cyan-500/20 text-cyan-300 border border-cyan-400/30">
                      <Radio className="w-3.5 h-3.5" />
                      {item.ext === 'main' ? 'שלוחה ראשית' : `שלוחה ${item.ext}`}
                    </span>
                    <span
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-lg ${
                        item.enabled
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                          : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                      }`}
                    >
                      {item.enabled ? 'פעילה' : 'מושהית'}
                    </span>
                  </div>

                  <div className="text-base font-extrabold text-white">{roleLabel}</div>
                  <div className="text-xs text-slate-300 mt-1 truncate">
                    {item.businessName ? `שם: ${item.businessName}` : 'ללא שם עסק ספציפי'}
                  </div>

                  <div className="mt-3 pt-3 border-t border-white/10 space-y-1.5 text-xs text-slate-400">
                    <div className="flex items-center justify-between">
                      <span>קול קבוע:</span>
                      <span className="font-mono text-cyan-300" dir="ltr">
                        {item.voiceName.replace('he-IL-', '')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>מספרים בזיכרון השלוחה:</span>
                      <span className="font-bold text-white tabular-nums">
                        {item.memoryCallersCount} מתקשרים
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={async () => {
                      await onSwitchExt(item.ext);
                      onNavigateSettings();
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl cursor-pointer transition-colors"
                  >
                    <Settings className="w-3.5 h-3.5 text-cyan-400" />
                    ערוך הגדרות שלוחה זו
                  </button>

                  {extensionsList.length > 1 && !extensionsLocked && (
                    <button
                      type="button"
                      disabled={deletingExt === item.ext}
                      onClick={() => handleDeleteExtension(item.ext)}
                      className="p-2 text-slate-400 hover:text-rose-400 bg-white/5 hover:bg-rose-500/15 border border-white/10 rounded-xl cursor-pointer transition-colors"
                      title="הסר שלוחה מרשימת השלוחות"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Hero Card: One-Click Auto Setup in Yemot HaMashiach */}
      <section className="glass-card rounded-3xl overflow-hidden">
        <div className="bg-gradient-to-l from-blue-900/60 via-indigo-900/50 to-slate-900/70 border-b border-white/10 p-6 sm:p-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 text-xs font-bold text-cyan-300">
                <Zap className="w-4 h-4 text-amber-300" />
                <span>חיבור קבוע ויציב 24/7 לענן · ללא צורך בהגדרה מחדש</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white flex flex-wrap items-center gap-2">
                <span>הוספה או חיבור שלוחת צ&apos;אט ושלוחת ניהול בימות המשיח</span>
                {extensionsLocked && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-bold">
                    <Lock className="w-3.5 h-3.5" />
                    נעול ע״י מנהל ראשי
                  </span>
                )}
              </h1>
              <p className="text-sm text-slate-300 max-w-2xl leading-relaxed">
                בחר שלוחה קיימת או הקלד מספר שלוחה חדשה במערכת שלך (<span dir="ltr" className="font-mono font-bold text-cyan-300">{status.id || tenantId}</span>) ולחץ על הכפתור — השרת יגדיר את השלוחה בימות המשיח עם חיבור קבוע שלעולם לא מתנתק!
              </p>
            </div>

            {status.yemotSyncedAt && (
              <div className="glass-subcard rounded-2xl px-4 py-3 text-xs shrink-0 border border-emerald-500/30">
                <div className="flex items-center gap-1.5 font-bold text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>מחובר באופן קבוע לימות המשיח</span>
                </div>
                <div className="text-slate-300 mt-1">
                  שלוחות מוגדרות:{' '}
                  <strong className="text-white">
                    {extensionsList.map((e) => (e.ext === 'main' ? 'ראשית' : e.ext)).join(', ')}
                  </strong>
                </div>
              </div>
            )}
          </div>
        </div>

        <form onSubmit={handleAutoSetup} className="p-6 sm:p-8 space-y-7">
          <fieldset disabled={extensionsLocked} className="space-y-7 disabled:opacity-65">
          {/* Quick Extension Selection Grid */}
          <div>
            <label className="block text-sm font-bold text-white mb-3">
              1. בחר שלוחה להגדרה או הוספה במערכת ימות המשיח:
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {QUICK_EXTENSIONS.map((item) => {
                const active = selectedExt === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedExt(item.id)}
                    className={`p-4 rounded-2xl border text-right transition-all cursor-pointer flex flex-col justify-between ${
                      active
                        ? 'bg-blue-500/20 border-cyan-400 ring-1 ring-cyan-400/50 shadow-lg shadow-blue-950/50'
                        : 'glass-subcard hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <Radio
                        className={`w-4 h-4 ${
                          active ? 'text-cyan-400' : 'text-slate-500'
                        }`}
                      />
                      {active && (
                        <span className="text-[11px] font-bold text-cyan-300">נבחר</span>
                      )}
                    </div>
                    <div>
                      <div className="text-sm font-bold text-white">{item.label}</div>
                      <div className="text-xs text-slate-400 mt-0.5">{item.sub}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Extension Path Input + Optional Admin Extension */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
            <div className="p-4 rounded-2xl glass-subcard">
              <label
                htmlFor="custom-chat-ext"
                className="flex items-center gap-2 text-sm font-bold text-slate-200 mb-2"
              >
                <Layers className="w-4 h-4 text-cyan-400" />
                מספר שלוחת הצ&apos;אט (למשל 1, 2, 4 או תת-שלוחה 1/2)
              </label>
              <input
                id="custom-chat-ext"
                type="text"
                dir="ltr"
                value={selectedExt === 'main' ? '' : selectedExt}
                onChange={(e) => setSelectedExt(e.target.value || 'main')}
                placeholder={selectedExt === 'main' ? 'שלוחה ראשית של הקו' : '1'}
                className="w-full px-4 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
              />
              <p className="text-xs text-slate-400 mt-2">
                כל שלוחה שתגדיר כאן תקבל הגדרות, קול וזיכרון שיחות נפרדים משלה!
              </p>
            </div>

            <div className="p-4 rounded-2xl glass-subcard space-y-3">
              <label
                htmlFor="custom-admin-ext"
                className="flex items-center gap-2 text-sm font-bold text-slate-200"
              >
                <ShieldAlert className="w-4 h-4 text-indigo-400" />
                שלוחת ניהול טלפונית מלאה (מומלץ — למשל שלוחה 9)
              </label>

              {/* Same System vs Separate Yemot System selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setAdminPlacement('same')}
                  className={`py-2 px-3 rounded-xl font-bold border text-right cursor-pointer transition-all ${
                    adminPlacement === 'same'
                      ? 'bg-indigo-500/20 border-indigo-400/60 text-indigo-200'
                      : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
                  }`}
                >
                  באותה מערכת ({status.id || cleanId}) בשלוחה נפרדת
                </button>
                <button
                  type="button"
                  onClick={() => setAdminPlacement('separate')}
                  className={`py-2 px-3 rounded-xl font-bold border text-right cursor-pointer transition-all ${
                    adminPlacement === 'separate'
                      ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                      : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
                  }`}
                >
                  במערכת ימות אחרת נפרדת לגמרי
                </button>
              </div>

              <input
                id="custom-admin-ext"
                type="text"
                dir="ltr"
                value={adminExt}
                onChange={(e) => setAdminExt(e.target.value)}
                placeholder="מספר שלוחה לניהול טלפוני (למשל 9 או root לראשית)"
                className="w-full px-4 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
              />

              {adminPlacement === 'separate' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-bold text-amber-200 mb-1">
                      מספר מערכת הניהול הנפרדת
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={adminSystemNumber}
                      onChange={(e) => setAdminSystemNumber(e.target.value)}
                      placeholder="077-0000000"
                      className="w-full px-3 py-2 text-xs glass-input rounded-xl font-mono text-left"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-amber-200 mb-1">
                      סיסמת ניהול של המערכת הנפרדת
                    </label>
                    <input
                      type="password"
                      dir="ltr"
                      value={adminSystemPassword}
                      onChange={(e) => setAdminSystemPassword(e.target.value)}
                      placeholder={
                        status.adminSystemPasswordSet
                          ? 'שמורה במערכת (השאר ריק לשמירה)'
                          : 'הזן סיסמת המערכת הנפרדת'
                      }
                      className="w-full px-3 py-2 text-xs glass-input rounded-xl font-mono text-left"
                    />
                  </div>
                </div>
              )}

              <p className="text-xs text-slate-400">
                {adminPlacement === 'separate'
                  ? 'שלוחת הצ׳אט תפעל במערכת הראשית, וכל שלוחת הניהול (כולל שמיעת הקלטות והפקת עלונים) תפעל ממערכת הניהול הנפרדת שהגדרת כאן — בצורה מאובטחת וחסומה להעתקה זרה.'
                  : 'כוללת את כל 100% האפשרויות שבאתר (כולל שמיעת הקלטות והפקת עלונים ומסמכים, והקלטה קולית ותמלול אוטומטי).'}
              </p>
            </div>
          </div>

          {/* Primary One-Click Action Button */}
          <div className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-white/10">
            <div className="text-xs text-slate-400">
              לחיצה על הכפתור תיצור ותחבר את השלוחה ישירות במערכת ימות המשיח שלך באופן קבוע.
            </div>
            <button
              type="submit"
              disabled={syncing || extensionsLocked}
              className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 text-sm font-bold text-white btn-glow rounded-2xl transition-all cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {syncing ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  מגדיר שלוחה בימות המשיח...
                </>
              ) : (
                <>
                  <Zap className="w-4 h-4 text-amber-300" />
                  הגדר וחבר שלוחה {selectedExt === 'main' ? 'ראשית' : selectedExt} בימות המשיח!
                </>
              )}
            </button>
          </div>
          </fieldset>
        </form>
      </section>

      {/* Full Telephone Admin Menu Guide */}
      <section className="glass-card rounded-3xl p-6 sm:p-8 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 flex items-center justify-center">
            <PhoneCall className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-white">
              מה כוללת שלוחת הניהול הטלפונית? (100% מהאפשרויות שבאתר!)
            </h2>
            <p className="text-xs text-slate-400">
              בחיוג לשלוחת הניהול הטלפונית והקשת סיסמת המערכת, תוכל לנהל הכל באמצעות מקשי הטלפון והקלטה קולית חכמה:
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {[
            {
              key: 'מקש 1',
              title: 'הפעלה, השהיה וסטטוס מלא',
              desc: 'שמיעת סטטוס השלוחה הפעילה, מכסת שיחות יומית והפעלה/השהיה בלחיצה.',
            },
            {
              key: 'מקש 2',
              title: 'בחירת תפקיד וסגנון דיבור',
              desc: 'החלפה בין שירות לקוחות, מכירות, מזכיר אישי ושיחה חופשית + 6 סגנונות דיבור.',
            },
            {
              key: 'מקש 3',
              title: 'אולפן הקולות האנושיים של גוגל סטודיו',
              desc: 'בחירה מבין 30 קולות הגברים והנשים האנושיים של גוגל סטודיו, שמיעת דוגמה חיה, מהירות דיבור וניקוד אוטומטי.',
            },
            {
              key: 'מקש 4',
              title: 'סגנון דיבור ופרמטרים ייעודיים לתפקיד',
              desc: 'בחירת סגנון דיבור, הקלטת שם בעל הקו וזמינות (למזכיר), קטלוג ומבצעים (למכירות), נהלים (לשירות) או אופי הדמות (לשיחה חופשית).',
            },
            {
              key: 'מקש 5',
              title: 'הקלטת שם העסק, מידע והנחיות',
              desc: 'הקלט בקולך את פרטי העסק והנחיות הנציג — המערכת מתמללת ומעדכנת אוטומטית!',
            },
            {
              key: 'מקש 6',
              title: 'משפטי פתיחה, סיום וסינון נושאים',
              desc: 'הקלטת משפט פתיחה, משפט פרידה, גילוי נאות והגדרת נושאים מותרים או אסורים.',
            },
            {
              key: 'מקש 7',
              title: 'אורך שיחה, שעות פעילות והרשאות',
              desc: 'קביעת מקסימום דקות לשיחה, שעות פעילות וסינון מספרים (רשימה לבנה/שחורה).',
            },
            {
              key: 'מקש 8',
              title: 'כלים חכמים וניהול זיכרון מתקשרים',
              desc: 'הפעלת שליחת מייל ויצירת תמונות, ומחיקת זיכרון שיחות למספר ספציפי או לכל השלוחה.',
            },
            {
              key: 'מקש 9',
              title: 'מעבר בין שלוחות צ׳אט ופתיחת שלוחה חדשה',
              desc: 'החלפת השלוחה הנערכת או יצירה אוטומטית של שלוחת צ׳אט נוספת באותה מערכת!',
            },
          ].map((item) => (
            <div key={item.key} className="p-3.5 rounded-2xl glass-subcard space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-cyan-300">{item.key}</span>
                <span className="text-[11px] text-slate-400">בתפריט הטלפוני</span>
              </div>
              <div className="font-bold text-white">{item.title}</div>
              <p className="text-slate-400 leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Collapsible Manual Copy Section */}
      <section className="glass-card rounded-3xl overflow-hidden">
        <button
          type="button"
          onClick={() => setShowManualCode((prev) => !prev)}
          className="w-full px-6 py-4 flex items-center justify-between text-right hover:bg-white/5 transition-colors cursor-pointer"
        >
          <div>
            <h2 className="text-sm font-bold text-slate-200">
              למתקדמים: הצגת קוד ההגדרה הידני (ext.ini) להעתקה
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              אינך חייב להעתיק קוד זה אם השתמשת בכפתור ההגדרה האוטומטית למעלה
            </p>
          </div>
          {showManualCode ? (
            <ChevronUp className="w-5 h-5 text-slate-400" />
          ) : (
            <ChevronDown className="w-5 h-5 text-slate-400" />
          )}
        </button>

        {showManualCode && (
          <div className="p-6 pt-2 border-t border-white/10 space-y-4">
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/30 text-xs text-amber-200 flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-300 shrink-0" />
              <span>
                <strong>מוצמד בלעדית למערכת זו — חסום להעתקה למערכת אחרת:</strong> קישורי ה-API כוללים מזהה קריפטוגרפי ייחודי ואימות מול מספר המערכת המורשה (<span dir="ltr" className="font-mono font-bold">{status.id || cleanId}</span>). העתקת הקוד לקו אחר תיחסם מיידית.
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Manual Chat Snippet */}
              <div className="p-5 rounded-2xl glass-subcard flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-white mb-2">
                    <PhoneIncoming className="w-4 h-4 text-cyan-400" />
                    <span>קוד מוצפן לשלוחת הצ&apos;אט {extSuffix} (ext.ini)</span>
                  </div>
                  <div
                    className="bg-slate-950/90 border border-white/10 text-slate-100 rounded-xl p-4 font-mono text-xs leading-relaxed select-all overflow-x-auto"
                    dir="ltr"
                  >
                    <div className="text-emerald-400">type=api</div>
                    <div className="text-cyan-300">
                      api_link={boundChatApiLink}
                    </div>
                    <div className="text-slate-400">api_Hangup_send=no</div>
                  </div>
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleCopy('chat', chatSnippet, 'שלוחת הצ׳אט')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-200 bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl cursor-pointer"
                  >
                    {copiedKey === 'chat' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        הועתק!
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        העתק קוד
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Manual Admin Snippet */}
              <div className="p-5 rounded-2xl glass-subcard flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-white mb-2">
                    <ShieldAlert className="w-4 h-4 text-amber-400" />
                    <span>קוד מוצפן לשלוחת הניהול הטלפונית (ext.ini)</span>
                  </div>
                  <div
                    className="bg-slate-950/90 border border-white/10 text-slate-100 rounded-xl p-4 font-mono text-xs leading-relaxed select-all overflow-x-auto"
                    dir="ltr"
                  >
                    <div className="text-emerald-400">type=api</div>
                    <div className="text-amber-300">
                      api_link={boundAdminApiLink}
                    </div>
                    <div className="text-slate-400">api_Hangup_send=no</div>
                  </div>
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleCopy('admin', adminSnippet, 'שלוחת הניהול')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-200 bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl cursor-pointer"
                  >
                    {copiedKey === 'admin' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        הועתק!
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        העתק קוד
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
