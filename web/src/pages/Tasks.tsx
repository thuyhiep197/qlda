import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { hasPerm, useLockedUsers, useMe, useUsersBasic } from '../hooks';
import { keepLocked } from '../people';
import type { CustomerTask } from '../types';
import { overdueDays } from '../customer-filter';
import { filterTasks, NO_TASK_FILTER, shortDescription, TASK_DATES, TASK_PERIODS, type TaskFilter } from '../task-filter';
import { fmtDate, today } from '../util';
import { Empty, Modal, Spinner, toast, toastError } from '../components/ui';
import { DateInput } from '../components/fields';
import { SearchSelect } from '../components/SearchSelect';
import { HelpButton } from '../help/HelpMenu';
import { refreshCustomer, STEP_STATUS } from './customers/JourneyPane';

export type Scope = 'mine' | 'assigned' | 'team' | 'all';
const SCOPES: [Scope, string, string][] = [
  ['mine', 'Công việc của tôi', 'Bạn chưa được giao công việc nào'],
  ['assigned', 'Việc tôi giao', 'Bạn chưa giao công việc nào cho người khác'],
  ['team', 'Việc của nhân viên', 'Nhân viên bạn quản lý chưa có công việc nào'],
  ['all', 'Tất cả công việc', 'Chưa có công việc nào bạn được xem'],
];
export const TASK_STATUSES = Object.entries(STEP_STATUS) as [CustomerTask['status'], { label: string; tone: string }][];

/** Các danh sách người dùng được xem; Việc của nhân viên khi đang quản lý trực tiếp ai đó; Tất cả công việc cần Xem tất cả */
export function useTaskScopes() {
  const { data: me } = useMe();
  return SCOPES.filter(([k]) => (k === 'team' ? !!me?.has_reports : k !== 'all' || hasPerm(me, 'task_screen.view_all')));
}

/**
 * Phân hệ Công việc: việc của phân hệ Khách hàng (việc chung và việc của từng dự án) gom về một bảng; mặc định là việc giao cho tôi.
 * Quyền riêng (ô task_screen), như Khách hàng, Dự án: Xem = việc được giao, việc mình giao và việc của nhân viên mình quản lý trực tiếp; Xem tất cả = thêm danh sách Tất cả công việc (mọi nhân viên);
 * Thêm, Sửa, Xóa áp dụng trên phạm vi đang thấy.
 */
