import { LIST_SORTS, toListSort, type ListSort } from '../list-sort';

/** Ô chọn kiểu sắp xếp danh sách; region = false: ẩn kiểu theo tỉnh/thành phố (không được xem thông tin khách hàng) */
export function SortSelect({ value, onChange, region = true }: { value: ListSort; onChange: (v: ListSort) => void; region?: boolean }) {
  return (
    <select className="sort-select" aria-label="Sắp xếp" value={value} onChange={(e) => onChange(toListSort(e.target.value))}>
      {LIST_SORTS.filter(([k]) => region || k !== 'region').map(([k, label]) => <option key={k} value={k}>Sắp xếp: {label}</option>)}
    </select>
  );
}
