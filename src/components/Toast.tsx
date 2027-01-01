import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info';

interface ToastProps {
  message: string;
  type: ToastType;
  onDismiss: () => void;
}

export function Toast({ message, type, onDismiss }: ToastProps) {
  const styles =
    type === 'success'
      ? 'bg-[#FFFDF9] dark:bg-[#111111] border-[#32835C]/40 text-[#27251F] dark:text-[#F5F2EB]'
      : type === 'error'
        ? 'bg-[#FFFDF9] dark:bg-[#111111] border-[#C83E35]/40 text-[#27251F] dark:text-[#F5F2EB]'
        : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#4776AD]/40 text-[#27251F] dark:text-[#F5F2EB]';

  const iconColor =
    type === 'success'
      ? 'text-[#32835C] dark:text-[#4BC489]'
      : type === 'error'
        ? 'text-[#C83E35] dark:text-[#F26B61]'
        : 'text-[#4776AD] dark:text-[#75ACE8]';

  const Icon =
    type === 'success' ? CheckCircle2 : type === 'error' ? AlertCircle : Info;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed top-5 right-5 z-50 flex items-center gap-3 px-4 py-3 rounded-[12px] border shadow-[0_8px_24px_rgba(39,37,31,0.12)] max-w-md transition-all duration-150 ${styles}`}
    >
      <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} aria-hidden="true" />
      <span className="text-sm font-medium leading-snug text-[#27251F] dark:text-[#F5F2EB]">{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="ml-2 p-1 rounded-[8px] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] transition-colors"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
