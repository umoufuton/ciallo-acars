import { useI18n } from '@/i18n';

type NoticeDialogProps = {
  open: boolean;
  eyebrow: string;
  title: string;
  body: string;
  actionLabel?: string;
  onClose: () => void;
};

export function NoticeDialog({
  open,
  eyebrow,
  title,
  body,
  actionLabel = 'Got It',
  onClose,
}: NoticeDialogProps) {
  const { copy } = useI18n();
  if (!open) return null;

  return (
    <div className="absolute inset-0 z-[1700] flex items-center justify-center bg-black/28 px-6">
      <section className="w-[min(420px,calc(100vw-48px))] overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/95 shadow-[0_22px_70px_rgba(0,0,0,0.52)] backdrop-blur-xl">
        <div className="border-b border-white/[0.07] px-4 py-3">
          <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">{eyebrow}</div>
          <div className="mt-1 text-[14px] font-medium text-white">{title}</div>
        </div>
        <div className="px-4 py-3 text-[12px] leading-5 text-[#b8c1ce]">{body}</div>
        <div className="flex justify-end border-t border-white/[0.07] px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#d8dee8] hover:bg-white/[0.05]"
          >
            {actionLabel === 'Got It' ? copy.common.actions.confirm : actionLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
