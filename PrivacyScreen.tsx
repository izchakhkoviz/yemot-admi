import React, { useState } from 'react';
import {
  Trash2,
  Shield,
  Phone,
  RefreshCw,
  CheckCircle2,
  Database,
  Layers,
} from 'lucide-react';
import { deleteCallerMemory } from '../api';
import { TenantStatus } from '../types';

interface PrivacyScreenProps {
  tenantId: string;
  token: string;
  activeExt: string;
  status: TenantStatus;
  onStatusRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const PrivacyScreen: React.FC<PrivacyScreenProps> = ({
  tenantId,
  token,
  activeExt,
  status,
  onStatusRefresh,
  onNotify,
}) => {
  const [phone, setPhone] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [recentDeleted, setRecentDeleted] = useState<string[]>([]);

  const extLabel = activeExt === 'main' ? 'שלוחה ראשית' : `שלוחה ${activeExt}`;
  const activeCallers = status.memoryCallers || [];

  const handleDeleteSpecific = async (targetPhone: string) => {
    const cleaned = targetPhone.replace(/\D/g, '');
    if (!cleaned || cleaned.length < 7) {
      onNotify('error', 'אנא הזן מספר טלפון תקין למחיקת היסטוריית השיחות.');
      return;
    }

    setDeleting(true);
    try {
      await deleteCallerMemory(tenantId, token, cleaned, activeExt);
      setRecentDeleted((prev) => [cleaned, ...prev.filter((p) => p !== cleaned)].slice(0, 8));
      setPhone('');
      await onStatusRefresh();
      onNotify(
        'success',
        `זיכרון השיחות של המספר ${cleaned} ב${extLabel} נמחק לצמיתות.`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'מחיקת זיכרון המתקשר נכשלה.';
      onNotify('error', msg);
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteMemoryForm = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleDeleteSpecific(phone);
  };

  const handleClearAllExtensionMemory = async () => {
    setDeletingAll(true);
    try {
      const res = await deleteCallerMemory(tenantId, token, 'ALL', activeExt);
      await onStatusRefresh();
      onNotify(
        'success',
        `כל זיכרון השיחות ב${extLabel} (${res.clearedCount ?? 0} מתקשרים) אופס בהצלחה.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'איפוס זיכרון השלוחה נכשל.';
      onNotify('error', msg);
    } finally {
      setDeletingAll(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="glass-card rounded-3xl p-6 sm:p-7">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold text-white">
                פרטיות, בידוד מערכות וניהול זיכרון מתקשרים ({extLabel})
              </h1>
              <p className="text-sm text-slate-400 mt-0.5">
                הבוט שומר זיכרון ארוך-טווח עצום (עד 500 הודעות אחרונות ועשרות שיחות לכל מספר טלפון!) באופן מבודד לחלוטין לכל מערכת, לכל שלוחה ולכל מתקשר.
              </p>
            </div>
          </div>

          <div className="glass-subcard rounded-2xl px-4 py-3 text-xs shrink-0 border border-cyan-500/30">
            <div className="flex items-center gap-1.5 font-bold text-cyan-300">
              <Database className="w-4 h-4" />
              <span>זיכרון ענן ארוך-טווח פעיל</span>
            </div>
            <div className="text-slate-300 mt-1">
              מתקשרים שמורים ב{extLabel}:{' '}
              <strong className="text-white tabular-nums">
                {status.memoryCallersCount ?? activeCallers.length}
              </strong>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Delete by phone form */}
        <section className="glass-card rounded-3xl p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <h2 className="text-lg font-bold text-white">
              איפוס ומחיקת היסטוריית שיחה למספר טלפון ב{extLabel}
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              הקלד את מספר הטלפון של המתקשר כדי לאפס את היסטוריית השיחות שלו בשלוחה זו ולהתחיל שיחה חדשה מאפס.
            </p>

            <form onSubmit={handleDeleteMemoryForm} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="privacy-phone-input"
                  className="block text-sm font-bold text-slate-200 mb-1.5"
                >
                  מספר הטלפון של המתקשר
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="privacy-phone-input"
                    type="tel"
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="050-1234567"
                    className="w-full pr-10 pl-4 py-3 text-sm glass-input rounded-xl font-mono text-left"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="submit"
                  disabled={deleting}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-bold text-white bg-gradient-to-l from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 disabled:opacity-60 rounded-xl transition-all shadow-lg shadow-red-950/50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {deleting ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      מוחק היסטוריית שיחה...
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-4 h-4" />
                      מחק זיכרון למספר זה
                    </>
                  )}
                </button>

                {activeCallers.length > 0 && (
                  <button
                    type="button"
                    disabled={deletingAll}
                    onClick={handleClearAllExtensionMemory}
                    className="inline-flex items-center gap-1.5 px-4 py-3 text-xs font-bold text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 rounded-xl cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {deletingAll ? 'מאפס שלוחה...' : `אפס את כל זיכרון ${extLabel}`}
                  </button>
                )}
              </div>
            </form>
          </div>

          {recentDeleted.length > 0 && (
            <div className="mt-6 pt-5 border-t border-white/10">
              <h3 className="text-xs font-bold text-slate-400 mb-2.5">
                מספרים שזיכרון השיחה שלהם נמחק כעת:
              </h3>
              <ul className="space-y-2">
                {recentDeleted.map((num) => (
                  <li
                    key={num}
                    className="flex items-center justify-between text-xs glass-subcard px-3.5 py-2.5 rounded-xl"
                  >
                    <span className="font-mono font-semibold text-white tabular-nums" dir="ltr">
                      {num}
                    </span>
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-bold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      נמחק בהצלחה
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Active callers in memory for this extension */}
        <section className="glass-card rounded-3xl p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-lg font-bold text-white">
                מספרי טלפון בעלי היסטוריית שיחות שמורה ב{extLabel}
              </h2>
              <span className="text-xs font-bold text-cyan-300 bg-cyan-500/15 border border-cyan-500/30 px-2.5 py-1 rounded-lg">
                עד 500 הודעות למספר
              </span>
            </div>
            <p className="text-xs text-slate-400 mb-4">
              כל מתקשר ברשימה זו מזוהה אוטומטית לפי מספר הטלפון שלו והבוט זוכר את כל השיחות הקודמות איתו בשלוחה זו.
            </p>

            {activeCallers.length > 0 ? (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {activeCallers.map((callerNum) => (
                  <div
                    key={callerNum}
                    className="flex items-center justify-between px-4 py-2.5 rounded-xl glass-subcard text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-cyan-400" />
                      <span className="font-mono font-bold text-white text-sm" dir="ltr">
                        {callerNum}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => handleDeleteSpecific(callerNum)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-rose-300 hover:text-white bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/30 rounded-lg cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                      מחק זיכרון
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-6 rounded-2xl glass-subcard text-center text-xs text-slate-400">
                טרם נשמרו שיחות בזיכרון של {extLabel}. ברגע שיתקשרו לשלוחה, הזיכרון יישמר אוטומטית לפי מספר הטלפון של המתקשר.
              </div>
            )}
          </div>

          <div className="mt-6 pt-4 border-t border-white/10 flex items-center gap-2 text-xs text-slate-400">
            <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              בידוד מוחלט: הזיכרון של כל מתקשר משויך אך ורק למערכת זו ול{extLabel}, ואינו מתערבב לעולם עם שלוחות אחרות או מערכות אחרות.
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};
