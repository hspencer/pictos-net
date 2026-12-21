import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, Check, AlertTriangle, Copy, ExternalLink, Users, Loader2 } from 'lucide-react';
import type { GlobalConfig, RowData } from '../types';
import { useTranslation } from '../hooks/useTranslation';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { BTN_PRIMARY, BTN_SECONDARY, FIELD } from './ui/classes';
import { compressForStorage } from '../services/indexedDBService';
import { CATALOGUE_EN, CATALOGUE_ES, CatalogueError, TRAINING_TERMS_VERSION, compareWithPublished, findPublished, libraryPage, partLimits, publishPart, publishedId, shareableRows, splitParts, type PartLimits, type VersionLookup } from '../services/catalogueService';
import { translations } from '../locales';

/**
 * "Compartir librería con la comunidad": readiness review, comparison with the
 * version already published, and confirmation with the permanent address.
 * Everything happens here; the catalogue is only opened if the person wants to
 * visit the library. Spec: specs/community-sharing.allium.
 */

export const SHAREABLE_LICENCES = ['cc0', 'cc-by', 'cc-by-sa'];
export type ShareField = 'field-author' | 'field-credits' | 'field-license' | 'field-geo' | 'field-domain-context';

/** Placeholders and automatic names in every interface language. */
const generatedName = (name: string) => {
  const all = Object.values(translations) as any[];
  if (all.some(l => name === l.config?.spaceNamePlaceholder || name === l.libraryNames?.importedLibrary)) return true;
  return all.some(l => [l.libraryNames?.copy, l.libraryNames?.imported].filter(Boolean)
    .some((suffix: string) => name.trimEnd().endsWith(`(${suffix})`)));
};

interface Props {
  config: GlobalConfig;
  rows: RowData[];
  /** Addresses from an earlier share, one per part. */
  previousUrls?: string[];
  onClose: () => void;
  onFixField: (field: ShareField) => void;
  onShared: (urls: string[]) => void;
}

type Phase = 'review' | 'compare' | 'done';

