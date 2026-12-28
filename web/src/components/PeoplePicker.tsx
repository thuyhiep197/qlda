import { X } from 'lucide-react';
import { useLockedUsers, useUsersBasic } from '../hooks';
import { candidates, lockedLabel, personLabel, ROLE_LABELS, type PeopleRole } from '../people';
import { SearchSelect } from './SearchSelect';

/** Chọn nhiều tài khoản cho một vai trò (Sale, AM, BA/PM, Dev, Tester) — hiện "Họ tên (Phòng ban)"; người đã chọn từ trước vẫn giữ dù nay khác vị trí hoặc đã khóa */
export function PeoplePicker({ role, value, onChange }: { role: PeopleRole; value: number[]; onChange: (v: number[]) => void }) {
  const { data: users } = useUsersBasic();
  const { data: locked } = useLockedUsers();
  const label = (id: number) => { const u = users?.find((x) => x.id === id); if (u) return personLabel(u); const l = locked?.find((x) => x.id === id); return l ? lockedLabel(l.full_name) : '…'; };
  return (
    <div className="staff-picker">
      {value.map((id) => (
        <span key={id} className="chip">{label(id)}
          <button type="button" aria-label={`Bỏ ${label(id)}`} onClick={() => onChange(value.filter((x) => x !== id))}><X size={12} /></button></span>
      ))}
      <SearchSelect searchFirst value="" onChange={(e) => e.target.value && onChange([...value, Number(e.target.value)])} aria-label={`Thêm ${ROLE_LABELS[role]}`}>
        <option value="">+ Thêm…</option>
        {candidates(users ?? [], role, value).map((u) => <option key={u.id} value={u.id}>{personLabel(u)}</option>)}
      </SearchSelect>
    </div>
  );
}
