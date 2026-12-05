import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Mic,
  FileText,
  Download,
  Send,
  Trash2,
  Edit3,
  Check,
  X,
  Plus,
  RefreshCw,
  Clock,
  Mail,
  Sparkles,
  BookOpen,
  Newspaper,
  FileCheck2,
  Eye,
  Search,
  CalendarClock,
  CheckSquare,
  Square,
  Sliders,
} from 'lucide-react';
import {
  CollectedRecording,
  DAY_NAMES_HE,
  DEFAULT_ROLE_PARAMS,
  GeneratedPublication,
  TenantConfig,
  VoiceCollectorRoleParams,
} from '../types';
import {
  createCollectedRecording,
  deleteCollectedRecording,
  deletePublication,
  downloadPublicationBlob,
  fetchCollectedRecordings,
  fetchPublications,
  generatePublication,
  updateCollectedRecording,
  updateConfig,
} from '../api';

interface CollectedContentScreenProps {
  tenantId: string;
  token: string;
  activeExt: string;
  config: TenantConfig;
  onConfigUpdate: (next: TenantConfig) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

function triggerBase64Download(base64: string, mime: string, filename: string) {
  const byteChars = atob(base64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) {
    byteNumbers[i] = byteChars.charCodeAt(i);
  }
  const byteArray = new Uint8Array(byteNumbers);
  const blob = new Blob([byteArray], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const CollectedContentScreen: React.FC<CollectedContentScreenProps> = ({
  tenantId,
  token,
  activeExt,
  config,
  onConfigUpdate,
  onNotify,
}) => {
  const initialVc: VoiceCollectorRoleParams = useMemo(
    () => ({
      ...DEFAULT_ROLE_PARAMS.voice_collector,
      ...(config.roleParams?.voice_collector || {}),
    }),
    [config.roleParams?.voice_collector]
  );

  const [recordings, setRecordings] = useState<CollectedRecording[]>([]);
  const [publications, setPublications] = useState<GeneratedPublication[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'new' | 'published'>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Inline Edit & Manual Add Recording
  const [editingRecId, setEditingRecId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [showAddForm, setShowAddForm] = useState(false);
  const [manualPhone, setManualPhone] = useState('');
  const [manualTranscript, setManualTranscript] = useState('');
  const [addingRec, setAddingRec] = useState(false);
  const [confirmClearAllRecs, setConfirmClearAllRecs] = useState(false);

  // Studio Composer + Scheduler State (synced cleanly with vcParams)
  const [vcState, setVcState] = useState<VoiceCollectorRoleParams>(initialVc);
  const [sourceScope, setSourceScope] = useState<'all' | 'new' | 'selected'>('all');
  const [emailInput, setEmailInput] = useState('');
  const [generating, setGenerating] = useState<'download' | 'email' | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [previewPub, setPreviewPub] = useState<GeneratedPublication | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    setVcState(initialVc);
  }, [initialVc]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [recRes, pubRes] = await Promise.all([
        fetchCollectedRecordings(tenantId, token, activeExt),
        fetchPublications(tenantId, token, activeExt),
      ]);
      setRecordings(recRes.recordings || []);
      setPublications(pubRes.publications || []);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'טעינת ההקלטות והמסמכים נכשלה.');
    } finally {
      setLoading(false);
    }
  }, [tenantId, token, activeExt, onNotify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredRecordings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recordings.filter((r) => {
      if (statusFilter === 'new' && r.status === 'published') return false;
      if (statusFilter === 'published' && r.status !== 'published') return false;
      if (!q) return true;
      return (
        r.transcript.toLowerCase().includes(q) ||
        (r.callerPhone || '').toLowerCase().includes(q)
      );
    });
  }, [recordings, searchQuery, statusFilter]);

