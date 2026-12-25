---
title: Công việc của khách hàng
section: customer
module: Công việc
order: 60
summary: Giao và theo dõi việc kinh doanh — việc chung của khách hàng và việc của từng dự án.
need: ctask.view
keywords: việc kinh doanh, giao việc, hạn, quá hạn, hoàn thành, việc chung, việc của dự án, xóa việc
---

## Màn hình này dùng để làm gì

Khối **Công việc** ở cột phải dùng để ghi các việc cần làm với khách hàng (VD gửi báo giá, chuẩn bị demo), giao cho người làm và đặt hạn.

- Ở **màn dự án** của khách hàng: việc **của dự án** đó.
- Ở **màn khách hàng**: hiện **tất cả** việc (việc chung của khách hàng và việc của các dự án, có ghi tên dự án); việc giao ở đây là **việc chung** của khách hàng, hoặc của dự án bạn chọn.

![Khối Công việc](/help/img/kh-cong-viec.webp)

Mỗi việc hiện tên việc, người thực hiện, ngày bắt đầu, hạn; việc quá hạn tô đỏ kèm **Quá hạn N ngày**. Mặc định chỉ hiện việc chưa xong; bấm **Xem cả N việc đã xong** để hiện thêm.

## Thao tác

:::perm ctask.create
### Giao việc

1. Mở khối **Công việc**, bấm **+ Giao việc**. Cửa sổ **Giao việc** mở ra, giống ở màn [Công việc](/help/kh-man-cong-viec), khách hàng đã chọn sẵn.
2. Nhập **Tên công việc**; nếu cần, nhập **Mô tả** và chọn **Người thực hiện**, **Trạng thái**, **Ngày bắt đầu**, **Ngày kết thúc**. Ở màn khách hàng, chọn được **Dự án của khách hàng**, để trống là việc chung; ở màn dự án, dự án đã chọn sẵn.
3. Bấm **Giao việc**. Người được giao nhận thông báo trên chuông.

Chỉ giao được cho người tham gia dự án của khách hàng (Sale, AM, BA/PM, Dev, Tester, người thực hiện / phối hợp bước) và người được xem tất cả khách hàng.
:::

:::perm ctask.edit
### Cập nhật trạng thái

- Tích ô vuông đầu dòng để đánh dấu **Hoàn thành** (bỏ tích để mở lại).
- Hoặc chọn trạng thái ở ô bên phải: **Chưa bắt đầu**, **Đang thực hiện**, **Hoàn thành**.
:::

:::perm ctask.create | ctask.delete
### Xóa việc

Bấm biểu tượng **thùng rác** cuối dòng → xác nhận. Việc **do mình tạo** xóa được khi bạn có quyền **Công việc – Thêm**; xóa việc của người khác cần quyền **Công việc – Xóa**.
:::

## Lưu ý

- Xem việc của mọi khách hàng trong một bảng: mục **Công việc** trên thanh bên, xem [Phân hệ Công việc](/help/kh-man-cong-viec).
- Việc **chung** của khách hàng (không thuộc dự án) chỉ thấy và làm được ở màn khách hàng, cần thêm quyền **Thông tin khách hàng – Xem**.
- Thêm, sửa, xóa chỉ làm được trên khách hàng / dự án bạn liên quan (hoặc mọi khách hàng nếu có quyền Xem tất cả).
