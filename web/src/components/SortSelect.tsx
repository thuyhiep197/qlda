import { LIST_SORTS, toListSort, type ListSort } from '../list-sort';

/** Ô chọn kiểu sắp xếp danh sách; region = false: ẩn kiểu theo tỉnh/thành phố (không được xem thông tin khách hàng);
 *  updated = true: có kiểu theo trao đổi gần nhất (danh sách khách hàng, khi được xem Trao đổi) */
export function SortSelect({ value, onChange, region = true, updated = false }: { value: ListSort; onChange: (v: ListSort) => void; region?: boolean; updated?: boolean }) {
  return (
    <select className="sort-select" aria-label="Sắp xếp" value={value} onChange={(e) => onChange(toListSort(e.target.value))}>
      {LIST_SORTS.filter(([k]) => (region || k !== 'region') && (updated || k !== 'updated')).map(([k, label]) => <option key={k} value={k}>Sắp xếp: {label}</option>)}
    </select>
  );
}
