import ActionToast from '../../shared/components/ActionToast'
import { useReadPreview } from '../../shared/hooks/useReadPreview'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useI18n, apiError } from '../../shared/i18n';
import { onApiSessionChanged } from '../../shared/api/client';
import { useDocumentVisible } from '../tasks/useDocumentVisible';
import { pollTaskRead, reconnectMessage } from '../tasks/taskApi';
import { batchRequest, isBatch, matchesRegistration, mergeBatch, uploadQueue, uploadStatusLabels, validateFile, validateSelection, type BatchItem, type UploadBatch, type BatchPage, type BatchRegistration } from './batchUploadApi';
import { formatFileSize } from './fileSize';
import { UploadBatchCard, UploadFileRow, UploadHistory, type MaterialHistory } from './UploadHistory';
import LocalizedFilePicker from './LocalizedFilePicker';
import type { RegisterLeaveGuard } from '../projects/useDraftLeaveGuard';
import useUploadLeaveGuard from './useUploadLeaveGuard';

export default function BatchUpload({ projectId, active, onUnavailable, onChanged, trackedItems, registerLeaveGuard, onBusyChange,
    embedded = false, customerView = false, writingMaterials, materialHistory, schoolTemplate = false, reviewDocument = false }: {
    projectId: string;
    active: boolean;
    onUnavailable: () => void;
    /** Unscoped callers receive parsed files from this mount. An opinion can restore its own registered items. */
    onChanged: (fileIds?: string[], parsedItems?: Pick<BatchItem,'id'|'file_id'>[]) => void;
    trackedItems?: { ids: string[]; register: (ids: string[]) => void };
    registerLeaveGuard?: RegisterLeaveGuard;
    onBusyChange?: (busy: boolean) => void;
    embedded?: boolean;
    customerView?: boolean;
    writingMaterials?: 'sci' | 'thesis';
    materialHistory?: MaterialHistory;
    schoolTemplate?: boolean;
    reviewDocument?: boolean;
}) {
    const { t, locale } = useI18n();
    // School template, review document and writing material uploads are customer pages only: say Word, not DOCX (B04 task 14).
    const wordOnly = schoolTemplate || reviewDocument;
    const accepted = wordOnly ? '.docx' : writingMaterials ? '.xlsx,.docx,.png,.jpg,.jpeg,.tif,.tiff' : '.xlsx,.docx,.pdf,.png,.jpg,.jpeg';
    const uploadLabel = reviewDocument ? '批量上传返修 Word' : schoolTemplate ? '批量上传 Word 模板与规范' : writingMaterials ? '批量上传 Excel / Word / 图片' : '批量上传 Excel / Word / PDF / 图片';
    const selectionLabel = wordOnly ? '批量选择 Word 文件' : writingMaterials ? '批量选择 Excel / Word / 图片文件' : '批量选择 Excel / Word / PDF / 图片 文件';
    const uploadDescription = wordOnly ? '支持 Word 文件。每个文件最多 10 MiB，每批最多 10 个。'
        : writingMaterials ? '支持 Word、Excel 和 PNG、JPEG、TIFF 图片；每个文件最多 10 MiB，每批最多 10 个。'
        : embedded ? '支持 Excel、Word、PDF、PNG 和 JPG；每个文件最多 10 MiB，每批最多 10 个。'
        : '支持 .xlsx / .docx / .pdf / .png / .jpg / .jpeg，每文件最多 10 MiB，每批最多 10 项，同时上传 2 项。';
    const writingFileError = writingMaterials === 'thesis' ? '毕业论文写作资料请选择 Word、Excel 或图片。' : 'SCI 写作资料请选择 Word、Excel 或图片。';
    function formatError(filename: string) {
        if (wordOnly && !/\.docx$/i.test(filename)) return schoolTemplate ? '学校模板和补充规范请选择 Word 文件。' : '请选择返修 Word 文件。';
        return writingMaterials && /\.pdf$/i.test(filename) ? writingFileError : null;
    }
    const validateMaterial = (file: File) => formatError(file.name) ?? validateFile(file, !!writingMaterials);
    const visible = useDocumentVisible();
    const [loadError, setLoadError] = useState('');
    const [selection, setSelection] = useState<File[]>([]);
    const [batches, setBatches] = useState<UploadBatch[]>([]);
    const [error, setError] = useState('');
    const [sending, setSending] = useState(false);
    const [recovery, setRecovery] = useState<'checking' | 'unknown' | null>(null);
    const busy = sending || recovery === 'checking';
    const [local, setLocal] = useState<Record<string, string>>({});
    const [refresh, setRefresh] = useState(0);
    const [page, setPage] = useState(1);
    const [displayedPage, setDisplayedPage] = useState(1);
    const [total, setTotal] = useState<number | null>(null);
    useUploadLeaveGuard(registerLeaveGuard, selection.length > 0, busy, onBusyChange);
    const mounted = useRef(true);
    const controllers = useRef(new Set<AbortController>());
    const stopPolling = useRef<(() => void) | null>(null);
    const files = useRef(new Map<string, File>());
    const snapshots = useRef(new Map<string, UploadBatch>());
    const registration = useRef<BatchRegistration | null>(null);
    const running = useRef(false);
    const base = `/api/v1/projects/${encodeURIComponent(projectId)}/file-batches`;
    const preview = useReadPreview<BatchPage>(materialHistory ? `${base}?page=1&page_size=5` : '',
        displayedPage === 1 && total !== null ? {items: batches, page: 1, page_size: 5, total} : null, !loadError);
    const sessionItems = useRef(new Set<string>());
    const changed = useRef(onChanged);
    changed.current = onChanged;
    const tracked = useRef(trackedItems);
    tracked.current = trackedItems;
    const stop = useCallback(() => {
        mounted.current = false;
        stopPolling.current?.();
        controllers.current.forEach(c => c.abort());
        controllers.current.clear();
        files.current.clear();
        snapshots.current.clear();
        sessionItems.current.clear();
        registration.current = null;
        setSelection([]);
        setBatches([]);
        setLocal({});
        setSending(false);
        setRecovery(null);
    }, []);
    useEffect(() => {
        mounted.current = true;
        const pending = controllers.current;
        const selected = files.current;
        const unsubscribe = onApiSessionChanged(stop);
        return () => {
            unsubscribe();
            mounted.current = false;
            pending.forEach(c => c.abort());
            selected.clear();
        };
    }, [stop]);
    async function request<T>(url: string, valid: (v: unknown) => v is T, init?: RequestInit) {
        const controller = new AbortController();
        controllers.current.add(controller);
        try {
            return await batchRequest(url, controller, onUnavailable, valid, init);
        }
        finally {
            controllers.current.delete(controller);
        }
    }
    function accept(batch: UploadBatch) {
        if (!mounted.current)
            return batch;
        const previous = snapshots.current.get(batch.id);
        const merged = mergeBatch(batch, previous);
        snapshots.current.set(batch.id, merged);
        setLocal(current => {
            const next = { ...current };
            merged.items.forEach(item => {
                if (item.status !== 'pending') {
                    delete next[item.id];
                    files.current.delete(item.id);
                }
            });
            return next;
        });
        // Detail reads only update visible entries; a page response owns membership.
        setBatches(current => current.map(b => b.id === batch.id ? merged : b));
        // Historical pages are snapshots, not project changes. A restored tracked
        // item can still finish an earlier upload on the first read.
        if ((!previous || merged.revision > previous.revision) && merged.items.some(i => i.file_id)) {
            const owned = tracked.current ? new Set(tracked.current.ids) : sessionItems.current;
            if (!previous && !merged.items.some(item => owned.has(item.id))) return merged;
            const parsed = merged.items.filter(item => owned.has(item.id) && item.status === 'parsed' && item.file_id);
            const ids = parsed.map(item => item.file_id!);
            if (tracked.current) changed.current(ids, parsed);
            else changed.current(ids);
        }
        return merged;
    }
    async function reread(batchId: string) {
        const value = await request(`${base}/${encodeURIComponent(batchId)}`, (v): v is UploadBatch => isBatch(v, projectId) && v.id === batchId);
        accept(value);
        return snapshots.current.get(batchId) ?? value;
    }
    const reconcileRegistration = useEffectEvent((rows: UploadBatch[]) => {
        const pending = registration.current;
        if (!recovery || !pending || running.current || !mounted.current) return false;
        const receipt = rows.find(batch => matchesRegistration(batch, pending));
        if (receipt) void start(receipt);
        else setRecovery('unknown');
        // The first read may have raced the original transaction. Allow one more read, never replay the POST.
        return recovery === 'checking' && !receipt;
    });
    useEffect(() => {
        if (!active || !visible || !mounted.current)
            return;
        stopPolling.current = pollTaskRead(
            controller => batchRequest(`${base}?page=${page}&page_size=5`, controller, onUnavailable, (v): v is BatchPage => {
                const p = v as BatchPage;
                return !!p && Array.isArray(p.items) && p.items.every(b => isBatch(b, projectId)) && p.page === page && p.page_size === 5 && Number.isSafeInteger(p.total) && p.total >= 0;
            }),
            result => {
                setDisplayedPage(result.page);
                setTotal(result.total);
                const currentPage = result.items.map(accept);
                setBatches(currentPage);
                setLoadError('');
                return reconcileRegistration(currentPage) || currentPage.some(b => b.items.some(i => ['pending', 'queued', 'parsing'].includes(i.status)));
            },
            (_cause, reconnecting) => {
                reconcileRegistration([]);
                setLoadError(reconnecting ? reconnectMessage : '批次状态读取失败，请重试。');
            },
        );
        return stopPolling.current;
        // Revisions guard snapshots. Each page has one sequential poll.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [base, projectId, active, visible, page, refresh, onUnavailable]);
    async function send(batch: UploadBatch, itemId: string) {
        const file = files.current.get(itemId);
        const item = snapshots.current.get(batch.id)?.items.find(i => i.id === itemId);
        if (!mounted.current || !file || item?.status !== 'pending' || item.file_id ||
            file.name !== item.filename || file.size !== item.size_bytes)
            return;
        setLocal(s => ({ ...s, [itemId]: '正在上传' }));
        try {
            const form = new FormData();
            form.append('file', file);
            await request(`${base}/${encodeURIComponent(batch.id)}/items/${encodeURIComponent(itemId)}`, (v): v is UploadBatch['items'][number] => {
                const i = v as UploadBatch['items'][number];
                return !!i && i.id === itemId && i.filename === file.name && Object.hasOwn(uploadStatusLabels, i.status);
            }, { method: 'POST', body: form });
            if (!mounted.current)
                return;
            // Item receipts have no batch revision and cannot replace a confirmed snapshot.
            await reread(batch.id);
            setLocal(s => ({ ...s, [itemId]: '' }));
        }
        catch {
            if (!mounted.current)
                return;
            const confirmed = snapshots.current.get(batch.id)?.items.find(i => i.id === itemId);
            if (confirmed && confirmed.status !== 'pending') {
                setLocal(s => ({ ...s, [itemId]: '' }));
                setLoadError('批次状态读取失败，请重试。');
            } else setLocal(s => ({ ...s, [itemId]: '接收结果待确认' }));
            try {
                const latest = await reread(batch.id);
                if (latest.items.find(i => i.id === itemId)?.status !== 'pending')
                    setLocal(s => ({ ...s, [itemId]: '' }));
                else
                    setLocal(s => ({ ...s, [itemId]: '上传未保存，可重新上传' }));
            }
            catch { /* Keep unknown outcome and require an explicit reread before retry. */ }
        }
    }
    async function start(receipt?: UploadBatch) {
        if (running.current || !mounted.current)
            return;
        const invalid = validateSelection(selection, !!writingMaterials) ?? selection.map(file => formatError(file.name)).find(Boolean);
        if (invalid) {
            setError(invalid);
            return;
        }
        running.current = true;
        setSending(true);
        setRecovery(null);
        setError('');
        if (!registration.current) {
            registration.current = { key: crypto.randomUUID(), projectId, items: selection.map(file => {
                    const client_id = crypto.randomUUID();
                    sessionItems.current.add(client_id);
                    return { client_id, filename: file.name, size_bytes: file.size };
                }) };
            tracked.current?.register(registration.current.items.map(item => item.client_id));
        }
        const pending = registration.current;
        try {
            const registered = receipt ?? await request(base, (v): v is UploadBatch => isBatch(v, projectId) && matchesRegistration(v, pending),
                { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': pending.key }, body: JSON.stringify({ items: pending.items }) });
            if (!mounted.current || pending !== registration.current)
                return;
            // A recovered receipt can start only this first transfer. Item retries remain explicit.
            registration.current = null;
            const confirmed = accept(registered);
            confirmed.items.forEach((item, i) => {
                if (item.status === 'pending') files.current.set(item.id, selection[i]);
            });
            // A new batch belongs to page one. Resume polling before uploads finish.
            setBatches(current => page === 1 ? [confirmed, ...current.filter(b => b.id !== confirmed.id)].slice(0, 5) : [confirmed]);
            setPage(1);
            setDisplayedPage(1);
            setRefresh(v => v + 1);
            const controller = new AbortController();
            controllers.current.add(controller);
            try {
                await uploadQueue(confirmed.items.filter(i => i.status === 'pending'), controller.signal, i => send(confirmed, i.id));
            }
            finally {
                controllers.current.delete(controller);
            }
            if (mounted.current) {
                setSelection([]);
                setRefresh(v => v + 1);
            }
        }
        catch (issue) {
            if (!mounted.current) return;
            if (issue instanceof Error && 'status' in issue && typeof issue.status === 'number' &&
                issue.status < 500 && issue.status !== 408) {
                registration.current = null;
                setError(issue.message);
                return;
            }
            setRecovery('checking');
            setPage(1);
            setRefresh(v => v + 1);
        }
        finally {
            running.current = false;
            if (mounted.current)
                setSending(false);
        }
    }
    async function retry(batch: UploadBatch, itemId: string) {
        if (running.current)
            return;
        running.current = true;
        setSending(true);
        try {
            const latest = await reread(batch.id);
            if (latest.items.find(i => i.id === itemId)?.status === 'pending')
                await send(latest, itemId);
        }
        catch {
            if (mounted.current)
                setError('批次状态读取失败，请重试。');
        }
        finally {
            running.current = false;
            if (mounted.current)
                setSending(false);
        }
    }
    const changingPage = page !== displayedPage && !loadError;
    const editLocked = materialHistory?.editing || changingPage;
    const previewing = page === 1 && total === null && !batches.length && !!preview;
    const visibleBatches = previewing ? preview.items.filter(batch => isBatch(batch, projectId)) :
        loadError && page !== displayedPage ? [] :
        batches.filter(batch => batch.project_id === projectId && snapshots.current.has(batch.id));
    const historyTitle = t('已上传批次');

    function historyRow(item: BatchItem, batch: UploadBatch) {
        const fileType = item.filename.split('.').at(-1)?.toLowerCase() ?? '';
        const material = materialHistory?.describe(item.file_id, item.filename, fileType);
        const retryLabel = t('重新选择同一文件');
        function selectRetry([file]: File[]) {
            if (!file || file.name !== item.filename || file.size !== item.size_bytes) {
                setError('请选择名称和大小一致的原文件。');
                return;
            }
            files.current.set(item.id, file);
            setLocal(values => ({ ...values, [item.id]: '' }));
        }
        const retryControls = item.status === 'pending' && !formatError(item.filename) && <>
            {!files.current.has(item.id) && (customerView
                ? <LocalizedFilePicker label={retryLabel} buttonLabel={retryLabel} accept={accepted} disabled={busy || editLocked} onSelect={selectRetry} />
                : <label>{retryLabel}<input type="file" accept={accepted} disabled={editLocked}
                    onChange={event => selectRetry(Array.from(event.currentTarget.files ?? []))} /></label>)}
            <button type="button" disabled={busy || editLocked || !files.current.has(item.id) || local[item.id] === '正在上传'}
                onClick={() => void retry(batch, item.id)}>{t('核对后上传')}</button>
        </>;
        return <UploadFileRow key={item.id} projectId={projectId} filename={item.filename} fileId={item.file_id}
            status={item.status} statusLabel={local[item.id]} material={material} retry={retryControls}
            error={item.error ? apiError(item.error, '文件处理失败，请重试。') : undefined} />;
    }

    const pickerDisabled = busy || editLocked;
    const pickerLabel = t(schoolTemplate || !embedded ? selectionLabel : '选择文件（可多选）');
    function selectFiles(next: File[]) {
        setSelection(next);
        registration.current = null;
        setRecovery(null);
        setError('');
    }
    const filePicker = customerView ? <div className="upload-file-picker localized-upload-file-picker">
        <span>{locale === 'en' && embedded && !schoolTemplate
            ? <>{t('选择文件')}<br /><span>{t('（可多选）')}</span></> : pickerLabel}</span>
        <LocalizedFilePicker label={t(selectionLabel)} accept={accepted} multiple disabled={pickerDisabled}
            selectedCount={selection.length} onSelect={selectFiles} />
    </div> : <label className="upload-file-picker">{pickerLabel}
        <input aria-label={t(selectionLabel)} type="file" accept={accepted} multiple disabled={pickerDisabled}
            onChange={event => selectFiles(Array.from(event.currentTarget.files ?? []))} />
    </label>;
    const uploadButton = <button type="button" className="button-primary" disabled={busy || editLocked || !selection.length || selection.length > 10}
        onClick={() => void start()}>{t(busy ? '正在上传' : '开始上传')}</button>;
    const showRefresh = !embedded || Boolean(loadError || error || recovery) || batches.length > 0 || Object.values(local).some(Boolean);
    const pageNumber = changingPage ? displayedPage : page;
    const batchPagination = total !== null && total > 5 && <nav className="upload-batch-pagination" aria-label={t('上传批次')} aria-busy={changingPage}>
        <button type="button" disabled={page === 1 || editLocked} onClick={() => setPage(value => value - 1)}>{t('上一页')}</button>
        <span>{customerView ? `${pageNumber} / ${Math.ceil(total / 5)}` : pageNumber}</span>
        <button type="button" disabled={page * 5 >= total || editLocked} onClick={() => setPage(value => value + 1)}>{t('下一页')}</button>
    </nav>;

    const batchCards = visibleBatches.map(batch => <UploadBatchCard key={batch.id} refreshing={changingPage || previewing}
        title={`${t('上传批次')} · ${new Date(batch.created_at).toLocaleString(locale)}`} showColumns={!!materialHistory}
        actions={!materialHistory && <p role="status">{t('已解析 {count} / {total}', {
            count: batch.items.filter(item => item.status === 'parsed').length, total: batch.items.length,
        })}</p>}>
        {batch.items.map(item => historyRow(item, batch))}
    </UploadBatchCard>);

    return <section className={`batch-upload${embedded ? ' is-embedded' : ''}`} aria-label={t(uploadLabel)}>
        {!embedded && <h2>{t(uploadLabel)}</h2>}
        <p>{t(uploadDescription)}</p>
        {customerView ? <div className="customer-upload-row">{filePicker}{uploadButton}</div> : filePicker}
 {selection.length > 0 && <ul>{selection.map((f, i) => {
     const invalid = validateMaterial(f);
     return <li key={i}>{f.name} · {formatFileSize(f.size, locale, t)}{invalid && <span className="file-failed"> {t(invalid)}</span>}</li>;
 })}</ul>}
        {(!customerView || showRefresh && !materialHistory) && <div className="upload-submit-actions">
            {!customerView && uploadButton}
            {showRefresh && <button type="button" onClick={() => setRefresh(v => v + 1)}>{t('重新读取批次')}</button>}
        </div>}
        {recovery === 'unknown' && <p role="alert">{t('登记结果待确认，请使用原选择重试。')}</p>}
        {selection.length > 10 && <p role="alert">{t('每批最多选择 10 个文件。')}</p>}
        {error && <ActionToast tone="error">{t(error)}</ActionToast>}
        {loadError && <p role={loadError === reconnectMessage ? 'status' : 'alert'}>{t(loadError)}</p>}
        {materialHistory ? <UploadHistory projectId={projectId} history={materialHistory} batchPagination={batchPagination}
            emptyBatches={!loadError && total === 0} onRefresh={() => setRefresh(value => value + 1)}>{batchCards}</UploadHistory>
            : visibleBatches.length > 0 && <section className="upload-batch-history" aria-label={historyTitle}>
                <h3 className="upload-batches-title">{historyTitle}</h3>{batchCards}
            </section>}
        {!materialHistory && batchPagination}
        {(!embedded || busy) && <p className="muted">{t('离开项目会停止本地传输；服务端已接收的解析任务继续处理。')}</p>}
    </section>;
}
