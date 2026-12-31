# QLDA MCP server

Cho Claude (Claude Code, Claude Desktop, hoặc trợ lý AI nào hỗ trợ MCP) thao tác QLDA bằng lời: tra cứu, tạo, sửa issue, chạy sprint, ghi giờ, xem báo cáo…

MCP server gọi REST API của QLDA bằng một tài khoản người dùng. Vì vậy phân quyền, workflow, thông báo và nhật ký của QLDA vẫn áp dụng như khi thao tác trên web.

Gói này **độc lập**, không nằm trong workspace npm của QLDA nên không ảnh hưởng tới Docker build.

## Cài đặt

Yêu cầu: Node.js 22 trở lên.

```bash
cd mcp
npm install
```

## Biến môi trường

| Biến | Ý nghĩa |
|---|---|
| `QLDA_URL` | Địa chỉ QLDA, mặc định `http://localhost:3001` (bản deploy: `https://qlda.tencongty.vn`) |
| `QLDA_API_KEY` | **Nên dùng.** API key cá nhân, tạo trong QLDA: Hồ sơ → Bảo mật → API key |
| `QLDA_USERNAME`, `QLDA_PASSWORD` | Tài khoản đăng nhập. Khi phiên hết hạn, server tự đăng nhập lại |
| `QLDA_TOKEN` | Thay cho mật khẩu: giá trị cookie `qlda_token` (hết hạn sau 7 ngày) |
| `QLDA_READONLY=1` | Chỉ bật 41 tool đọc, không sửa được gì |

> Nếu sai mật khẩu, server chỉ thử đăng nhập **một lần** rồi dừng, không thử tiếp, vì QLDA khóa tài khoản sau 5 lần sai liên tiếp. Nên tạo riêng một tài khoản cho trợ lý AI, đổi mật khẩu lần đầu trên web và chỉ cấp những quyền cần dùng.

Hướng dẫn cài cho người dùng (gửi nội bộ): [HUONG-DAN-CAI-DAT.md](HUONG-DAN-CAI-DAT.md).

## Gắn vào Claude Code

```bash
claude mcp add qlda -s user \
  -e QLDA_URL=http://localhost:3001 -e QLDA_API_KEY=qlda_xxx \
  -- node C:/duong-dan/qlda/mcp/bin/qlda-mcp.mjs
```

Hoặc thêm vào `.mcp.json` / `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "qlda": {
      "command": "node",
      "args": ["C:/duong-dan/qlda/mcp/bin/qlda-mcp.mjs"],
      "env": { "QLDA_URL": "http://localhost:3001", "QLDA_API_KEY": "qlda_xxx" }
    }
  }
}
```

Chạy thử bằng MCP Inspector: `npm run inspect`.

## Danh sách tool (125)