export default function Tasks() {
  const { data: me } = useMe();
  const [params, setParams] = useSearchParams();
  const scopes = useTaskScopes();
  const [scope, title, empty] = scopes.find(([k]) => k === params.get('g')) ?? scopes[0];
  const { data: tasks, isLoading, error } = useQuery<CustomerTask[]>({ queryKey: ['tasks', scope], queryFn: () => api.get(`/tasks?scope=${scope}`) });
  const [form, setForm] = useState<CustomerTask | 'new' | null>(null);
  const canAdd = hasPerm(me, 'task_screen.create'), canEdit = hasPerm(me, 'task_screen.edit'), canDeleteAll = hasPerm(me, 'task_screen.delete');
  const now = today();
  // Bộ lọc giữ nguyên khi chuyển danh sách
  const [filter, setFilter] = useState<TaskFilter>(NO_TASK_FILTER);
  const pick = (k: keyof TaskFilter) => (e: { target: { value: string } }) => setFilter({ ...filter, [k]: e.target.value } as TaskFilter);
  const shown = filterTasks(tasks ?? [], filter, now);
  const filtering = !!filter.period || !!filter.status;

  const setStatus = async (t: CustomerTask, status: string) => {
    try { await api.patch(`/tasks/${t.id}`, { status }); await refreshCustomer(t.customer_id); } catch (e) { toastError(e); }
  };
  const remove = async (t: CustomerTask) => {
    if (!confirm(`Xóa công việc "${t.title}"?`)) return;
    try { await api.del(`/tasks/${t.id}`); toast('Đã xóa công việc'); await refreshCustomer(t.customer_id); } catch (e) { toastError(e); }
  };

  return (
    <div className="page page-tasks">
      <div className="page-head">
        <h1>{title} <HelpButton /></h1>
        <div className="spacer" />
        {canAdd && <button className="btn btn-primary" onClick={() => setForm('new')}><Plus size={16} strokeWidth={2.5} /> Giao việc</button>}
      </div>
      <div className="seg mb" role="group" aria-label="Danh sách công việc">
        {scopes.map(([k, label]) => <button key={k} type="button" className={k === scope ? 'on' : ''} aria-pressed={k === scope}
          onClick={() => setParams(k === 'mine' ? {} : { g: k }, { replace: true })}>{label}</button>)}
      </div>
      <div className="filter-bar">
        <select value={filter.dateField} onChange={pick('dateField')} aria-label="Lọc thời gian theo">
          {TASK_DATES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
        <select className={filter.period ? 'filter-on' : ''} value={filter.period} onChange={pick('period')} aria-label="Khoảng thời gian">
          {TASK_PERIODS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
        {filter.period === 'custom' && <>
          <label className="row gap-xs small">Từ ngày <DateInput max={filter.to || undefined} value={filter.from} onChange={(from) => setFilter({ ...filter, from })} /></label>
          <label className="row gap-xs small">Đến ngày <DateInput min={filter.from || undefined} value={filter.to} onChange={(to) => setFilter({ ...filter, to })} /></label>
        </>}
        <select className={filter.status ? 'filter-on' : ''} value={filter.status} onChange={pick('status')} aria-label="Lọc theo trạng thái">
          <option value="">Mọi trạng thái</option>
          {TASK_STATUSES.map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
          <option value="overdue">Quá hạn</option></select>
        {filtering && <button type="button" className="btn btn-subtle" onClick={() => setFilter(NO_TASK_FILTER)}>Xóa lọc</button>}
      </div>
      {isLoading ? <Spinner /> : !tasks ? <Empty title={error instanceof Error ? error.message : 'Không tải được danh sách công việc'} /> : !tasks.length ? <Empty title={empty} /> : !shown.length ? <Empty title="Không có công việc nào khớp bộ lọc" /> : (
        <div className="table-wrap">
          <table className="table table-tasks">
            <thead><tr><th>Ngày giao việc</th><th>Tỉnh/thành phố</th><th>Tên khách hàng</th><th>Tên công việc</th><th>Trạng thái</th><th>Ngày bắt đầu</th><th>Ngày kết thúc</th><th>Người thực hiện</th><th>Người giao việc</th>{(canEdit || canDeleteAll || canAdd) && <th />}</tr></thead>
            <tbody>{shown.map((t) => {
              const late = overdueDays(t.due_date, t.status, now);
              const desc = shortDescription(t.description);
              return (
                <tr key={t.id} className={late ? 'j-late' : ''}>
                  <td className="nowrap">{fmtDate(t.created_at)}</td>
                  <td className="task-prov">{t.province_name ?? <span className="muted">—</span>}</td>
                  <td className="task-cust">{t.open_customer ? <Link to={`/customers/${t.customer_id}`}>{t.customer_name}</Link> : t.customer_name ?? <span className="muted">—</span>}</td>
                  <td className="task-name">
                    <Link to={`/tasks/${t.id}?g=${scope}`}><b>{t.title}</b></Link>
                    {t.sales_project_name && <div className="muted small">{t.sales_project_name}</div>}
                    {desc.text && <div className="muted small task-desc">{desc.text}{desc.cut && <> <Link to={`/tasks/${t.id}?g=${scope}`}>Chi tiết</Link></>}</div>}
                  </td>
                  <td>{canEdit
                    ? <select className="task-status" value={t.status} onChange={(e) => setStatus(t, e.target.value)} aria-label={`Trạng thái: ${t.title}`}>
                      {TASK_STATUSES.map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</select>
                    : <span className={`lozenge lozenge-${STEP_STATUS[t.status].tone}`}>{STEP_STATUS[t.status].label}</span>}</td>
                  <td className="nowrap">{fmtDate(t.start_date)}</td>
                  <td className="nowrap">{late ? <><span className="overdue strong">{fmtDate(t.due_date)}</span>
                    <div><span className="lozenge lozenge-red j-late-badge"><AlertTriangle size={11} /> Quá hạn {late} ngày</span></div></> : fmtDate(t.due_date)}</td>
                  <td className="task-person">{t.assignee_name ?? <span className="muted">Chưa giao</span>}</td>
                  <td className="task-person">{t.created_by_name}</td>
                  {(canEdit || canDeleteAll || canAdd) && <td className="num nowrap">
                    {canEdit && <button className="icon-btn" aria-label={`Sửa ${t.title}`} data-tip="Sửa" onClick={() => setForm(t)}><Pencil size={14} /></button>}
                    {(canDeleteAll || (canAdd && t.created_by === me?.id)) && <button className="icon-btn" aria-label={`Xóa ${t.title}`} data-tip="Xóa" onClick={() => remove(t)}><Trash2 size={14} /></button>}
                  </td>}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
      {form && <TaskModal task={form === 'new' ? undefined : form} onClose={() => setForm(null)} />}
    </div>
  );
}

interface Target { id: number; name: string; projects: { id: number; name: string }[] }

/** Giao việc mới (khách hàng không bắt buộc; chọn khách hàng, dự án mình liên quan, có Xem tất cả thì mọi khách hàng) hoặc sửa một công việc. Giao cho người tham gia khách hàng / dự án đó; không chọn khách hàng thì giao cho mọi nhân sự */
/** Giao việc từ màn khách hàng / dự án: khách hàng cố định, quyền Công việc của phân hệ Khách hàng */
export interface TaskPlace {
  customer: { id: number; name: string };
  projects: { id: number; name: string }[];
  /** Đang ở màn dự án: cố định cả dự án */
  projectId?: number;
  /** Người được giao ở màn đang mở (việc chung, hoặc dự án projectId) */
  members: number[];
}

export function TaskModal({ task, at, onClose }: { task?: CustomerTask; at?: TaskPlace; onClose: () => void }) {
  const { data: targets } = useQuery<Target[]>({ queryKey: ['tasks', 'targets'], queryFn: () => api.get('/tasks/targets'), enabled: !task && !at });
  const customers = at ? [{ ...at.customer, projects: at.projects }] : targets;
  const { data: users } = useUsersBasic();
  const { data: locked } = useLockedUsers();
  const [d, setD] = useState({
    customer_id: String(task?.customer_id ?? at?.customer.id ?? ''), sales_project_id: String(task?.sales_project_id ?? at?.projectId ?? ''), title: task?.title ?? '', description: task?.description ?? '', status: task?.status ?? 'todo',
    assignee_id: String(task?.assignee_id ?? ''), start_date: task?.start_date ?? '', due_date: task?.due_date ?? '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof d) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });
  const projects = customers?.find((c) => String(c.id) === d.customer_id)?.projects ?? [];
  const { data: targetMembers } = useQuery<number[]>({
    queryKey: ['tasks', 'members', task?.id, d.customer_id, d.sales_project_id], enabled: !at,
    queryFn: () => api.get(`/tasks/members${task ? `?task=${task.id}` : `?customer=${d.customer_id}&project=${d.sales_project_id}`}`),
  });
  // Ở màn khách hàng, chọn một dự án: người tham gia dự án đó
  const otherProject = !!at && !!d.sales_project_id && d.sales_project_id !== String(at.projectId ?? '');
  const { data: project } = useQuery<{ member_ids: number[] }>({ queryKey: ['sales-project', d.sales_project_id], enabled: otherProject,
    queryFn: () => api.get(`/customers/${d.customer_id}/projects/${d.sales_project_id}`) });
  const members = !at ? targetMembers : otherProject ? project?.member_ids : at.members;
  const people = keepLocked((users ?? []).filter((u) => members?.includes(u.id) || u.id === task?.assignee_id), locked, [task?.assignee_id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (d.start_date && d.due_date && d.start_date > d.due_date) { toastError('Ngày kết thúc không được trước ngày bắt đầu'); return; }
    setBusy(true);
    try {
      const body = { title: d.title, description: d.description, status: d.status, assignee_id: d.assignee_id || null, start_date: d.start_date || null, due_date: d.due_date || null };
      if (task) await api.patch(`/tasks/${task.id}`, body);
      else if (at) await api.post(`/customers/${at.customer.id}/tasks`, { ...body, sales_project_id: d.sales_project_id || null });
      else await api.post('/tasks', { ...body, customer_id: Number(d.customer_id) || null, sales_project_id: d.sales_project_id || null });
      toast(task ? 'Đã lưu công việc' : 'Đã giao việc');
      await refreshCustomer(Number(d.customer_id) || null);
      onClose();
    } catch (err) { toastError(err); } finally { setBusy(false); }
  };

  return (
    <Modal title={task ? 'Sửa công việc' : 'Giao việc'} onClose={onClose} footer={<>
      <div className="spacer" />
      <button className="btn" onClick={onClose}>Hủy</button>
      <button className="btn btn-primary" form="task-form" disabled={busy}>{task ? 'Lưu' : 'Giao việc'}</button>
    </>}>
      <form id="task-form" className="stack" onSubmit={submit}>
        <label className="field"><span>Tên công việc *</span><input required maxLength={300} autoFocus value={d.title} onChange={set('title')} /></label>
        <label className="field"><span>Mô tả</span><textarea rows={4} maxLength={4000} value={d.description} onChange={set('description')} placeholder="Nhấn Enter để xuống dòng, trình bày từng ý" /></label>
        {task ? <div className="field"><span>Khách hàng / Dự án</span><div>{task.customer_name ?? <span className="muted">Không gắn khách hàng</span>}{task.sales_project_name && ` › ${task.sales_project_name}`}</div></div> : (
          <div className="form-grid">
            <label className="field"><span>Khách hàng</span>
              <SearchSelect disabled={!!at} value={d.customer_id} onChange={(e) => setD({ ...d, customer_id: e.target.value, sales_project_id: '', assignee_id: '' })}>
                <option value="">Không gắn khách hàng</option>
                {customers?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </SearchSelect></label>
            <label className="field"><span>Dự án của khách hàng</span>
              <select disabled={!d.customer_id || !!at?.projectId} value={d.sales_project_id} onChange={(e) => setD({ ...d, sales_project_id: e.target.value, assignee_id: '' })}>
                <option value="">{d.customer_id ? 'Việc chung của khách hàng' : 'Chọn khách hàng trước'}</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>
          </div>
        )}
        <div className="form-grid">
          <label className="field"><span>Người thực hiện</span>
            <SearchSelect value={d.assignee_id} onChange={set('assignee_id')}>
              <option value="">Chưa giao</option>
              {people.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </SearchSelect></label>
          <label className="field"><span>Trạng thái</span>
            <select value={d.status} onChange={set('status')}>{TASK_STATUSES.map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</select></label>
          <label className="field"><span>Ngày bắt đầu</span><DateInput value={d.start_date} onChange={(start_date) => setD({ ...d, start_date })} /></label>
          <label className="field"><span>Ngày kết thúc</span><DateInput min={d.start_date || undefined} value={d.due_date} onChange={(due_date) => setD({ ...d, due_date })} /></label>
        </div>
      </form>
    </Modal>
  );
}
