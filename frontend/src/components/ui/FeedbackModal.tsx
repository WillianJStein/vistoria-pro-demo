import React, { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';

export type FeedbackType = 'success' | 'error' | 'warning' | 'info';

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  type?: FeedbackType;
  title: string;
  message: string;
  buttonText?: string;
  badge?: string;
}

export function FeedbackModal({
  isOpen,
  onClose,
  type = 'success',
  title,
  message,
  buttonText = 'Entendido',
  badge
}: FeedbackModalProps) {
  // Prevent body scrolling when open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  const config = {
    success: {
      bgIcon: 'bg-emerald-500/10 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20',
      icon: <CheckCircle2 size={36} className="stroke-[2.5]" />,
      btn: 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg shadow-emerald-600/25',
      badgeBg: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
    },
    error: {
      bgIcon: 'bg-rose-500/10 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/20',
      icon: <AlertCircle size={36} className="stroke-[2.5]" />,
      btn: 'bg-rose-600 hover:bg-rose-700 text-white shadow-lg shadow-rose-600/25',
      badgeBg: 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
    },
    warning: {
      bgIcon: 'bg-yellow-500/10 dark:bg-yellow-500/20 text-yellow-600 dark:text-yellow-400 border border-yellow-500/20',
      icon: <AlertTriangle size={36} className="stroke-[2.5]" />,
      btn: 'bg-yellow-600 hover:bg-yellow-700 text-white shadow-lg shadow-yellow-600/25',
      badgeBg: 'bg-yellow-100 dark:bg-yellow-950/60 text-yellow-700 dark:text-yellow-300 border-yellow-300 dark:border-yellow-800'
    },
    info: {
      bgIcon: 'bg-blue-500/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/20',
      icon: <Info size={36} className="stroke-[2.5]" />,
      btn: 'bg-blue-600 hover:bg-blue-700 text-white shadow-lg shadow-blue-600/25',
      badgeBg: 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-800'
    }
  }[type];

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 sm:p-0">
          {/* Backdrop with blur */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-neutral-950/70 backdrop-blur-md"
          />

          {/* Modal Container */}
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 15 }}
            transition={{ type: 'spring', damping: 25, stiffness: 350 }}
            className="relative bg-white dark:bg-neutral-900 rounded-3xl w-full max-w-sm sm:max-w-md shadow-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8"
          >
            {/* Close button */}
            <button
              onClick={onClose}
              className="absolute top-4 right-4 p-2 text-neutral-400 hover:text-neutral-700 dark:hover:text-white rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
              aria-label="Fechar"
            >
              <X size={20} />
            </button>

            <div className="flex flex-col items-center text-center">
              {/* Icon with glow */}
              <div className={`w-20 h-20 rounded-3xl flex items-center justify-center mb-5 ${config.bgIcon} shadow-inner`}>
                {config.icon}
              </div>

              {/* Optional Badge */}
              {badge && (
                <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border mb-3 ${config.badgeBg}`}>
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
                  {badge}
                </span>
              )}

              {/* Title */}
              <h3 className="text-xl sm:text-2xl font-black text-neutral-900 dark:text-white tracking-tight mb-2">
                {title}
              </h3>

              {/* Message */}
              <p className="text-sm sm:text-base text-neutral-600 dark:text-neutral-300 font-medium leading-relaxed mb-6">
                {message}
              </p>

              {/* Action Button */}
              <button
                type="button"
                onClick={onClose}
                className={`w-full py-3.5 px-6 font-bold text-sm sm:text-base rounded-2xl transition-all transform active:scale-95 cursor-pointer ${config.btn}`}
              >
                {buttonText}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
