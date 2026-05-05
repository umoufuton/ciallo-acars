import { cn } from '@/lib/utils';

export function AcarsSessionOverlays({
  summaryVisible,
  autoUploadCancelled,
  uploadingPirep,
  autoUploadCountdown,
  uploadMessage,
  uploadSuccessModalOpen,
  confirmingFlightCancel,
  onCancelAutoUpload,
  onUploadPirep,
  onCloseUploadSuccessModal,
  onDismissCancelFlight,
  onConfirmCancelFlight,
}: {
  summaryVisible: boolean;
  autoUploadCancelled: boolean;
  uploadingPirep: boolean;
  autoUploadCountdown: number;
  uploadMessage: string;
  uploadSuccessModalOpen: boolean;
  confirmingFlightCancel: boolean;
  onCancelAutoUpload: () => void;
  onUploadPirep: () => void;
  onCloseUploadSuccessModal: () => void;
  onDismissCancelFlight: () => void;
  onConfirmCancelFlight: () => void;
}) {
  return (
    <>
      {summaryVisible ? (
        <div className="pointer-events-none absolute bottom-[270px] right-5 z-[1500] flex justify-end">
          <section className="pointer-events-auto w-[min(460px,calc(100vw-48px))] overflow-hidden rounded-[10px] border border-white/[0.1] bg-[#101010]/92 shadow-[0_20px_58px_rgba(0,0,0,0.52),inset_0_0_0_1px_rgba(255,255,255,0.05)] backdrop-blur-xl">
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#7f8794]">Flight Arrived</div>
                <div className={cn('mt-1 text-[12px] leading-5', !autoUploadCancelled && !uploadingPirep && autoUploadCountdown >= 0 ? 'codex-waiting-text' : 'text-[#d8dee8]')}>
                  {autoUploadCancelled
                    ? '已暂停自动上传，当前飞行报告保留在本地会话中。'
                    : uploadingPirep
                      ? '正在自动上传 PIREP...'
                      : autoUploadCountdown >= 0
                        ? `将于 ${autoUploadCountdown}s 后自动上传 PIREP 并跳转到报告页。`
                        : '自动上传已触发，正在等待服务器响应...'}
                </div>
                {uploadMessage ? <div className="mt-1 break-all font-mono text-[10px] leading-4 text-rose-100/85">{uploadMessage}</div> : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {!autoUploadCancelled && !uploadingPirep ? (
                  <button
                    type="button"
                    onClick={onCancelAutoUpload}
                    className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-[#cdd5e1] hover:bg-white/[0.05]"
                  >
                    Hold
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={uploadingPirep}
                  onClick={onUploadPirep}
                  className="rounded-[6px] border border-rose-300/30 bg-rose-300/10 px-3 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-rose-100 hover:bg-rose-300/16 disabled:cursor-wait disabled:border-white/[0.08] disabled:bg-white/[0.025] disabled:text-[#7f8794]"
                >
                  Upload Now
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {uploadSuccessModalOpen ? (
        <div className="absolute inset-0 z-[1750] flex items-center justify-center bg-black/30 px-6">
          <section className="w-[min(360px,calc(100vw-48px))] overflow-hidden rounded-[10px] border border-emerald-200/16 bg-[#101010]/95 shadow-[0_22px_70px_rgba(0,0,0,0.52)] backdrop-blur-xl">
            <div className="border-b border-white/[0.07] px-4 py-3">
              <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-emerald-100/70">PIREP Submitted</div>
              <div className="mt-1 text-[14px] font-medium text-white">飞行报告已上传</div>
            </div>
            <div className="px-4 py-3 text-[12px] leading-5 text-[#b8c1ce]">正在跳转到报告页查看本次航班。</div>
            <div className="flex justify-end border-t border-white/[0.07] px-4 py-3">
              <button
                type="button"
                onClick={onCloseUploadSuccessModal}
                className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#d8dee8] hover:bg-white/[0.05]"
              >
                Open
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {confirmingFlightCancel ? (
        <div className="absolute inset-0 z-[1700] flex items-center justify-center bg-black/32 px-6">
          <section className="w-[min(420px,calc(100vw-48px))] overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/95 shadow-[0_22px_70px_rgba(0,0,0,0.52)] backdrop-blur-xl">
            <div className="border-b border-white/[0.07] px-4 py-3">
              <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">Cancel Flight</div>
              <div className="mt-1 text-[14px] font-medium text-white">确认退出当前 ACARS 会话？</div>
            </div>
            <div className="px-4 py-3 text-[12px] leading-5 text-[#b8c1ce]">
              这会停止当前飞行记录，清空本地 ACARS 会话和签派任务，并回到未签派状态。
            </div>
            <div className="flex justify-end gap-2 border-t border-white/[0.07] px-4 py-3">
              <button
                type="button"
                onClick={onDismissCancelFlight}
                className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#d8dee8] hover:bg-white/[0.05]"
              >
                Back
              </button>
              <button
                type="button"
                onClick={onConfirmCancelFlight}
                className="rounded-[6px] border border-rose-300/30 bg-rose-300/10 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-rose-100 hover:bg-rose-300/16"
              >
                Cancel Flight
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
