import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ChevronLeft, Pencil, Trash2 } from 'lucide-react';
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
import { TASK_STATUSES, TaskModal } from './Tasks';

/** Chi tiết một công việc: thông tin và Trao đổi. Ai thấy công việc thì xem, nhập được trao đổi; trao đổi hiện cả ở khách hàng / dự án chứa việc */
export default function TaskDetail() {
  const { id } = useParams();
  const { data: me } = useMe();
  const { data: users } = useUsersBasic();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const { data: t, isLoading, error } = useQuery<Task>({ queryKey: ['tasks', 'detail', id], queryFn: () => api.get(`/tasks/${id}`), retry: false });
  const back = <Link className="btn btn-subtle btn-sm" to="/tasks"><ChevronLeft size={15} /> Công việc</Link>;
  if (isLoading) return <div className="page"><Spinner /></div>;
  if (!t || error) return <div className="page">{back}<Empty title={error instanceof Error ? error.message : 'Không tìm thấy công việc'} /></div>;

  const canEdit = hasPerm(me, 'task_screen.edit');
  const canDelete = hasPerm(me, 'task_screen.delete') || (hasPerm(me, 'task_screen.create') && t.created_by === me?.id);
  const late = overdueDays(t.due_date, t.status, today());
  const setStatus = async (status: string) => {
    try { await api.patch(`/tasks/${t.id}`, { status }); await refreshCustomer(t.customer_id); } catch (e) { toastError(e); }
  };
  const remove = async () => {
    if (!confirm(`Xóa công việc "${t.title}"?${t.activities.length ? ' Các trao đổi đã ghi vẫn còn ở phần Trao đổi của khách hàng / dự án.' : ''}`)) return;
    try { await api.del(`/tasks/${t.id}`); toast('Đã xóa công việc'); navigate('/tasks'); await refreshCustomer(t.customer_id); } catch (e) { toastError(e); }
  };

  return (
    <div className="page page-task">
      {back}
      <div className="page-head mt">
        <h1>{t.title} <HelpButton /></h1>
        <div className="spacer" />
        {canEdit && <button className="btn" onClick={() => setEditing(true)}><Pencil size={14} /> Sửa</button>}
        {canDelete && <button className="btn" onClick={remove}><Trash2 size={14} /> Xóa</button>}
      </div>
      {late > 0 && <div className="j-late-banner task-late"><AlertTriangle size={15} /> Quá hạn {late} ngày (ngày kết thúc {fmtDate(t.due_date)})</div>}
      {/* Màn rộng: Mô tả, Trao đổi bên trái; Thông tin bên phải. Màn hẹp: xếp dọc, Thông tin trước */}
      <div className="task-cols">
      <div className="card task-info">
        <Block title="Thông tin công việc" open>
          <Props rows={[
            ['Trạng thái', canEdit
              ? <select value={t.status} onChange={(e) => setStatus(e.target.value)} aria-label="Trạng thái">{TASK_STATUSES.map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</select>
              : <span className={`lozenge lozenge-${STEP_STATUS[t.status].tone}`}>{STEP_STATUS[t.status].label}</span>],
            ['Tỉnh/thành phố', t.province_name],
            ['Khách hàng', t.open_customer ? <Link to={`/customers/${t.customer_id}`}>{t.customer_name}</Link> : t.customer_name],
            ['Dự án của khách hàng', t.open_project ? <Link to={`/customers/${t.customer_id}/p/${t.sales_project_id}`}>{t.sales_project_name}</Link> : t.sales_project_name],
            ['Ngày giao việc', fmtDate(t.created_at)],
            ['Ngày bắt đầu', fmtDate(t.start_date)],
            ['Ngày kết thúc', <span className={late ? 'overdue strong' : ''}>{fmtDate(t.due_date) || <span className="muted">—</span>}</span>],
            ['Người thực hiện', t.assignee_name ?? <span className="muted">Chưa giao</span>],
            ['Người giao việc', t.created_by_name],
          ]} />
        </Block>
      </div>
      <div className="card task-main">
        <Block title="Mô tả" open>
          {t.description ? <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{t.description}</div> : <p className="muted small">Chưa có mô tả</p>}
        </Block>
        <Talk customerId={t.customer_id} taskId={t.id} activities={t.activities} target={{}} empty="Chưa có trao đổi về công việc này" canAdd users={users ?? []} mentionIds={t.mention_ids} />
      </div>
      </div>
      {editing && <TaskModal task={t} onClose={() => setEditing(false)} />}
    </div>
  );
}
