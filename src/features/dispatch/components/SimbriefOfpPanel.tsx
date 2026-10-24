import { FileText, RefreshCw } from 'lucide-react';
import type { SimbriefOfpDocument } from '@/stores/dispatch';
import { useI18n } from '@/i18n';

function formatGeneratedAt(value: number | null | undefined, locale: string) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '--';
  return new Date(value).toLocaleString(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function trimAdditionalInfoSection(value: string) {
  const index = value.search(/\[\s*Additional\s+Info\s*\]/i);
  return index >= 0 ? value.slice(0, index).trimEnd() : value;
}

function normalizeSimbriefHtml(value: string) {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<link\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*>/gi, '')
    .replace(/\sstyle=(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/\s(bgcolor|background|color|face|size|width|height|align|valign|border|cellpadding|cellspacing)=(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

const OFP_THEME_CSS = `
  :root { color-scheme: dark; }
  html {
    min-height: 100%;
    background: #0a0a0a;
  }
  body {
    margin: 0;
    min-height: 100%;
    overflow-x: auto;
    background:
      radial-gradient(circle at 14% 0%, rgba(255, 99, 99, 0.08), transparent 30%),
      linear-gradient(135deg, rgba(16, 16, 16, 0.98), rgba(8, 8, 8, 0.98)) !important;
    color: #dfe7f2 !important;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace !important;
    font-size: 11px !important;
    line-height: 1.48 !important;
  }
  .ofp-shell {
    min-width: 100%;
    padding: 14px;
  }
  .ofp-document,
  .ofp-document * {
    box-sizing: border-box !important;
    max-width: 100% !important;
    background-color: transparent !important;
    color: #dfe7f2 !important;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace !important;
    letter-spacing: 0 !important;
  }
  .ofp-document {
    min-width: max-content;
    border-radius: 8px;
  }
  .ofp-document table {
    border-collapse: collapse !important;
    width: auto !important;
    max-width: none !important;
    margin: 0 0 8px 0 !important;
  }
  .ofp-document tbody,
  .ofp-document tr {
    background: transparent !important;
  }
  .ofp-document td,
  .ofp-document th {
    border-color: rgba(255, 255, 255, 0.075) !important;
    padding: 2px 5px !important;
    vertical-align: top !important;
    white-space: pre-wrap !important;
  }
  .ofp-document th {
    color: #ffe3df !important;
    font-weight: 650 !important;
  }
  .ofp-document pre {
    margin: 0 !important;
    white-space: pre-wrap !important;
    word-break: break-word !important;
  }
  .ofp-document b,
  .ofp-document strong {
    color: #f7fbff !important;
    font-weight: 700 !important;
  }
  .ofp-document h1,
  .ofp-document h2,
  .ofp-document h3,
  .ofp-document h4,
  .ofp-document caption {
    color: #ffb0aa !important;
    font-size: 11px !important;
    font-weight: 700 !important;
    text-transform: uppercase !important;
    letter-spacing: 0.08em !important;
  }
  .ofp-document a {
    color: #ffb0aa !important;
    text-decoration-color: rgba(255, 176, 170, 0.35) !important;
  }
  .ofp-document hr {
    border: 0 !important;
    border-top: 1px solid rgba(255, 255, 255, 0.11) !important;
    margin: 8px 0 !important;
  }
  .ofp-document img,
  .ofp-document svg {
    display: none !important;
  }
  ::selection {
    background: rgba(255, 99, 99, 0.32);
    color: #ffffff;
  }
  ::-webkit-scrollbar {
    width: 8px;
    height: 8px;
  }
  ::-webkit-scrollbar-track {
    background: transparent;
  }
  ::-webkit-scrollbar-thumb {
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.16);
  }
`;

function buildOfpSrcDoc(ofp: SimbriefOfpDocument) {
  const html = normalizeSimbriefHtml(trimAdditionalInfoSection(ofp.html));
  const text = trimAdditionalInfoSection(ofp.text);

  if (html.trim()) {
    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>${OFP_THEME_CSS}</style>
  </head>
  <body><main class="ofp-shell"><article class="ofp-document">${html}</article></main></body>
</html>`;
  }

  const escapedText = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>${OFP_THEME_CSS}</style>
  </head>
  <body><main class="ofp-shell"><article class="ofp-document"><pre>${escapedText}</pre></article></main></body>
</html>`;
}

export function SimbriefOfpPanel({
  ofp,
  importing,
  onImportSimbrief,
}: {
  ofp: SimbriefOfpDocument | null | undefined;
  importing: boolean;
  onImportSimbrief: () => void;
}) {
  const { copy, format, locale } = useI18n();
  const hasOfp = Boolean(ofp?.html.trim() || ofp?.text.trim());

  return (
    <section className="pointer-events-auto flex h-full min-h-0 flex-col overflow-hidden rounded-[10px] bg-[rgba(16,16,16,0.82)] p-3 shadow-[0_14px_34px_rgba(0,0,0,0.46),inset_0_0_0_1px_rgba(255,255,255,0.13)] backdrop-blur-xl">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-mono text-[9px] uppercase tracking-[0.24em] text-[#6b7280]">{copy.dispatch.simbrief.title}</div>
          <div className="mt-1 truncate font-mono text-[10px] text-[#dce5f2]">
            {hasOfp
              ? format(copy.dispatch.simbrief.generated, { time: formatGeneratedAt(ofp?.generatedAtMs, locale) })
              : copy.dispatch.simbrief.noOfpLoaded}
          </div>
        </div>
        <button
          type="button"
          onClick={onImportSimbrief}
          disabled={importing}
          className="pointer-events-auto inline-flex shrink-0 items-center gap-1.5 rounded-[7px] border border-[#FF6363]/24 bg-[#FF6363]/8 px-2 py-1 font-mono text-[8px] uppercase tracking-[0.1em] text-rose-100 transition-colors hover:bg-[#FF6363]/14 disabled:cursor-wait disabled:border-white/[0.08] disabled:bg-white/[0.025] disabled:text-[#7f8794]"
        >
          <RefreshCw className={`h-3 w-3 ${importing ? 'animate-spin' : ''}`} />
          {importing ? copy.dispatch.simbrief.importing : hasOfp ? copy.dispatch.simbrief.refresh : copy.dispatch.simbrief.import}
        </button>
      </div>

      {hasOfp && ofp ? (
        <div className="mt-3 min-h-0 flex-1 overflow-hidden rounded-[8px] border border-[#FF6363]/14 bg-[linear-gradient(135deg,rgba(255,99,99,0.055),rgba(0,0,0,0.34))] shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
          <iframe
            title={copy.dispatch.simbrief.title}
            sandbox=""
            srcDoc={buildOfpSrcDoc(ofp)}
            className="h-full w-full border-0 bg-[#0a0a0a]"
          />
        </div>
      ) : (
        <div className="mt-3 flex min-h-0 flex-1 flex-col items-center justify-center rounded-[8px] border border-dashed border-white/[0.12] bg-black/30 px-4 text-center">
          <FileText className="h-7 w-7 text-[#FF9C96]/70" />
          <div className="mt-3 font-mono text-[10px] uppercase tracking-[0.18em] text-[#dce5f2]">{copy.dispatch.simbrief.notImported}</div>
          <p className="mt-2 text-[11px] leading-5 text-[#8b95a4]">
            {copy.dispatch.simbrief.notImportedDescription}
          </p>
        </div>
      )}
    </section>
  );
}
