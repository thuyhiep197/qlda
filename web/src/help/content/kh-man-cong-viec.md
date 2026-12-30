---
title: Phân hệ Công việc
section: customer
module: Phân hệ Công việc
order: 61
summary: Mọi công việc của khách hàng gom về một bảng, mở ra là việc được giao cho bạn.
routes: /tasks, /tasks/:id
need: sub:task
keywords: công việc của tôi, việc tôi giao, giao việc, ngày giao việc, ngày bắt đầu, ngày kết thúc, người giao việc
---

## Màn hình này dùng để làm gì

Mục **Công việc** trên thanh bên gom công việc ở các khách hàng và dự án của khách hàng về một bảng. Việc thêm ở đây hay ở khối **Công việc** của khách hàng là một, sửa ở một nơi thì nơi kia đổi theo.

- **Công việc của tôi** (mặc định): việc bạn là người thực hiện.
- **Việc tôi giao**: việc bạn tạo và giao cho người khác.
- **Việc của nhân viên**: việc nhân viên bạn quản lý trực tiếp được giao hoặc đã giao. Chỉ có khi bạn là **Người quản lý** của phòng ban, nhóm có ít nhất một nhân viên.
- **Tất cả công việc**: việc của mọi nhân viên. Chỉ có khi bạn có quyền **Công việc – Xem tất cả** (phân hệ Công việc).

## Đọc bảng

| Cột | Ý nghĩa |
|---|---|
| **Ngày giao việc** | Ngày tạo công việc |
| **Tỉnh/thành phố**, **Tên khách hàng** | Lấy từ thông tin khách hàng của công việc; việc không gắn khách hàng thì ghi **—** |
| **Tên công việc** | Tên việc, bên dưới là dự án của khách hàng và mô tả (nếu có); mô tả dài quá 200 ký tự thì bấm **Chi tiết** để xem hết. Bấm tên để mở chi tiết công việc |
| **Trạng thái** | Chưa bắt đầu, Đang thực hiện, Hoàn thành |
| **Ngày bắt đầu** | Ngày bắt đầu đã nhập khi giao việc |
| **Ngày kết thúc** | Hạn của công việc; việc chưa xong mà quá hạn thì cả dòng tô đỏ, kèm nhãn **Quá hạn … ngày** |
| **Người thực hiện** | Người được giao |
| **Người giao việc** | Người tạo công việc |

Việc chưa xong xếp trước, hạn gần nhất lên đầu; việc đã hoàn thành nằm cuối bảng.

## Lọc công việc

- **Thời gian**: chọn tiêu chí **Ngày kết thúc**, **Ngày bắt đầu** hoặc **Ngày giao việc**, rồi chọn **Hôm nay**, **Tuần này** (Thứ Hai đến Chủ nhật), **Tháng này**, hoặc **Tùy chọn…** để nhập **Từ ngày**, **Đến ngày** (bỏ trống một đầu cũng được). Việc chưa nhập ngày của tiêu chí đang chọn không hiện.
- **Trạng thái**: Chưa bắt đầu, Đang thực hiện, Hoàn thành, hoặc **Quá hạn** (chưa xong mà đã qua Ngày kết thúc).
- Bộ lọc giữ nguyên khi chuyển danh sách. Bấm **Xóa lọc** để xem lại tất cả.

## Chi tiết công việc và trao đổi

1. Bấm **tên công việc** để mở màn chi tiết: ở giữa là **Mô tả** và **Trao đổi**, bên phải là **Thông tin công việc**. Bấm tên khách hàng, dự án để mở màn tương ứng nếu bạn được xem; bấm **Công việc** ở đầu trang để quay lại danh sách.
2. Ở **Trao đổi**, chọn loại: **Nội bộ** (gõ **@** để nhắc đồng nghiệp) hoặc loại làm việc với khách hàng kèm ngày làm việc.
3. Nhập nội dung rồi bấm **Gửi**.

- Ai thấy công việc thì đọc và nhập được trao đổi. Bạn chỉ xóa được trao đổi do mình ghi.
- Trao đổi của công việc hiện cả ở phần **Trao đổi** của khách hàng / dự án chứa công việc, kèm tên công việc; người xem được phần đó cũng đọc được.
- Xóa công việc thì các trao đổi đã ghi vẫn còn ở khách hàng / dự án. Việc không gắn khách hàng thì chỉ có trao đổi **Nội bộ**, và xóa việc là xóa luôn trao đổi.

## Thao tác

:::perm task_screen.create
### Giao việc

1. Bấm **Giao việc** ở góc trên bên phải.
2. Nhập **Tên công việc**. **Khách hàng** không bắt buộc: việc nội bộ thì để **Không gắn khách hàng**. Việc của khách hàng thì chọn khách hàng bạn hoặc nhân viên bạn quản lý đang tham gia (có **Xem tất cả** thì chọn được mọi khách hàng). Chọn **Dự án của khách hàng**, hoặc để **Việc chung của khách hàng**.
3. Chọn **Người thực hiện**, **Ngày bắt đầu**, **Ngày kết thúc** (không bắt buộc).
4. Nhập **Mô tả** nếu cần, nhấn **Enter** để xuống dòng, trình bày từng ý.
5. Bấm **Giao việc**. Người được giao nhận thông báo trên chuông.
:::

:::perm task_screen.edit
### Đổi trạng thái, sửa công việc

- Chọn trạng thái mới ngay trên cột **Trạng thái**.
- Bấm biểu tượng **bút chì** cuối dòng để sửa tên, mô tả, người thực hiện, ngày bắt đầu, ngày kết thúc.
:::

:::perm task_screen.create | task_screen.delete
### Xóa công việc

Bấm biểu tượng **thùng rác** cuối dòng rồi xác nhận. Việc **do mình tạo** xóa được khi có quyền **Công việc – Thêm**; xóa việc của người khác cần quyền **Công việc – Xóa**.
:::

## Lưu ý

- Quyền của màn này là các ô của **Phân hệ Công việc**, tách riêng với ô **Công việc** ở phân hệ Khách hàng (dùng cho khối Công việc trong màn khách hàng, dự án).
- **Xem**: việc được giao cho bạn, việc bạn giao và việc của nhân viên bạn quản lý trực tiếp. **Xem tất cả**: việc của mọi nhân viên. Thêm, Sửa, Xóa áp dụng trên những việc bạn thấy ở đây.
- Việc của khách hàng, dự án đã lưu trữ không hiện ở đây.
- Việc không gắn khách hàng giao được cho mọi nhân sự. Người nhận cần có quyền **Công việc – Xem** (phân hệ Công việc) thì mới thấy việc và nhận thông báo.
- Việc của khách hàng chỉ giao được cho người tham gia dự án của khách hàng, quản lý trực tiếp của họ và người được xem tất cả khách hàng.
