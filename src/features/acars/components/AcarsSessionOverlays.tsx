import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';
import { useFlightStore } from '@/stores/flight';
import { FlightMonitoringEvidence } from './FlightMonitoringEvidence';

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
  const { copy, format } = useI18n();
  const flightData = useFlightStore((state) => state.flightData);

  return (
    <>
      {summaryVisible ? (
        <div className="pointer-events-none absolute bottom-[270px] right-5 z-[1500] flex justify-end">
          <section className="pointer-events-auto w-[min(460px,calc(100vw-48px))] overflow-hidden rounded-[10px] border border-white/[0.1] bg-[#101010]/92 shadow-[0_20px_58px_rgba(0,0,0,0.52),inset_0_0_0_1px_rgba(255,255,255,0.05)] backdrop-blur-xl">
            <FlightMonitoringEvidence flight={flightData} />
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#7f8794]">{copy.acars.overlays.arrived}</div>
                <div className={cn('mt-1 text-[12px] leading-5', !autoUploadCancelled && !uploadingPirep && autoUploadCountdown >= 0 ? 'codex-waiting-text' : 'text-[#d8dee8]')}>
                  {autoUploadCancelled
                    ? copy.acars.overlays.autoUploadHeld
                    : uploadingPirep
                      ? copy.acars.overlays.autoUploading
                      : autoUploadCountdown >= 0
                        ? format(copy.acars.overlays.autoUploadCountdown, { seconds: autoUploadCountdown })
                        : copy.acars.overlays.autoUploadWaiting}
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
                    {copy.acars.overlays.hold}
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={uploadingPirep}
                  onClick={onUploadPirep}
                  className="rounded-[6px] border border-rose-300/30 bg-rose-300/10 px-3 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-rose-100 hover:bg-rose-300/16 disabled:cursor-wait disabled:border-white/[0.08] disabled:bg-white/[0.025] disabled:text-[#7f8794]"
                >
                  {copy.acars.overlays.uploadNow}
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
              <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-emerald-100/70">{copy.acars.overlays.pirepSubmitted}</div>
              <div className="mt-1 text-[14px] font-medium text-white">{copy.acars.submitted.title}</div>
            </div>
            <div className="px-4 py-3 text-[12px] leading-5 text-[#b8c1ce]">{copy.acars.overlays.submittedBody}</div>
            <div className="flex justify-end border-t border-white/[0.07] px-4 py-3">
              <button
                type="button"
                onClick={onCloseUploadSuccessModal}
                className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#d8dee8] hover:bg-white/[0.05]"
              >
                {copy.common.actions.open}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {confirmingFlightCancel ? (
        <div className="absolute inset-0 z-[1700] flex items-center justify-center bg-black/32 px-6">
          <section className="w-[min(420px,calc(100vw-48px))] overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/95 shadow-[0_22px_70px_rgba(0,0,0,0.52)] backdrop-blur-xl">
            <div className="border-b border-white/[0.07] px-4 py-3">
              <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">{copy.acars.overlays.cancelFlight}</div>
              <div className="mt-1 text-[14px] font-medium text-white">{copy.acars.overlays.cancelTitle}</div>
            </div>
            <div className="px-4 py-3 text-[12px] leading-5 text-[#b8c1ce]">
              {copy.acars.overlays.cancelBody}
            </div>
            <div className="flex justify-end gap-2 border-t border-white/[0.07] px-4 py-3">
              <button
                type="button"
                onClick={onDismissCancelFlight}
                className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#d8dee8] hover:bg-white/[0.05]"
              >
                {copy.common.actions.back}
              </button>
              <button
                type="button"
                onClick={onConfirmCancelFlight}
                className="rounded-[6px] border border-rose-300/30 bg-rose-300/10 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-rose-100 hover:bg-rose-300/16"
              >
                {copy.acars.overlays.cancelFlight}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