  const newCount = useMemo(
    () => recordings.filter((r) => r.status !== 'published').length,
    [recordings]
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAllFiltered = () => {
    const allFilteredIds = filteredRecordings.map((r) => r.id);
    const allSelected =
      allFilteredIds.length > 0 && allFilteredIds.every((id) => selectedIds.includes(id));
    setSelectedIds(allSelected ? [] : allFilteredIds);
  };

  const handleSaveRecEdit = async (recId: string) => {
    if (!editDraft.trim()) {
      onNotify('error', 'תוכן ההקלטה לא יכול להיות ריק.');
      return;
    }
    setSavingEdit(true);
    try {
      const res = await updateCollectedRecording(tenantId, token, recId, {
        transcript: editDraft.trim(),
      });
      setRecordings((prev) => prev.map((r) => (r.id === recId ? res.recording : r)));
      setEditingRecId(null);
      setEditDraft('');
      onNotify('success', 'תמלול ההקלטה עודכן ונשמר.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'שמירת העריכה נכשלה.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAddManualRecording = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualTranscript.trim()) {
      onNotify('error', 'יש להזין את תוכן ההודעה או הדיווח.');
      return;
    }
    setAddingRec(true);
    try {
      const res = await createCollectedRecording(tenantId, token, {
        ext: activeExt,
        callerPhone: manualPhone.trim() || 'הוספה מהאתר',
        transcript: manualTranscript.trim(),
      });
      setRecordings((prev) => [res.recording, ...prev]);
      setManualPhone('');
      setManualTranscript('');
      setShowAddForm(false);
      onNotify('success', 'ההודעה התווספה למאגר ההפקה.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'הוספת ההודעה נכשלה.');
    } finally {
      setAddingRec(false);
    }
  };

  const handleDeleteRecording = async (recId: string) => {
    try {
      const res = await deleteCollectedRecording(tenantId, token, recId, activeExt);
      setRecordings(res.recordings || []);
      setSelectedIds((prev) => prev.filter((id) => id !== recId));
      setConfirmClearAllRecs(false);
      onNotify(
        'success',
        recId === 'all' ? 'כל ההקלטות בשלוחה נמחקו.' : 'ההקלטה נמחקה מהמאגר.'
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'מחיקת ההקלטה נכשלה.');
    }
  };

  const handleAddEmails = () => {
    const parsed = emailInput
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.includes('@'));
    if (parsed.length === 0) {
      onNotify('error', 'נא להזין כתובת מייל תקינה (אפשר להדביק מספר כתובות מופרדות בפסיק).');
      return;
    }
    setVcState((prev) => ({
      ...prev,
      recipientEmails: Array.from(new Set([...(prev.recipientEmails || []), ...parsed])),
    }));
    setEmailInput('');
  };

  const handleRemoveEmail = (email: string) => {
    setVcState((prev) => ({
      ...prev,
      recipientEmails: (prev.recipientEmails || []).filter((e) => e !== email),
    }));
  };

  const handleSaveSettingsAndSchedule = async () => {
    setSavingSchedule(true);
    try {
      const mergedRoleParams = {
        ...(config.roleParams || DEFAULT_ROLE_PARAMS),
        voice_collector: vcState,
      };
      const updated = await updateConfig(
        tenantId,
        token,
        { roleParams: mergedRoleParams },
        activeExt
      );
      onConfigUpdate(updated);
      onNotify('success', 'הגדרות הכתיבה, רשימת התפוצה והתזמון האוטומטי נשמרו בהצלחה.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'שמירת ההגדרות נכשלה.');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleCompilePublication = async (sendEmail: boolean) => {
    if (recordings.length === 0) {
      onNotify('error', 'אין הקלטות זמינות להפקת מסמך בשלוחה זו.');
      return;
    }
    if (sourceScope === 'selected' && selectedIds.length === 0) {
      onNotify('error', 'בחרת להפיק מהקלטות מסומנות, אך לא סומנה אף הקלטה.');
      return;
    }
    const recipientsToUse =
      vcState.recipientEmails.length > 0
        ? vcState.recipientEmails
        : config.notificationEmail
        ? [config.notificationEmail]
        : [];
    if (sendEmail && recipientsToUse.length === 0) {
      onNotify('error', 'יש להוסיף לפחות כתובת מייל אחת לרשימת התפוצה לפני שליחה במייל.');
      return;
    }

    setGenerating(sendEmail ? 'email' : 'download');
    try {
      // Save latest instructions & recipients quietly before compiling
      const mergedRoleParams = {
        ...(config.roleParams || DEFAULT_ROLE_PARAMS),
        voice_collector: vcState,
      };
      await updateConfig(tenantId, token, { roleParams: mergedRoleParams }, activeExt).catch(
        () => {}
      );

      const res = await generatePublication(tenantId, token, {
        ext: activeExt,
        recordingIds: sourceScope === 'selected' ? selectedIds : undefined,
        onlyNew: sourceScope === 'new',
        docType: vcState.documentType,
        format: vcState.outputFormat,
        writingStyle: vcState.writingStyle,
        writingInstructions: vcState.writingInstructions,
        title: vcState.documentTitlePrefix,
        recipientEmails: recipientsToUse,
        sendEmail,
        clearAfterPublish: vcState.clearAfterPublish,
      });

      setPublications((prev) => [res.publication, ...prev]);
      if (Array.isArray(res.recordings)) {
        setRecordings(res.recordings);
      }

      if (!sendEmail) {
        triggerBase64Download(res.fileBase64, res.mime, res.filename);
        onNotify('success', `הקובץ "${res.publication.title}" הופק והורד למכשירך בהצלחה!`);
      } else {
        onNotify(
          'success',
          `המסמך "${res.publication.title}" הופק ונשלח בהצלחה אל ${res.emailsSent} נמענים במייל${
            res.emailsFailed > 0 ? ` (${res.emailsFailed} נכשלו)` : ''
          }.`
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'הפקת המסמך נכשלה.');
    } finally {
      setGenerating(null);
    }
  };

  const handleDownloadArchive = async (
    pub: GeneratedPublication,
    fmt: 'pdf' | 'word'
  ) => {
    setDownloadingId(`${pub.id}_${fmt}`);
    try {
      await downloadPublicationBlob(tenantId, token, pub.id, fmt, pub.title);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'הורדת המסמך נכשלה.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDeletePublication = async (pubId: string) => {
    try {
      const res = await deletePublication(tenantId, token, pubId, activeExt);
      setPublications(res.publications || []);
      if (previewPub?.id === pubId) setPreviewPub(null);
      onNotify('success', 'המסמך הוסר מהארכיון.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'מחיקת המסמך נכשלה.');
    }
  };

  const extLabel = activeExt === 'main' ? 'הראשית' : `שלוחה ${activeExt}`;
  const docTypeLabelHe = (t: GeneratedPublication['docType']) =>
    t === 'article' ? 'כתבה' : t === 'document' ? 'מסמך' : 'עלון';

  return (
    <div className="space-y-6">
      {/* Header Summary Strip */}
      <section className="glass-card rounded-3xl p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border border-amber-400/20">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-amber-300">
            <Mic className="w-4 h-4" />
            <span>קליטת הקלטות קוליות והפקת עלונים, כתבות ומסמכים · ללא הגבלת מילים ונמענים</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            אולפן ההקלטות והפקת מסמכים — {extLabel}
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 max-w-3xl leading-relaxed">
            כל הקלטה שהמאזינים משאירים בקו מתומללת אוטומטית ונשמרת כאן לעריכה, סינון או הפקה מיידית ומרוכזת של עלון, כתבה או מסמך (PDF או Word) להורדה ישירה או למשלוח לרשימת תפוצה במייל — ידנית או מתוזמנת.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="px-4 py-2.5 rounded-2xl bg-white/[0.03] border border-white/10 text-center">
            <div className="text-[11px] text-slate-400">סה״כ הקלטות</div>
            <div className="text-xl font-extrabold text-white tabular-nums">{recordings.length}</div>
          </div>
          <div className="px-4 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-400/25 text-center">
            <div className="text-[11px] text-amber-200/80">חדשות</div>
            <div className="text-xl font-extrabold text-amber-300 tabular-nums">{newCount}</div>
          </div>
          <div className="px-4 py-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-400/25 text-center">
            <div className="text-[11px] text-emerald-200/80">מסמכים בארכיון</div>
            <div className="text-xl font-extrabold text-emerald-300 tabular-nums">
              {publications.length}
            </div>
          </div>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-slate-200 cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>רענן</span>
          </button>
        </div>
      </section>

      {/* Main Two-Column Studio Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN (7/12): Recorded Transcripts Repository */}
        <section className="xl:col-span-7 glass-card rounded-3xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 flex items-center justify-center">
                <FileText className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-white">הקלטות ותמלולים שנאספו מהקו</h2>
                <p className="text-xs text-slate-400">
                  ערוך, תקן, הוסף טקסט ידני או סמן פריטים ספציפיים להכללה במסמך הבא
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm((p) => !p)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-xs font-bold text-amber-200 cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>הוסף קטע ידנית</span>
              </button>

              {recordings.length > 0 &&
                (!confirmClearAllRecs ? (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAllRecs(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs font-bold text-rose-300 cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>נקה הכל</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5 bg-rose-950/60 border border-rose-500/40 px-2.5 py-1.5 rounded-xl">
                    <span className="text-[11px] font-bold text-rose-200">למחוק הכל?</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteRecording('all')}
                      className="px-2 py-0.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                    >
                      אשר
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAllRecs(false)}
                      className="px-2 py-0.5 rounded-lg bg-white/10 text-slate-300 text-[11px] font-bold cursor-pointer"
                    >
                      בטל
                    </button>
                  </div>
                ))}
            </div>
          </div>

          {showAddForm && (
            <form
              onSubmit={handleAddManualRecording}
              className="p-4 rounded-2xl bg-slate-900/80 border border-amber-400/30 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-amber-300">הוספת הודעה / תמלול ידני למאגר</span>
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                type="text"
                value={manualPhone}
                onChange={(e) => setManualPhone(e.target.value)}
                placeholder="שם דובר או מספר טלפון (לא חובה)"
                className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
              />
              <textarea
                rows={3}
                required
                value={manualTranscript}
                onChange={(e) => setManualTranscript(e.target.value)}
                placeholder="כתוב כאן את תוכן הידיעה, הדיווח או המאמר..."
                className="w-full px-3.5 py-2.5 text-sm glass-input rounded-xl"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={addingRec}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold btn-glow rounded-xl cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{addingRec ? 'מוסיף...' : 'שמור במאגר'}</span>
                </button>
              </div>
            </form>
          )}

          {/* Filter & Search Toolbar */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="חיפוש לפי טקסט תמלול או טלפון..."
                className="w-full pr-9 pl-3 py-2 text-xs glass-input rounded-xl"
              />
            </div>

            <div className="flex items-center gap-1 bg-white/[0.03] border border-white/10 p-1 rounded-xl text-xs">
              {(
                [
                  { id: 'all', label: 'הכל' },
                  { id: 'new', label: 'חדשות' },
                  { id: 'published', label: 'פורסמו' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
                    statusFilter === f.id
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-400/35'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredRecordings.length > 0 && (
              <button
                type="button"
                onClick={handleSelectAllFiltered}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs font-bold text-slate-300 cursor-pointer"
              >
                <CheckSquare className="w-3.5 h-3.5 text-cyan-400" />
                <span>
                  {selectedIds.length === filteredRecordings.length && filteredRecordings.length > 0
                    ? 'בטל בחירה'
                    : 'סמן הכל'}
                </span>
              </button>
            )}
          </div>

          {/* Recordings List */}
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-400">טוען הקלטות מתומללות...</div>
          ) : filteredRecordings.length === 0 ? (
            <div className="py-12 px-4 rounded-2xl bg-white/[0.02] border border-dashed border-white/10 text-center space-y-2">
              <Mic className="w-8 h-8 text-slate-500 mx-auto" />
              <div className="text-sm font-bold text-slate-300">
                {recordings.length === 0
                  ? 'עדיין לא נקלטו הקלטות בשלוחה זו'
                  : 'לא נמצאו הקלטות התואמות לחיפוש'}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                כשמאזינים יתקשרו לשלוחה (כאשר תפקיד השלוחה מוגדר כ״קליטת הקלטות והפקת עלונים ומסמכים״), כל הודעה תתומלל ותופיע כאן אוטומטית.
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[680px] overflow-y-auto pl-1">
              {filteredRecordings.map((rec, idx) => {
                const isSelected = selectedIds.includes(rec.id);
                const isEditing = editingRecId === rec.id;
                const isPublished = rec.status === 'published';
                return (
                  <div
                    key={rec.id}
                    className={`p-4 rounded-2xl border transition-all ${
                      isSelected
                        ? 'bg-cyan-500/10 border-cyan-400/50'
                        : 'glass-subcard hover:border-white/20'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => toggleSelect(rec.id)}
                          className="text-cyan-400 hover:text-cyan-300 cursor-pointer"
                          aria-label="סמן הקלטה"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-500" />
                          )}
                        </button>
                        <span className="text-xs font-extrabold text-amber-300 tabular-nums">
                          #{filteredRecordings.length - idx}
                        </span>
                        <span className="text-xs font-mono font-bold text-slate-200 tabular-nums" dir="ltr">
                          {rec.callerPhone || 'שיחה חסויה'}
                        </span>
                        <span className="text-[11px] text-slate-400 flex items-center gap-1 tabular-nums">
                          <Clock className="w-3 h-3" />
                          {new Date(rec.createdAt).toLocaleString('he-IL', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                            isPublished
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-amber-500/15 text-amber-300 border border-amber-400/30'
                          }`}
                        >
                          {isPublished ? 'פורסם' : 'חדש'}
                        </span>
                        {!isEditing && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRecId(rec.id);
                              setEditDraft(rec.transcript);
                            }}
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                            title="ערוך תמלול"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteRecording(rec.id)}
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
                          title="מחק הקלטה"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="space-y-2">
                        <textarea
                          rows={3}
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          className="w-full px-3 py-2 text-sm glass-input rounded-xl"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRecId(null);
                              setEditDraft('');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-white/5 text-xs font-bold text-slate-300 cursor-pointer"
                          >
                            ביטול
                          </button>
                          <button
                            type="button"
                            disabled={savingEdit}
                            onClick={() => handleSaveRecEdit(rec.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg btn-glow text-xs font-bold cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{savingEdit ? 'שומר...' : 'שמור שינוי'}</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                        {rec.transcript}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* RIGHT COLUMN (5/12): AI Compiler, Unlimited Distribution List & Scheduler */}
        <section className="xl:col-span-5 space-y-6">
          {/* Document Builder & Instant Export / Email Dispatch */}
          <div className="glass-card rounded-3xl p-6 space-y-5 border border-amber-400/20">
            <div className="flex items-center gap-2.5 border-b border-white/10 pb-3.5">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-300 flex items-center justify-center">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-white">הפקת עלון / כתבה / מסמך</h2>
                <p className="text-xs text-slate-400">
                  ללא הגבלת אורך מילים ובמשלוח לרשימת תפוצה בלתי מוגבלת
                </p>
              </div>
            </div>

            {/* Source Selection */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">באילו הקלטות להשתמש בהפקה זו?</label>
              <div className="grid grid-cols-3 gap-2 text-xs">
                {(
                  [
                    { id: 'all', label: `הכל (${recordings.length})` },
                    { id: 'new', label: `חדשות (${newCount})` },
                    { id: 'selected', label: `מסומנות (${selectedIds.length})` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSourceScope(opt.id)}
                    className={`py-2 px-2 rounded-xl font-bold border transition-all cursor-pointer tabular-nums ${
                      sourceScope === opt.id
                        ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                        : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Document Type + Output Format */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">סוג התוצר</label>
                <div className="grid grid-cols-3 gap-1.5 text-xs">
                  {(
                    [
                      { id: 'newsletter', label: 'עלון', icon: <Newspaper className="w-3.5 h-3.5" /> },
                      { id: 'article', label: 'כתבה', icon: <BookOpen className="w-3.5 h-3.5" /> },
                      { id: 'document', label: 'מסמך', icon: <FileCheck2 className="w-3.5 h-3.5" /> },
                    ] as const
                  ).map((dt) => (
                    <button
                      key={dt.id}
                      type="button"
                      onClick={() => setVcState((p) => ({ ...p, documentType: dt.id }))}
                      className={`py-2 px-2 rounded-xl font-bold border flex items-center justify-center gap-1 cursor-pointer transition-all ${
                        vcState.documentType === dt.id
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                          : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      {dt.icon}
                      <span>{dt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">פורמט הקובץ</label>
                <div className="grid grid-cols-2 gap-1.5 text-xs">
                  {(
                    [
                      { id: 'pdf', label: 'PDF מעוצב' },
                      { id: 'word', label: 'Word (.docx)' },
                    ] as const
                  ).map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() => setVcState((p) => ({ ...p, outputFormat: fmt.id }))}
                      className={`py-2 px-2 rounded-xl font-bold border cursor-pointer transition-all ${
                        vcState.outputFormat === fmt.id
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                          : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      {fmt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Title Prefix & Style */}
            <div className="grid grid-cols-1 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  כותרת ראשית / שם העלון
                </label>
                <input
                  type="text"
                  value={vcState.documentTitlePrefix}
                  onChange={(e) =>
                    setVcState((p) => ({ ...p, documentTitlePrefix: e.target.value }))
                  }
                  placeholder="לדוגמה: עלון הקהילה השבועי / סיכום דיווחים"
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  סגנון כתיבה מבוקש
                </label>
                <input
                  type="text"
                  value={vcState.writingStyle}
                  onChange={(e) => setVcState((p) => ({ ...p, writingStyle: e.target.value }))}
                  placeholder="עיתונאי מרתק / תורני מכובד / עסקי מסודר..."
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  כללים והוראות עריכה קבועות לבוט (ללא הגבלת אורך)
                </label>
                <textarea
                  rows={3}
                  value={vcState.writingInstructions}
                  onChange={(e) =>
                    setVcState((p) => ({ ...p, writingInstructions: e.target.value }))
                  }
                  placeholder="פרט כיצד לערוך את ההקלטות: חלוקה למדורים, ניסוח פתיח, הדגשת שמות הדוברים, וכו׳..."
                  className="w-full px-3.5 py-2 text-xs glass-input rounded-xl"
                />
              </div>
            </div>

            {/* Unlimited Email Distribution List */}
            <div className="space-y-2 pt-2 border-t border-white/10">
              <label className="flex items-center justify-between text-xs font-bold text-slate-200">
                <span className="flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-cyan-400" />
                  רשימת תפוצה למייל (יחיד או רשימה ללא הגבלה)
                </span>
                <span className="text-[11px] text-cyan-300 tabular-nums">
                  {vcState.recipientEmails.length} נמענים
                </span>
              </label>

              <div className="flex gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddEmails();
                    }
                  }}
                  placeholder="name@example.com (או הדבק רשימה)"
                  className="flex-1 px-3 py-2 text-xs glass-input rounded-xl font-mono text-left"
                />
                <button
                  type="button"
                  onClick={handleAddEmails}
                  className="px-3.5 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-xs font-bold text-cyan-200 cursor-pointer"
                >
                  הוסף
                </button>
              </div>

              {vcState.recipientEmails.length > 0 && (
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-1">
                  {vcState.recipientEmails.map((em) => (
                    <span
                      key={em}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/15 text-[11px] font-mono text-slate-200"
                      dir="ltr"
                    >
                      <span>{em}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveEmail(em)}
                        className="text-slate-400 hover:text-rose-400 cursor-pointer"
                        aria-label={`הסר ${em}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Action Buttons: Instant Download OR Instant Compile & Email */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                disabled={Boolean(generating)}
                onClick={() => handleCompilePublication(false)}
                className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-extrabold text-white cursor-pointer transition-all disabled:opacity-50"
              >
                {generating === 'download' ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>מפיק קובץ...</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4 text-cyan-300" />
                    <span>הפק והורד מהאתר</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={Boolean(generating)}
                onClick={() => handleCompilePublication(true)}
                className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl btn-glow text-xs font-extrabold cursor-pointer transition-all disabled:opacity-50"
              >
                {generating === 'email' ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>מפיק ושולח...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>הפק ושלח במייל מיידית</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Automated Scheduling Card */}
          <div className="glass-card rounded-3xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/15 border border-indigo-400/30 text-indigo-300 flex items-center justify-center">
                  <CalendarClock className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-white">תזמון הכנה ומשלוח אוטומטי</h2>
                  <p className="text-[11px] text-slate-400">
                    הפק ושלח אוטומטית על פי ההגדרות הקבועות מראש לפי שעון ישראל
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  setVcState((p) => ({ ...p, scheduleEnabled: !p.scheduleEnabled }))
                }
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                  vcState.scheduleEnabled
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                    : 'bg-white/[0.04] border-white/15 text-slate-400'
                }`}
              >
                {vcState.scheduleEnabled ? 'מופעל' : 'כבוי'}
              </button>
            </div>

            {vcState.scheduleEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-bold text-slate-300 mb-1">תדירות</label>
                  <select
                    value={vcState.scheduleFrequency}
                    onChange={(e) =>
                      setVcState((p) => ({
                        ...p,
                        scheduleFrequency: e.target.value as 'daily' | 'weekly' | 'monthly',
                      }))
                    }
                    className="w-full px-3 py-2 glass-input rounded-xl font-bold cursor-pointer"
                  >
                    <option value="daily" className="bg-slate-900">
                      כל יום
                    </option>
                    <option value="weekly" className="bg-slate-900">
                      פעם בשבוע
                    </option>
                    <option value="monthly" className="bg-slate-900">
                      פעם בחודש
                    </option>
                  </select>
                </div>

                {vcState.scheduleFrequency === 'weekly' && (
                  <div>
                    <label className="block font-bold text-slate-300 mb-1">יום בשבוע</label>
                    <select
                      value={vcState.scheduleDayOfWeek}
                      onChange={(e) =>
                        setVcState((p) => ({
                          ...p,
                          scheduleDayOfWeek: Number(e.target.value),
                        }))
                      }
                      className="w-full px-3 py-2 glass-input rounded-xl font-bold cursor-pointer"
                    >
                      {DAY_NAMES_HE.map((d, i) => (
                        <option key={d} value={i} className="bg-slate-900">
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {vcState.scheduleFrequency === 'monthly' && (
                  <div>
                    <label className="block font-bold text-slate-300 mb-1">יום בחודש</label>
                    <input
                      type="number"
                      min={1}
                      max={31}
                      value={vcState.scheduleDayOfMonth}
                      onChange={(e) =>
                        setVcState((p) => ({
                          ...p,
                          scheduleDayOfMonth: Math.min(31, Math.max(1, Number(e.target.value) || 1)),
                        }))
                      }
                      className="w-full px-3 py-2 glass-input rounded-xl font-mono"
                    />
                  </div>
                )}

                <div>
                  <label className="block font-bold text-slate-300 mb-1">שעת שליחה</label>
                  <input
                    type="time"
                    value={vcState.scheduleTime}
                    onChange={(e) => setVcState((p) => ({ ...p, scheduleTime: e.target.value }))}
                    className="w-full px-3 py-2 glass-input rounded-xl font-mono"
                  />
                </div>
              </div>
            )}

            <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={vcState.clearAfterPublish}
                onChange={(e) =>
                  setVcState((p) => ({ ...p, clearAfterPublish: e.target.checked }))
                }
                className="mt-0.5 accent-amber-400"
              />
              <span>
                סמן הקלטות שנכללו בעלון או במסמך כ״פורסמו״, כך שבשליחה המתוזמנת הבאה ייכללו רק הקלטות חדשות
              </span>
            </label>

            {vcState.lastScheduledSentAt && (
              <div className="text-[11px] text-emerald-300 font-medium">
                משלוח מתוזמן אחרון בוצע עבור תאריך/מחזור: {vcState.lastScheduledSentAt}
              </div>
            )}

            <button
              type="button"
              disabled={savingSchedule}
              onClick={handleSaveSettingsAndSchedule}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-xs font-bold text-indigo-200 cursor-pointer transition-colors disabled:opacity-50"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>{savingSchedule ? 'שומר הגדרות...' : 'שמור הגדרות כתיבה, תפוצה ותזמון'}</span>
            </button>
          </div>
        </section>
      </div>

      {/* Archive of Generated Publications */}
      <section className="glass-card rounded-3xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-extrabold text-white">ארכיון עלונים, כתבות ומסמכים שהופקו</h2>
            <p className="text-xs text-slate-400">
              ניתן לצפות בתוכן ולהוריד מחדש בכל עת גם כקובץ PDF וגם כקובץ Word (.docx)
            </p>
          </div>
        </div>

        {publications.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-white/10 rounded-2xl">
            טרם הופקו עלונים או מסמכים בשלוחה זו.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {publications.map((pub) => (
              <div
                key={pub.id}
                className="p-4 rounded-2xl glass-subcard flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/30 text-[11px] font-bold text-amber-300">
                      {docTypeLabelHe(pub.docType)} · {pub.format === 'word' ? 'Word' : 'PDF'}
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {new Date(pub.createdAt).toLocaleString('he-IL', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <h3 className="text-sm font-extrabold text-white line-clamp-2">{pub.title}</h3>
                  <div className="text-[11px] text-slate-400 space-y-0.5">
                    <div>מקורות: {pub.sourceRecordingIds.length} הקלטות</div>
                    <div>
                      אופן הפקה:{' '}
                      {pub.triggeredBy === 'scheduled'
                        ? 'מתוזמן אוטומטית'
                        : pub.triggeredBy === 'manual_phone'
                        ? 'מהטלפון'
                        : 'ידני מהאתר'}
                    </div>
                    {pub.emailSent && (
                      <div className="text-emerald-300">
                        נשלח במייל ל-{pub.recipients.length} נמענים
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => handleDownloadArchive(pub, 'pdf')}
                    disabled={downloadingId === `${pub.id}_pdf`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-[11px] font-bold text-rose-200 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>{downloadingId === `${pub.id}_pdf` ? '...' : 'PDF'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadArchive(pub, 'word')}
                    disabled={downloadingId === `${pub.id}_word`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-500/15 hover:bg-blue-500/25 border border-blue-400/30 text-[11px] font-bold text-blue-200 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>{downloadingId === `${pub.id}_word` ? '...' : 'Word'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewPub(pub)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-slate-200 cursor-pointer mr-auto"
                  >
                    <Eye className="w-3 h-3" />
                    <span>תצוגה</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeletePublication(pub.id)}
                    className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
                    title="מחק מהארכיון"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Preview Drawer / Modal */}
      {previewPub && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-card rounded-3xl max-w-3xl w-full max-h-[85vh] flex flex-col border border-amber-400/30 overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-white">{previewPub.title}</h3>
                <div className="text-xs text-slate-400">
                  {docTypeLabelHe(previewPub.docType)} · {previewPub.sourceRecordingIds.length}{' '}
                  הקלטות מקור
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadArchive(previewPub, 'pdf')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-500/20 border border-rose-400/40 text-xs font-bold text-rose-200 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadArchive(previewPub, 'word')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-blue-500/20 border border-blue-400/40 text-xs font-bold text-blue-200 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Word</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewPub(null)}
                  className="p-1.5 rounded-xl bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-6 overflow-y-auto text-sm text-slate-100 leading-loose whitespace-pre-wrap">
              {previewPub.content}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
