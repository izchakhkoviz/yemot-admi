import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X, CheckCircle2 } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(userAgent);
    setIsIOS(isIOSDevice);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold text-cyan-300 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-400/25 rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5 text-cyan-400" />
        <span>התקן אפליקציה</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          dir="rtl"
        >
          <div className="w-full max-w-md glass-card rounded-3xl p-6 space-y-5 text-white">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 flex items-center justify-center">
                  <Smartphone className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-bold text-white">
                  התקנת האפליקציה למכשיר
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
                aria-label="סגור"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-3 text-sm text-slate-300 leading-relaxed glass-subcard p-4 rounded-2xl">
                <p className="font-bold text-white">התקנה באייפון / אייפד (Safari):</p>
                <ol className="list-decimal list-inside space-y-2">
                  <li>
                    לחץ על כפתור ה<strong className="text-cyan-300">שיתוף (Share)</strong> בסרגל הדפדפן.
                  </li>
                  <li>
                    בחר ב-<strong className="text-cyan-300">&quot;הוסף למסך הבית&quot; (Add to Home Screen)</strong>.
                  </li>
                  <li>
                    לחץ על <strong className="text-cyan-300">הוסף</strong> בפינה העליונה.
                  </li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 text-sm text-slate-300 leading-relaxed glass-subcard p-4 rounded-2xl">
                <p className="font-bold text-white">
                  התקנה באנדרואיד או במחשב (Chrome / Edge):
                </p>
                <ol className="list-decimal list-inside space-y-2">
                  <li>
                    פתח את האתר בחלון דפדפן מלא.
                  </li>
                  <li>
                    לחץ על תפריט הדפדפן <strong className="text-cyan-300">(⋮ שלוש נקודות)</strong> בפינה העליונה.
                  </li>
                  <li>
                    בחר ב-<strong className="text-cyan-300">&quot;התקנת אפליקציה&quot;</strong> או <strong className="text-cyan-300">&quot;הוספה למסך הבית&quot;</strong>.
                  </li>
                </ol>
              </div>
            )}

            <div className="flex items-center gap-2 text-xs text-emerald-400 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>האפליקציה תופיע עם סמל ייעודי ותיפתח במסך מלא!</span>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 text-sm font-bold text-white btn-glow rounded-xl cursor-pointer"
            >
              סגור
            </button>
          </div>
        </div>
      )}
    </>
  );
};
