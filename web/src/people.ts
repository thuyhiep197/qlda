/**
 * Người phụ trách theo tài khoản (id người dùng): Sale, AM, BA/PM, Dev, Tester.
 * Mỗi vai trò chỉ chọn tài khoản có vị trí tương ứng (Quản trị → Phòng ban & Nhân sự); hiện "Họ tên (Phòng ban)".
 */
export type PeopleRole = 'kd' | 'am' | 'ba' | 'dev' | 'tester';
export const ROLE_POSITIONS: Record<PeopleRole, string[]> = { kd: ['kd'], am: ['am'], ba: ['ba_pm'], dev: ['dev'], tester: ['tester'] };
export const ROLE_LABELS: Record<PeopleRole, string> = { kd: 'Sale', am: 'AM', ba: 'BA/PM', dev: 'Dev', tester: 'Tester' };

export interface Person { id: number; full_name: string; positions?: string[]; department_short?: string | null }

/** "Họ tên (Phòng ban)" — phòng ban là tên nhóm / phòng gần nhất (VD BA, AM); chưa xếp phòng thì chỉ họ tên */
export const personLabel = (u: Person) => (u.department_short ? `${u.full_name} (${u.department_short})` : u.full_name);

/** Tài khoản chọn được cho một vai trò (đúng vị trí), trừ người đã chọn */
export const candidates = <T extends Person>(users: T[], role: PeopleRole, chosen: number[]) =>
  users.filter((u) => !chosen.includes(u.id) && (u.positions ?? []).some((p) => ROLE_POSITIONS[role].includes(p)));

/** Tài khoản đã khóa do nghỉ việc (không gồm tự khóa do sai mật khẩu): không chọn mới được; người đang được chọn từ trước và ô lọc ghi kèm "(đã khóa)" */
export const lockedLabel = (name: string) => `${name} (đã khóa)`;
interface Named { id: number; full_name: string }
/** Ô chọn người: thành viên đang hoạt động, thêm người đang được chọn (current) nếu người đó đã khóa — để ô không hiện nhầm là chưa chọn */
export function activeChoices<T extends Named & { is_active?: number }>(members: T[] | undefined, current?: number | null): T[] {
  return (members ?? []).filter((m) => m.is_active !== 0 || m.id === current).map((m) => (m.is_active === 0 ? { ...m, full_name: lockedLabel(m.full_name) } : m));
}
/** Ô chọn từ danh sách tài khoản đang hoạt động: thêm những người đang được chọn (current) mà nay đã khóa */
export const keepLocked = <T extends Named, L extends Named>(users: T[], locked: L[] | undefined, current: (number | null | undefined)[]): (T | L)[] =>
  [...users, ...(locked ?? []).filter((l) => current.includes(l.id) && !users.some((u) => u.id === l.id)).map((l) => ({ ...l, full_name: lockedLabel(l.full_name) }))];
/** Ô lọc theo người: vẫn có người đã khóa (để tìm việc cần bàn giao), xếp cuối, ghi "(đã khóa)" */
export function filterChoices<T extends Named & { is_active?: number }>(people: T[] | undefined, locked?: Named[]): T[] {
  const off = (p: T) => p.is_active === 0 || !!locked?.some((l) => l.id === p.id);
  const all = people ?? [];
  return [...all.filter((p) => !off(p)), ...all.filter(off).map((p) => ({ ...p, full_name: lockedLabel(p.full_name) }))];
}

/** Dev phụ trách issue: Dev của dự án (devIds); không có dự án (undefined) → mọi tài khoản vị trí Dev */
export const projectDevOptions = <T extends Person>(users: T[] | undefined, devIds: number[] | undefined) =>
  (users ?? []).filter((u) => (devIds === undefined ? (u.positions ?? []).includes('dev') : devIds.includes(u.id)));

/** Gợi ý phòng ban (mã) + vị trí theo nhóm người dùng khi tạo / sửa tài khoản — người dùng vẫn sửa lại được */
const GROUP_PLACEMENT: Record<string, { code: string; position: string }> = {
  'kinh doanh': { code: 'P.KD.SALE', position: 'kd' }, am: { code: 'P.KD.AM', position: 'am' },
  ba: { code: 'P.DA.BA', position: 'ba_pm' }, dev: { code: 'P.DA.DEV', position: 'dev' }, tester: { code: 'P.DA.TEST', position: 'tester' },
  'ban giám đốc': { code: 'BGĐ', position: 'bgd' },
};
export function suggestPlacement(groupName: string | null | undefined, deps: { id: number; code: string }[]) {
  const rule = GROUP_PLACEMENT[(groupName ?? '').trim().toLowerCase()];
  const dep = rule && deps.find((d) => d.code.toUpperCase() === rule.code.toUpperCase());
  return dep ? { department_id: dep.id, positions: [rule.position] } : null;
}