| Nhóm | Tool |
|---|---|
| Tài khoản của tôi, chung | `qlda_whoami`, `qlda_update_my_profile`, `qlda_search`, `qlda_list_users`, `qlda_list_notifications`, `qlda_mark_notifications_read` |
| Dự án | `qlda_list_projects`, `qlda_get_project`, `qlda_create_project`, `qlda_update_project`, `qlda_archive_project`, `qlda_handover_preview`, `qlda_projects_overview` |
| Trạng thái, workflow của dự án | `qlda_save_project_status`, `qlda_delete_project_status`, `qlda_order_project_statuses`, `qlda_set_workflow`, `qlda_set_type_statuses` |
| Lịch sử người phụ trách | `qlda_list_people_history`, `qlda_save_people_history`, `qlda_delete_people_history` |
| Trạng thái issue | `qlda_update_issue_status` (một hoặc nhiều issue, **theo tên** trạng thái, kiểm tra workflow), `qlda_transition_issue` (một issue) |
| Issue | `qlda_list_issues`, `qlda_get_issue`, `qlda_create_issue`, `qlda_update_issue`, `qlda_move_issue`, `qlda_bulk_update_issues`, `qlda_import_issues`, `qlda_clone_issue`, `qlda_move_issue_to_project`, `qlda_delete_issue` |
| Bình luận, liên kết, theo dõi | `qlda_add_comment`, `qlda_edit_comment`, `qlda_delete_comment`, `qlda_link_issues`, `qlda_unlink_issues`, `qlda_watch_issue`, `qlda_unwatch_issue` |
| Tệp đính kèm | `qlda_upload_attachments`, `qlda_download_attachment`, `qlda_delete_attachment` |
| Giờ công | `qlda_list_worklogs`, `qlda_log_work`, `qlda_update_worklog`, `qlda_delete_worklog` |
| Sprint | `qlda_list_sprints`, `qlda_create_sprint`, `qlda_create_sprints`, `qlda_sprint_plan_end`, `qlda_update_sprint`, `qlda_start_sprint`, `qlda_complete_sprint`, `qlda_delete_sprint` |
| Phiên bản, mô-đun | `qlda_list_versions`, `qlda_save_version`, `qlda_release_version`, `qlda_delete_version`, `qlda_list_components` |
| Báo cáo, bộ lọc | `qlda_my_dashboard`, `qlda_project_report`, `qlda_list_filters`, `qlda_save_filter`, `qlda_delete_filter` |
| Công việc | `qlda_list_tasks`, `qlda_get_task`, `qlda_task_options`, `qlda_save_task`, `qlda_delete_task`, `qlda_add_task_activity`, `qlda_delete_task_activity` |
| Khách hàng | `qlda_list_customers`, `qlda_list_customer_names`, `qlda_get_customer`, `qlda_save_customer`, `qlda_archive_customer`, `qlda_customer_work_summary`, `qlda_customer_product_report`, `qlda_add_customer_activity`, `qlda_delete_customer_activity`, `qlda_upload_customer_files`, `qlda_download_customer_file`, `qlda_delete_customer_file`, `qlda_save_customer_task`, `qlda_delete_customer_task` |
| Dự án của khách hàng, lịch gọi | `qlda_get_sales_project`, `qlda_save_sales_project`, `qlda_archive_sales_project`, `qlda_save_customer_call`, `qlda_confirm_customer_call`, `qlda_delete_customer_call` |
| Hành trình khách hàng | `qlda_get_journey`, `qlda_get_journey_template`, `qlda_apply_journey`, `qlda_delete_journey`, `qlda_get_journey_step`, `qlda_update_journey_step`, `qlda_add_journey_step`, `qlda_delete_journey_step` |
| Tài liệu | `qlda_list_docs`, `qlda_upload_doc`, `qlda_download_doc`, `qlda_update_doc`, `qlda_delete_doc`, `qlda_save_doc_folder`, `qlda_delete_doc_folder` |
| Danh mục | `qlda_list_catalog`, `qlda_save_catalog_item`, `qlda_delete_catalog_item`, `qlda_order_customer_statuses` (phòng ban, nhân sự, sản phẩm, loại sản phẩm, tình trạng khách hàng, tỉnh, xã) |
| Quản trị | `qlda_list_accounts`, `qlda_save_account`, `qlda_reset_account_password`, `qlda_delete_account`, `qlda_list_roles`, `qlda_save_role`, `qlda_delete_role`, `qlda_get_user_permissions`, `qlda_set_user_permissions`, `qlda_audit_log` |
| Hướng dẫn sử dụng | `qlda_list_help_articles`, `qlda_save_help_article`, `qlda_delete_help_article` |
| Còn lại | `qlda_api_request`: gọi thẳng một endpoint `/api/...` chưa có tool riêng, vẫn theo quyền của tài khoản |

Không có tool cho đăng nhập, đổi mật khẩu, API key, đăng xuất mọi người và ảnh đại diện: các việc này làm trên web.

Ví dụ câu lệnh cho Claude:

- "Liệt kê việc của tôi đang làm trong dự án DEMO"
- "Tạo bug ở DEMO: lỗi đăng nhập bằng VNeID, ưu tiên cao, giao cho dev.minh, đưa vào sprint đang chạy"
- "Chuyển DEMO-12, DEMO-15, DEMO-18 sang Hoàn thành"
- "Chuyển DEMO-12 sang Đang review và bình luận 'đã xong phần API'"
- "Ghi 2h30 cho DEMO-12 hôm nay"
- "Báo cáo burndown sprint hiện tại của DEMO"

## Kiểm thử

Chạy `npm ci` ở thư mục gốc QLDA, rồi trong `mcp`: `npm test`. Bài kiểm thử dựng server QLDA với CSDL tạm, gọi mọi tool và báo lỗi khi server có API chưa có tool tương ứng.
