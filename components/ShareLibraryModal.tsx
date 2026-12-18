import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, Check, AlertTriangle, ExternalLink, Users, Loader2 } from 'lucide-react';
import type { GlobalConfig, RowData } from '../types';
import { useTranslation } from '../hooks/useTranslation';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { BTN_PRIMARY, BTN_SECONDARY } from './ui/classes';
import { validBitmap, validRawSvg, validStructuredSvg } from '../utils/rowArtifacts';
import { translations } from '../locales';

/**
 * "Compartir librería con la comunidad": readiness review and hand-off to the
 * community catalogue. Spec: specs/community-sharing.allium. The catalogue
 * (pictos-uploader) validates again and publishes; nothing is published here.
 */

const CATALOGUE_ES = 'https://librerias.pictos.net';
const CATALOGUE_EN = 'https://libraries.pictos.net';
const CATALOGUE_ORIGINS = [CATALOGUE_ES, CATALOGUE_EN];
export const SHAREABLE_LICENCES = ['cc0', 'cc-by', 'cc-by-sa'];
export const TRAINING_TERMS_VERSION = 'v1';
// Catalogue limits; a larger library is shared in parts.
const PART_MAX_IMAGES = 100;
const PART_MAX_BYTES = 15_000_000;
// The catalogue announces itself when it can receive a library.
const HANDOFF_WAIT_MS = 20_000;

export type ShareField = 'field-author' | 'field-credits' | 'field-license' | 'field-geo' | 'field-domain-context';

const hasImage = (r: RowData) => !!(validBitmap(r) || validStructuredSvg(r) || validRawSvg(r));

/** Placeholders and automatic names in every interface language. */
const generatedName = (name: string) => {
  const all = Object.values(translations) as any[];
  if (all.some(l => name === l.config?.spaceNamePlaceholder || name === l.libraryNames?.importedLibrary)) return true;
  return all.some(l => [l.libraryNames?.copy, l.libraryNames?.imported].filter(Boolean)
    .some((suffix: string) => name.trimEnd().endsWith(`(${suffix})`)));
};

function splitParts(rows: RowData[]): RowData[][] {
  const parts: RowData[][] = [];
  let current: RowData[] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = JSON.stringify(row).length;
    if (current.length && (current.length >= PART_MAX_IMAGES || bytes + size > PART_MAX_BYTES)) {
      parts.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += size;
  }
  if (current.length) parts.push(current);
  return parts;
}

interface Props {
  config: GlobalConfig;
  rows: RowData[];
  onClose: () => void;
  onFixField: (field: ShareField) => void;
  onShared: (urls: string[]) => void;
}

type Phase = 'review' | 'sending' | 'done' | 'unavailable';

