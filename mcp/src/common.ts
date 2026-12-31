import { z, type ZodRawShape } from 'zod';

/** Loại tool: đọc, ghi, hoặc xóa / khó hoàn tác (trợ lý AI hỏi lại trước khi chạy) */
export type Kind = 'read' | 'write' | 'delete';
export type ToolFn = <S extends ZodRawShape>(name: string, kind: Kind, description: string, shape: S,
  run: (args: z.objectOutputType<S, z.ZodTypeAny>) => Promise<unknown>) => void;

export const key = z.string().describe('Mã issue, VD: DEMO-12');
export const projectKey = z.string().describe('Mã dự án, VD: DEMO');
export const id = z.number().int().positive();
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Định dạng YYYY-MM-DD');
export const nullableId = id.nullable();
export const issueType = z.enum(['epic', 'story', 'task', 'bug', 'subtask']);
export const priority = z.enum(['highest', 'high', 'medium', 'low', 'lowest']);
export const extra = z.record(z.unknown()).optional().describe('Trường khác gửi kèm nguyên trạng vào body (khi API có trường chưa liệt kê ở trên)');
export const userIds = (label: string) => z.array(id).optional().describe(`${label} — danh sách ID người dùng, thay toàn bộ danh sách cũ`);
export const peopleNote = z.string().optional().describe('Ghi chú bàn giao, lưu vào lịch sử người phụ trách khi đổi người');

export const compact = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));

export function withExtra<T extends { extra?: Record<string, unknown> }>(args: T) {
  const { extra: more, ...fields } = args;
  return { ...compact(fields as Record<string, unknown>), ...(more ?? {}) };
}

/** Mã dự án / mã issue đưa vào đường dẫn */
export const enc = (s: string) => encodeURIComponent(s.trim().toUpperCase());
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
