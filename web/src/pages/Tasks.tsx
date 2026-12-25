import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { hasPerm, useMe, useUsersBasic } from '../hooks';
import type { CustomerTask } from '../types';
import { overdueDays } from '../customer-filter';
import { fmtDate, today } from '../util';
import { Empty, Modal, Spinner, toast, toastError } from '../components/ui';
import { SearchSelect } from '../components/SearchSelect';
import { HelpButton } from '../help/HelpMenu';
import { useCustomers } from './Customers';
import { refreshCustomer, STEP_STATUS } from './customers/JourneyPane';

type Scope = 'mine' | 'assigned' | 'all';
const SCOPES: [Scope, string, string][] = [
  ['mine', 'Công việc của tôi', 'Bạn chưa được giao công việc nào'],
  ['assigned', 'Việc tôi giao', 'Bạn chưa giao công việc nào cho người khác'],
  ['all', 'Tất cả công việc', 'Chưa có công việc nào bạn được xem'],
];
const STATUSES = Object.entries(STEP_STATUS) as [CustomerTask['status'], { label: string; tone: string }][];

/**
 * Màn hình Công việc: việc của phân hệ Khách hàng (việc chung và việc của từng dự án) gom về một bảng; mặc định là việc giao cho tôi.
 * Mở màn cần Màn hình Công việc – Xem và Công việc – Xem; giao việc, sửa, xóa theo ô Công việc – Thêm / Sửa / Xóa (máy chủ chỉ trả việc trong phạm vi).
 */
