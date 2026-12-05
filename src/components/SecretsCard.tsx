import React, { useState } from 'react';
import {
  KeyRound,
  CheckCircle2,
  AlertCircle,
  Save,
  RefreshCw,
  Phone,
  Lock,
  Mail,
  Send,
} from 'lucide-react';
import { SecretsPayload, TenantStatus } from '../types';
import { updateSecrets } from '../api';

interface SecretsCardProps {
  tenantId: string;
  token: string;
  status: TenantStatus;
  locked?: boolean;
  onStatusRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const SecretsCard: React.FC<SecretsCardProps> = ({
  tenantId,
  token,
  status,
  locked = false,
  onStatusRefresh,
  onNotify,
}) => {
  const [yemotNumber, setYemotNumber] = useState('');
  const [yemotPassword, setYemotPassword] = useState('');
  const [brevoApiKey, setBrevoApiKey] = useState('');
  const [mailFrom, setMailFrom] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSaveSecrets = async (e: React.FormEvent) => {
    e.preventDefault();

    const payload: SecretsPayload = {};
    if (yemotNumber.trim() !== '') payload.yemotNumber = yemotNumber.trim();
    if (yemotPassword.trim() !== '') payload.yemotPassword = yemotPassword.trim();
    if (brevoApiKey.trim() !== '') payload.brevoApiKey = brevoApiKey.trim();
    if (mailFrom.trim() !== '') payload.mailFrom = mailFrom.trim();

    if (Object.keys(payload).length === 0) {
      onNotify('error', 'יש למלא לפחות שדה אחד כדי לעדכן את פרטי החיבור.');
      return;
    }

    setSaving(true);
    try {
      await updateSecrets(tenantId, token, payload);
      setYemotNumber('');
      setYemotPassword('');
      setBrevoApiKey('');
      setMailFrom('');
      await onStatusRefresh();
      onNotify('success', 'פרטי החיבור נשמרו והוצפנו בהצלחה!');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'שמירת פרטי החיבור נכשלה.';
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="glass-card rounded-3xl overflow-hidden">
      <div className="px-6 py-5 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 border border-indigo-400/25 text-indigo-300 flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white flex flex-wrap items-center gap-2">
              <span>פרטי גישה לימות המשיח ושירות דיוור (Brevo)</span>
              {locked && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[10px] font-bold">
                  <Lock className="w-3 h-3" />
                  נעול ע״י מנהל ראשי
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              הזן רק שדות שברצונך לעדכן. לאחר השמירה הסיסמאות והמפתחות מוסתרים.
            </p>
          </div>
        </div>
      </div>

      <form onSubmit={handleSaveSecrets} className="p-6 space-y-6">
        <fieldset disabled={locked} className="space-y-6 disabled:opacity-65">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Yemot System Number */}
          <div className="p-4 rounded-2xl glass-subcard space-y-2.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="sec-yemot-number"
                className="flex items-center gap-2 text-sm font-bold text-slate-200"
              >
                <Phone className="w-4 h-4 text-cyan-400" />
                מספר המערכת בימות המשיח
              </label>
              <span
                className={`inline-flex items-center gap-1 text-xs font-bold ${
                  status.yemotNumberSet ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {status.yemotNumberSet ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    מוגדר
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-3.5 h-3.5" />
                    טרם הוגדר
                  </>
                )}
              </span>
            </div>
            <input
              id="sec-yemot-number"
              type="text"
              dir="ltr"
              autoComplete="off"
              value={yemotNumber}
              onChange={(e) => setYemotNumber(e.target.value)}
              placeholder={
                status.yemotNumberSet ? 'מוגדר — הקלד מספר חדש להחלפה' : '077-0000000'
              }
              className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
            />
          </div>

          {/* Yemot Password */}
          <div className="p-4 rounded-2xl glass-subcard space-y-2.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="sec-yemot-pass"
                className="flex items-center gap-2 text-sm font-bold text-slate-200"
              >
                <Lock className="w-4 h-4 text-cyan-400" />
                סיסמת ניהול בימות המשיח
              </label>
              <span
                className={`inline-flex items-center gap-1 text-xs font-bold ${
                  status.yemotPasswordSet ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {status.yemotPasswordSet ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    מוגדרת
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-3.5 h-3.5" />
                    טרם הוגדרה
                  </>
                )}
              </span>
            </div>
            <input
              id="sec-yemot-pass"
              type="password"
              dir="ltr"
              autoComplete="new-password"
              value={yemotPassword}
              onChange={(e) => setYemotPassword(e.target.value)}
              placeholder={
                status.yemotPasswordSet ? '•••••••• (הקלד סיסמה חדשה לעדכון)' : 'הקלד סיסמת ניהול'
              }
              className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
            />
          </div>

          {/* Brevo API Key */}
          <div className="p-4 rounded-2xl glass-subcard space-y-2.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="sec-brevo-key"
                className="flex items-center gap-2 text-sm font-bold text-slate-200"
              >
                <Send className="w-4 h-4 text-indigo-400" />
                מפתח API של Brevo (לשליחת מיילים)
              </label>
              <span
                className={`inline-flex items-center gap-1 text-xs font-bold ${
                  status.brevoKeySet ? 'text-emerald-400' : 'text-slate-500'
                }`}
              >
                {status.brevoKeySet ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    מוגדר
                  </>
                ) : (
                  <span>אופציונלי</span>
                )}
              </span>
            </div>
            <input
              id="sec-brevo-key"
              type="password"
              dir="ltr"
              autoComplete="new-password"
              value={brevoApiKey}
              onChange={(e) => setBrevoApiKey(e.target.value)}
              placeholder={
                status.brevoKeySet ? '•••••••• (הקלד מפתח חדש לעדכון)' : 'xkeysib-...'
              }
              className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
            />
          </div>

          {/* Mail From */}
          <div className="p-4 rounded-2xl glass-subcard space-y-2.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="sec-mail-from"
                className="flex items-center gap-2 text-sm font-bold text-slate-200"
              >
                <Mail className="w-4 h-4 text-indigo-400" />
                כתובת מייל שולח
              </label>
              <span
                className={`inline-flex items-center gap-1 text-xs font-bold ${
                  status.mailFrom ? 'text-emerald-400' : 'text-slate-500'
                }`}
              >
                {status.mailFrom ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span dir="ltr" className="font-mono">
                      {status.mailFrom}
                    </span>
                  </>
                ) : (
                  <span>אופציונלי</span>
                )}
              </span>
            </div>
            <input
              id="sec-mail-from"
              type="email"
              dir="ltr"
              autoComplete="off"
              value={mailFrom}
              onChange={(e) => setMailFrom(e.target.value)}
              placeholder={
                status.mailFrom
                  ? `${status.mailFrom} (הקלד כתובת חדשה לעדכון)`
                  : 'office@yourdomain.co.il'
              }
              className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl font-mono text-left"
            />
          </div>
        </div>

        <div className="flex items-center justify-end pt-2 border-t border-white/[0.06]">
          <button
            type="submit"
            disabled={saving || locked}
            className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-bold text-white btn-glow rounded-xl disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
          >
            {saving ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                שומר...
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                שמור מפתחות ופרטי חיבור
              </>
            )}
          </button>
        </div>
        </fieldset>
      </form>
    </section>
  );
};