const ShareLibraryModal: React.FC<Props> = ({ config, rows, previousUrls, onClose, onFixField, onShared }) => {
  const { t, lang } = useTranslation();
  const [personalDataChecked, setPersonalDataChecked] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [phase, setPhase] = useState<Phase>('review');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Publishing cannot be called back halfway, so the dialog stays until it answers.
  const close = () => { if (!busy) onClose(); };
  const { dialogProps } = useDialogA11y({ isOpen: true, onClose: close, labelledBy: 'share-title' });
  const [lookup, setLookup] = useState<VersionLookup | null>(null);
  const [choice, setChoice] = useState<'replace' | 'apart' | ''>(''); // never preselected
  const [name, setName] = useState(config.name);
  const [copied, setCopied] = useState('');
  // Parts already published: a retry continues after them.
  const [published, setPublished] = useState<string[]>([]);
  const replaced = useRef(false);

  const catalogue = lang.startsWith('en') ? CATALOGUE_EN : CATALOGUE_ES;
  const shared = useMemo(() => shareableRows(rows), [rows]);
  const [limits, setLimits] = useState<PartLimits>();
  useEffect(() => { partLimits().then(setLimits); }, []);
  // The catalogue gets JPEG bitmaps: a PNG weighs ~5 times more and the SVG is what trains the model.
  const [sendable, setSendable] = useState<RowData[]>();
  useEffect(() => {
    let live = true;
    setSendable(undefined);
    Promise.all(shared.map(async r => r.bitmap ? { ...r, bitmap: await compressForStorage(r.bitmap, 0.9) } : r)).then(rows => { if (live) setSendable(rows); });
    return () => { live = false; };
  }, [shared]);
  const parts = useMemo(() => splitParts(sendable ?? shared, limits), [sendable, shared, limits]);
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
  const canSend = ready && personalDataChecked && termsAccepted && !!limits && !!sendable; // parts follow the catalogue limit and carry JPEG bitmaps

  const partName = (base: string, index: number) => parts.length > 1 ? t('communityShare.partName', { name: base, n: index + 1, total: parts.length }) : base;
  const errorText = (e: unknown) => {
    const reason = e instanceof CatalogueError ? e.reason : 'network';
    return t(`communityShare.errors.${reason}`, { detail: e instanceof Error ? e.message : '' });
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await action(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  const publish = async (base: string, mode: 'new' | 'replace', first: VersionLookup['match']) => {
    const ids = [...published];
    let unchanged = 0;
    for (let i = ids.length; i < parts.length; i++) {
      const previous = mode === 'replace' ? publishedId(previousUrls?.[i]) : undefined;
      const match = i === 0 ? first : (await findPublished(config, partName(base, i), previous)).match;
      try {
        ids.push(await publishPart(config, partName(base, i), parts[i], mode === 'replace' && match ? match : undefined));
      } catch (e) {
        if (!(e instanceof CatalogueError && e.reason === 'version-same' && match)) throw e;
        if (++unchanged === parts.length) throw e; // nothing at all to update
        ids.push(match.id);
      }
      setPublished([...ids]);
    }
    replaced.current = mode === 'replace';
    onShared(ids.map(id => libraryPage(id)));
    setPhase('done');
  };

  const compare = async (found: VersionLookup) => { setLookup(found); setChoice(''); setPhase('compare'); };
  const send = () => run(async () => {
    if (published.length) return publish(name, replaced.current ? 'replace' : 'new', null);
    const found = await findPublished(config, partName(config.name, 0), publishedId(previousUrls?.[0]));
    if (found.match || found.namesakes.length) return compare(found);
    return publish(config.name, 'new', null);
  });
  const confirmChoice = () => run(async () => {
    if (published.length) return publish(name, replaced.current ? 'replace' : 'new', null);
    if (!lookup) return;
    try {
      if (lookup.match && choice === 'replace') {
        replaced.current = true;
        return await publish(config.name, 'replace', lookup.match);
      }
      const base = name.trim();
      // Another name must really tell them apart.
      const found = await findPublished(config, partName(base, 0));
      if (found.match) { setError(t('communityShare.compare.nameTaken')); return; }
      replaced.current = false;
      await publish(base, 'new', null);
    } catch (e) {
      // Someone updated it meanwhile: show the comparison again, with the reason.
      if (e instanceof CatalogueError && e.reason === 'version-changed' && !published.length) await compare(await findPublished(config, partName(config.name, 0), publishedId(previousUrls?.[0])));
      throw e;
    }
  });
  const match = lookup?.match;
  const difference = useMemo(() => match ? compareWithPublished(match, config, shared) : null, [match, config, shared]);
  const canConfirm = published.length > 0 || !match || choice === 'replace' || (choice === 'apart' && !!name.trim() && name.trim() !== config.name.trim());

  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); setCopied(url); }
    catch { (document.getElementById(`share-${publishedId(url)}`) as HTMLInputElement | null)?.select(); }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div {...dialogProps} className="bg-white shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col animate-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 id="share-title" className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <Users size={18} className="text-violet-700" aria-hidden="true" /> {t('communityShare.title')}
          </h2>
          <button type="button" onClick={close} disabled={busy} className="text-slate-400 hover:text-slate-700 p-1" aria-label={t('actions.close')}>
            <X size={20} />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5 space-y-5 text-sm text-slate-700 leading-relaxed">
          {phase === 'done' ? (
            <div className="space-y-4">
              <p role="status" className="flex items-center gap-2 font-semibold text-emerald-700"><Check size={18} aria-hidden="true" /> {t(replaced.current ? 'communityShare.done.replaced' : 'communityShare.done.title')}</p>
              <p>{t(published.length > 1 ? 'communityShare.done.addresses' : 'communityShare.done.address')}</p>
              <ul className="space-y-3">
                {published.map((id, i) => {
                  const url = libraryPage(id, catalogue);
                  return (
                    <li key={id} className="space-y-1">
                      <label htmlFor={`share-${id}`} className="font-medium text-slate-800">{partName(name, i)}</label>
                      <div className="flex flex-wrap gap-2">
                        <input id={`share-${id}`} readOnly value={url} onFocus={e => e.currentTarget.select()} className={`${FIELD} flex-1 min-w-[14rem]`} />
                        <button type="button" onClick={() => copy(url)} className={BTN_SECONDARY}>
                          {copied === url ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {t(copied === url ? 'communityShare.done.copied' : 'communityShare.done.copy')}
                        </button>
                        <a href={url} target="_blank" rel="noopener noreferrer" className={BTN_SECONDARY}><ExternalLink size={14} aria-hidden="true" /> {t('communityShare.done.visit')}</a>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="text-slate-500">{t('communityShare.done.evaluate')}</p>
            </div>
          ) : phase === 'compare' ? (
            <div className="space-y-4">
              {match && difference && (
                <>
                  <section aria-labelledby="share-compare" className="bg-violet-50 border border-violet-200 p-4 space-y-2">
                    <h3 id="share-compare" className="font-semibold text-violet-950">{t('communityShare.compare.title')}</h3>
                    <p>
                      {t('communityShare.compare.counts', { published: match.count, date: new Date(match.updatedAt).toLocaleDateString(lang, { dateStyle: 'long' }), draft: shared.length })}{' '}
                      <a href={libraryPage(match.id, catalogue)} target="_blank" rel="noopener noreferrer" className="text-violet-700 underline">{t('communityShare.compare.view')}</a>
                    </p>
                    {shared.length < match.count && <p className="text-amber-800 font-medium">{t('communityShare.compare.fewer')}</p>}
                    {([['added', difference.added], ['removed', difference.removed]] as const).map(([key, phrases]) => phrases.length > 0 && (
                      <details key={key}>
                        <summary className="cursor-pointer font-medium">{t(`communityShare.compare.${key}`)} ({phrases.length})</summary>
                        <ul className="list-disc pl-5 max-h-48 overflow-y-auto">{phrases.map(p => <li key={p}>{p}</li>)}</ul>
                      </details>
                    ))}
                    {difference.changed.length > 0 && (
                      <details>
                        <summary className="cursor-pointer font-medium">{t('communityShare.compare.changed')} ({difference.changed.length})</summary>
                        <ul className="list-disc pl-5">{difference.changed.map(c => <li key={c.field}><strong>{t(`communityShare.items.${c.field}`)}</strong>: {(c.field === 'licence' ? c.before.toUpperCase() : c.before) || '—'} → {(c.field === 'licence' ? c.after.toUpperCase() : c.after) || '—'}</li>)}</ul>
                      </details>
                    )}
                  </section>
                  <fieldset className="space-y-3" disabled={busy || published.length > 0}>
                    <legend className="font-semibold text-slate-900 mb-2">{t('communityShare.compare.question')}</legend>
                    {(['replace', 'apart'] as const).map(value => (
                      <label key={value} className="flex items-start gap-2 cursor-pointer">
                        <input type="radio" name="share-choice" className="mt-1" checked={choice === value} onChange={() => { setChoice(value); setError(''); }} />
                        <span><span className="font-medium text-slate-900">{t(`communityShare.compare.${value}`)}</span><br /><span className="text-xs text-slate-500">{t(`communityShare.compare.${value}Hint`)}</span></span>
                      </label>
                    ))}
                    {choice === 'apart' && (
                      <label className="block pl-6">
                        <span className="text-xs font-medium">{t('communityShare.items.name')}</span>
                        <input autoFocus value={name} maxLength={180} onChange={e => setName(e.target.value)} className={FIELD} />
                      </label>
                    )}
                  </fieldset>
                </>
              )}
              {lookup?.namesakes.map(other => (
                <p key={other.id}>{t('communityShare.compare.namesake', { author: other.author })}{' '}
                  <a href={libraryPage(other.id, catalogue)} target="_blank" rel="noopener noreferrer" className="text-violet-700 underline">{t('communityShare.compare.view')}</a></p>
              ))}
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
                {parts.length > 1 && <p className="mt-2 text-xs text-slate-600">{t('communityShare.parts', { count: parts.length, max: limits?.maxImages })}</p>}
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
                  <span>
                    {t('communityShare.terms', { version: TRAINING_TERMS_VERSION })}{' '}
                    <a href={`${catalogue}/${lang.startsWith('en') ? 'terms' : 'terminos'}/${TRAINING_TERMS_VERSION}/`} target="_blank" rel="noopener noreferrer" className="underline">{t('communityShare.termsLink', { version: TRAINING_TERMS_VERSION })}</a>
                  </span>
                </label>
              </section>

            </>
          )}
          {busy && (
            <p role="status" className="flex items-center gap-2 text-violet-800">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              {parts.length > 1 ? t('communityShare.sendingParts', { done: published.length, total: parts.length }) : t('communityShare.sending')}
            </p>
          )}
          {error && <p role="alert" className="p-3 bg-rose-50 border border-rose-200 text-rose-800">{error}</p>}
        </div>

        <div className="border-t border-slate-200 px-6 py-4 flex justify-end gap-3">
          <button type="button" onClick={close} disabled={busy} className={BTN_SECONDARY}>{phase === 'done' ? t('actions.close') : t('actions.cancel')}</button>
          {phase === 'review' && (
            <button type="button" onClick={send} disabled={!canSend || busy} className={BTN_PRIMARY}>{t('communityShare.send')}</button>
          )}
          {phase === 'compare' && (
            <button type="button" onClick={confirmChoice} disabled={!canConfirm || busy} className={BTN_PRIMARY}>{t(choice === 'replace' ? 'communityShare.compare.confirmReplace' : 'communityShare.send')}</button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ShareLibraryModal;
