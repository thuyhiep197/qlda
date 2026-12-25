import { useSyncExternalStore } from 'react';

/** Kiểu sắp xếp danh sách khách hàng, danh sách dự án: ngày tạo mới nhất (mặc định), cập nhật gần nhất (trao đổi mới nhất, chỉ danh sách khách hàng), A-Z, thứ tự tỉnh/thành phố theo mã đơn vị hành chính */
export type ListSort = 'newest' | 'updated' | 'az' | 'region';
export const LIST_SORTS: [ListSort, string][] = [['newest', 'Ngày tạo mới nhất'], ['updated', 'Cập nhật gần nhất'], ['az', 'Tên A-Z'], ['region', 'Khu vực tỉnh/thành phố']];
export const toListSort = (v: string | null | undefined): ListSort => LIST_SORTS.find(([k]) => k === v)?.[0] ?? 'newest';

interface Sortable { id?: number; name: string; created_at?: string | null; last_talk_at?: string | null; province_code?: string | null }
const byName = (a: Sortable, b: Sortable) => a.name.localeCompare(b.name, 'vi');
/** Mới tạo trước; cùng thời điểm (hoặc không có ngày tạo) thì theo id — tạo sau có id lớn hơn */
export const byNewest = (a: Sortable, b: Sortable) => {
  const x = a.created_at ?? '', y = b.created_at ?? '';
  return x === y ? (b.id ?? 0) - (a.id ?? 0) : x < y ? 1 : -1;
};
/** Có trao đổi mới nhất lên trước (theo giờ ghi trao đổi); chưa có trao đổi xếp sau, theo ngày tạo mới nhất */
export const byUpdated = (a: Sortable, b: Sortable) => {
  const x = a.last_talk_at ?? '', y = b.last_talk_at ?? '';
  return x === y ? byNewest(a, b) : x < y ? 1 : -1;
};
/** Theo mã đơn vị hành chính của tỉnh/thành phố (01 Hà Nội … 96 Cà Mau); chưa có tỉnh xếp cuối */
export const byProvinceCode = (a: Pick<Sortable, 'province_code'>, b: Pick<Sortable, 'province_code'>) =>
  Number(!a.province_code) - Number(!b.province_code) || Number(a.province_code) - Number(b.province_code);

/** So sánh hai dòng của danh sách; cùng tỉnh thì theo tên A-Z */
export function compareBy(sort: ListSort): (a: Sortable, b: Sortable) => number {
  if (sort === 'newest') return byNewest;
  if (sort === 'updated') return byUpdated;
  if (sort === 'az') return byName;
  return (a, b) => byProvinceCode(a, b) || byName(a, b);
}

/** Kiểu đang chọn — nhớ trên máy, cột trái và bảng ở giữa dùng chung (trình duyệt chặn lưu trữ thì chỉ nhớ đến khi tải lại trang) */
const listeners = new Set<() => void>();
const current = new Map<string, ListSort>();
function read(key: string): ListSort {
  if (!current.has(key)) {
    let saved: string | null = null;
    try { saved = localStorage.getItem(key); } catch { /* trình duyệt chặn lưu trữ */ }
    current.set(key, toListSort(saved));
  }
  return current.get(key)!;
}
export function useListSort(list: 'customers' | 'projects'): [ListSort, (v: ListSort) => void] {
  const key = `qlda-sort-${list}`;
  const sort = useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => read(key));
  return [sort, (v) => {
    current.set(key, v);
    try { localStorage.setItem(key, v); } catch { /* trình duyệt chặn lưu trữ */ }
    listeners.forEach((f) => f());
  }];
}
