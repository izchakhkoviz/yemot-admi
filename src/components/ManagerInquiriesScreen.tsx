import React, { useState } from 'react';
import {
  Phone,
  Plus,
  Trash2,
  Mail,
  UserCheck,
  Inbox,
  Clock,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
  RefreshCw,
  MessageSquare,
  Lock,
} from 'lucide-react';
import { InquiryRecord, TenantConfig, TenantStatus } from '../types';
import { deleteInquiry, updateConfig } from '../api';

interface ManagerInquiriesScreenProps {
  tenantId: string;
  token: string;
  activeExt: string;
  config: TenantConfig;
  status: TenantStatus;
  onConfigUpdate: (cfg: TenantConfig) => void;
  onStatusRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const ManagerInquiriesScreen: React.FC<ManagerInquiriesScreenProps> = ({
  tenantId,
  token,
  activeExt,
  config,
  status,
  onConfigUpdate,
  onStatusRefresh,
  onNotify,
}) => {
  const [newOwnerPhone, setNewOwnerPhone] = useState('');
  const [notificationEmail, setNotificationEmail] = useState(config.notificationEmail || '');
  const [savingConfig, setSavingConfig] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [clearingAll, setClearingAll] = useState(false);

  React.useEffect(() => {
    setNotificationEmail(config.notificationEmail || '');
  }, [config.notificationEmail]);

  const ownerPhones = Array.isArray(config.ownerPhones) ? config.ownerPhones : [];
  const inquiries: InquiryRecord[] = Array.isArray(status.inquiries) ? status.inquiries : [];
  const ownerPhonesLocked = Boolean(status.governance?.lockedFields?.includes('ownerPhones'));

  const handleAddOwnerPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    let clean = newOwnerPhone.replace(/\D/g, '');
    if (clean.startsWith('972')) clean = '0' + clean.slice(3);
    if (!clean || clean.length < 9) {
      onNotify('error', 'נא להזין מספר טלפון תקין של המנהל (למשל 050-1234567).');
      return;
    }
    if (ownerPhones.includes(clean)) {
      onNotify('error', 'מספר הטלפון הזה כבר רשום כמנהל במערכת.');
      return;
    }
    const nextPhones = [...ownerPhones, clean];
    setSavingConfig(true);
    try {
      const updated = await updateConfig(
        tenantId,
        token,
        { ...config, ownerPhones: nextPhones },
        activeExt
      );
      onConfigUpdate(updated);
      setNewOwnerPhone('');
      await onStatusRefresh();
      onNotify(
        'success',
        `מספר המנהל ${clean} נוסף בהצלחה! כשיתקשר ממספר זה, הבוט יזהה אותו כמנהל וידווח לו על כל הפניות.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'שמירת מספר המנהל נכשלה.';
      onNotify('error', msg);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRemoveOwnerPhone = async (phoneToRemove: string) => {
    const nextPhones = ownerPhones.filter((p) => p !== phoneToRemove);
    setSavingConfig(true);
    try {
      const updated = await updateConfig(
        tenantId,
        token,
        { ...config, ownerPhones: nextPhones },
        activeExt
      );
      onConfigUpdate(updated);
      await onStatusRefresh();
      onNotify('success', `המספר ${phoneToRemove} הוסר מרשימת מספרי המנהל.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'הסרת המספר נכשלה.';
      onNotify('error', msg);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSaveEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = notificationEmail.trim();
    if (cleanEmail && !cleanEmail.includes('@')) {
      onNotify('error', 'נא להזין כתובת אימייל תקינה.');
      return;
    }
    setSavingConfig(true);
    try {
      const updated = await updateConfig(
        tenantId,
        token,
        { ...config, notificationEmail: cleanEmail },
        activeExt
      );
      onConfigUpdate(updated);
      await onStatusRefresh();
      onNotify('success', 'כתובת האימייל לקבלת פניות והודעות מזכירות נשמרה בהצלחה!');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'שמירת כתובת האימייל נכשלה.';
      onNotify('error', msg);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDeleteInquiry = async (id: string) => {
    setDeletingId(id);
    try {
      await deleteInquiry(tenantId, token, id);
      await onStatusRefresh();
      onNotify('success', 'הפנייה נמחקה מהיומן.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'מחיקת הפנייה נכשלה.';
      onNotify('error', msg);
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearAllInquiries = async () => {
    setClearingAll(true);
    try {
      await deleteInquiry(tenantId, token, 'all');
      await onStatusRefresh();
      onNotify('success', 'כל הפניות ביומן המנהל נוקו בהצלחה.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ניקוי יומן הפניות נכשל.';
      onNotify('error', msg);
    } finally {
      setClearingAll(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-up" dir="rtl">
      {/* Top Banner explaining Manager Identification & Strict Privacy */}
      <div className="glass-card rounded-3xl p-6 sm:p-7 border border-amber-400/25 bg-gradient-to-br from-amber-500/10 via-slate-900/70 to-slate-950">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0">
              <UserCheck className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-extrabold text-white">
                זיהוי טלפון מנהל ויומן פניות למזכירות
              </h2>
              <p className="text-xs sm:text-sm text-slate-300 mt-1 leading-relaxed max-w-3xl">
                הוסף כאן את מספר הטלפון של מנהל המערכת. כאשר מתקשר רגיל משאיר הודעה או מבקש למסור פרטים למנהל, הבוט שומר את הפנייה ביומן ושולח אותה מיד למייל. כאשר <strong className="text-amber-300">המנהל מתקשר מהמספר שלו</strong>, הבוט מזהה אותו אוטומטית כמנהל ומאפשר לו לשמוע ולתחקר את הבוט על כל הפניות שהשאירו לו (כולל מאיזה מספר התקשרו ומה ביקשו למסור), בעוד שלמתקשרים אחרים אין שום גישה למידע זה.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-bold">
              <ShieldCheck className="w-4 h-4" />
              חיסיון פניות למנהל בלבד
            </span>
          </div>
        </div>
      </div>

      {/* Grid: Manager Phone Numbers + Notification Email */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: Registered Manager Phone Numbers */}
        <div className="glass-card rounded-3xl p-6 border border-white/10 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-300 flex items-center justify-center">
                <Phone className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-white flex flex-wrap items-center gap-2">
                  <span>מספרי טלפון של המנהל לזיהוי בשיחה</span>
                  {ownerPhonesLocked && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[10px] font-bold">
                      <Lock className="w-3 h-3" />
                      נעול ע״י מנהל ראשי
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-400">
                  רק מי שמתקשר ממספרים אלו יזוהה על ידי הבוט כמנהל ויוכל לשמוע את הפניות שהתקבלו
                </p>
              </div>
            </div>
          </div>

          <fieldset disabled={ownerPhonesLocked} className="space-y-4 disabled:opacity-65">
          <form onSubmit={handleAddOwnerPhone} className="flex gap-2">
            <input
              type="tel"
              dir="ltr"
              value={newOwnerPhone}
              onChange={(e) => setNewOwnerPhone(e.target.value)}
              placeholder="050-0000000"
              className="flex-1 px-4 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
            />
            <button
              type="submit"
              disabled={savingConfig || ownerPhonesLocked}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs sm:text-sm font-bold btn-glow rounded-xl cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              <span>הוסף מספר מנהל</span>
            </button>
          </form>

          {ownerPhones.length === 0 ? (
            <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 text-xs text-slate-400 flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                טרם הוגדר מספר טלפון של מנהל. הוסף את המספר האישי שלך כדי שהבוט יזהה אותך כשאתה מתקשר ויקריא לך את כל ההודעות שהשאירו לך.
              </span>
            </div>
          ) : (
            <div className="space-y-2">
              {ownerPhones.map((phone) => (
                <div
                  key={phone}
                  className="flex items-center justify-between px-4 py-3 rounded-2xl bg-white/[0.04] border border-white/10"
                >
                  <div className="flex items-center gap-3">
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    <span className="font-mono text-sm font-bold text-white" dir="ltr">
                      {phone}
                    </span>
                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-400/25 font-bold">
                      מנהל מורשה
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={savingConfig || ownerPhonesLocked}
                    onClick={() => handleRemoveOwnerPhone(phone)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-rose-300 hover:text-white bg-rose-500/10 hover:bg-rose-500/25 border border-rose-500/30 rounded-lg cursor-pointer transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>הסר</span>
                  </button>
                </div>
              ))}
            </div>
          )}
          </fieldset>
        </div>

        {/* Card 2: Manager Notification Email */}
        <div className="glass-card rounded-3xl p-6 border border-white/10 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center">
              <Mail className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white flex flex-wrap items-center gap-2">
                <span>אימייל המנהל לקבלת פניות והודעות מזכירות</span>
                {ownerPhonesLocked && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[10px] font-bold">
                    <Lock className="w-3 h-3" />
                    נעול ע״י מנהל ראשי
                  </span>
                )}
              </h3>
              <p className="text-xs text-slate-400">
                לכתובת זו יישלח מייל אוטומטי בכל פעם שמתקשר מבקש למסור הודעה למנהל
              </p>
            </div>
          </div>

          <fieldset disabled={ownerPhonesLocked} className="disabled:opacity-65">
          <form onSubmit={handleSaveEmail} className="space-y-3">
            <div className="flex gap-2">
              <input
                type="email"
                dir="ltr"
                value={notificationEmail}
                onChange={(e) => setNotificationEmail(e.target.value)}
                placeholder="manager@example.com"
                className="flex-1 px-4 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
              />
              <button
                type="submit"
                disabled={savingConfig || ownerPhonesLocked}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs sm:text-sm font-bold btn-glow rounded-xl cursor-pointer disabled:opacity-60"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>שמור מייל</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              כתובת פעילה כעת:{' '}
              <span className="font-mono text-amber-300 font-bold" dir="ltr">
                {config.notificationEmail || status.mailFrom || 'izmmlf@gmail.com'}
              </span>
            </p>
          </form>
          </fieldset>

          <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 leading-relaxed">
            <strong>שליחת מייל אוטומטית:</strong> ברגע שמתקשר אומר לבוט למסור הודעה למנהל, משאיר פרטים או מבקש שיחזרו אליו — הפנייה נשמרת מיידית ביומן למטה ונשלחת בזמן אמת לכתובת המייל של המנהל.
          </div>
        </div>
      </div>

      {/* Card 3: Live Inquiries Log left for the Manager */}
      <div className="glass-card rounded-3xl p-6 sm:p-7 border border-white/10 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-300 flex items-center justify-center">
              <Inbox className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-extrabold text-white">
                  יומן פניות והודעות שהושארו למנהל
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/30 text-amber-300 text-xs font-extrabold">
                  {inquiries.length} פניות
                </span>
              </div>
              <p className="text-xs text-slate-400">
                כל ההודעות שהמתקשרים ביקשו למסור למנהל (הן אלו שהבוט מקריא למנהל כשהוא מתקשר)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onStatusRefresh()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-200 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 rounded-xl cursor-pointer transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>רענן יומן</span>
            </button>
            {inquiries.length > 0 && (
              <button
                type="button"
                disabled={clearingAll}
                onClick={handleClearAllInquiries}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-rose-300 hover:text-white bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/30 rounded-xl cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{clearingAll ? 'מנקה...' : 'מחק את כל הפניות'}</span>
              </button>
            )}
          </div>
        </div>

        {inquiries.length === 0 ? (
          <div className="p-10 rounded-2xl bg-white/[0.02] border border-dashed border-white/10 text-center space-y-2">
            <MessageSquare className="w-8 h-8 text-slate-500 mx-auto" />
            <div className="text-sm font-bold text-slate-300">
              עדיין לא התקבלו פניות חדשות למנהל
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              כאשר מתקשר ישאיר הודעה למנהל בשיחת טלפון או יבקש למסור פרטים, הפנייה תופיע כאן מיד עם מספר הטלפון של המתקשר ותוכן ההודעה.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {inquiries.map((inq) => {
              const dateFormatted = (() => {
                try {
                  return new Date(inq.createdAt).toLocaleString('he-IL', {
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                } catch {
                  return inq.createdAt;
                }
              })();

              return (
                <div
                  key={inq.id}
                  className="p-4 sm:p-5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.05] border border-white/10 transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-4"
                >
                  <div className="space-y-2 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-300 font-mono text-xs font-extrabold"
                        dir="ltr"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        {inq.callerPhone}
                      </span>

                      {inq.callerName && inq.callerName !== 'מתקשר' && (
                        <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] text-white text-xs font-bold">
                          שם: {inq.callerName}
                        </span>
                      )}

                      <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/10 text-[11px] text-slate-300">
                        {inq.ext === 'root' || inq.ext === 'main'
                          ? 'שלוחה ראשית'
                          : `שלוחה ${inq.ext}`}
                      </span>

                      {inq.urgency && (
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            inq.urgency.includes('דחוף') || inq.urgency.includes('דחופה')
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                              : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          דחיפות: {inq.urgency}
                        </span>
                      )}

                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 mr-auto">
                        <Clock className="w-3 h-3" />
                        {dateFormatted}
                      </span>
                    </div>

                    {inq.subject && (
                      <div className="text-xs font-bold text-slate-300">
                        נושא: {inq.subject}
                      </div>
                    )}

                    <div className="text-sm text-white bg-black/30 p-3.5 rounded-xl border border-white/[0.06] whitespace-pre-wrap leading-relaxed">
                      {inq.summary}
                    </div>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={deletingId === inq.id}
                      onClick={() => handleDeleteInquiry(inq.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-rose-300 hover:text-white bg-rose-500/10 hover:bg-rose-500/25 border border-rose-500/25 rounded-xl cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{deletingId === inq.id ? 'מוחק...' : 'מחק פנייה'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
