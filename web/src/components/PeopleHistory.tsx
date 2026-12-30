import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { History, MessageSquareText, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, queryClient } from '../api';
import { useLockedUsers, useMe, useUsersBasic } from '../hooks';
import { lockedLabel, personLabel, ROLE_LABELS, type PeopleRole } from '../people';
import { byRole, phaseText, type HistoryRow, type HistoryScope } from '../people-history';
import { fmtDate, today } from '../util';
import { DateInput } from './fields';
import { SearchSelect } from './SearchSelect';
import { Modal, toast, toastError } from './ui';

/** Ghi chú khi đổi người phụ trách — lưu vào lịch sử phụ trách */
export const PeopleNote = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <label className="field"><span>Ghi chú thay đổi nhân sự <small className="muted">(không bắt buộc, lưu vào lịch sử phụ trách)</small></span>
    <textarea rows={2} maxLength={1000} value={value} onChange={(e) => onChange(e.target.value)} /></label>
);

/** Nút mở lịch sử người phụ trách; icon = dạng biểu tượng ở đầu khối cột phải */
export function PeopleHistoryButton({ scope, id, canEdit, icon }: { scope: HistoryScope; id: number; canEdit: boolean; icon?: boolean }) {
  const [open, setOpen] = useState(false);
  return (<>
    {icon
      ? <button type="button" className="icon-btn" aria-label="Lịch sử phụ trách" data-tip="Lịch sử phụ trách" onClick={() => setOpen(true)}><History size={14} /></button>
      : <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}><History size={14} /> Lịch sử</button>}
    {open && <PeopleHistoryModal scope={scope} id={id} canEdit={canEdit} onClose={() => setOpen(false)} />}
  </>);
}

interface Draft { id: number | null; current: boolean; role: string; user_id: string; name: string; from_date: string; to_date: string; note: string }

