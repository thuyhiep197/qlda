import { useState, type FormEvent } from 'react';
import { ROLE_LABELS } from '../people';
import type { HandoverChoice, HandoverEntry } from '../people-history';
import { Modal } from './ui';

/** Người thôi phụ trách còn issue chưa xong: chọn chuyển cho ai hoặc giữ nguyên — phải chọn cho từng người, không tự chuyển */
export function HandoverModal({ entries, busy, onClose, onSave }: {
  entries: HandoverEntry[]; busy: boolean; onClose: () => void; onSave: (choices: HandoverChoice[]) => void;
}) {
  const [to, setTo] = useState<Record<string, string>>({});
  const keyOf = (e: HandoverEntry) => `${e.role}-${e.user_id}`;
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    onSave(entries.map((e) => ({ user_id: e.user_id, role: e.role, to: Number(to[keyOf(e)]) || null })));
  };
  return (
    <Modal title="Issue chưa xong của người thôi phụ trách" onClose={onClose} footer={<>
      <div className="spacer" />
      <button type="button" className="btn" onClick={onClose}>Quay lại</button>
      <button className="btn btn-primary" form="handover-form" disabled={busy}>Lưu</button>
    </>}>
      <form id="handover-form" className="stack" onSubmit={submit}>
        {entries.map((e) => (
          <label key={keyOf(e)} className="field">
            <span><b>{e.full_name}</b> ({ROLE_LABELS[e.role]}) còn {e.count} issue chưa xong</span>
            <select required value={to[keyOf(e)] ?? ''} onChange={(ev) => setTo({ ...to, [keyOf(e)]: ev.target.value })}>
              <option value="" disabled>— Chọn —</option>
              {e.targets.map((t) => <option key={t.id} value={t.id}>Chuyển cho {t.full_name}</option>)}
              <option value="keep">Giữ nguyên ở {e.full_name}</option>
            </select>
          </label>
        ))}
      </form>
    </Modal>
  );
}