const ShareLibraryModal: React.FC<Props> = ({ config, rows, onClose, onFixField, onShared }) => {
  const { t, lang } = useTranslation();
  const { dialogProps } = useDialogA11y({ isOpen: true, onClose, labelledBy: 'share-title' });
  const [personalDataChecked, setPersonalDataChecked] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [phase, setPhase] = useState<Phase>('review');
  const [sentParts, setSentParts] = useState(0);
  const [urls, setUrls] = useState<string[]>([]);
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), []);

  const catalogue = lang.startsWith('en') ? CATALOGUE_EN : CATALOGUE_ES;
  const shared = useMemo(() => rows.filter(hasImage), [rows]);
  const parts = useMemo(() => splitParts(shared), [shared]);
  const licenceOk = SHAREABLE_LICENCES.includes(config.license);
  const licenceKind = config.license === 'copyright' ? 'copyright' : config.license?.startsWith('cc-by-nc') ? 'nc' : null;

  const items: { key: string; ok: boolean; field?: ShareField; detail?: string }[] = [
    { key: 'name', ok: !!config.name?.trim() && !generatedName(config.name.trim()), field: 'field-author' },
    { key: 'credits', ok: !!config.credits?.trim() && config.credits.trim() !== t('config.creditsPlaceholder'), field: 'field-credits' },
    { key: 'licence', ok: licenceOk, field: 'field-license', detail: t(`config.licenses.${({ copyright: 'copyright', cc0: 'cc0', 'cc-by': 'ccBy', 'cc-by-sa': 'ccBySa', 'cc-by-nc': 'ccByNc', 'cc-by-nc-sa': 'ccByNcSa' } as Record<string, string>)[config.license] ?? 'ccBySa'}`) },
    { key: 'language', ok: !!config.lang?.trim(), field: 'field-geo' },
    { key: 'place', ok: !!(config.geoContext?.region?.trim() && config.geoContext.lat && config.geoContext.lng), field: 'field-geo' },
    { key: 'context', ok: !!config.domainContext?.trim(), field: 'field-domain-context' },
    { key: 'phrases', ok: rows.length > 0 && rows.every(r => r.UTTERANCE?.trim()) },
    { key: 'images', ok: shared.length > 0, detail: t('communityShare.items.imagesDetail', { shared: shared.length, total: rows.length }) },
  ];
  const ready = items.every(i => i.ok);
  const canSend = ready && personalDataChecked && termsAccepted;

  const send = () => {
    setPhase('sending');
    const tab = window.open(`${catalogue}/?desde=pictos`, '_blank');
    if (!tab) { setPhase('unavailable'); return; }
    const published: string[] = [];
    let next = 0;
    let target = catalogue;
    const offer = () => {
      const part = parts[next];
      const name = parts.length > 1 ? t('communityShare.partName', { name: config.name, n: next + 1, total: parts.length }) : config.name;
      tab.postMessage({
        type: 'pictos-library-offer',
        part: next + 1,
        parts: parts.length,
        termsVersion: TRAINING_TERMS_VERSION,
        library: { name, config: { ...config, name }, rows: part },
      }, target); // never '*': the library goes only to the catalogue that announced itself
    };
    const timer = window.setTimeout(() => { if (!next && !published.length) setPhase('unavailable'); }, HANDOFF_WAIT_MS);
    const onMessage = (e: MessageEvent) => {
      if (e.source !== tab || !CATALOGUE_ORIGINS.includes(e.origin)) return;
      const data = e.data as { type?: string; url?: string };
      if (data?.type === 'pictos-catalogue-ready') {
        window.clearTimeout(timer);
        target = e.origin;
        offer();
      } else if (data?.type === 'pictos-catalogue-published' && typeof data.url === 'string'
        && CATALOGUE_ORIGINS.some(o => data.url!.startsWith(`${o}/`))) {
        published.push(data.url);
        setSentParts(published.length);
        next += 1;
        if (next < parts.length) { offer(); return; }
        setUrls(published);
        setPhase('done');
        onShared(published);
        cleanup.current();
      }
    };
    window.addEventListener('message', onMessage);
    cleanup.current = () => { window.removeEventListener('message', onMessage); window.clearTimeout(timer); };
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div {...dialogProps} className="bg-white shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col animate-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 id="share-title" className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <Users size={18} className="text-violet-700" aria-hidden="true" /> {t('communityShare.title')}
          </h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 p-1" aria-label={t('actions.close')}>
            <X size={20} />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5 space-y-5 text-sm text-slate-700 leading-relaxed">
          {phase === 'done' ? (
            <div className="space-y-3" role="status">
              <p className="flex items-center gap-2 font-semibold text-emerald-700"><Check size={18} aria-hidden="true" /> {t('communityShare.done.title')}</p>
              <p>{t('communityShare.done.where')} <a href={catalogue} target="_blank" rel="noopener noreferrer" className="text-violet-700 font-medium underline">{catalogue.replace('https://', '')}</a></p>
              <ul className="space-y-1">
                {urls.map((u, i) => (
                  <li key={u}>
                    <a href={u} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-violet-700 underline break-all">
                      {urls.length > 1 ? t('communityShare.partName', { name: config.name, n: i + 1, total: urls.length }) : config.name} <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
              <p className="text-slate-500">{t('communityShare.done.evaluate')}</p>
            </div>
          ) : (
            <>
              <section aria-labelledby="share-implies" className="bg-violet-50 border border-violet-200 p-4 space-y-2">
                <h3 id="share-implies" className="font-semibold text-violet-950">{t('communityShare.implies.title')}</h3>
                <ul className="list-disc pl-5 space-y-1">
                  <li>{t('communityShare.implies.public', { catalogue: catalogue.replace('https://', '') })}</li>
                  <li>{t('communityShare.implies.use')}</li>
                  <li>{t('communityShare.implies.training')}</li>
                  <li>{t('communityShare.implies.withdraw')}</li>
                </ul>
              </section>

              <section aria-labelledby="share-checklist">
                <h3 id="share-checklist" className="font-semibold text-slate-900 mb-2">{t('communityShare.checklist')}</h3>
                <ul className="divide-y divide-slate-100 border border-slate-200">
                  {items.map(item => (
                    <li key={item.key} className="flex items-start gap-3 px-3 py-2.5">
                      {item.ok
                        ? <Check size={16} className="text-emerald-600 mt-0.5 shrink-0" aria-label={t('communityShare.ok')} />
                        : <AlertTriangle size={16} className="text-amber-600 mt-0.5 shrink-0" aria-label={t('communityShare.missing')} />}
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-slate-800">{t(`communityShare.items.${item.key}`)}</p>
                        {item.detail && <p className="text-xs text-slate-500">{item.detail}</p>}
                        {!item.ok && <p className="text-xs text-amber-800">{t(`communityShare.items.${item.key}Missing`)}</p>}
                      </div>
                      {item.field && (
                        <button type="button" onClick={() => onFixField(item.field!)} className="text-xs text-violet-700 hover:underline shrink-0">
                          {item.key === 'licence' && !item.ok ? t('communityShare.changeLicence') : item.ok ? t('communityShare.review') : t('communityShare.fix')}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {parts.length > 1 && <p className="mt-2 text-xs text-slate-600">{t('communityShare.parts', { count: parts.length, max: PART_MAX_IMAGES })}</p>}
              </section>

              {licenceKind && (
                <section aria-labelledby="share-licence" className="border border-amber-300 bg-amber-50 p-4 space-y-2">
                  <h3 id="share-licence" className="font-semibold text-amber-900">{t(`communityShare.licence.${licenceKind}.title`)}</h3>
                  <p>{t(`communityShare.licence.${licenceKind}.why`)}</p>
                  <p className="font-medium">{t('communityShare.licence.accepted')}</p>
                  <ul className="list-disc pl-5 space-y-1">
                    <li>{t('communityShare.licence.cc0')}</li>
                    <li>{t('communityShare.licence.ccBy')}</li>
                    <li>{t('communityShare.licence.ccBySa')}</li>
                  </ul>
                  <p className="text-xs text-amber-900">{t('communityShare.licence.rightsHolder')}</p>
                  {licenceKind === 'nc' && <p className="text-xs text-amber-900">{t('communityShare.licence.private')}</p>}
                </section>
              )}

              <section className="space-y-3">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox" className="mt-1" checked={personalDataChecked} onChange={e => setPersonalDataChecked(e.target.checked)} />
                  <span>{t('communityShare.personalData')}</span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox" className="mt-1" checked={termsAccepted} onChange={e => setTermsAccepted(e.target.checked)} />
                  <span>{t('communityShare.terms', { version: TRAINING_TERMS_VERSION })}</span>
                </label>
              </section>

              {phase === 'sending' && (
                <p role="status" className="flex items-center gap-2 text-violet-800">
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  {t('communityShare.sending', { catalogue: catalogue.replace('https://', ''), done: sentParts, total: parts.length })}
                </p>
              )}
              {phase === 'unavailable' && (
                <p role="alert" className="p-3 bg-rose-50 border border-rose-200 text-rose-800">{t('communityShare.unavailable', { catalogue: catalogue.replace('https://', '') })}</p>
              )}
            </>
          )}
        </div>

        <div className="border-t border-slate-200 px-6 py-4 flex justify-end gap-3">
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>{phase === 'done' ? t('actions.close') : t('actions.cancel')}</button>
          {phase !== 'done' && (
            <button type="button" onClick={send} disabled={!canSend || phase === 'sending'} className={BTN_PRIMARY}>
              {t('communityShare.send')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ShareLibraryModal;
