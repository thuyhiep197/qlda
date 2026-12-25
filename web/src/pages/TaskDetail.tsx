import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Pencil, Trash2 } from 'lucide-react';
import { api } from '../api';
import { hasPerm, useMe, useUsersBasic } from '../hooks';
import type { TaskDetail as Task } from '../types';
import { overdueDays } from '../customer-filter';
import { fmtDate, today } from '../util';
import { Empty, Spinner, toast, toastError } from '../components/ui';
import { HelpButton } from '../help/HelpMenu';
import { Block, Props } from './customers/CustomerSide';
import { refreshCustomer, STEP_STATUS } from './customers/JourneyPane';
import { Talk } from './customers/StepPanel';
import { TASK_STATUSES, TaskModal, useTaskScopes, type Scope } from './Tasks';

/**
 * Chi tiết một công việc, khung như chi tiết khách hàng / dự án của khách hàng: giữa là mô tả và Trao đổi, phải là thông tin.
 * Ai thấy công việc thì xem, nhập được trao đổi; trao đổi hiện cả ở khách hàng / dự án chứa việc.
 */
export default function TaskDetail() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const scopes = useTaskScopes();
  const { data: t, isLoading, error } = useQuery<Task>({ queryKey: ['tasks', 'detail', id], queryFn: () => api.get(`/tasks/${id}`), retry: false });
  // Danh sách đã mở việc này, để quay lại đúng chỗ
  const group: Scope = scopes.find(([k]) => k === params.get('g'))?.[0] ?? 'mine';
  return (
    <div className="cw cw-taskview">
      {t && !error ? <TaskView key={t.id} t={t} group={group} />
        : <section className="cw-main">{isLoading ? <Spinner /> : <Empty title={error instanceof Error ? error.message : 'Không tìm thấy công việc'} />}</section>}
    </div>
  );
}

function TaskView({ t, group }: { t: Task; group: Scope }) {
  const { data: me } = useMe();
  const { data: users } = useUsersBasic();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const canEdit = hasPerm(me, 'task_screen.edit');
  const canDelete = hasPerm(me, 'task_screen.delete') || (hasPerm(me, 'task_screen.create') && t.created_by === me?.id);
  const late = overdueDays(t.due_date, t.status, today());
  const customer = t.open_customer ? <Link to={`/customers/${t.customer_id}`}>{t.customer_name}</Link> : t.customer_name;
  const project = t.open_project ? <Link to={`/customers/${t.customer_id}/p/${t.sales_project_id}`}>{t.sales_project_name}</Link> : t.sales_project_name;
  const setStatus = async (status: string) => {
    try { await api.patch(`/tasks/${t.id}`, { status }); await refreshCustomer(t.customer_id); } catch (e) { toastError(e); }
  };
  const remove = async () => {
    if (!confirm(`Xóa công việc "${t.title}"?${t.activities.length ? ' Các trao đổi đã ghi vẫn còn ở phần Trao đổi của khách hàng / dự án.' : ''}`)) return;
    try { await api.del(`/tasks/${t.id}`); toast('Đã xóa công việc'); navigate(`/tasks?g=${group}`); await refreshCustomer(t.customer_id); } catch (e) { toastError(e); }
  };
  return (
    <>
      <section className="cw-main">
        <div className="cw-head">
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="muted small ellipsis"><Link to={`/tasks?g=${group}`}>Công việc</Link> › {customer}{t.sales_project_name && <> › {project}</>}</div>
            <h2 className="task-title">{t.title} <HelpButton /></h2>
            <div className="row gap-sm small muted" style={{ flexWrap: 'wrap' }}>
              <span className={`lozenge lozenge-${STEP_STATUS[t.status].tone}`}>{STEP_STATUS[t.status].label}</span>
              {t.province_name}
              <span>· Người thực hiện: {t.assignee_name ?? 'Chưa giao'}</span>
              {late > 0 && <span className="overdue row gap-xs"><AlertTriangle size={12} /> Quá hạn {late} ngày</span>}
            </div>
          </div>
        </div>
        <div className="cw-scroll">
          <Block title="Mô tả" open>{t.description ? <div className="task-body">{t.description}</div> : <p className="muted small">Chưa có mô tả</p>}</Block>
          <Talk customerId={t.customer_id} taskId={t.id} activities={t.activities} target={{}} empty="Chưa có trao đổi về công việc này" canAdd users={users ?? []} mentionIds={t.mention_ids} />
        </div>
      </section>
      <aside className="cw-right">
        <Block title="Thông tin công việc" open extra={<>
          {canEdit && <button className="icon-btn" aria-label="Sửa công việc" data-tip="Sửa công việc" onClick={() => setEditing(true)}><Pencil size={14} /></button>}
          {canDelete && <button className="icon-btn" aria-label="Xóa công việc" data-tip="Xóa công việc" onClick={remove}><Trash2 size={14} /></button>}
        </>}>
          <Props rows={[
            ['Trạng thái', canEdit
              ? <select value={t.status} onChange={(e) => setStatus(e.target.value)} aria-label="Trạng thái">{TASK_STATUSES.map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</select>
              : <span className={`lozenge lozenge-${STEP_STATUS[t.status].tone}`}>{STEP_STATUS[t.status].label}</span>],
            ['Tỉnh/thành phố', t.province_name], ['Khách hàng', customer], ['Dự án', project],
            ['Ngày giao việc', fmtDate(t.created_at)], ['Ngày bắt đầu', fmtDate(t.start_date)],
            ['Ngày kết thúc', t.due_date && <span className={late ? 'overdue strong' : ''}>{fmtDate(t.due_date)}</span>],
            ['Người thực hiện', t.assignee_name ?? <span className="muted">Chưa giao</span>], ['Người giao việc', t.created_by_name],
          ]} />
        </Block>
      </aside>
      {editing && <TaskModal task={t} onClose={() => setEditing(false)} />}
    </>
  );
}