function PeopleHistoryModal({ scope, id, canEdit, onClose }: { scope: HistoryScope; id: number; canEdit: boolean; onClose: () => void }) {
  const { data: me } = useMe();
  const url = `/people-history/${scope}/${id}`;
  const { data: rows, isLoading, error } = useQuery<HistoryRow[]>({ queryKey: ['people-history', scope, id], queryFn: () => api.get(url) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const reload = () => queryClient.invalidateQueries({ queryKey: ['people-history', scope, id] });
  const withPhase = scope !== 'customer';
  const edit = (h: HistoryRow) => setDraft({ id: h.id, current: !h.to_date, role: h.role, user_id: '', name: h.full_name, from_date: h.from_date ?? '', to_date: h.to_date ?? '', note: h.note ?? '' });
  const remove = async (h: HistoryRow) => {
    if (!confirm(`Xóa dòng lịch sử ${ROLE_LABELS[h.role]}: ${h.full_name}? Không khôi phục được.`)) return;
    try { await api.del(`${url}/${h.id}`); toast('Đã xóa'); await reload(); } catch (e) { toastError(e); }
  };
  return (
    <Modal title="Lịch sử phụ trách" width={980} onClose={onClose} footer={<>
      {canEdit && !draft && <button type="button" className="btn" onClick={() => setDraft({ id: null, current: false, role: '', user_id: '', name: '', from_date: '', to_date: '', note: '' })}><Plus size={14} /> Thêm người cũ</button>}
      <div className="spacer" />
      <button type="button" className="btn" onClick={onClose}>Đóng</button>
    </>}>
      <div className="stack">
        {draft && <DraftForm key={draft.id ?? 'new'} url={url} scope={scope} draft={draft} onDone={async () => { setDraft(null); await reload(); }} onCancel={() => setDraft(null)} />}
        {isLoading ? <p className="muted">Đang tải…</p> : error ? <p className="overdue">{(error as Error).message}</p> : !rows?.length ? <p className="muted">Chưa có người phụ trách</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead><tr><th>Vai trò</th><th>Người phụ trách</th><th>Từ ngày</th><th>Đến ngày</th>{withPhase && <th>Giai đoạn</th>}<th>Người cập nhật</th>{canEdit && <th />}</tr></thead>
              {byRole(rows).map(([role, list]) => <tbody key={role}>
                {list.map((h, i) => (
                <tr key={h.id}>
                  {i === 0 && <th scope="rowgroup" className="ph-role" rowSpan={list.length}>{ROLE_LABELS[role]}</th>}
                  <td>{h.to_date ? h.full_name : <b>{h.full_name}</b>}
                    {h.note && <span className="ph-note" tabIndex={0} role="img" aria-label={`Ghi chú: ${h.note}`} data-tip={h.note}><MessageSquareText size={14} /></span>}</td>
                  <td className="nowrap">{fmtDate(h.from_date) || '—'}</td>
                  <td className="nowrap">{h.to_date ? fmtDate(h.to_date) : <span className="lozenge lozenge-green">Đang phụ trách</span>}</td>
                  {withPhase && <td>{phaseText(h) || '—'}</td>}
                  <td>{h.updated_by ?? '—'}</td>
                  {canEdit && <td className="nowrap">
                    <button type="button" className="icon-btn" aria-label={`Sửa ${h.full_name}`} data-tip="Sửa ngày, ghi chú" onClick={() => edit(h)}><Pencil size={14} /></button>
                    {!!me?.is_admin && h.to_date && <button type="button" className="icon-btn" aria-label={`Xóa ${h.full_name}`} data-tip="Xóa" onClick={() => remove(h)}><Trash2 size={14} /></button>}
                  </td>}
                </tr>
              ))}</tbody>)}
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}

function DraftForm({ url, scope, draft, onDone, onCancel }: { url: string; scope: HistoryScope; draft: Draft; onDone: () => Promise<void>; onCancel: () => void }) {
  const [d, setD] = useState(draft);
  const [busy, setBusy] = useState(false);
  const { data: users } = useUsersBasic();
  const { data: locked } = useLockedUsers();
  const roles: PeopleRole[] = scope === 'customer' ? ['kd', 'am'] : ['kd', 'am', 'ba', 'dev', 'tester'];
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!d.id && !d.user_id) { toastError('Chọn người phụ trách'); return; }
    setBusy(true);
    try {
      const body = { from_date: d.from_date || null, note: d.note, ...(d.current ? {} : { to_date: d.to_date || null }) };
      if (d.id) await api.patch(`${url}/${d.id}`, body);
      else await api.post(url, { ...body, role: d.role, user_id: Number(d.user_id) });
      toast('Đã lưu');
      await onDone();
    } catch (err) { toastError(err); } finally { setBusy(false); }
  };
  return (
    <form className="card stack" onSubmit={submit}>
      {d.id ? <b>{ROLE_LABELS[d.role as PeopleRole]}: {d.name}</b> : (
        <div className="form-grid">
          <label className="field"><span>Vai trò *</span>
            <select required value={d.role} onChange={(e) => setD({ ...d, role: e.target.value })}>
              <option value="" disabled>— Chọn —</option>
              {roles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </select></label>
          <div className="field"><span>Người phụ trách *</span>
            <SearchSelect value={d.user_id} onChange={(e) => setD({ ...d, user_id: e.target.value })} aria-label="Người phụ trách">
              <option value="">— Chọn —</option>
              {users?.map((u) => <option key={u.id} value={u.id}>{personLabel(u)}</option>)}
              {locked?.map((u) => <option key={u.id} value={u.id}>{lockedLabel(u.full_name)}</option>)}
            </SearchSelect></div>
        </div>
      )}
      <div className="form-grid">
        <div className="field"><span>Từ ngày</span><DateInput label="Từ ngày" value={d.from_date} max={d.to_date || today()} onChange={(v) => setD({ ...d, from_date: v })} /></div>
        {!d.current && <div className="field"><span>Đến ngày *</span><DateInput label="Đến ngày" required value={d.to_date} min={d.from_date || undefined} max={today()} onChange={(v) => setD({ ...d, to_date: v })} /></div>}
      </div>
      <label className="field"><span>Ghi chú</span><textarea rows={2} maxLength={1000} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} /></label>
      <div className="row gap-sm"><button className="btn btn-primary" disabled={busy}>Lưu</button><button type="button" className="btn" onClick={onCancel}>Hủy</button></div>
    </form>
  );
}
