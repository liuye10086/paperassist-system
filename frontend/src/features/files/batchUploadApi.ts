import { fileRequest } from './fileLibraryApi';
import { STANDARD_REQUEST_TIMEOUT_MS } from '../../shared/api/requestTimeouts';
import { isTask, type TaskView } from '../tasks/taskTypes';
export const uploadStatusLabels = {
    pending: '等待上传', rejected: '上传被拒绝', queued: '已保存，等待解析', parsing: '文件解析中',
    parsed: '解析完成', failed: '解析失败', stored: '已上传',
};
export type BatchItem = {
    id: string;
    ordinal: number;
    filename: string;
    size_bytes: number;
    status: keyof typeof uploadStatusLabels;
    file_id: string | null;
    task: TaskView | null;
    error: {
        code: string;
        message: string;
        params?: Record<string, unknown>;
    } | null;
};
export type UploadBatch = {
    id: string;
    project_id: string;
    created_at: string;
    revision: number;
    items: BatchItem[];
};
export type BatchPage = {
    items: UploadBatch[];
    total: number;
    page: number;
    page_size: number;
};
export type BatchRegistration = {
    key: string;
    projectId: string;
    items: {client_id: string; filename: string; size_bytes: number}[];
};

// Registration preserves the client UUID and ordinal of every file, including rejected items.
export function matchesRegistration(batch: UploadBatch, registration: BatchRegistration) {
    return batch.project_id === registration.projectId && batch.items.length === registration.items.length &&
        batch.items.every((item, index) => {
            const original = registration.items[index];
            return item.id === original.client_id && item.filename === original.filename && item.size_bytes === original.size_bytes;
        });
}
export function validateSelection(files: File[], writing = false) {
    return files.length > 10 ? '每批最多选择 10 个文件。' : files.length === 0
        ? writing ? '请选择 DOCX、XLSX 或图片。' : '请选择 Excel、Word、PDF 或 PNG/JPEG 图片。' : null;
}
export function validateFile(file: File, writing = false) {
    const formats = writing ? /^.+\.(xlsx|docx|png|jpe?g|tiff?)$/i : /^.+\.(xlsx|docx|pdf|png|jpe?g)$/i;
    if (!formats.test(file.name)) return writing ? '请选择 DOCX、XLSX 或 PNG、JPEG、TIFF 图片。' : '仅支持 .xlsx、.docx、.pdf、.png、.jpg 或 .jpeg 文件。';
    return file.size === 0 ? '文件为空。' : file.size > 10 * 1024 * 1024 ? '单文件不能超过 10 MiB。' : null;
}
export function mergeBatch<T extends {
    id: string;
    revision: number;
}>(incoming: T, current?: T): T {
    return current?.id === incoming.id && current.revision > incoming.revision ? current : incoming;
}
export async function uploadQueue<T>(items: T[], signal: AbortSignal, upload: (item: T) => Promise<void>) {
    let next = 0;
    await Promise.all([0, 1].map(async () => {
        while (!signal.aborted && next < items.length) {
            const item = items[next++];
            try {
                await upload(item);
            }
            catch { /* One failure must not stop independent items. */ }
        }
    }));
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export function isBatch(value: unknown, projectId: string): value is UploadBatch {
    if (!record(value) || typeof value.id !== 'string' || value.project_id !== projectId || typeof value.created_at !== 'string' || !Number.isFinite(Date.parse(value.created_at)) || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1 || !Array.isArray(value.items) || value.items.length < 1 || value.items.length > 10)
        return false;
    return value.items.every((item, index) => record(item) && typeof item.id === 'string' && Number.isSafeInteger(item.ordinal) && item.ordinal === index && typeof item.filename === 'string' && Number.isSafeInteger(item.size_bytes) && Number(item.size_bytes) >= 0 && Object.hasOwn(uploadStatusLabels, String(item.status)) && (item.file_id === null || typeof item.file_id === 'string') && (item.task === null || isTask(item.task, projectId) && item.task.task_type === 'parse_file') && (item.error === null || record(item.error) && typeof item.error.code === 'string')) && new Set(value.items.map(item => item.id)).size === value.items.length;
}
export async function batchRequest<T>(url: string, controller: AbortController, onUnavailable: () => void, valid: (v: unknown) => v is T, init?: RequestInit): Promise<T> {
    // Reads reconnect quickly. A queued write can still complete after the browser disconnects.
    const timer = window.setTimeout(() => controller.abort(), init?.method === 'POST' ? STANDARD_REQUEST_TIMEOUT_MS : 15000);
    try {
        const result = await fileRequest<unknown>(url, controller.signal, onUnavailable, init);
        if (!valid(result))
            throw new Error('批次状态读取失败，请重试。');
        return result;
    }
    finally {
        window.clearTimeout(timer);
    }
}