export default function Tasks() {
  const { data: me } = useMe();
  const [params, setParams] = useSearchParams();
  const [scope, title, empty] = SCOPES.find(([k]) => k === params.get('g')) ?? SCOPES[0];
  const { data: tasks, isLoading, error } = useQuery<CustomerTask[]>({ queryKey: ['tasks', scope], queryFn: () => api.get(`/customers/tasks?scope=${scope}`) });
  const [form, setForm] = useState<CustomerTask | 'new' | null>(null);
  const canAdd = hasPerm(me, 'ctask.create'), canEdit = hasPerm(me, 'ctask.edit'), canDeleteAll = hasPerm(me, 'ctask.delete');
  // Tên khách hàng mở được màn khách hàng khi có Thông tin khách hàng – Xem
  const canInfo = hasPerm(me, 'customer.view');
  const now = today();

  const setStatus = async (t: CustomerTask, status: string) => {
    try { await api.patch(`/customers/${t.customer_id}/tasks/${t.id}`, { status }); await refreshCustomer(t.customer_id); } catch (e) { toastError(e); }
  };
  const remove = async (t: CustomerTask) => {
    if (!confirm(`Xóa công việc "${t.title}"?`)) return;
    try { await api.del(`/customers/${t.customer_id}/tasks/${t.id}`); toast('Đã xóa công việc'); await refreshCustomer(t.customer_id); } catch (e) { toastError(e); }
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>{title} <HelpButton /></h1>
        <div className="spacer" />
        {canAdd && <button className="btn btn-primary" onClick={() => setForm('new')}><Plus size={16} strokeWidth={2.5} /> Giao việc</button>}
      </div>
      <div className="seg mb" role="group" aria-label="Danh sách công việc">
        {SCOPES.map(([k, label]) => <button key={k} type="button" className={k === scope ? 'on' : ''} aria-pressed={k === scope}
          onClick={() => setParams(k === 'mine' ? {} : { g: k }, { replace: true })}>{label}</button>)}
      </div>
      {isLoading ? <Spinner /> : !tasks ? <Empty title={error instanceof Error ? error.message : 'Không tải được danh sách công việc'} /> : !tasks.length ? <Empty title={empty} /> : (
        <div className="table-wrap">
          <table className="table table-tasks">
            <thead><tr><th>Ngày giao việc</th><th>Tỉnh/thành phố</th><th>Tên khách hàng</th><th>Tên công việc</th><th>Trạng thái</th><th>Ngày bắt đầu</th><th>Ngày kết thúc</th><th>Người thực hiện</th><th>Người giao việc</th>{(canEdit || canDeleteAll || canAdd) && <th />}</tr></thead>
            <tbody>{tasks.map((t) => {
              const late = overdueDays(t.due_date, t.status, now);
              return (
                <tr key={t.id}>
                  <td className="nowrap">{fmtDate(t.created_at)}</td>
                  <td>{t.province_name ?? <span className="muted">—</span>}</td>
                  <td className="task-cust">{canInfo ? <Link to={`/customers/${t.customer_id}`}>{t.customer_name}</Link> : t.customer_name}</td>
                  <td className="task-name">
                    <Link to={t.sales_project_id ? `/customers/${t.customer_id}/p/${t.sales_project_id}` : `/customers/${t.customer_id}`}><b>{t.title}</b></Link>
                    {t.sales_project_name && <div className="muted small">{t.sales_project_name}</div>}
                  </td>
                  <td>{canEdit
                    ? <select className="task-status" value={t.status} onChange={(e) => setStatus(t, e.target.value)} aria-label={`Trạng thái: ${t.title}`}>
                      {STATUSES.map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</select>
                    : <span className={`lozenge lozenge-${STEP_STATUS[t.status].tone}`}>{STEP_STATUS[t.status].label}</span>}</td>
                  <td className="nowrap">{fmtDate(t.start_date)}</td>
                  <td className="nowrap">{late ? <span className="overdue strong" data-tip={`Quá hạn ${late} ngày`}>{fmtDate(t.due_date)}</span> : fmtDate(t.due_date)}</td>
                  <td>{t.assignee_name ?? <span className="muted">Chưa giao</span>}</td>
                  <td>{t.created_by_name}</td>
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

/** Giao việc mới (chọn khách hàng, dự án) hoặc sửa một công việc; chỉ giao được cho người tham gia khách hàng / dự án đó */
function TaskModal({ task, onClose }: { task?: CustomerTask; onClose: () => void }) {
  const { data: me } = useMe();
  // Việc chung của khách hàng cần Thông tin khách hàng – Xem; không có thì phải chọn dự án
  const canGeneral = hasPerm(me, 'customer.view');
  const { data: customers } = useCustomers();
  const { data: users } = useUsersBasic();
  const [d, setD] = useState({
    customer_id: String(task?.customer_id ?? ''), sales_project_id: String(task?.sales_project_id ?? ''), title: task?.title ?? '', status: task?.status ?? 'todo',
    assignee_id: String(task?.assignee_id ?? ''), start_date: task?.start_date ?? '', due_date: task?.due_date ?? '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof d) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });
  const projects = customers?.find((c) => String(c.id) === d.customer_id)?.sales_projects ?? [];
  const ready = !!d.customer_id && (!!d.sales_project_id || canGeneral);
  const { data: members } = useQuery<number[]>({
    queryKey: ['tasks', 'members', d.customer_id, d.sales_project_id], enabled: ready,
    queryFn: async () => (await api.get<{ member_ids: number[] }>(`/customers/${d.customer_id}${d.sales_project_id ? `/projects/${d.sales_project_id}` : ''}`)).member_ids,
  });
  const people = !ready ? [] : (users ?? []).filter((u) => members?.includes(u.id) || u.id === task?.assignee_id);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (d.start_date && d.due_date && d.start_date > d.due_date) { toastError('Ngày kết thúc không được trước ngày bắt đầu'); return; }
    setBusy(true);
    try {
      const body = { title: d.title, status: d.status, assignee_id: d.assignee_id || null, start_date: d.start_date || null, due_date: d.due_date || null };
      if (task) await api.patch(`/customers/${task.customer_id}/tasks/${task.id}`, body);
      else await api.post(`/customers/${d.customer_id}/tasks`, { ...body, sales_project_id: d.sales_project_id || null });
      toast(task ? 'Đã lưu công việc' : 'Đã giao việc');
      await refreshCustomer(Number(d.customer_id));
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
        {task ? <div className="field"><span>Khách hàng / Dự án</span><div>{task.customer_name}{task.sales_project_name && ` › ${task.sales_project_name}`}</div></div> : (
          <div className="form-grid">
            <label className="field"><span>Khách hàng *</span>
              <SearchSelect required value={d.customer_id} onChange={(e) => setD({ ...d, customer_id: e.target.value, sales_project_id: '', assignee_id: '' })}>
                <option value="">Chọn khách hàng…</option>
                {customers?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </SearchSelect></label>
            <label className="field"><span>Dự án của khách hàng{canGeneral ? '' : ' *'}</span>
              <select required={!canGeneral} disabled={!d.customer_id} value={d.sales_project_id} onChange={(e) => setD({ ...d, sales_project_id: e.target.value, assignee_id: '' })}>
                <option value="">{canGeneral ? 'Việc chung của khách hàng' : 'Chọn dự án…'}</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>
          </div>
        )}
        <div className="form-grid">
          <label className="field"><span>Người thực hiện</span>
            <SearchSelect value={d.assignee_id} disabled={!ready} onChange={set('assignee_id')}>
              <option value="">Chưa giao</option>
              {people.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </SearchSelect></label>
          <label className="field"><span>Trạng thái</span>
            <select value={d.status} onChange={set('status')}>{STATUSES.map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</select></label>
          <label className="field"><span>Ngày bắt đầu</span><input type="date" value={d.start_date} onChange={set('start_date')} /></label>
          <label className="field"><span>Ngày kết thúc</span><input type="date" min={d.start_date || undefined} value={d.due_date} onChange={set('due_date')} /></label>
        </div>
      </form>
    </Modal>
  );
}
