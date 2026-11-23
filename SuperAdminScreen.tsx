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
} from 'lucide-react';
import { fetchSuperAdminOverview, syncAllSuperAdminSystems } from '../api';
import {
  SuperAdminExtensionDetail,
  SuperAdminOverviewResponse,
  SuperAdminSystemItem,
} from '../types';

interface SuperAdminScreenProps {
  onClose: () => void;
  onImpersonateSystem: (systemNumber: string, password: string) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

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
      if (res.systems.length > 0 && !expandedSystemId) {
        setExpandedSystemId(res.systems[0].id);
      }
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
      onNotify('success', 'נתוני כלל המערכות רועננו בהצלחה.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'רענון הנתונים נכשל.');
    } finally {
      setLoading(false);
    }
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
            <span className="text-slate-400 block mb-0.5">פרטי חובה לאיסוף:</span>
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
                  מרכז שליטה ובקרה ראשי — כלל המערכות המחוברות
                </h1>
                <span className="px-2.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/30 text-amber-300 text-xs font-semibold">
                  SUPER ADMIN
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                צפייה מלאה בכל מספרי המערכות, סיסמאות הניהול, השלוחות, התפקידים, הקולות והגדרות העומק של כל מערכת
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
              <span>מתקשרים שמורים בזיכרון</span>
              <Users className="w-4 h-4 text-purple-400" />
            </div>
            <div className="text-2xl font-bold text-white font-mono tabular-nums">
              {data.totalCallersInMemory}
            </div>
          </div>
        </div>

        {/* Search Input */}
        <div className="mt-5 relative">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="חיפוש לפי מספר מערכת, שם בעל הקו, שם עסק, תפקיד או מספר שלוחה..."
            className="w-full rounded-xl bg-[#070A12] border border-slate-800 focus:border-amber-400/50 px-4 py-2.5 pr-10 text-sm text-white placeholder:text-slate-500 focus:outline-none"
          />
          <Search className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
        </div>
      </div>

      {/* Connected Systems List */}
      <div className="space-y-4">
        {filteredSystems.map((sys) => {
          const isExpanded = expandedSystemId === sys.id;
          const passRevealed = Boolean(revealedPasswords[sys.id]);

          return (
            <div
              key={sys.id}
              className="glass-card rounded-2xl border border-slate-800/90 overflow-hidden transition-all"
            >
              {/* System Header Bar */}
              <div className="p-5 bg-slate-950/60 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="w-11 h-11 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-300 font-mono font-bold text-sm">
                    {sys.totalExtensions}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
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
                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Password Display & Copy */}
                  <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#070A12] border border-slate-800">
                    <span className="text-xs text-slate-400">סיסמת מערכת:</span>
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

                  {/* Direct 1-Click Login into this system */}
                  {sys.yemotPassword && (
                    <button
                      type="button"
                      onClick={() => onImpersonateSystem(sys.yemotNumber, sys.yemotPassword)}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-all cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>התחבר ונהל מערכת זו</span>
                    </button>
                  )}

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
                                ? `שיחה טבעית ללא # (${ext.handsFreeAutoStopSec} שנ׳)`
                                : 'לחיצה על # בסיום'}{' '}
                              | מייל: {ext.tools?.email ? 'פעיל' : 'כבוי'} | תמונות:{' '}
                              {ext.tools?.images ? 'פעיל' : 'כבוי'}
                            </span>
                          </div>
                        </div>

                        {/* Role-specific parameters always visible */}
                        {renderRoleSpecificSummary(ext)}

                        {/* Deep Inspector */}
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
    </div>
  );
};
