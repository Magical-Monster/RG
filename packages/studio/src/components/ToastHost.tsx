import { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useEditorStore } from '../store';

export function ToastHost() {
  const toast = useEditorStore((state) => state.toast);
  const dismissToast = useEditorStore((state) => state.dismissToast);

  useEffect(() => {
    if (!toast) return;
    const duration = toast.kind === 'error' ? 6000 : 3800;
    const timer = setTimeout(() => dismissToast(toast.id), duration);
    return () => clearTimeout(timer);
  }, [toast, dismissToast]);

  if (!toast) return null;
  const Icon = toast.kind === 'success' ? CheckCircle2 : toast.kind === 'error' ? AlertCircle : Info;
  return (
    <div className={`toast toast-${toast.kind}`} role="status" aria-live="polite">
      <Icon size={17} />
      <span>{toast.message}</span>
      <button type="button" onClick={() => dismissToast(toast.id)} aria-label="关闭提示">
        <X size={14} />
      </button>
    </div>
  );
}
