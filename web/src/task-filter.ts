import type { CustomerTask } from './types';
import { fold, overdueDays } from './customer-filter';
import { addDays, dayOf } from './util';

/** Bộ lọc của màn Công việc: tiêu chí ngày + khoảng thời gian, trạng thái (kèm Quá hạn) */
export const TASK_DATES = [['due_date', 'Ngày kết thúc'], ['start_date', 'Ngày bắt đầu'], ['created_at', 'Ngày giao việc']] as const;
export const TASK_PERIODS = [['', 'Mọi thời gian'], ['today', 'Hôm nay'], ['week', 'Tuần này'], ['month', 'Tháng này'], ['custom', 'Tùy chọn…']] as const;
export interface TaskFilter {
  dateField: (typeof TASK_DATES)[number][0];
  period: (typeof TASK_PERIODS)[number][0];
  /** Chỉ dùng khi period = custom; bỏ trống một đầu = không giới hạn đầu đó */
  from: string;
  to: string;
  status: '' | 'overdue' | CustomerTask['status'];
}
export const NO_TASK_FILTER: TaskFilter = { dateField: 'due_date', period: '', from: '', to: '', status: '' };

/** Khoảng ngày [từ, đến] (YYYY-MM-DD, tính cả hai đầu; '' = không giới hạn); tuần từ Thứ Hai đến Chủ nhật */
export function periodRange(f: Pick<TaskFilter, 'period' | 'from' | 'to'>, today: string): [string, string] {
  if (f.period === 'today') return [today, today];
  if (f.period === 'week') {
    const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
    return [monday, addDays(monday, 6)];
  }
  if (f.period === 'month') {
    const [y, m] = today.split('-').map(Number);
    return [`${today.slice(0, 7)}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
  }
  return f.period === 'custom' ? [f.from, f.to] : ['', ''];
}

/** Tìm ở cột trái màn chi tiết: tên việc, khách hàng, dự án; không phân biệt hoa thường, dấu */
export function searchTasks<T extends { title: string; customer_name?: string | null; sales_project_name?: string | null }>(tasks: T[], q: string): T[] {
  const key = fold(q.trim());
  return key ? tasks.filter((t) => fold([t.title, t.customer_name, t.sales_project_name].filter(Boolean).join(' ')).includes(key)) : tasks;
}

/** Mô tả rút gọn ở danh sách: một dòng liền, tối đa 200 ký tự; cut = còn nội dung, phải mở chi tiết để xem hết */
export const DESCRIPTION_MAX = 200;
export function shortDescription(text: string | null | undefined): { text: string; cut: boolean } {
  const chars = [...(text ?? '').replace(/\s+/g, ' ').trim()];
  return chars.length > DESCRIPTION_MAX ? { text: `${chars.slice(0, DESCRIPTION_MAX).join('').trimEnd()}…`, cut: true } : { text: chars.join(''), cut: false };
}

/** Đang lọc thời gian thì việc để trống ngày của tiêu chí đang chọn không hiện */
export function filterTasks<T extends Pick<CustomerTask, 'due_date' | 'start_date' | 'created_at' | 'status'>>(tasks: T[], f: TaskFilter, today: string): T[] {
  const [from, to] = periodRange(f, today);
  return tasks.filter((t) => {
    if (f.status === 'overdue' ? !overdueDays(t.due_date, t.status, today) : f.status && t.status !== f.status) return false;
    if (!from && !to) return true;
    const day = t[f.dateField] && dayOf(t[f.dateField]!);
    return !!day && (!from || day >= from) && (!to || day <= to);
  });
}
